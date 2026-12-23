import { Router, Request, Response } from 'express';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';

export const billingRouter = Router();

export function toDateStr(val: any): string {
  if (!val) return '';
  if (val instanceof Date) {
    const year = val.getFullYear();
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const day = String(val.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.substring(0, 10);
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return str;
}

export function getStandardBillingCycle(refDate = new Date()) {
  const d = new Date(refDate);
  const day = d.getDate();
  let cycleMonth = d.getMonth(); // 0-indexed
  let cycleYear = d.getFullYear();

  let prevMonth = cycleMonth - 1;
  let prevYear = cycleYear;
  let curMonth = cycleMonth;
  let curYear = cycleYear;

  if (day >= 21) {
    prevMonth = cycleMonth;
    prevYear = cycleYear;
    curMonth = cycleMonth + 1;
    if (curMonth > 11) {
      curMonth = 0;
      curYear++;
    }
  }

  const prevMonthDate = new Date(prevYear, prevMonth, 21);
  const startStr = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}-21`;

  const curMonthDate = new Date(curYear, curMonth, 20);
  const endStr = `${curMonthDate.getFullYear()}-${String(curMonthDate.getMonth() + 1).padStart(2, '0')}-20`;

  const billingDateStr = `${curYear}-${String(curMonth + 1).padStart(2, '0')}-21`;

  const monthName = curMonthDate.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  const periodCode = `BILL-${curYear}-${String(curMonth + 1).padStart(2, '0')}`;
  const periodName = `${monthName} Store Billing (21 ${prevMonthDate.toLocaleString('en-IN', { month: 'short' })} - 20 ${curMonthDate.toLocaleString('en-IN', { month: 'short' })})`;

  return {
    periodCode,
    periodName,
    startDate: startStr,
    endDate: endStr,
    billingDate: billingDateStr,
  };
}

// 0. Get Default Standard Cycle (21st to 20th)
billingRouter.get('/default-cycle', authenticateToken, (req: Request, res: Response) => {
  return res.json({
    success: true,
    cycle: getStandardBillingCycle(),
  });
});

// 1. List Billing Periods
billingRouter.get('/periods', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT 
        bp.id, bp.period_code, bp.period_name,
        TO_CHAR(bp.start_date, 'YYYY-MM-DD') as start_date,
        TO_CHAR(bp.end_date, 'YYYY-MM-DD') as end_date,
        TO_CHAR(bp.billing_date, 'YYYY-MM-DD') as billing_date,
        bp.status, bp.created_at, bp.finalized_at, bp.finalized_by,
        usr.full_name as finalized_by_name,
        COALESCE(
          (SELECT SUM(closing_outstanding) FROM employee_invoices ei WHERE ei.billing_period_id = bp.id),
          bp.total_billed_amount
        ) as total_billed_amount,
        COALESCE(
          (SELECT COUNT(*) FROM employee_invoices ei WHERE ei.billing_period_id = bp.id),
          bp.total_employees_billed
        ) as total_employees_billed
      FROM billing_periods bp
      LEFT JOIN users usr ON bp.finalized_by = usr.id
      ORDER BY bp.start_date DESC;
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

// 2. Create New Billing Period
billingRouter.post('/periods', authenticateToken, requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const { periodCode, periodName, startDate, endDate, billingDate } = req.body;

    const defCycle = getStandardBillingCycle();
    const finalCode = (periodCode || defCycle.periodCode).trim();
    const finalName = (periodName || defCycle.periodName).trim();
    const finalStart = startDate || defCycle.startDate;
    const finalEnd = endDate || defCycle.endDate;
    const finalBilling = billingDate || defCycle.billingDate;

    const existing = await executeRawSql(`SELECT id FROM billing_periods WHERE period_code = '${finalCode}'`);
    if (existing.rows && existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `Billing period code '${finalCode}' already exists.` });
    }

    const insertResult = await executeRawSql(`
      INSERT INTO billing_periods (
        period_code, period_name, start_date, end_date, billing_date, status
      ) VALUES (
        '${finalCode}', '${finalName.replace(/'/g, "''")}', '${finalStart}', '${finalEnd}', '${finalBilling}', 'OPEN'
      ) RETURNING id;
    `);

    return res.status(201).json({
      success: true,
      message: 'Billing period created successfully',
      periodId: insertResult.rows[0].id,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Run Monthly Billing Engine for a Period
billingRouter.post('/generate', authenticateToken, requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const { periodId } = req.body;

    const periodRes = await executeRawSql(`
      SELECT 
        id, period_code, period_name,
        TO_CHAR(start_date, 'YYYY-MM-DD') as start_date,
        TO_CHAR(end_date, 'YYYY-MM-DD') as end_date,
        TO_CHAR(billing_date, 'YYYY-MM-DD') as billing_date,
        status, total_employees_billed, total_billed_amount, total_recovered_amount
      FROM billing_periods 
      WHERE id = ${periodId}
    `);
    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Billing period not found' });
    }

    const period = periodRes.rows[0];
    const startDateStr = toDateStr(period.start_date);
    const endDateStr = toDateStr(period.end_date);

    if (period.status === 'FINALIZED' || period.status === 'CLOSED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot regenerate statements for a finalized or closed billing period.',
      });
    }

    // 1. Fetch all employees with FoxPro 10-head cooperative society balances
    const activeEmployees = await executeRawSql(`
      SELECT
        e.id, e.employee_code, e.first_name, e.last_name, e.mobile,
        e.current_outstanding, e.current_month_bills,
        e.domestic_balance, e.old_domestic_balance, e.festival_advance_balance,
        e.misc_deductions, e.unrecovered_dues, e.additional_shares,
        e.thrift_deposit, e.coupon_amount, e.direct_receipt_payments
      FROM employees e
      WHERE e.credit_enabled = TRUE
      ORDER BY e.id ASC;
    `);

    let totalBilled = 0;
    let employeeCount = 0;

    for (const emp of activeEmployees.rows) {
      // 2. Calculate non-cancelled credit purchases in this period
      const salesRes = await executeRawSql(`
        SELECT COALESCE(SUM(total_amount), 0) as period_purchases
        FROM sales
        WHERE employee_id = ${emp.id}
          AND payment_mode = 'EMPLOYEE_CREDIT'
          AND payment_status != 'CANCELLED'
          AND created_at >= '${startDateStr} 00:00:00'
          AND created_at <= '${endDateStr} 23:59:59';
      `);
      const periodSales = parseFloat(salesRes.rows[0]?.period_purchases || '0');
      const liveBills = parseFloat(emp.current_month_bills || emp.current_outstanding || '0');
      const currentPurchases = Math.max(periodSales, liveBills);

      // 3. Direct payments in this period + FoxPro recpay
      const paymentsRes = await executeRawSql(`
        SELECT COALESCE(SUM(amount), 0) as period_payments
        FROM payments
        WHERE employee_id = ${emp.id}
          AND payment_date >= '${startDateStr} 00:00:00'
          AND payment_date <= '${endDateStr} 23:59:59';
      `);
      const periodPayments = parseFloat(paymentsRes.rows[0]?.period_payments || '0');
      const directRecPay = parseFloat(emp.direct_receipt_payments || '0');
      const paymentsReceived = Math.max(periodPayments, directRecPay);

      // 4. Recoveries deducted in this period
      const recoveryRes = await executeRawSql(`
        SELECT COALESCE(SUM(amount_deducted), 0) as period_recoveries
        FROM recovery_records
        WHERE employee_id = ${emp.id}
          AND status = 'COMPLETED'
          AND recovered_at >= '${startDateStr} 00:00:00'
          AND recovered_at <= '${endDateStr} 23:59:59';
      `);
      const recoveriesDeducted = parseFloat(recoveryRes.rows[0]?.period_recoveries || '0');

      // 5. FoxPro 10-Head Cooperative Society Calculation
      const domestic = parseFloat(emp.domestic_balance || '0');
      const oldDomestic = parseFloat(emp.old_domestic_balance || '0');
      const festival = parseFloat(emp.festival_advance_balance || '0');
      const miscDed = parseFloat(emp.misc_deductions || '0');
      const unrec = parseFloat(emp.unrecovered_dues || '0');
      const addShare = parseFloat(emp.additional_shares || '0');
      const thrift = parseFloat(emp.thrift_deposit || '0');
      const couponAmt = parseFloat(emp.coupon_amount || '0');

      const grossDeduction = currentPurchases + domestic + oldDomestic + festival + miscDed + unrec + addShare + thrift;
      // Exact FoxPro signed recovery (negative when coupons/bank paid exceed gross deductions)
      const netRecovery = grossDeduction - couponAmt - paymentsReceived;

      const closingOutstanding = parseFloat(emp.current_outstanding || '0');
      const openingBalance = Math.max(0, closingOutstanding - periodSales + periodPayments + recoveriesDeducted);

      // Generate statement if member has any bills, recovery heads, or balance
      if (grossDeduction > 0 || netRecovery > 0 || closingOutstanding > 0 || couponAmt > 0 || paymentsReceived > 0) {
        const stmtNumber = `STMT-${period.period_code}-${String(emp.id).padStart(4, '0')}`;

        const existingStmt = await executeRawSql(`
          SELECT id FROM employee_invoices 
          WHERE billing_period_id = ${periodId} AND employee_id = ${emp.id}
        `);

        if (existingStmt.rows && existingStmt.rows.length > 0) {
          await executeRawSql(`
            UPDATE employee_invoices SET
              opening_balance = ${openingBalance.toFixed(2)},
              current_purchases = ${currentPurchases.toFixed(2)},
              payments_received = ${paymentsReceived.toFixed(2)},
              recoveries_deducted = ${recoveriesDeducted.toFixed(2)},
              closing_outstanding = ${netRecovery.toFixed(2)},
              domestic_installment = ${domestic.toFixed(2)},
              old_domestic = ${oldDomestic.toFixed(2)},
              festival_advance = ${festival.toFixed(2)},
              misc_deductions = ${miscDed.toFixed(2)},
              unrecovered_dues = ${unrec.toFixed(2)},
              additional_shares = ${addShare.toFixed(2)},
              thrift_deposit = ${thrift.toFixed(2)},
              coupon_amount = ${couponAmt.toFixed(2)},
              direct_receipt_payments = ${paymentsReceived.toFixed(2)},
              gross_deduction = ${grossDeduction.toFixed(2)},
              net_recovery = ${netRecovery.toFixed(2)},
              updated_at = NOW()
            WHERE id = ${existingStmt.rows[0].id};
          `);
        } else {
          await executeRawSql(`
            INSERT INTO employee_invoices (
              invoice_number, billing_period_id, employee_id, opening_balance,
              current_purchases, adjustments, payments_received, recoveries_deducted,
              closing_outstanding, domestic_installment, old_domestic, festival_advance,
              misc_deductions, unrecovered_dues, additional_shares, thrift_deposit,
              coupon_amount, direct_receipt_payments, gross_deduction, net_recovery, status
            ) VALUES (
              '${stmtNumber}', ${periodId}, ${emp.id}, ${openingBalance.toFixed(2)},
              ${currentPurchases.toFixed(2)}, 0.00, ${paymentsReceived.toFixed(2)},
              ${recoveriesDeducted.toFixed(2)}, ${netRecovery.toFixed(2)},
              ${domestic.toFixed(2)}, ${oldDomestic.toFixed(2)}, ${festival.toFixed(2)},
              ${miscDed.toFixed(2)}, ${unrec.toFixed(2)}, ${addShare.toFixed(2)},
              ${thrift.toFixed(2)}, ${couponAmt.toFixed(2)}, ${paymentsReceived.toFixed(2)},
              ${grossDeduction.toFixed(2)}, ${netRecovery.toFixed(2)}, 'GENERATED'
            );
          `);
        }

        totalBilled += netRecovery;
        employeeCount++;
      }
    }

    // Update summary on period
    await executeRawSql(`
      UPDATE billing_periods SET
        total_employees_billed = ${employeeCount},
        total_billed_amount = ${totalBilled.toFixed(2)},
        status = 'DRAFT'
      WHERE id = ${periodId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'GENERATE_BILLING',
      entity: 'BILLING_PERIOD',
      entityId: periodId,
      newValues: { employeeCount, totalBilled },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Billing statements generated for ${employeeCount} employees. Total outstanding: ₹${totalBilled.toFixed(2)}`,
      totalEmployeesBilled: employeeCount,
      totalBilledAmount: totalBilled,
    });
  } catch (err) {
    next(err);
  }
});

// 4. List Statements for a Billing Period
billingRouter.get('/statements', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { periodId, search = '' } = req.query;

    let whereClauses = ['1=1'];
    if (periodId && periodId !== 'ALL') {
      whereClauses.push(`ei.billing_period_id = ${parseInt(periodId as string, 10)}`);
    }

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(ei.invoice_number) LIKE '%${q}%' OR 
        LOWER(e.employee_code) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.cs_no, '')) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.hr_no, '')) LIKE '%${q}%' OR 
        LOWER(e.first_name) LIKE '%${q}%' OR 
        LOWER(e.last_name) LIKE '%${q}%'
      )`);
    }

    const whereSql = whereClauses.join(' AND ');

    const result = await executeRawSql(`
      SELECT 
        ei.*,
        bp.period_name, bp.period_code,
        e.employee_code, e.cs_no, e.grade, e.category, e.hr_no,
        e.first_name, e.last_name, e.mobile,
        e.share_capital, e.cum_thrift, e.credit_limit,
        e.festival_month_year,
        d.name as department_name, des.title as designation_title
      FROM employee_invoices ei
      JOIN billing_periods bp ON ei.billing_period_id = bp.id
      JOIN employees e ON ei.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      WHERE ${whereSql}
      ORDER BY COALESCE(ei.net_recovery, ei.closing_outstanding) DESC, e.employee_code ASC;
    `);

    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

