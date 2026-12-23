import { Router, Request, Response } from 'express';
import * as XLSX from 'xlsx';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';
import { getHistoricalRecoveryArchive } from '../../lib/foxproData.js';

export const payrollRouter = Router();

// 1. List Payroll Periods
payrollRouter.get('/periods', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT pp.*,
        usr.full_name as approved_by_name,
        (SELECT COUNT(*) FROM payroll_entries pe WHERE pe.payroll_period_id = pp.id) as employee_count
      FROM payroll_periods pp
      LEFT JOIN users usr ON pp.approved_by = usr.id
      ORDER BY pp.start_date DESC;
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

// 4b. Export Store Recovery Advice Schedule (CSV / Excel / FoxPro DBF)
payrollRouter.get('/export-recovery-schedule', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { periodId, format = 'csv' } = req.query;
    if (!periodId) {
      return res.status(400).json({ success: false, message: 'periodId is required' });
    }

    const periodRes = await executeRawSql(`SELECT * FROM payroll_periods WHERE id = ${parseInt(periodId as string, 10)}`);
    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payroll period not found' });
    }
    const period = periodRes.rows[0];

    const entriesRes = await executeRawSql(`
      SELECT 
        e.employee_code as "EMPCODE",
        COALESCE(pe.cs_no, e.cs_no, '') as "CSNO",
        CONCAT(e.first_name, ' ', e.last_name) as "NAME",
        COALESCE(pe.category, e.category, 'WORKER') as "CATEGORY",
        pe.total_store_deduction as "STORE_DEDUCTION",
        pe.current_month_bills as "BILLS",
        pe.domestic_installment as "DOMESTIC",
        pe.old_domestic as "OLD_DOME",
        pe.festival_advance as "FESTIVAL",
        pe.misc_deductions as "MISC",
        pe.unrecovered_dues as "UNREC",
        pe.additional_shares as "ADD_SHARES",
        pe.thrift_deposit as "THRIFT",
        pe.coupon_amount as "COUPONS",
        pe.direct_receipt_payments as "DIRECT_PAY"
      FROM payroll_entries pe
      JOIN employees e ON pe.employee_id = e.id
      WHERE pe.payroll_period_id = ${parseInt(periodId as string, 10)}
      ORDER BY e.employee_code ASC;
    `);

    const rows = entriesRes.rows;

    if (format === 'dbf') {
      // Build authentic FoxPro 2.x PAYROLL.DBF (24 bytes per record)
      // Header: 32 bytes + 4 * 32 bytes + 1 byte (0x0D) = 161 bytes
      const headerLen = 161;
      const recordLen = 24;
      const numRecs = rows.length;
      const totalLen = headerLen + numRecs * recordLen + 1; // + 0x1A EOF
      const buf = Buffer.alloc(totalLen, 0);

      const now = new Date();
      buf[0] = 0x03; // FoxBASE+/dBASE III PLUS, no memo
      buf[1] = now.getFullYear() - 2000;
      buf[2] = now.getMonth() + 1;
      buf[3] = now.getDate();
      buf.writeUInt32LE(numRecs, 4);
      buf.writeUInt16LE(headerLen, 8);
      buf.writeUInt16LE(recordLen, 10);

      // Field 1: EMPCODE (C 8)
      let fOff = 32;
      buf.write('EMPCODE\0\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'C'.charCodeAt(0);
      buf[fOff + 16] = 8;

      // Field 2: CATEGORY (C 1)
      fOff += 32;
      buf.write('CATEGORY\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'C'.charCodeAt(0);
      buf[fOff + 16] = 1;

      // Field 3: CSNO (N 4, 0)
      fOff += 32;
      buf.write('CSNO\0\0\0\0\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'N'.charCodeAt(0);
      buf[fOff + 16] = 4;
      buf[fOff + 17] = 0;

      // Field 4: DEDUCTION (N 10, 2)
      fOff += 32;
      buf.write('DEDUCTION\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'N'.charCodeAt(0);
      buf[fOff + 16] = 10;
      buf[fOff + 17] = 2;

      // Header terminator
      buf[160] = 0x0D;

      // Write records
      let rOff = headerLen;
      for (const r of rows) {
        buf[rOff] = 0x20; // active record

        // EMPCODE (8 chars left-aligned or padded)
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        buf.write(empCode, rOff + 1, 8, 'ascii');

        // CATEGORY (1 char: '1' for STAFF, '2' for WORKER)
        const cat = r.CATEGORY === 'STAFF' ? '1' : (r.CATEGORY === 'SPECIAL' ? '0' : '2');
        buf.write(cat, rOff + 9, 1, 'ascii');

        // CSNO (4 chars numeric right-aligned)
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        buf.write(csNo, rOff + 10, 4, 'ascii');

        // DEDUCTION (10 chars numeric 2 decimals right-aligned)
        const dedVal = (parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2);
        const ded = dedVal.padStart(10, ' ').slice(-10);
        buf.write(ded, rOff + 14, 10, 'ascii');

        rOff += recordLen;
      }
      buf[rOff] = 0x1A; // EOF

      res.setHeader('Content-Type', 'application/x-dbf');
      res.setHeader('Content-Disposition', `attachment; filename="PAYROLL_${period.month_year}.DBF"`);
      return res.send(buf);
    } else if (format === 'excel' || format === 'xlsx') {
      const exportData = rows.map(r => ({
        'EMPLOYEE CODE': r.EMPCODE,
        'CS NO': r.CSNO,
        'MEMBER NAME': r.NAME,
        'CATEGORY': r.CATEGORY,
        'STORE DEDUCTION (RS)': parseFloat(r.STORE_DEDUCTION),
        'CURRENT BILLS': parseFloat(r.BILLS),
        'DOMESTIC LOAN': parseFloat(r.DOMESTIC),
        'OLD DOMESTIC': parseFloat(r.OLD_DOME),
        'FESTIVAL ADVANCE': parseFloat(r.FESTIVAL),
        'MISC DEDUCTION': parseFloat(r.MISC),
        'UNREC DUES': parseFloat(r.UNREC),
        'ADDL SHARES': parseFloat(r.ADD_SHARES),
        'THRIFT DEPOSIT': parseFloat(r.THRIFT),
        'COUPONS': parseFloat(r.COUPONS),
        'DIRECT PAYMENTS': parseFloat(r.DIRECT_PAY),
      }));

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(exportData);
      XLSX.utils.book_append_sheet(wb, ws, 'Store Recovery Advice');
      const excelBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="CFECC_Store_Recovery_Advice_${period.month_year}.xlsx"`);
      return res.send(excelBuf);
    } else if (format === 'sup' || format === 'supdata') {
      // CIL Management Corporate Payroll SDF File (SUP<MMYY>.DAT)
      const supRows = rows.filter(r => r.CATEGORY === 'STAFF' || r.CATEGORY === '1');
      const lines = supRows.map(r => {
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        const cat = '1';
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        const ded = Math.max(0, parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2).padStart(10, ' ').slice(-10);
        return `${empCode}${cat}${csNo}${ded}`;
      });
      res.setHeader('Content-Type', 'text/plain');
      res.setHeader('Content-Disposition', `attachment; filename="SUP_${period.month_year.replace('-', '')}.DAT"`);
      return res.send(lines.join('\r\n'));
    } else if (format === 'nm' || format === 'nmdata') {
      // CIL Non-Management / Worker Corporate Payroll SDF File (NM<MMYY>.DAT) — strictly FoxPro Category '2'/'3'
      const nmRows = rows.filter(r => r.CATEGORY === 'WORKER' || r.CATEGORY === '2' || r.CATEGORY === '3');
      const lines = nmRows.map(r => {
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        const cat = r.CATEGORY === 'SPECIAL' ? '3' : '2';
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        const ded = Math.max(0, parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2).padStart(10, ' ').slice(-10);
        return `${empCode}${cat}${csNo}${ded}`;
      });
      res.setHeader('Content-Type', 'text/plain');
      res.setHeader('Content-Disposition', `attachment; filename="NM_${period.month_year.replace('-', '')}.DAT"`);
      return res.send(lines.join('\r\n'));
    } else {
      // CSV format: [EMPCODE, CSNO, NAME, CATEGORY, STORE_DEDUCTION]
      const headers = ['EMPCODE', 'CSNO', 'NAME', 'CATEGORY', 'STORE_DEDUCTION', 'BILLS', 'DOMESTIC', 'FESTIVAL', 'THRIFT'];
      const csvLines = [headers.join(',')];

      for (const r of rows) {
        const line = [
          `"${r.EMPCODE}"`,
          `"${r.CSNO}"`,
          `"${r.NAME.replace(/"/g, '""')}"`,
          `"${r.CATEGORY}"`,
          (parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2),
          (parseFloat(r.BILLS) || 0).toFixed(2),
          (parseFloat(r.DOMESTIC) || 0).toFixed(2),
          (parseFloat(r.FESTIVAL) || 0).toFixed(2),
          (parseFloat(r.THRIFT) || 0).toFixed(2),
        ];
        csvLines.push(line.join(','));
      }

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="CFECC_Store_Recovery_Schedule_${period.month_year}.csv"`);
      return res.send(csvLines.join('\r\n'));
    }
  } catch (err) {
    next(err);
  }
});

// 4c. Historical Payroll Recovery Ledger Archive (STRDED.DBF)
payrollRouter.get('/historical-archive', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { monthCode, search = '', page = '1', limit = '50' } = req.query;
    const pageNum = parseInt(page as string, 10) || 1;
    const limitNum = parseInt(limit as string, 10) || 50;

    const data = await getHistoricalRecoveryArchive(monthCode as string, search as string, pageNum, limitNum);
    return res.json(data);
  } catch (err) {
    next(err);
  }
});

// 2. Create Payroll Period
payrollRouter.post('/periods', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const { periodCode, monthYear, startDate, endDate, payoutDate } = req.body;

    const existing = await executeRawSql(`SELECT id FROM payroll_periods WHERE period_code = '${periodCode}'`);
    if (existing.rows && existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `Payroll period '${periodCode}' already exists.` });
    }

    const insertResult = await executeRawSql(`
      INSERT INTO payroll_periods (
        period_code, month_year, start_date, end_date, payout_date, status
      ) VALUES (
        '${periodCode}', '${monthYear}', '${startDate}', '${endDate}', '${payoutDate}', 'DRAFT'
      ) RETURNING id;
    `);

    return res.status(201).json({
      success: true,
      message: 'Payroll period created successfully',
      periodId: insertResult.rows[0].id,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Process Payroll & Calculate Store Recovery from Billing Statements
payrollRouter.post('/calculate', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const { payrollPeriodId, billingPeriodId } = req.body;

    const periodRes = await executeRawSql(`SELECT * FROM payroll_periods WHERE id = ${payrollPeriodId}`);
    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payroll period not found' });
    }

    const period = periodRes.rows[0];
    if (period.status === 'DISBURSED') {
      return res.status(400).json({ success: false, message: 'Cannot recalculate a disbursed payroll period.' });
    }

    // Fetch active employees with cooperative society balances
    const employees = await executeRawSql(`
      SELECT 
        e.id, e.employee_code, e.first_name, e.last_name, e.cs_no, e.category, e.mobile,
        e.current_outstanding, e.current_month_bills, e.domestic_balance, e.old_domestic_balance,
        e.festival_advance_balance, e.misc_deductions, e.unrecovered_dues, e.additional_shares,
        e.thrift_deposit, e.coupon_amount, e.direct_receipt_payments,
        COALESCE(es.basic_salary, 0.00) as basic_salary,
        COALESCE(es.da, 0.00) as da,
        COALESCE(es.hra, 0.00) as hra,
        COALESCE(es.other_allowances, 0.00) as other_allowances,
        COALESCE(es.statutory_deductions, 0.00) as statutory_deductions
      FROM employees e
      LEFT JOIN LATERAL (
        SELECT * FROM employee_salaries 
        WHERE employee_id = e.id 
        ORDER BY effective_date DESC LIMIT 1
      ) es ON true
      WHERE e.employment_status = 'ACTIVE'
      ORDER BY e.employee_code ASC;
    `);

    let totalGross = 0;
    let totalStoreRecovery = 0;
    let totalNet = 0;

    const values: string[] = [];

    for (const emp of employees.rows) {
      const basic = parseFloat(emp.basic_salary || '0');
      const da = parseFloat(emp.da || '0');
      const hra = parseFloat(emp.hra || '0');
      const allowances = parseFloat(emp.other_allowances || '0');
      const statutory = parseFloat(emp.statutory_deductions || '0');
      const gross = basic + da + hra + allowances;

      // 10 Cooperative Store Deduction Heads
      const billAmt = parseFloat(emp.current_month_bills || emp.current_outstanding || '0');
      const domestic = parseFloat(emp.domestic_balance || '0');
      const oldDome = parseFloat(emp.old_domestic_balance || '0');
      const fest = parseFloat(emp.festival_advance_balance || '0');
      const misc = parseFloat(emp.misc_deductions || '0');
      const unrec = parseFloat(emp.unrecovered_dues || '0');
      const addShare = parseFloat(emp.additional_shares || '0');
      const thrift = parseFloat(emp.thrift_deposit || '0');
      const coupon = parseFloat(emp.coupon_amount || '0');
      const recPay = parseFloat(emp.direct_receipt_payments || '0');

      // Exact FoxPro formula (signed): Bills + Domestic + OldDome + Fest + Misc + Unrec + AddShares + Thrift - Coupon - DirectPay
      // Negative values (e.g. Coupons > Total Ded) are preserved on the Statement; SUP.DAT / NM.DAT clamp < 0 to 0.
      const storeDeduction = billAmt + domestic + oldDome + fest + misc + unrec + addShare + thrift - coupon - recPay;

      const totalDeductions = statutory + Math.max(0, storeDeduction);
      const net = Math.max(0, gross - totalDeductions);

      values.push(`(
        ${payrollPeriodId}, ${emp.id},
        ${emp.cs_no ? `'${emp.cs_no.replace(/'/g, "''")}'` : 'NULL'},
        '${(emp.category || 'WORKER').replace(/'/g, "''")}',
        ${billAmt.toFixed(2)}, ${domestic.toFixed(2)}, ${oldDome.toFixed(2)}, ${fest.toFixed(2)},
        ${misc.toFixed(2)}, ${unrec.toFixed(2)}, ${addShare.toFixed(2)}, ${thrift.toFixed(2)},
        ${coupon.toFixed(2)}, ${recPay.toFixed(2)}, ${storeDeduction.toFixed(2)},
        ${storeDeduction.toFixed(2)}, ${basic.toFixed(2)}, ${da.toFixed(2)}, ${hra.toFixed(2)}, ${allowances.toFixed(2)},
        ${gross.toFixed(2)}, ${statutory.toFixed(2)}, 0.00,
        ${totalDeductions.toFixed(2)}, ${net.toFixed(2)}, 'PENDING', NOW()
      )`);

      totalGross += gross;
      totalStoreRecovery += storeDeduction;
      totalNet += net;
    }

    if (values.length > 0) {
      await executeRawSql(`
        INSERT INTO payroll_entries (
          payroll_period_id, employee_id, cs_no, category,
          current_month_bills, domestic_installment, old_domestic, festival_advance,
          misc_deductions, unrecovered_dues, additional_shares, thrift_deposit,
          coupon_amount, direct_receipt_payments, total_store_deduction,
          store_recovery_amount, basic_salary, da, hra, other_allowances,
          gross_salary, statutory_deductions, other_deductions,
          total_deductions, net_salary, payment_status, created_at
        ) VALUES ${values.join(',\n')}
        ON CONFLICT (payroll_period_id, employee_id) DO UPDATE SET
          cs_no = EXCLUDED.cs_no,
          category = EXCLUDED.category,
          current_month_bills = EXCLUDED.current_month_bills,
          domestic_installment = EXCLUDED.domestic_installment,
          old_domestic = EXCLUDED.old_domestic,
          festival_advance = EXCLUDED.festival_advance,
          misc_deductions = EXCLUDED.misc_deductions,
          unrecovered_dues = EXCLUDED.unrecovered_dues,
          additional_shares = EXCLUDED.additional_shares,
          thrift_deposit = EXCLUDED.thrift_deposit,
          coupon_amount = EXCLUDED.coupon_amount,
          direct_receipt_payments = EXCLUDED.direct_receipt_payments,
          total_store_deduction = EXCLUDED.total_store_deduction,
          store_recovery_amount = EXCLUDED.store_recovery_amount,
          basic_salary = EXCLUDED.basic_salary,
          da = EXCLUDED.da,
          hra = EXCLUDED.hra,
          other_allowances = EXCLUDED.other_allowances,
          gross_salary = EXCLUDED.gross_salary,
          statutory_deductions = EXCLUDED.statutory_deductions,
          other_deductions = EXCLUDED.other_deductions,
          total_deductions = EXCLUDED.total_deductions,
          net_salary = EXCLUDED.net_salary,
          payment_status = 'PENDING';
      `);
    }

    // Update payroll period
    await executeRawSql(`
      UPDATE payroll_periods SET
        status = 'CALCULATED',
        total_gross_salary = ${totalGross.toFixed(2)},
        total_store_recovery = ${totalStoreRecovery.toFixed(2)},
        total_net_salary = ${totalNet.toFixed(2)}
      WHERE id = ${payrollPeriodId};
    `);

    return res.json({
      success: true,
      message: `Payroll computed for ${employees.rows.length} employees. Total Store Recovery: ₹${totalStoreRecovery.toFixed(2)}`,
      totalGross,
      totalStoreRecovery,
      totalNet,
    });
  } catch (err) {
    next(err);
  }
});

// 4. List Payroll Entries for a Period
payrollRouter.get('/entries', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { periodId } = req.query;
    if (!periodId) {
      return res.status(400).json({ success: false, message: 'periodId is required' });
    }

    const result = await executeRawSql(`
      SELECT pe.*,
        e.employee_code, e.first_name, e.last_name, e.mobile, e.email,
        d.name as department_name, des.title as designation_title,
        bd.bank_name, bd.account_number, bd.ifsc_code
      FROM payroll_entries pe
      JOIN employees e ON pe.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      LEFT JOIN LATERAL (
        SELECT bank_name, account_number, ifsc_code 
        FROM employee_bank_details 
        WHERE employee_id = e.id 
        LIMIT 1
      ) bd ON true
      WHERE pe.payroll_period_id = ${parseInt(periodId as string, 10)}
      ORDER BY e.employee_code ASC;
    `);

    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

// 4b. Export Store Recovery Advice Schedule (CSV / Excel / FoxPro DBF)
payrollRouter.get('/export-recovery-schedule', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { periodId, format = 'csv' } = req.query;
    if (!periodId) {
      return res.status(400).json({ success: false, message: 'periodId is required' });
    }

    const periodRes = await executeRawSql(`SELECT * FROM payroll_periods WHERE id = ${parseInt(periodId as string, 10)}`);
    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payroll period not found' });
    }
    const period = periodRes.rows[0];

    const entriesRes = await executeRawSql(`
      SELECT 
        e.employee_code as "EMPCODE",
        COALESCE(pe.cs_no, e.cs_no, '') as "CSNO",
        CONCAT(e.first_name, ' ', e.last_name) as "NAME",
        COALESCE(pe.category, e.category, 'WORKER') as "CATEGORY",
        pe.total_store_deduction as "STORE_DEDUCTION",
        pe.current_month_bills as "BILLS",
        pe.domestic_installment as "DOMESTIC",
        pe.old_domestic as "OLD_DOME",
        pe.festival_advance as "FESTIVAL",
        pe.misc_deductions as "MISC",
        pe.unrecovered_dues as "UNREC",
        pe.additional_shares as "ADD_SHARES",
        pe.thrift_deposit as "THRIFT",
        pe.coupon_amount as "COUPONS",
        pe.direct_receipt_payments as "DIRECT_PAY"
      FROM payroll_entries pe
      JOIN employees e ON pe.employee_id = e.id
      WHERE pe.payroll_period_id = ${parseInt(periodId as string, 10)}
      ORDER BY e.employee_code ASC;
    `);

    const rows = entriesRes.rows;

    if (format === 'dbf') {
      // Build authentic FoxPro 2.x PAYROLL.DBF (24 bytes per record)
      // Header: 32 bytes + 4 * 32 bytes + 1 byte (0x0D) = 161 bytes
      const headerLen = 161;
      const recordLen = 24;
      const numRecs = rows.length;
      const totalLen = headerLen + numRecs * recordLen + 1; // + 0x1A EOF
      const buf = Buffer.alloc(totalLen, 0);

      const now = new Date();
      buf[0] = 0x03; // FoxBASE+/dBASE III PLUS, no memo
      buf[1] = now.getFullYear() - 2000;
      buf[2] = now.getMonth() + 1;
      buf[3] = now.getDate();
      buf.writeUInt32LE(numRecs, 4);
      buf.writeUInt16LE(headerLen, 8);
      buf.writeUInt16LE(recordLen, 10);

      // Field 1: EMPCODE (C 8)
      let fOff = 32;
      buf.write('EMPCODE\0\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'C'.charCodeAt(0);
      buf[fOff + 16] = 8;

      // Field 2: CATEGORY (C 1)
      fOff += 32;
      buf.write('CATEGORY\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'C'.charCodeAt(0);
      buf[fOff + 16] = 1;

      // Field 3: CSNO (N 4, 0)
      fOff += 32;
      buf.write('CSNO\0\0\0\0\0\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'N'.charCodeAt(0);
      buf[fOff + 16] = 4;
      buf[fOff + 17] = 0;

      // Field 4: DEDUCTION (N 10, 2)
      fOff += 32;
      buf.write('DEDUCTION\0\0', fOff, 'ascii');
      buf[fOff + 11] = 'N'.charCodeAt(0);
      buf[fOff + 16] = 10;
      buf[fOff + 17] = 2;

      // Header terminator
      buf[160] = 0x0D;

      // Write records
      let rOff = headerLen;
      for (const r of rows) {
        buf[rOff] = 0x20; // active record

        // EMPCODE (8 chars left-aligned or padded)
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        buf.write(empCode, rOff + 1, 8, 'ascii');

        // CATEGORY (1 char: '1' for STAFF, '2' for WORKER)
        const cat = r.CATEGORY === 'STAFF' ? '1' : (r.CATEGORY === 'SPECIAL' ? '0' : '2');
        buf.write(cat, rOff + 9, 1, 'ascii');

        // CSNO (4 chars numeric right-aligned)
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        buf.write(csNo, rOff + 10, 4, 'ascii');

        // DEDUCTION (10 chars numeric 2 decimals right-aligned)
        const dedVal = (parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2);
        const ded = dedVal.padStart(10, ' ').slice(-10);
        buf.write(ded, rOff + 14, 10, 'ascii');

        rOff += recordLen;
      }
      buf[rOff] = 0x1A; // EOF

      res.setHeader('Content-Type', 'application/x-dbf');
      res.setHeader('Content-Disposition', `attachment; filename="PAYROLL_${period.month_year}.DBF"`);
      return res.send(buf);
    } else if (format === 'excel' || format === 'xlsx') {
      const exportData = rows.map(r => ({
        'EMPLOYEE CODE': r.EMPCODE,
        'CS NO': r.CSNO,
        'MEMBER NAME': r.NAME,
        'CATEGORY': r.CATEGORY,
        'STORE DEDUCTION (RS)': parseFloat(r.STORE_DEDUCTION),
        'CURRENT BILLS': parseFloat(r.BILLS),
        'DOMESTIC LOAN': parseFloat(r.DOMESTIC),
        'OLD DOMESTIC': parseFloat(r.OLD_DOME),
        'FESTIVAL ADVANCE': parseFloat(r.FESTIVAL),
        'MISC DEDUCTION': parseFloat(r.MISC),
        'UNREC DUES': parseFloat(r.UNREC),
        'ADDL SHARES': parseFloat(r.ADD_SHARES),
        'THRIFT DEPOSIT': parseFloat(r.THRIFT),
        'COUPONS': parseFloat(r.COUPONS),
        'DIRECT PAYMENTS': parseFloat(r.DIRECT_PAY),
      }));

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(exportData);
      XLSX.utils.book_append_sheet(wb, ws, 'Store Recovery Advice');
      const excelBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="CFECC_Store_Recovery_Advice_${period.month_year}.xlsx"`);
      return res.send(excelBuf);
    } else if (format === 'sup' || format === 'supdata') {
      // CIL Management Corporate Payroll SDF File (SUP<MMYY>.DAT)
      const supRows = rows.filter(r => r.CATEGORY === 'STAFF' || r.CATEGORY === '1');
      const lines = supRows.map(r => {
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        const cat = '1';
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        const ded = Math.max(0, parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2).padStart(10, ' ').slice(-10);
        return `${empCode}${cat}${csNo}${ded}`;
      });
      res.setHeader('Content-Type', 'text/plain');
      res.setHeader('Content-Disposition', `attachment; filename="SUP_${period.month_year.replace('-', '')}.DAT"`);
      return res.send(lines.join('\r\n'));
    } else if (format === 'nm' || format === 'nmdata') {
      // CIL Non-Management / Worker Corporate Payroll SDF File (NM<MMYY>.DAT) — strictly FoxPro Category '2'/'3'
      const nmRows = rows.filter(r => r.CATEGORY === 'WORKER' || r.CATEGORY === '2' || r.CATEGORY === '3');
      const lines = nmRows.map(r => {
        const empCode = String(r.EMPCODE || '').padEnd(8, ' ').slice(0, 8);
        const cat = r.CATEGORY === 'SPECIAL' ? '3' : '2';
        const csNo = String(parseInt(r.CSNO || '0', 10) || 0).padStart(4, ' ').slice(-4);
        const ded = Math.max(0, parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2).padStart(10, ' ').slice(-10);
        return `${empCode}${cat}${csNo}${ded}`;
      });
      res.setHeader('Content-Type', 'text/plain');
      res.setHeader('Content-Disposition', `attachment; filename="NM_${period.month_year.replace('-', '')}.DAT"`);
      return res.send(lines.join('\r\n'));
    } else {
      // CSV format: [EMPCODE, CSNO, NAME, CATEGORY, STORE_DEDUCTION]
      const headers = ['EMPCODE', 'CSNO', 'NAME', 'CATEGORY', 'STORE_DEDUCTION', 'BILLS', 'DOMESTIC', 'FESTIVAL', 'THRIFT'];
      const csvLines = [headers.join(',')];

      for (const r of rows) {
        const line = [
          `"${r.EMPCODE}"`,
          `"${r.CSNO}"`,
          `"${r.NAME.replace(/"/g, '""')}"`,
          `"${r.CATEGORY}"`,
          (parseFloat(r.STORE_DEDUCTION) || 0).toFixed(2),
          (parseFloat(r.BILLS) || 0).toFixed(2),
          (parseFloat(r.DOMESTIC) || 0).toFixed(2),
          (parseFloat(r.FESTIVAL) || 0).toFixed(2),
          (parseFloat(r.THRIFT) || 0).toFixed(2),
        ];
        csvLines.push(line.join(','));
      }

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="CFECC_Store_Recovery_Schedule_${period.month_year}.csv"`);
      return res.send(csvLines.join('\r\n'));
    }
  } catch (err) {
    next(err);
  }
});

// 4c. Historical Payroll Recovery Ledger Archive (STRDED.DBF)
payrollRouter.get('/historical-archive', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { monthCode, search = '', page = '1', limit = '50' } = req.query;
    const pageNum = parseInt(page as string, 10) || 1;
    const limitNum = parseInt(limit as string, 10) || 50;

    const data = await getHistoricalRecoveryArchive(monthCode as string, search as string, pageNum, limitNum);
    return res.json(data);
  } catch (err) {
    next(err);
  }
});

// 5. Disburse Payroll & Execute Store Recovery Settlements
payrollRouter.post('/disburse', authenticateToken, requireRole('SUPER_ADMIN'), async (req: Request, res: Response, next) => {
  try {
    const { payrollPeriodId, billingPeriodId } = req.body;
    if (!payrollPeriodId) {
      return res.status(400).json({ success: false, message: 'payrollPeriodId is required' });
    }

    const periodRes = await executeRawSql(`SELECT * FROM payroll_periods WHERE id = ${payrollPeriodId}`);
    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payroll period not found' });
    }

    const period = periodRes.rows[0];
    if (period.status === 'DISBURSED') {
      return res.status(400).json({ success: false, message: 'This payroll period is already disbursed.' });
    }

    const entriesRes = await executeRawSql(`
      SELECT pe.*, e.employee_code, e.current_outstanding, e.available_credit, e.credit_limit
      FROM payroll_entries pe
      JOIN employees e ON pe.employee_id = e.id
      WHERE pe.payroll_period_id = ${payrollPeriodId};
    `);

    const recoveringEntries = entriesRes.rows.filter(
      (entry: any) => parseFloat(entry.store_recovery_amount) > 0
    );

    let recoveryCount = recoveringEntries.length;
    let totalRecovered = 0;

    if (recoveringEntries.length > 0) {
      // Get base sequence number once
      const maxRecRes = await executeRawSql(`SELECT COALESCE(MAX(id), 0) as max_id FROM recovery_records`);
      let nextRecId = parseInt(maxRecRes.rows[0]?.max_id || '0', 10);

      const recoveryValues: string[] = [];
      const ledgerValues: string[] = [];
      const empUpdateWhens: string[] = [];
      const empCreditWhens: string[] = [];
      const empIds: number[] = [];

      for (const entry of recoveringEntries) {
        const recoveryAmt = parseFloat(entry.store_recovery_amount);
        totalRecovered += recoveryAmt;
        nextRecId++;
        const recNum = `REC-2026-${String(nextRecId).padStart(4, '0')}`;

        recoveryValues.push(`(
          '${recNum}', ${entry.employee_id}, ${billingPeriodId || 'NULL'}, 'PAYROLL_DEDUCTION',
          ${recoveryAmt.toFixed(2)}, ${payrollPeriodId}, 'COMPLETED', NOW(),
          'Recovered via salary deduction for period ${period.period_code.replace(/'/g, "''")}'
        )`);

        const newOutstanding = Math.max(0, parseFloat(entry.current_outstanding) - recoveryAmt);
        const newCredit = Math.min(parseFloat(entry.credit_limit), parseFloat(entry.available_credit) + recoveryAmt);

        ledgerValues.push(`(
          ${entry.employee_id}, NOW(), 'PAYROLL_RECOVERY', 'PAYROLL_ENTRY', '${period.period_code.replace(/'/g, "''")}',
          0.00, ${recoveryAmt.toFixed(2)}, ${newOutstanding.toFixed(2)},
          'Monthly store purchase recovery deduction from salary', ${req.user?.id || 'NULL'}
        )`);

        empUpdateWhens.push(`WHEN id = ${entry.employee_id} THEN ${newOutstanding.toFixed(2)}`);
        empCreditWhens.push(`WHEN id = ${entry.employee_id} THEN ${newCredit.toFixed(2)}`);
        empIds.push(entry.employee_id);
      }

      // 1. Bulk insert recovery_records
      await executeRawSql(`
        INSERT INTO recovery_records (
          recovery_number, employee_id, billing_period_id, recovery_source,
          amount_deducted, payroll_period_id, status, recovered_at, remarks
        ) VALUES ${recoveryValues.join(',\n')};
      `);

      // 2. Bulk insert employee_ledger
      await executeRawSql(`
        INSERT INTO employee_ledger (
          employee_id, transaction_date, transaction_type, reference_type, reference_id,
          debit_amount, credit_amount, running_balance, remarks, created_by
        ) VALUES ${ledgerValues.join(',\n')};
      `);

      // 3. Bulk update employees
      await executeRawSql(`
        UPDATE employees SET
          current_outstanding = CASE ${empUpdateWhens.join(' ')} END,
          available_credit = CASE ${empCreditWhens.join(' ')} END,
          updated_at = NOW()
        WHERE id IN (${empIds.join(', ')});
      `);

      // 4. Bulk update employee invoices if billingPeriodId provided
      if (billingPeriodId) {
        await executeRawSql(`
          UPDATE employee_invoices ei
          SET
            status = 'RECOVERED',
            recoveries_deducted = pe.store_recovery_amount,
            closing_outstanding = GREATEST(0.00, ei.closing_outstanding - pe.store_recovery_amount),
            updated_at = NOW()
          FROM payroll_entries pe
          WHERE pe.payroll_period_id = ${payrollPeriodId}
            AND pe.employee_id = ei.employee_id
            AND ei.billing_period_id = ${billingPeriodId}
            AND pe.store_recovery_amount > 0;
        `);
      }
    }

    // Mark all payroll entries for this period as PAID
    await executeRawSql(`
      UPDATE payroll_entries SET payment_status = 'PAID' WHERE payroll_period_id = ${payrollPeriodId};
    `);

    // Mark payroll period as DISBURSED
    await executeRawSql(`
      UPDATE payroll_periods SET
        status = 'DISBURSED',
        processed_at = NOW(),
        approved_by = ${req.user?.id || 'NULL'}
      WHERE id = ${payrollPeriodId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'DISBURSE_PAYROLL',
      entity: 'PAYROLL',
      entityId: payrollPeriodId,
      newValues: { recoveryCount, totalRecovered, periodCode: period.period_code },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Payroll disbursed! ${recoveryCount} store recovery deductions executed totaling ₹${totalRecovered.toFixed(2)}. Employee credit lines replenished.`,
      recoveryCount,
      totalRecovered,
    });
  } catch (err) {
    next(err);
  }
});

// 6. List Recovery Records Register
payrollRouter.get('/recovery-records', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { employeeId, search = '' } = req.query;
    let whereClauses = ['1=1'];

    if (employeeId && employeeId !== 'ALL') {
      whereClauses.push(`rr.employee_id = ${parseInt(employeeId as string, 10)}`);
    }

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(rr.recovery_number) LIKE '%${q}%' OR 
        LOWER(e.first_name) LIKE '%${q}%' OR 
        LOWER(e.last_name) LIKE '%${q}%' OR 
        LOWER(e.employee_code) LIKE '%${q}%' OR
        LOWER(COALESCE(pp.period_code, '')) LIKE '%${q}%'
      )`);
    }

    const whereSql = whereClauses.join(' AND ');

    const records = await executeRawSql(`
      SELECT 
        rr.*,
        e.employee_code, e.first_name, e.last_name,
        d.name as department_name,
        pp.period_code as payroll_period_code,
        bp.period_name as billing_period_name
      FROM recovery_records rr
      JOIN employees e ON rr.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN payroll_periods pp ON rr.payroll_period_id = pp.id
      LEFT JOIN billing_periods bp ON rr.billing_period_id = bp.id
      WHERE ${whereSql}
      ORDER BY rr.recovered_at DESC, rr.id DESC;
    `);

    // Financial Metrics Summary
    const summaryRes = await executeRawSql(`
      SELECT 
        COUNT(*) as total_recoveries_count,
        COALESCE(SUM(amount_deducted), 0.00) as total_recovered_amount
      FROM recovery_records rr
      WHERE rr.status = 'COMPLETED';
    `);

    return res.json({
      success: true,
      data: records.rows,
      summary: summaryRes.rows[0] || { total_recoveries_count: 0, total_recovered_amount: '0.00' },
    });
  } catch (err) {
    next(err);
  }
});

