import { Router, Request, Response } from 'express';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';

export const accountingRouter = Router();

const esc = (v: any) => String(v ?? '').replace(/'/g, "''");

// 1. Chart of Accounts (Account Heads)
accountingRouter.get('/heads', authenticateToken, async (_req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT
        ah.*,
        COALESCE(SUM(avl.debit_amount), 0) as total_debit,
        COALESCE(SUM(avl.credit_amount), 0) as total_credit
      FROM account_heads ah
      LEFT JOIN account_voucher_lines avl ON ah.id = avl.account_head_id
      GROUP BY ah.id
      ORDER BY ah.code ASC;
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

accountingRouter.post('/heads', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const { code, name, accountGroup, subGroup = 'OTHER', openingBalance = 0, openingType = 'DR' } = req.body;
    if (!code || !name || !accountGroup) {
      return res.status(400).json({ success: false, message: 'Code, name, and accountGroup are required.' });
    }
    const opBal = parseFloat(openingBalance || '0');
    const ins = await executeRawSql(`
      INSERT INTO account_heads (code, name, account_group, sub_group, opening_balance, opening_type)
      VALUES ('${esc(code)}', '${esc(name)}', '${esc(accountGroup)}', '${esc(subGroup)}', ${opBal.toFixed(2)}, '${openingType === 'CR' ? 'CR' : 'DR'}')
      RETURNING *;
    `);
    return res.status(201).json({ success: true, data: ins.rows[0] });
  } catch (err: any) {
    if (err?.code === '23505') {
      return res.status(400).json({ success: false, message: 'Account code already exists.' });
    }
    next(err);
  }
});

accountingRouter.put('/heads/:id', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const headId = parseInt(req.params.id as string, 10);
    if (Number.isNaN(headId)) return res.status(400).json({ success: false, message: 'Invalid account head ID.' });
    const { name, openingBalance, openingType, subGroup } = req.body;
    const upd = await executeRawSql(`
      UPDATE account_heads SET
        name = COALESCE(${name ? `'${esc(name)}'` : 'NULL'}, name),
        sub_group = COALESCE(${subGroup ? `'${esc(subGroup)}'` : 'NULL'}, sub_group),
        opening_balance = COALESCE(${openingBalance !== undefined ? parseFloat(openingBalance || '0').toFixed(2) : 'NULL'}, opening_balance),
        opening_type = COALESCE(${openingType ? `'${openingType === 'CR' ? 'CR' : 'DR'}'` : 'NULL'}, opening_type)
      WHERE id = ${headId}
      RETURNING *;
    `);
    if (!upd.rows.length) return res.status(404).json({ success: false, message: 'Account head not found.' });
    return res.json({ success: true, data: upd.rows[0] });
  } catch (err) {
    next(err);
  }
});