// 4b. Get Specific Statement Details (with line-item sales, payments & deductions breakdown)
billingRouter.get('/statements/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const rawId = req.params.id;
    const idStr = Array.isArray(rawId) ? rawId[0] : rawId;
    const stmtId = parseInt(idStr, 10);

    if (isNaN(stmtId)) {
      return res.status(400).json({ success: false, message: 'Invalid statement ID' });
    }

    const stmtRes = await executeRawSql(`
      SELECT 
        ei.*,
        bp.period_name, bp.period_code,
        TO_CHAR(bp.start_date, 'YYYY-MM-DD') as period_start_date,
        TO_CHAR(bp.end_date, 'YYYY-MM-DD') as period_end_date,
        TO_CHAR(bp.billing_date, 'YYYY-MM-DD') as billing_date,
        e.employee_code, e.cs_no, e.grade, e.category, e.hr_no,
        e.first_name, e.last_name, e.mobile, e.email, e.credit_limit,
        e.share_capital, e.cum_thrift, e.festival_month_year,
        e.current_outstanding as live_employee_outstanding,
        d.name as department_name, des.title as designation_title
      FROM employee_invoices ei
      JOIN billing_periods bp ON ei.billing_period_id = bp.id
      JOIN employees e ON ei.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      WHERE ei.id = ${stmtId};
    `);

    if (!stmtRes.rows || stmtRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Statement record not found' });
    }

    const stmt = stmtRes.rows[0];
    const stmtStartStr = toDateStr(stmt.period_start_date);
    const stmtEndStr = toDateStr(stmt.period_end_date);

    // Itemized credit sales during this period
    const salesRes = await executeRawSql(`
      SELECT s.id, s.invoice_number, s.created_at, s.subtotal, s.tax_amount, s.total_amount, s.payment_mode,
        (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as item_count
      FROM sales s
      WHERE s.employee_id = ${stmt.employee_id}
        AND s.payment_mode = 'EMPLOYEE_CREDIT'
        AND s.created_at >= '${stmtStartStr} 00:00:00'
        AND s.created_at <= '${stmtEndStr} 23:59:59'
      ORDER BY s.created_at DESC;
    `);

    // Direct payments during period
    const paymentsRes = await executeRawSql(`
      SELECT * FROM payments
      WHERE employee_id = ${stmt.employee_id}
        AND payment_date >= '${stmtStartStr} 00:00:00'
        AND payment_date <= '${stmtEndStr} 23:59:59'
      ORDER BY payment_date DESC;
    `);

    // Recoveries during period
    const recoveriesRes = await executeRawSql(`
      SELECT * FROM recovery_records
      WHERE employee_id = ${stmt.employee_id}
        AND recovered_at >= '${stmtStartStr} 00:00:00'
        AND recovered_at <= '${stmtEndStr} 23:59:59'
      ORDER BY recovered_at DESC;
    `);

    return res.json({
      success: true,
      data: {
        statement: stmt,
        sales: salesRes.rows,
        payments: paymentsRes.rows,
        recoveries: recoveriesRes.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 5. Finalize Billing Period, Schedule Payroll Recovery, Reset Usage & Auto-Create Next Period
billingRouter.post('/finalize', authenticateToken, requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const { periodId } = req.body;

    const periodRes = await executeRawSql(`
      SELECT 
        id, period_code, period_name,
        TO_CHAR(start_date, 'YYYY-MM-DD') as start_date,
        TO_CHAR(end_date, 'YYYY-MM-DD') as end_date,
        TO_CHAR(billing_date, 'YYYY-MM-DD') as billing_date,
        status, total_employees_billed, total_billed_amount, total_recovered_amount
      FROM billing_periods 
      WHERE id = ${periodId}
    `);

    if (!periodRes.rows || periodRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Billing period not found' });
    }

    const period = periodRes.rows[0];
    if (period.status === 'FINALIZED' || period.status === 'CLOSED') {
      return res.status(400).json({ success: false, message: 'Billing period is already finalized.' });
    }

    // 1. Mark billing period as FINALIZED
    await executeRawSql(`
      UPDATE billing_periods SET
        status = 'FINALIZED',
        finalized_at = NOW(),
        finalized_by = ${req.user?.id || 'NULL'}
      WHERE id = ${periodId};
    `);

    // 2. Mark all generated employee invoices as APPROVED
    await executeRawSql(`
      UPDATE employee_invoices SET
        status = 'APPROVED',
        updated_at = NOW()
      WHERE billing_period_id = ${periodId};
    `);

    // 3. Populate Payroll Recovery Records & Store Deduction Advice for Corporate HR
    const invoices = await executeRawSql(`
      SELECT ei.*, e.employee_code, e.cs_no
      FROM employee_invoices ei
      JOIN employees e ON ei.employee_id = e.id
      WHERE ei.billing_period_id = ${periodId} AND ei.closing_outstanding > 0;
    `);

    let scheduledRecoveryCount = 0;
    for (const inv of invoices.rows) {
      const recAmt = parseFloat(inv.closing_outstanding || '0');
      const recNum = `REC-${period.period_code}-${String(inv.employee_id).padStart(4, '0')}`;
      
      await executeRawSql(`
        INSERT INTO recovery_records (
          recovery_number, employee_id, billing_period_id, employee_invoice_id,
          recovery_source, amount_deducted, status, recovered_at, remarks
        ) VALUES (
          '${recNum}', ${inv.employee_id}, ${periodId}, ${inv.id},
          'PAYROLL_DEDUCTION', ${recAmt.toFixed(2)}, 'PENDING', NOW(),
          'Scheduled store recovery advice for ${period.period_name.replace(/'/g, "''")}'
        )
        ON CONFLICT (recovery_number) DO UPDATE SET
          amount_deducted = EXCLUDED.amount_deducted,
          status = 'PENDING',
          recovered_at = NOW();
      `);
      scheduledRecoveryCount++;
    }

    // 4. RESET CURRENT MONTH USAGE & RESTORE 100% AVAILABLE CREDIT FOR ALL MEMBERS
    // Once billing is finalized for payroll, the member's current store usage resets to 0.00
    // so they start with their fresh credit limit for the new cycle!
    await executeRawSql(`
      UPDATE employees SET
        current_outstanding = 0.00,
        available_credit = credit_limit,
        updated_at = NOW()
      WHERE credit_enabled = TRUE;
    `);

    // 5. AUTOMATICALLY ROLL OVER TO THE NEXT CYCLE (21st to 20th)
    const curEndStr = toDateStr(period.end_date); // e.g. '2026-03-20'
    const curEndParts = curEndStr.split('-').map(Number);
    const nextStart = new Date(curEndParts[0], curEndParts[1] - 1, 21); // 2026-03-21
    const nextEnd = new Date(curEndParts[0], curEndParts[1], 20); // 2026-04-20
    const nextBilling = new Date(curEndParts[0], curEndParts[1], 21); // 2026-04-21

    const nextStartStr = `${nextStart.getFullYear()}-${String(nextStart.getMonth() + 1).padStart(2, '0')}-21`;
    const nextEndStr = `${nextEnd.getFullYear()}-${String(nextEnd.getMonth() + 1).padStart(2, '0')}-20`;
    const nextBillingStr = `${nextBilling.getFullYear()}-${String(nextBilling.getMonth() + 1).padStart(2, '0')}-21`;

    const nextMonthName = nextEnd.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
    const nextCode = `BILL-${nextEnd.getFullYear()}-${String(nextEnd.getMonth() + 1).padStart(2, '0')}`;
    const nextName = `${nextMonthName} Store Billing (21 ${nextStart.toLocaleString('en-IN', { month: 'short' })} - 20 ${nextEnd.toLocaleString('en-IN', { month: 'short' })})`;

    let nextPeriodId: number | null = null;
    const existingNext = await executeRawSql(`SELECT id FROM billing_periods WHERE period_code = '${nextCode}'`);
    if (existingNext.rows && existingNext.rows.length > 0) {
      nextPeriodId = existingNext.rows[0].id;
    } else {
      const createNextRes = await executeRawSql(`
        INSERT INTO billing_periods (
          period_code, period_name, start_date, end_date, billing_date, status
        ) VALUES (
          '${nextCode}', '${nextName.replace(/'/g, "''")}', '${nextStartStr}', '${nextEndStr}', '${nextBillingStr}', 'OPEN'
        ) RETURNING id;
      `);
      nextPeriodId = createNextRes.rows[0].id;
    }

    await logAudit({
      userId: req.user?.id,
      action: 'FINALIZE_BILLING',
      entity: 'BILLING_PERIOD',
      entityId: periodId,
      newValues: {
        scheduledRecoveryCount,
        nextPeriodId,
        nextPeriodCode: nextCode,
        usageReset: true,
      },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Billing finalized! Scheduled recovery for ${scheduledRecoveryCount} members. Store usage has been reset to ₹0.00 and member credit limits are refreshed. Next cycle '${nextName}' is now OPEN!`,
      nextPeriodId,
      nextPeriodCode: nextCode,
    });
  } catch (err) {
    next(err);
  }
});

// 6. Record Direct Employee Payment
billingRouter.post('/payments', authenticateToken, requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER', 'CASHIER'), async (req: Request, res: Response, next) => {
  try {
    const { employeeId, paymentMode, amount, transactionReference, remarks } = req.body;
    const payAmount = parseFloat(amount);

    if (payAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Payment amount must be greater than zero.' });
    }

    const empRes = await executeRawSql(`SELECT * FROM employees WHERE id = ${employeeId}`);
    if (!empRes.rows || empRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    const employee = empRes.rows[0];
    const currentOutstanding = parseFloat(employee.current_outstanding);
    const newOutstanding = Math.max(0, currentOutstanding - payAmount);
    const newAvailable = Math.min(parseFloat(employee.credit_limit), parseFloat(employee.credit_limit) - newOutstanding);

    const countRes = await executeRawSql(`SELECT COUNT(*) as count FROM payments`);
    const nextNum = parseInt(countRes.rows[0]?.count || '0', 10) + 1;
    const paymentNumber = `PAY-2026-${String(nextNum).padStart(4, '0')}`;

    // Record payment
    const payRes = await executeRawSql(`
      INSERT INTO payments (
        payment_number, employee_id, payment_mode, amount, transaction_reference, remarks, received_by
      ) VALUES (
        '${paymentNumber}', ${employeeId}, '${paymentMode}', ${payAmount.toFixed(2)},
        ${transactionReference ? `'${transactionReference.replace(/'/g, "''")}'` : 'NULL'},
        ${remarks ? `'${remarks.replace(/'/g, "''")}'` : 'NULL'},
        ${req.user?.id || 'NULL'}
      ) RETURNING id;
    `);

    // Update employee balance
    await executeRawSql(`
      UPDATE employees SET
        current_outstanding = ${newOutstanding.toFixed(2)},
        available_credit = ${newAvailable.toFixed(2)},
        updated_at = NOW()
      WHERE id = ${employeeId};
    `);

    // Post to Employee Ledger
    await executeRawSql(`
      INSERT INTO employee_ledger (
        employee_id, transaction_date, transaction_type, reference_type, reference_id,
        debit_amount, credit_amount, running_balance, remarks, created_by
      ) VALUES (
        ${employeeId}, NOW(), 'PAYMENT_RECEIVED', 'PAYMENT', '${paymentNumber}',
        0.00, ${payAmount.toFixed(2)}, ${newOutstanding.toFixed(2)},
        'Direct Payment Received (${paymentMode}) ref: ${transactionReference || paymentNumber}',
        ${req.user?.id || 'NULL'}
      );
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'COLLECT_PAYMENT',
      entity: 'PAYMENT',
      entityId: payRes.rows[0].id,
      newValues: { paymentNumber, employeeId, payAmount, newOutstanding },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: `Payment of ₹${payAmount.toFixed(2)} recorded. New outstanding: ₹${newOutstanding.toFixed(2)}`,
      paymentNumber,
      newOutstanding,
    });
  } catch (err) {
    next(err);
  }
});