// 7. FoxPro Category-Split Payroll Export (SUPDATA for M Staff / NMDATA for NM Staff)
payrollRouter.get('/export-category-split', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { periodId, category = 'M_STAFF', format = 'csv' } = req.query;
    const isMStaff = category === 'M_STAFF' || category === 'STAFF' || category === '1';
    const catFilter = isMStaff ? `e.category = 'STAFF'` : `e.category = 'WORKER'`;

    let rows: any[] = [];
    if (periodId) {
      const result = await executeRawSql(`
        SELECT
          e.employee_code,
          e.cs_no,
          CASE WHEN e.category = 'STAFF' THEN '1' ELSE '2' END as foxpro_cat,
          TRIM(CONCAT(e.first_name, ' ', COALESCE(NULLIF(e.last_name, '.'), ''))) as full_name,
          GREATEST(0, COALESCE(pe.total_store_deduction, 0)) as deduction
        FROM payroll_entries pe
        JOIN employees e ON pe.employee_id = e.id
        WHERE pe.payroll_period_id = ${parseInt(String(periodId), 10)}
          AND ${catFilter}
        ORDER BY e.employee_code ASC;
      `);
      rows = result.rows || [];
    } else {
      // Live calculation from active employees
      const result = await executeRawSql(`
        SELECT
          e.employee_code,
          e.cs_no,
          CASE WHEN e.category = 'STAFF' THEN '1' ELSE '2' END as foxpro_cat,
          TRIM(CONCAT(e.first_name, ' ', COALESCE(NULLIF(e.last_name, '.'), ''))) as full_name,
          GREATEST(0,
            COALESCE(e.current_outstanding, 0) +
            COALESCE(e.domestic_balance, 0) +
            COALESCE(e.old_domestic_balance, 0) +
            COALESCE(e.festival_advance_balance, 0) +
            COALESCE(e.misc_deductions, 0) +
            COALESCE(e.unrecovered_dues, 0) +
            COALESCE(e.additional_shares, 0) +
            COALESCE(e.thrift_deposit, 0) -
            COALESCE(e.coupon_amount, 0) -
            COALESCE(e.direct_receipt_payments, 0)
          ) as deduction
        FROM employees e
        WHERE e.employment_status = 'ACTIVE' AND ${catFilter}
        ORDER BY e.employee_code ASC;
      `);
      rows = result.rows || [];
    }

    const now = new Date();
    const mmyy = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getFullYear()).slice(-2)}`;
    const prefix = isMStaff ? 'SUP' : 'NM';

    if (format === 'sdf') {
      // FoxPro SDF Fixed-Width Format (EMPCODE(8) + CAT(1) + CSNO(4) + DEDUCTION(10.2))
      const lines = rows.map((r: any) => {
        const emp = String(r.employee_code || '').padEnd(8, ' ').slice(0, 8);
        const cat = String(r.foxpro_cat || '2').slice(0, 1);
        const cs = String(r.cs_no || '0').padStart(4, ' ').slice(0, 4);
        const ded = parseFloat(r.deduction || 0).toFixed(2).padStart(10, ' ');
        return `${emp}${cat}${cs}${ded}`;
      });
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${prefix}${mmyy}.DAT"`);
      return res.send(lines.join('\r\n'));
    }

    const csvHeader = 'EMPCODE,CATEGORY,CSNO,NAME,DEDUCTION';
    const csvRows = rows.map((r: any) =>
      `"${r.employee_code}","${isMStaff ? 'M Staff' : 'NM Staff'}","${r.cs_no || ''}","${(r.full_name || '').replace(/"/g, '""')}",${parseFloat(r.deduction || 0).toFixed(2)}`
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${prefix}DATA_${mmyy}.csv"`);
    return res.send([csvHeader, ...csvRows].join('\n'));
  } catch (err) {
    next(err);
  }
});