// 2. Daily Vouchers (Receipt, Payment, Contra, Journal)
accountingRouter.get('/vouchers', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { fromDate, toDate, voucherType, search } = req.query;
    const where: string[] = ['1=1'];
    if (fromDate) where.push(`v.voucher_date >= '${esc(fromDate)}'`);
    if (toDate) where.push(`v.voucher_date <= '${esc(toDate)}'`);
    if (voucherType && voucherType !== 'ALL') where.push(`v.voucher_type = '${esc(voucherType)}'`);
    if (search) {
      const q = esc((search as string).toLowerCase());
      where.push(`(LOWER(v.voucher_number) LIKE '%${q}%' OR LOWER(COALESCE(v.narration, '')) LIKE '%${q}%' OR LOWER(COALESCE(v.party_name, '')) LIKE '%${q}%')`);
    }

    const result = await executeRawSql(`
      SELECT v.*, u.full_name as created_by_name
      FROM account_vouchers v
      LEFT JOIN users u ON v.created_by = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY v.voucher_date DESC, v.id DESC
      LIMIT 200;
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

accountingRouter.get('/vouchers/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const id = parseInt(req.params.id as string, 10);
    if (Number.isNaN(id)) return res.status(400).json({ success: false, message: 'Invalid voucher ID.' });
    const vRes = await executeRawSql(`SELECT * FROM account_vouchers WHERE id = ${id}`);
    if (!vRes.rows.length) return res.status(404).json({ success: false, message: 'Voucher not found.' });
    const lRes = await executeRawSql(`
      SELECT avl.*, ah.code as account_code, ah.name as account_name, ah.account_group
      FROM account_voucher_lines avl
      JOIN account_heads ah ON avl.account_head_id = ah.id
      WHERE avl.voucher_id = ${id}
      ORDER BY avl.id ASC;
    `);
    return res.json({ success: true, data: { ...vRes.rows[0], lines: lRes.rows } });
  } catch (err) {
    next(err);
  }
});

accountingRouter.post('/vouchers', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const {
      voucherDate = new Date().toISOString().slice(0, 10),
      voucherType = 'PAYMENT',
      narration = '',
      partyType = 'OTHER',
      partyId = null,
      partyName = '',
      paymentMode = 'CASH',
      referenceNo = '',
      lines = [],
    } = req.body;

    if (!Array.isArray(lines) || lines.length < 2) {
      return res.status(400).json({ success: false, message: 'At least 2 balanced debit/credit lines are required.' });
    }

    const totalDr = Math.round(lines.reduce((s: number, l: any) => s + parseFloat(l.debitAmount || '0'), 0) * 100) / 100;
    const totalCr = Math.round(lines.reduce((s: number, l: any) => s + parseFloat(l.creditAmount || '0'), 0) * 100) / 100;

    if (totalDr <= 0 || Math.abs(totalDr - totalCr) > 0.01) {
      return res.status(400).json({
        success: false,
        message: `Voucher is unbalanced. Total Debit (₹${totalDr.toFixed(2)}) must equal Total Credit (₹${totalCr.toFixed(2)}).`,
      });
    }

    const prefix = voucherType === 'RECEIPT' ? 'RV' : voucherType === 'PAYMENT' ? 'PV' : voucherType === 'CONTRA' ? 'CV' : 'JV';
    const cntRes = await executeRawSql(`SELECT COALESCE(MAX(id), 0) + 1 as next_id FROM account_vouchers`);
    const nextNum = parseInt(cntRes.rows[0]?.next_id || '1', 10);
    const voucherNumber = `${prefix}-${new Date().getFullYear()}-${String(nextNum).padStart(4, '0')}`;

    const insV = await executeRawSql(`
      INSERT INTO account_vouchers (
        voucher_number, voucher_date, voucher_type, narration, party_type, party_id, party_name,
        payment_mode, reference_no, total_amount, created_by
      ) VALUES (
        '${voucherNumber}', '${esc(voucherDate)}', '${esc(voucherType)}', '${esc(narration)}',
        '${esc(partyType)}', ${partyId ? parseInt(String(partyId), 10) : 'NULL'},
        ${partyName ? `'${esc(partyName)}'` : 'NULL'},
        '${esc(paymentMode)}', ${referenceNo ? `'${esc(referenceNo)}'` : 'NULL'},
        ${totalDr.toFixed(2)}, ${req.user?.id || 'NULL'}
      ) RETURNING *;
    `);

    const voucherId = insV.rows[0].id;
    for (const l of lines) {
      const dr = parseFloat(l.debitAmount || '0');
      const cr = parseFloat(l.creditAmount || '0');
      if (dr === 0 && cr === 0) continue;
      await executeRawSql(`
        INSERT INTO account_voucher_lines (voucher_id, account_head_id, debit_amount, credit_amount, line_narration)
        VALUES (${voucherId}, ${parseInt(String(l.accountHeadId), 10)}, ${dr.toFixed(2)}, ${cr.toFixed(2)}, ${l.lineNarration ? `'${esc(l.lineNarration)}'` : 'NULL'});
      `);
    }

    await logAudit({
      userId: req.user?.id,
      action: 'CREATE_VOUCHER',
      entity: 'ACCOUNT_VOUCHER',
      entityId: voucherId,
      newValues: { voucherNumber, voucherType, totalAmount: totalDr },
      ipAddress: req.ip,
    });

    return res.status(201).json({ success: true, data: insV.rows[0], message: `Voucher ${voucherNumber} posted.` });
  } catch (err) {
    next(err);
  }
});

// 3. Daily Cash Book (Cash Vouchers + Live POS Cash Sales)
accountingRouter.get('/cash-book', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = (req.query.fromDate as string) || `${today.slice(0, 7)}-01`;
    const toDate = (req.query.toDate as string) || today;

    const cashHeadRes = await executeRawSql(`SELECT id, opening_balance, opening_type FROM account_heads WHERE code = '1001' LIMIT 1`);
    const cashHead = cashHeadRes.rows[0];
    const openingCash = cashHead ? parseFloat(cashHead.opening_balance || '0') * (cashHead.opening_type === 'CR' ? -1 : 1) : 0;

    const [voucherTx, posCashTx] = await Promise.all([
      cashHead
        ? executeRawSql(`
            SELECT v.voucher_date::text as tx_date, v.voucher_number as ref_no, v.voucher_type as tx_type,
                   COALESCE(v.party_name, '') as party_name, COALESCE(v.narration, '') as narration,
                   avl.debit_amount as receipt_amount, avl.credit_amount as payment_amount
            FROM account_voucher_lines avl
            JOIN account_vouchers v ON avl.voucher_id = v.id
            WHERE avl.account_head_id = ${cashHead.id}
              AND v.voucher_date >= '${esc(fromDate)}' AND v.voucher_date <= '${esc(toDate)}'
            ORDER BY v.voucher_date ASC, v.id ASC;
          `)
        : Promise.resolve({ rows: [] }),
      executeRawSql(`
        SELECT DATE(created_at)::text as tx_date,
               COUNT(*) as bill_count,
               COALESCE(SUM(total_amount - COALESCE(wallet_used, 0)), 0) as total_cash
        FROM sales
        WHERE payment_mode = 'CASH' AND payment_status = 'COMPLETED'
          AND DATE(created_at) >= '${esc(fromDate)}' AND DATE(created_at) <= '${esc(toDate)}'
        GROUP BY DATE(created_at)
        ORDER BY DATE(created_at) ASC;
      `),
    ]);

    const entries: any[] = [];
    for (const r of posCashTx.rows) {
      const amt = parseFloat(r.total_cash || '0');
      if (amt > 0) {
        entries.push({
          txDate: r.tx_date,
          refNo: `POS-CASH-${r.tx_date}`,
          txType: 'POS_CASH_SALES',
          partyName: 'Counter Retail Sales',
          narration: `Daily Cash Sales (${r.bill_count} bills)`,
          receiptAmount: amt,
          paymentAmount: 0,
        });
      }
    }
    for (const r of voucherTx.rows) {
      entries.push({
        txDate: r.tx_date,
        refNo: r.ref_no,
        txType: r.tx_type,
        partyName: r.party_name,
        narration: r.narration,
        receiptAmount: parseFloat(r.receipt_amount || '0'),
        paymentAmount: parseFloat(r.payment_amount || '0'),
      });
    }

    entries.sort((a, b) => a.txDate.localeCompare(b.txDate));
    let running = openingCash;
    const ledger = entries.map((e) => {
      running = Math.round((running + e.receiptAmount - e.paymentAmount) * 100) / 100;
      return { ...e, balanceAfter: running };
    });

    return res.json({
      success: true,
      openingBalance: openingCash,
      closingBalance: running,
      totalReceipts: Math.round(entries.reduce((s, e) => s + e.receiptAmount, 0) * 100) / 100,
      totalPayments: Math.round(entries.reduce((s, e) => s + e.paymentAmount, 0) * 100) / 100,
      entries: ledger,
    });
  } catch (err) {
    next(err);
  }
});

// 4. General Ledger & Bank Account Ledger
accountingRouter.get('/general-ledger', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const accountId = parseInt(req.query.accountId as string, 10);
    if (!accountId) return res.status(400).json({ success: false, message: 'accountId is required.' });
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = (req.query.fromDate as string) || `${today.slice(0, 7)}-01`;
    const toDate = (req.query.toDate as string) || today;

    const headRes = await executeRawSql(`SELECT * FROM account_heads WHERE id = ${accountId}`);
    if (!headRes.rows.length) return res.status(404).json({ success: false, message: 'Account head not found.' });
    const head = headRes.rows[0];
    const openingSigned = parseFloat(head.opening_balance || '0') * (head.opening_type === 'CR' ? -1 : 1);

    const priorRes = await executeRawSql(`
      SELECT COALESCE(SUM(avl.debit_amount), 0) as dr, COALESCE(SUM(avl.credit_amount), 0) as cr
      FROM account_voucher_lines avl
      JOIN account_vouchers v ON avl.voucher_id = v.id
      WHERE avl.account_head_id = ${accountId} AND v.voucher_date < '${esc(fromDate)}';
    `);
    const periodOpening = openingSigned + parseFloat(priorRes.rows[0]?.dr || '0') - parseFloat(priorRes.rows[0]?.cr || '0');

    const txRes = await executeRawSql(`
      SELECT v.voucher_date::text as tx_date, v.voucher_number, v.voucher_type, v.party_name,
             COALESCE(avl.line_narration, v.narration) as narration, v.payment_mode, v.reference_no,
             avl.debit_amount, avl.credit_amount
      FROM account_voucher_lines avl
      JOIN account_vouchers v ON avl.voucher_id = v.id
      WHERE avl.account_head_id = ${accountId}
        AND v.voucher_date >= '${esc(fromDate)}' AND v.voucher_date <= '${esc(toDate)}'
      ORDER BY v.voucher_date ASC, v.id ASC;
    `);

    let running = periodOpening;
    const rows = txRes.rows.map((r: any) => {
      const dr = parseFloat(r.debit_amount || '0');
      const cr = parseFloat(r.credit_amount || '0');
      running = Math.round((running + dr - cr) * 100) / 100;
      return { ...r, debit_amount: dr, credit_amount: cr, balance_after: running };
    });

    return res.json({
      success: true,
      head,
      openingBalance: periodOpening,
      closingBalance: running,
      rows,
    });
  } catch (err) {
    next(err);
  }
});

// 5. Financial Statements (Receipts & Payments, Trading A/C, P&L A/C, Balance Sheet, Establishment)
accountingRouter.get('/financial-statements', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const fyYear = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
    const fromDate = (req.query.fromDate as string) || `${fyYear}-04-01`;
    const toDate = (req.query.toDate as string) || today;

    const [headsRes, voucherSumsRes, salesSumRes, purSumRes, stockRes, empSumRes, vendorPayableRes, memberSchemeRes] = await Promise.all([
      executeRawSql(`SELECT * FROM account_heads ORDER BY code ASC`),
      executeRawSql(`
        SELECT avl.account_head_id,
               COALESCE(SUM(avl.debit_amount), 0) as period_dr,
               COALESCE(SUM(avl.credit_amount), 0) as period_cr
        FROM account_voucher_lines avl
        JOIN account_vouchers v ON avl.voucher_id = v.id
        WHERE v.voucher_date >= '${esc(fromDate)}' AND v.voucher_date <= '${esc(toDate)}'
        GROUP BY avl.account_head_id;
      `),
      executeRawSql(`
        SELECT
          COALESCE(SUM(total_amount), 0) as total_sales,
          COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN total_amount - COALESCE(wallet_used, 0) ELSE 0 END), 0) as cash_sales,
          COALESCE(SUM(CASE WHEN payment_mode IN ('UPI', 'CARD') THEN total_amount - COALESCE(wallet_used, 0) ELSE 0 END), 0) as bank_sales
        FROM sales
        WHERE payment_status = 'COMPLETED'
          AND DATE(created_at) >= '${esc(fromDate)}' AND DATE(created_at) <= '${esc(toDate)}';
      `),
      executeRawSql(`
        SELECT COALESCE(SUM(total_amount), 0) as total_purchases
        FROM purchase_invoices
        WHERE invoice_date >= '${esc(fromDate)}' AND invoice_date <= '${esc(toDate)}';
      `),
      executeRawSql(`
        SELECT COALESCE(SUM(COALESCE(batch1_qty, 0) * COALESCE(NULLIF(purchase_rate1, 0), purchase_price, 0)
             + COALESCE(batch2_qty, 0) * COALESCE(NULLIF(purchase_rate2, 0), purchase_price, 0)), 0) as closing_stock_cost
        FROM items WHERE is_active = TRUE;
      `),
      executeRawSql(`
        SELECT
          COALESCE(SUM(share_capital), 0) as share_capital,
          COALESCE(SUM(cum_thrift), 0) as cum_thrift,
          COALESCE(SUM(additional_shares), 0) as add_shares,
          COALESCE(SUM(domestic_balance + old_domestic_balance), 0) as domestic_loans,
          COALESCE(SUM(CASE WHEN category NOT IN ('STAFF', 'WORKER') THEN current_outstanding ELSE 0 END), 0) as corp_debtors,
          COALESCE(SUM(CASE WHEN category IN ('STAFF', 'WORKER') THEN current_outstanding ELSE 0 END), 0) as member_receivable
        FROM employees WHERE employment_status = 'ACTIVE';
      `),
      executeRawSql(`
        SELECT COALESCE(SUM(GREATEST(0, total_amount - paid_amount)), 0) as sundry_creditors
        FROM purchase_invoices WHERE status != 'CANCELLED';
      `),
      executeRawSql(`
        SELECT scheme_type, COALESCE(SUM(current_balance), 0) as total_bal
        FROM member_scheme_accounts
        GROUP BY scheme_type;
      `),
    ]);

    const schemeTotals: Record<string, number> = {};
    for (const r of memberSchemeRes.rows) {
      schemeTotals[r.scheme_type] = parseFloat(r.total_bal || '0');
    }

    const sumMap = new Map<number, { dr: number; cr: number }>();
    for (const r of voucherSumsRes.rows) {
      sumMap.set(r.account_head_id, { dr: parseFloat(r.period_dr || '0'), cr: parseFloat(r.period_cr || '0') });
    }

    const headWise = headsRes.rows.map((h: any) => {
      const s = sumMap.get(h.id) || { dr: 0, cr: 0 };
      const opSigned = parseFloat(h.opening_balance || '0') * (h.opening_type === 'CR' ? -1 : 1);
      const closingSigned = Math.round((opSigned + s.dr - s.cr) * 100) / 100;
      return {
        ...h,
        periodDebit: s.dr,
        periodCredit: s.cr,
        closingBalance: Math.abs(closingSigned),
        closingType: closingSigned >= 0 ? 'DR' : 'CR',
      };
    });

    const totalSales = parseFloat(salesSumRes.rows[0]?.total_sales || '0');
    const cashSales = parseFloat(salesSumRes.rows[0]?.cash_sales || '0');
    const bankSales = parseFloat(salesSumRes.rows[0]?.bank_sales || '0');
    const totalPurchases = parseFloat(purSumRes.rows[0]?.total_purchases || '0');
    const closingStock = parseFloat(stockRes.rows[0]?.closing_stock_cost || '0');

    const establishmentHeads = headWise.filter((h: any) => h.sub_group === 'ESTABLISHMENT');
    const totalEstablishment = Math.round(establishmentHeads.reduce((s: number, h: any) => s + h.periodDebit, 0) * 100) / 100;
    const otherIncome = Math.round(headWise.filter((h: any) => h.account_group === 'INCOME' && h.sub_group !== 'SALES').reduce((s: number, h: any) => s + h.periodCredit, 0) * 100) / 100;

    // Trading & P&L
    const openingStock = 0; // Editable via Stock head 1301 if entered
    const grossProfit = Math.round((totalSales + closingStock - (openingStock + totalPurchases)) * 100) / 100;
    const netProfit = Math.round((grossProfit + otherIncome - totalEstablishment) * 100) / 100;

    // Cash & Bank Summary for Receipts & Payments
    const cashBankHeads = headWise.filter((h: any) => h.sub_group === 'CASH' || h.sub_group === 'BANK');
    const totalCashBankReceipts = Math.round((cashSales + bankSales + cashBankHeads.reduce((s: number, h: any) => s + h.periodDebit, 0)) * 100) / 100;
    const totalCashBankPayments = Math.round(cashBankHeads.reduce((s: number, h: any) => s + h.periodCredit, 0) * 100) / 100;

    const empS = empSumRes.rows[0] || {};
    const sundryCreditors = parseFloat(vendorPayableRes.rows[0]?.sundry_creditors || '0');

    return res.json({
      success: true,
      period: { fromDate, toDate },
      tradingAccount: { openingStock, totalPurchases, totalSales, closingStock, grossProfit },
      profitAndLoss: { grossProfit, otherIncome, totalEstablishment, netProfit, establishmentHeads },
      receiptsAndPayments: {
        cashSales,
        bankSales,
        voucherReceipts: Math.round(cashBankHeads.reduce((s: number, h: any) => s + h.periodDebit, 0) * 100) / 100,
        voucherPayments: totalCashBankPayments,
        totalReceipts: totalCashBankReceipts,
        totalPayments: totalCashBankPayments,
        cashBankHeads,
      },
      balanceSheet: {
        assets: [
          ...cashBankHeads.map((h: any) => ({ name: h.name, amount: h.closingBalance })),
          { name: 'Closing Stock Inventory', amount: closingStock },
          { name: 'Member Store Credit Receivable', amount: parseFloat(empS.member_receivable || '0') },
          { name: 'Sundry Debtors (Corp & Contract Jobs)', amount: parseFloat(empS.corp_debtors || '0') },
          { name: 'Homeneeds / Domestic Loans Receivable', amount: parseFloat(empS.domestic_loans || '0') },
          { name: 'Vehicle Loans Receivable', amount: schemeTotals.VEHICLE_LOAN || 0 },
        ],
        liabilities: [
          { name: 'Member Share Capital A/c', amount: parseFloat(empS.share_capital || '0') + parseFloat(empS.add_shares || '0') },
          { name: 'Member Thrift Deposit A/c', amount: parseFloat(empS.cum_thrift || '0') },
          { name: 'Member Additional Thrift A/c', amount: schemeTotals.ADD_THRIFT || 0 },
          { name: 'Member Fixed Deposits A/c', amount: schemeTotals.FIXED_DEPOSIT || 0 },
          { name: 'Homeneeds Loan 10% Deposit A/c', amount: schemeTotals.HOMENEEDS_DEPOSIT_10 || 0 },
          { name: 'Vehicle Loan 10% Deposit A/c', amount: schemeTotals.VEHICLE_DEPOSIT_10 || 0 },
          { name: 'Sundry Creditors (Vendors)', amount: sundryCreditors },
          { name: 'Current Period Net Surplus / Profit', amount: netProfit },
        ],
      },
      headWise,
    });
  } catch (err) {
    next(err);
  }
});

// 6. Member Scheme Sub-Ledgers (Share Capital, Thrift, Add Thrift, FD, Homeneeds/Vehicle Loan & 10% Deposit)
accountingRouter.get('/member-schemes/:employeeId', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.employeeId as string, 10);
    if (Number.isNaN(employeeId)) return res.status(400).json({ success: false, message: 'Invalid member ID.' });
    const empRes = await executeRawSql(`
      SELECT id, employee_code, cs_no, first_name, last_name, category,
             share_capital, cum_thrift, thrift_deposit, additional_shares,
             domestic_balance, old_domestic_balance
      FROM employees WHERE id = ${employeeId};
    `);
    if (!empRes.rows.length) return res.status(404).json({ success: false, message: 'Member not found.' });
    const emp = empRes.rows[0];

    const [acctRes, txRes] = await Promise.all([
      executeRawSql(`SELECT * FROM member_scheme_accounts WHERE employee_id = ${employeeId} ORDER BY scheme_type ASC`),
      executeRawSql(`SELECT * FROM member_scheme_transactions WHERE employee_id = ${employeeId} ORDER BY tx_date DESC, id DESC LIMIT 100`),
    ]);

    const schemeMap: Record<string, number> = {
      SHARE_CAPITAL: parseFloat(emp.share_capital || '0') + parseFloat(emp.additional_shares || '0'),
      THRIFT: parseFloat(emp.cum_thrift || '0'),
      ADD_THRIFT: 0,
      FIXED_DEPOSIT: 0,
      HOMENEEDS_LOAN: parseFloat(emp.domestic_balance || '0') + parseFloat(emp.old_domestic_balance || '0'),
      HOMENEEDS_DEPOSIT_10: 0,
      VEHICLE_LOAN: 0,
      VEHICLE_DEPOSIT_10: 0,
    };

    for (const a of acctRes.rows) {
      schemeMap[a.scheme_type] = parseFloat(a.current_balance || '0');
    }

    return res.json({
      success: true,
      member: emp,
      balances: schemeMap,
      accounts: acctRes.rows,
      transactions: txRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

accountingRouter.post('/member-schemes/:employeeId/transaction', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.employeeId as string, 10);
    if (Number.isNaN(employeeId)) return res.status(400).json({ success: false, message: 'Invalid member ID.' });
    const {
      schemeType,
      txType = 'DEPOSIT',
      amount,
      txDate = new Date().toISOString().slice(0, 10),
      interestRate = 0,
      referenceNo = '',
      remarks = '',
    } = req.body;

    const amt = parseFloat(amount || '0');
    if (!schemeType || Number.isNaN(amt) || amt <= 0) {
      return res.status(400).json({ success: false, message: 'Valid schemeType and positive amount are required.' });
    }

    const acctRes = await executeRawSql(`
      SELECT * FROM member_scheme_accounts
      WHERE employee_id = ${employeeId} AND scheme_type = '${esc(schemeType)}' LIMIT 1;
    `);

    let curBal = 0;
    if (acctRes.rows.length > 0) {
      curBal = parseFloat(acctRes.rows[0].current_balance || '0');
    } else {
      const empRes = await executeRawSql(`SELECT share_capital, cum_thrift, additional_shares, domestic_balance, old_domestic_balance FROM employees WHERE id = ${employeeId}`);
      const e = empRes.rows[0] || {};
      if (schemeType === 'SHARE_CAPITAL') curBal = parseFloat(e.share_capital || '0') + parseFloat(e.additional_shares || '0');
      else if (schemeType === 'THRIFT') curBal = parseFloat(e.cum_thrift || '0');
      else if (schemeType === 'HOMENEEDS_LOAN') curBal = parseFloat(e.domestic_balance || '0') + parseFloat(e.old_domestic_balance || '0');
    }

    const isDebit = txType === 'WITHDRAWAL' || txType === 'RECOVERY';
    const dr = isDebit ? amt : 0;
    const cr = isDebit ? 0 : amt;
    const newBal = Math.max(0, Math.round((curBal + cr - dr) * 100) / 100);

    if (acctRes.rows.length > 0) {
      await executeRawSql(`
        UPDATE member_scheme_accounts SET
          current_balance = ${newBal.toFixed(2)},
          interest_rate = ${parseFloat(interestRate || '0').toFixed(2)},
          updated_at = NOW()
        WHERE id = ${acctRes.rows[0].id};
      `);
    } else {
      await executeRawSql(`
        INSERT INTO member_scheme_accounts (employee_id, scheme_type, principal_amount, interest_rate, current_balance, start_date)
        VALUES (${employeeId}, '${esc(schemeType)}', ${amt.toFixed(2)}, ${parseFloat(interestRate || '0').toFixed(2)}, ${newBal.toFixed(2)}, '${esc(txDate)}');
      `);
    }

    await executeRawSql(`
      INSERT INTO member_scheme_transactions (
        employee_id, scheme_type, tx_date, tx_type, debit_amount, credit_amount, balance_after, reference_no, remarks, created_by
      ) VALUES (
        ${employeeId}, '${esc(schemeType)}', '${esc(txDate)}', '${esc(txType)}',
        ${dr.toFixed(2)}, ${cr.toFixed(2)}, ${newBal.toFixed(2)},
        ${referenceNo ? `'${esc(referenceNo)}'` : 'NULL'}, ${remarks ? `'${esc(remarks)}'` : 'NULL'}, ${req.user?.id || 'NULL'}
      );
    `);

    return res.status(201).json({ success: true, balance: newBal, message: `Recorded ${txType} of ₹${amt.toFixed(2)}.` });
  } catch (err) {
    next(err);
  }
});

// 7. Sundry Debtors, Sundry Creditors & Individual Contract Jobs Ledgers
accountingRouter.get('/party-ledger', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const type = (req.query.type as string) || 'CREDITOR';
    const partyId = req.query.partyId ? parseInt(req.query.partyId as string, 10) : null;
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = (req.query.fromDate as string) || '2026-01-01';
    const toDate = (req.query.toDate as string) || today;

    if (type === 'CREDITOR') {
      const vendorsRes = await executeRawSql(`SELECT id, vendor_code as code, name, gstin, phone FROM vendors WHERE is_active = TRUE ORDER BY name ASC`);
      let rows: any[] = [];
      if (partyId) {
        const invRes = await executeRawSql(`
          SELECT invoice_date::text as tx_date, invoice_number as ref_no, 'PURCHASE_INVOICE' as tx_type,
                 total_amount as credit_amount, paid_amount as debit_amount, status, notes as remarks
          FROM purchase_invoices
          WHERE vendor_id = ${partyId} AND invoice_date >= '${esc(fromDate)}' AND invoice_date <= '${esc(toDate)}'
          ORDER BY invoice_date ASC, id ASC;
        `);
        rows = invRes.rows;
      } else {
        const sumRes = await executeRawSql(`
          SELECT v.id, v.vendor_code as code, v.name,
                 COUNT(pi.id) as bill_count,
                 COALESCE(SUM(pi.total_amount), 0) as total_billed,
                 COALESCE(SUM(pi.paid_amount), 0) as total_paid,
                 COALESCE(SUM(GREATEST(0, pi.total_amount - pi.paid_amount)), 0) as balance_due
          FROM vendors v
          LEFT JOIN purchase_invoices pi ON v.id = pi.vendor_id AND pi.status != 'CANCELLED'
          GROUP BY v.id
          HAVING COALESCE(SUM(pi.total_amount), 0) > 0
          ORDER BY balance_due DESC, v.name ASC;
        `);
        rows = sumRes.rows;
      }
      return res.json({ success: true, parties: vendorsRes.rows, rows });
    }

    // DEBTOR or CONTRACT_JOB (Institutional / Corp / Club accounts like 2000, 2009, 2013)
    const partyRes = await executeRawSql(`
      SELECT id, employee_code as code, first_name || ' ' || COALESCE(NULLIF(last_name, '.'), '') as name,
             current_outstanding, credit_limit
      FROM employees
      WHERE category NOT IN ('STAFF', 'WORKER') AND employment_status = 'ACTIVE'
      ORDER BY employee_code ASC;
    `);
    let rows: any[] = [];
    if (partyId) {
      const salesRes = await executeRawSql(`
        SELECT DATE(created_at)::text as tx_date, invoice_number as ref_no, 'CREDIT_SALE' as tx_type,
               (total_amount - COALESCE(wallet_used, 0)) as debit_amount, 0.00 as credit_amount,
               payment_status as status, notes as remarks
        FROM sales
        WHERE employee_id = ${partyId} AND payment_status = 'COMPLETED'
          AND DATE(created_at) >= '${esc(fromDate)}' AND DATE(created_at) <= '${esc(toDate)}'
        ORDER BY created_at ASC;
      `);
      rows = salesRes.rows;
    } else {
      rows = partyRes.rows;
    }
    return res.json({ success: true, parties: partyRes.rows, rows });
  } catch (err) {
    next(err);
  }
});