// 8. FoxPro Month-End Close Job (MONEND: Archive to STRDED & Reset Monthly Counters)
payrollRouter.post(
  '/month-end-close',
  authenticateToken,
  requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER'),
  async (req: Request, res: Response, next) => {
    try {
      const now = new Date();
      const defaultMonthCode = `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
      const monthCode = String(req.body?.monthCode || defaultMonthCode).replace(/[^0-9]/g, '').slice(0, 6);

      if (monthCode.length !== 6) {
        return res.status(400).json({ success: false, message: 'monthCode must be in MMYYYY format (e.g. 122026)' });
      }

      // 1. Archive all active employees' 10-head balances into historical_recovery_records
      const empRes = await executeRawSql(`
        SELECT
          employee_code, cs_no,
          TRIM(CONCAT(first_name, ' ', COALESCE(NULLIF(last_name, '.'), ''))) as full_name,
          category, grade,
          share_capital, cum_thrift, credit_limit,
          current_outstanding, domestic_balance, old_domestic_balance,
          festival_advance_balance, festival_month_year, misc_deductions,
          unrecovered_dues, additional_shares, thrift_deposit,
          coupon_amount, direct_receipt_payments
        FROM employees
        WHERE employment_status = 'ACTIVE';
      `);

      const emps = empRes.rows || [];
      let archivedCount = 0;

      // Remove existing archive for this monthCode if re-running cleanly
      await executeRawSql(`DELETE FROM historical_recovery_records WHERE month_code = $1;`, [monthCode]);

      for (const e of emps) {
        const billamt = parseFloat(e.current_outstanding || 0);
        const domestic = parseFloat(e.domestic_balance || 0);
        const olddome = parseFloat(e.old_domestic_balance || 0);
        const fest = parseFloat(e.festival_advance_balance || 0);
        const misc = parseFloat(e.misc_deductions || 0);
        const unrec = parseFloat(e.unrecovered_dues || 0);
        const addshare = parseFloat(e.additional_shares || 0);
        const thrift = parseFloat(e.thrift_deposit || 0);
        const coup = parseFloat(e.coupon_amount || 0);
        const recpay = parseFloat(e.direct_receipt_payments || 0);
        const totalDed = billamt + domestic + olddome + fest + misc + unrec + addshare + thrift - coup - recpay;

        await executeRawSql(
          `INSERT INTO historical_recovery_records (
            month_code, employee_code, cs_no, employee_name, category, grade,
            share_capital, cum_thrift, credit_limit, bill_amt, domestic, old_domestic,
            festival, fest_mmyy, misc_ded, unrec, add_share, thrift,
            coupon_amt, rec_pay, total_deduction
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21);`,
          [
            monthCode, e.employee_code, e.cs_no || null, e.full_name, e.category || 'WORKER', e.grade || 'NM',
            parseFloat(e.share_capital || 0), parseFloat(e.cum_thrift || 0), parseFloat(e.credit_limit || 0),
            billamt, domestic, olddome, fest, e.festival_month_year || null,
            misc, unrec, addshare, thrift, coup, recpay, totalDed,
          ]
        );
        archivedCount++;
      }

      // 2. Reset monthly counters on employees (FoxPro: billamt=0, coupamt=0, unrec=0, recpay=0)
      await executeRawSql(`
        UPDATE employees
        SET
          current_month_bills = 0.00,
          current_outstanding = 0.00,
          coupon_amount = 0.00,
          unrecovered_dues = 0.00,
          direct_receipt_payments = 0.00,
          available_credit = credit_limit,
          updated_at = NOW()
        WHERE employment_status = 'ACTIVE';
      `);

      await logAudit({
        userId: req.user?.id,
        action: 'MONTH_END_CLOSE',
        entity: 'PAYROLL',
        entityId: monthCode,
        newValues: { monthCode, archivedCount },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: `Month-End Close (${monthCode}) completed: ${archivedCount} member records archived to Recovery History and monthly store balances reset.`,
        archivedCount,
        monthCode,
      });
    } catch (err) {
      next(err);
    }
  }
);
