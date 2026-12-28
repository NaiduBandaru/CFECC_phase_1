import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../../config/index.js';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';

export const employeesRouter = Router();

const employeePhotoDir = path.join(config.uploadDir, 'employees');
if (!fs.existsSync(employeePhotoDir)) {
  fs.mkdirSync(employeePhotoDir, { recursive: true });
}

const photoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(employeePhotoDir)) {
        fs.mkdirSync(employeePhotoDir, { recursive: true });
      }
      cb(null, employeePhotoDir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
      cb(null, `emp_${String(req.params.id)}_${Date.now()}${safeExt}`);
    },
  }),
  limits: { fileSize: 3 * 1024 * 1024 }, // 3 MB max
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype.toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, and WebP images are allowed.'));
    }
  },
});

// Validation Schemas
const createEmployeeSchema = z.object({
  employeeCode: z.string().min(1, 'Employee code is required'),
  csNo: z.string().optional().nullable(),
  grade: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  hrNo: z.string().optional().nullable(),
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().optional().default('.'),
  dateOfBirth: z.string().optional().nullable(),
  gender: z.string().optional().nullable(),
  mobile: z.string().min(10, 'Valid 10-digit mobile number is required'),
  alternateMobile: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  currentAddress: z.string().optional().nullable(),
  permanentAddress: z.string().optional().nullable(),
  departmentId: z.number().int().optional().nullable(),
  designationId: z.number().int().optional().nullable(),
  joiningDate: z.string().min(1, 'Joining date is required'),
  employmentType: z.string().default('PERMANENT'),
  employmentStatus: z.string().default('ACTIVE'),
  creditEnabled: z.boolean().default(true),
  creditLimit: z.number().nonnegative().default(10000),
  // Initial Salary
  basicSalary: z.number().nonnegative().default(0),
  da: z.number().nonnegative().default(0),
  hra: z.number().nonnegative().default(0),
  otherAllowances: z.number().nonnegative().default(0),
  // Bank Details
  bankName: z.string().optional().nullable(),
  accountNumber: z.string().optional().nullable(),
  ifscCode: z.string().optional().nullable(),
});

// 1. List Employees with Search, Filters & Pagination
employeesRouter.get('/', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const {
      search = '',
      departmentId,
      status,
      category,
      creditEligibility,
      balanceFilter,
      page = '1',
      limit = '10',
      sortBy = 'e.id',
      sortOrder = 'ASC',
    } = req.query;

    const pageNum = parseInt(page as string, 10) || 1;
    const limitNum = parseInt(limit as string, 10) || 10;
    const offset = (pageNum - 1) * limitNum;

    let whereClauses: string[] = ['1=1'];

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase().trim();
      whereClauses.push(`(
        LOWER(e.employee_code) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.cs_no, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(e.hr_no, '')) LIKE '%${q}%' OR
        LOWER(e.first_name) LIKE '%${q}%' OR 
        LOWER(e.last_name) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.mobile, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(e.email, '')) LIKE '%${q}%'
      )`);
    }

    if (category && category !== 'ALL') {
      const cat = (category as string).replace(/'/g, "''");
      if (cat === 'M Staff' || cat === 'M_STAFF' || cat === 'STAFF') {
        whereClauses.push(`(e.category IN ('M Staff', 'STAFF', 'M') OR e.grade = 'M')`);
      } else if (cat === 'NM Staff' || cat === 'NM_STAFF' || cat === 'WORKER') {
        whereClauses.push(`(e.category IN ('NM Staff', 'WORKER', 'NM') OR e.grade = 'NM')`);
      } else if (cat === 'INSTITUTIONAL' || cat === 'CORP' || cat === 'Corp / Club') {
        whereClauses.push(`e.category IN ('INSTITUTIONAL', 'SPECIAL', 'CORP')`);
      } else {
        whereClauses.push(`e.category = '${cat}'`);
      }
    }

    if (departmentId && departmentId !== 'ALL') {
      whereClauses.push(`e.department_id = ${parseInt(departmentId as string, 10)}`);
    }

    if (status && status !== 'ALL') {
      whereClauses.push(`e.employment_status = '${(status as string).replace(/'/g, "''")}'`);
    }

    if (creditEligibility && creditEligibility !== 'ALL') {
      const isEligible = creditEligibility === 'ELIGIBLE';
      whereClauses.push(`e.credit_enabled = ${isEligible ? 'TRUE' : 'FALSE'}`);
    }

    if (balanceFilter === 'WITH_DUES') {
      whereClauses.push(`e.current_outstanding > 0`);
    } else if (balanceFilter === 'ZERO_BALANCE') {
      whereClauses.push(`e.current_outstanding = 0`);
    } else if (balanceFilter === 'MAXED_OUT') {
      whereClauses.push(`e.available_credit <= 0`);
    }

    const whereSql = whereClauses.join(' AND ');

    // Fetch count and records in ONE single round trip
    const batchSql = `
      SELECT COUNT(*) as total FROM employees e WHERE ${whereSql};
      SELECT 
        e.id, e.employee_code, e.cs_no, e.grade, e.category, e.hr_no,
        e.first_name, e.last_name, e.date_of_birth, e.gender, e.profile_image_url,
        e.mobile, e.alternate_mobile, e.email, e.current_address, e.permanent_address,
        e.share_capital, e.cum_thrift, e.thrift_deposit, e.domestic_balance, e.old_domestic_balance,
        e.festival_advance_balance, e.unrecovered_dues, e.current_month_bills,
        e.department_id, d.name as department_name, d.code as department_code,
        e.designation_id, des.title as designation_title,
        e.joining_date, e.employment_type, e.employment_status,
        e.credit_enabled, e.credit_limit, e.current_outstanding, e.available_credit,
        e.created_at
      FROM employees e
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      WHERE ${whereSql}
      ORDER BY ${sortBy} ${sortOrder === 'DESC' ? 'DESC' : 'ASC'}
      LIMIT ${limitNum} OFFSET ${offset};
    `;

    const rawRes: any = await executeRawSql(batchSql);
    const results = Array.isArray(rawRes) ? rawRes : [rawRes];
    const total = parseInt(results[0]?.rows?.[0]?.total || '0', 10);
    const employees = results[1]?.rows || results[0]?.rows || [];

    res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
    return res.json({
      success: true,
      data: employees,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    next(err);
  }
});

// In-Memory High-Speed Cache for Departments & Designations
let cachedDeptsData: any = null;
let cachedDeptsTime = 0;

// 2. Department & Designation lookups
employeesRouter.get('/departments', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    if (cachedDeptsData && Date.now() - cachedDeptsTime < 120 * 1000) {
      res.setHeader('Cache-Control', 'private, max-age=120, stale-while-revalidate=300');
      return res.json(cachedDeptsData);
    }

    const rawRes: any = await executeRawSql(`
      SELECT * FROM departments 
      WHERE is_active = TRUE 
      ORDER BY CASE WHEN UPPER(name) = 'OTHERS' THEN 1 ELSE 0 END, name ASC;

      SELECT * FROM designations 
      WHERE is_active = TRUE 
      ORDER BY CASE WHEN UPPER(title) = 'OTHERS' THEN 1 ELSE 0 END, title ASC;
    `);

    const results = Array.isArray(rawRes) ? rawRes : [rawRes];
    const depts = results[0]?.rows || [];
    const desigs = results[1]?.rows || [];

    let deptList: any[] = [...depts];
    let desigList: any[] = [...desigs];

    if (!deptList.some((d: any) => d.name.toLowerCase() === 'others')) {
      deptList.push({ id: 9999, code: 'OTHERS', name: 'Others', is_active: true });
    }
    if (!desigList.some((d: any) => d.title.toLowerCase() === 'others')) {
      desigList.push({ id: 9999, title: 'Others', is_active: true });
    }

    cachedDeptsData = {
      success: true,
      departments: deptList,
      designations: desigList,
    };
    cachedDeptsTime = Date.now();

    res.setHeader('Cache-Control', 'private, max-age=120, stale-while-revalidate=300');
    return res.json(cachedDeptsData);
  } catch (err) {
    next(err);
  }
});

// In-Memory Cache for Member Summary KPIs
let cachedSummaryData: any = null;
let cachedSummaryTime = 0;

// 2b. Cooperative Members Summary KPIs
employeesRouter.get('/summary', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    if (cachedSummaryData && Date.now() - cachedSummaryTime < 30 * 1000) {
      res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
      return res.json(cachedSummaryData);
    }

    const summaryResult = await executeRawSql(`
      SELECT 
        COUNT(*) as total_members,
        COUNT(*) FILTER (WHERE category = 'WORKER') as workers_count,
        COUNT(*) FILTER (WHERE category = 'STAFF') as staff_count,
        COUNT(*) FILTER (WHERE category IN ('INSTITUTIONAL', 'SPECIAL', 'CORP')) as special_count,
        COALESCE(SUM(share_capital), 0) as total_share_capital,
        COALESCE(SUM(cum_thrift), 0) as total_cum_thrift,
        COALESCE(SUM(thrift_deposit), 0) as total_monthly_thrift,
        COALESCE(SUM(GREATEST(COALESCE(current_month_bills, 0), COALESCE(current_outstanding, 0))), 0) as total_month_bills,
        COALESCE(SUM(domestic_balance), 0) as total_domestic_advance,
        COALESCE(SUM(festival_advance_balance), 0) as total_festival_advance,
        COALESCE(SUM(current_outstanding), 0) as total_outstanding,
        COALESCE(SUM(credit_limit), 0) as total_credit_limit,
        COALESCE(SUM(available_credit), 0) as total_available_credit
      FROM employees;
    `);

    const row = summaryResult.rows[0] || {};
    cachedSummaryData = {
      success: true,
      data: {
        totalMembers: parseInt(row.total_members || '0', 10),
        workersCount: parseInt(row.workers_count || '0', 10),
        staffCount: parseInt(row.staff_count || '0', 10),
        specialCount: parseInt(row.special_count || '0', 10),
        totalShareCapital: parseFloat(row.total_share_capital || '0'),
        totalCumThrift: parseFloat(row.total_cum_thrift || '0'),
        totalMonthlyThrift: parseFloat(row.total_monthly_thrift || '0'),
        totalMonthBills: parseFloat(row.total_month_bills || '0'),
        totalDomesticAdvance: parseFloat(row.total_domestic_advance || '0'),
        totalFestivalAdvance: parseFloat(row.total_festival_advance || '0'),
        totalOutstanding: parseFloat(row.total_outstanding || '0'),
        totalCreditLimit: parseFloat(row.total_credit_limit || '0'),
        totalAvailableCredit: parseFloat(row.total_available_credit || '0'),
      },
    };
    cachedSummaryTime = Date.now();

    res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
    return res.json(cachedSummaryData);
    return res.json({
      success: true,
      data: {
        totalMembers: parseInt(row.total_members || '0', 10),
        workersCount: parseInt(row.workers_count || '0', 10),
        staffCount: parseInt(row.staff_count || '0', 10),
        specialCount: parseInt(row.special_count || '0', 10),
        totalShareCapital: parseFloat(row.total_share_capital || '0'),
        totalCumThrift: parseFloat(row.total_cum_thrift || '0'),
        totalMonthlyThrift: parseFloat(row.total_monthly_thrift || '0'),
        totalMonthBills: parseFloat(row.total_month_bills || '0'),
        totalDomesticAdvance: parseFloat(row.total_domestic_advance || '0'),
        totalFestivalAdvance: parseFloat(row.total_festival_advance || '0'),
        totalOutstanding: parseFloat(row.total_outstanding || '0'),
        totalCreditLimit: parseFloat(row.total_credit_limit || '0'),
        totalAvailableCredit: parseFloat(row.total_available_credit || '0'),
      },
    });
  } catch (err) {
    next(err);
  }
});

// 3. Employee Full Profile (Supports 11 Tabs)
employeesRouter.get('/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);

    // Base details
    const empResult = await executeRawSql(`
      SELECT 
        e.*,
        d.name as department_name,
        des.title as designation_title,
        mgr.first_name || ' ' || mgr.last_name as manager_name
      FROM employees e
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      LEFT JOIN employees mgr ON e.reporting_manager_id = mgr.id
      WHERE e.id = ${employeeId}
    `);

    if (!empResult.rows || empResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const employee = empResult.rows[0];

    // Tab 5: Salary Information
    const salaryResult = await executeRawSql(`
      SELECT * FROM employee_salaries 
      WHERE employee_id = ${employeeId}
      ORDER BY effective_date DESC
      LIMIT 1;
    `);

    // Tab 6: Bank Details
    const bankResult = await executeRawSql(`
      SELECT * FROM employee_bank_details 
      WHERE employee_id = ${employeeId}
      LIMIT 1;
    `);

    // Tab 8: Documents
    const docsResult = await executeRawSql(`
      SELECT * FROM employee_documents 
      WHERE employee_id = ${employeeId}
      ORDER BY uploaded_at DESC;
    `);

    // Tab 9: Purchase History (POS Sales)
    const purchasesResult = await executeRawSql(`
      SELECT s.id, s.invoice_number, s.total_amount, s.payment_mode, s.created_at,
             COUNT(si.id) as item_count
      FROM sales s
      LEFT JOIN sale_items si ON s.id = si.sale_id
      WHERE s.employee_id = ${employeeId}
      GROUP BY s.id, s.invoice_number, s.total_amount, s.payment_mode, s.created_at
      ORDER BY s.created_at DESC
      LIMIT 10;
    `);

    // Tab 10: Billing Statements & Ledger History
    const statementsResult = await executeRawSql(`
      SELECT ei.*, bp.period_name, bp.period_code
      FROM employee_invoices ei
      JOIN billing_periods bp ON ei.billing_period_id = bp.id
      WHERE ei.employee_id = ${employeeId}
      ORDER BY ei.created_at DESC;
    `);

    const ledgerResult = await executeRawSql(`
      SELECT * FROM employee_ledger
      WHERE employee_id = ${employeeId}
      ORDER BY transaction_date DESC, id DESC
      LIMIT 20;
    `);

    // Tab 11: Audit / Activity History
    const activityResult = await executeRawSql(`
      SELECT al.*, u.full_name as user_name
      FROM audit_logs al
      LEFT JOIN users u ON al.user_id = u.id
      WHERE al.entity = 'EMPLOYEE' AND al.entity_id = '${employeeId}'
      ORDER BY al.created_at DESC
      LIMIT 10;
    `);

    return res.json({
      success: true,
      data: {
        overview: employee,
        personal: {
          employeeCode: employee.employee_code,
          firstName: employee.first_name,
          lastName: employee.last_name,
          dateOfBirth: employee.date_of_birth,
          gender: employee.gender,
          maritalStatus: employee.marital_status,
          profileImageUrl: employee.profile_image_url,
        },
        contact: {
          mobile: employee.mobile,
          alternateMobile: employee.alternate_mobile,
          email: employee.email,
          currentAddress: employee.current_address,
          permanentAddress: employee.permanent_address,
        },
        employment: {
          departmentId: employee.department_id,
          departmentName: employee.department_name,
          designationId: employee.designation_id,
          designationTitle: employee.designation_title,
          joiningDate: employee.joining_date,
          employmentType: employee.employment_type,
          reportingManagerId: employee.reporting_manager_id,
          managerName: employee.manager_name,
          employmentStatus: employee.employment_status,
          exitDate: employee.exit_date,
        },
        salary: salaryResult.rows[0] || null,
        bank: bankResult.rows[0] || null,
        storeCredit: {
          creditEnabled: employee.credit_enabled,
          creditLimit: parseFloat(employee.credit_limit),
          specialEligibility: parseFloat(employee.special_eligibility || '0'),
          currentOutstanding: parseFloat(employee.current_outstanding),
          availableCredit: parseFloat(employee.available_credit),
          couponWalletBalance: parseFloat(employee.coupon_wallet_balance || '0'),
          billingCycleDay: employee.billing_cycle_day,
        },
        documents: docsResult.rows,
        purchases: purchasesResult.rows,
        billing: {
          statements: statementsResult.rows,
          ledger: ledgerResult.rows,
        },
        activity: activityResult.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 4. Create Employee
employeesRouter.post('/', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const body = createEmployeeSchema.parse(req.body);

    // Check unique employee code
    const existing = await executeRawSql(`
      SELECT id FROM employees WHERE employee_code = '${body.employeeCode.replace(/'/g, "''")}'
    `);
    if (existing.rows && existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: `Employee code '${body.employeeCode}' already exists.` });
    }

    const availableCredit = body.creditLimit;
    const effectiveCategory = body.category || (body.grade === 'M' ? 'STAFF' : body.grade === 'NM' ? 'WORKER' : 'SPECIAL');

    const insertResult = await executeRawSql(`
      INSERT INTO employees (
        employee_code, cs_no, grade, category, hr_no, first_name, last_name, date_of_birth, gender,
        mobile, alternate_mobile, email, current_address, permanent_address,
        department_id, designation_id, joining_date, employment_type,
        employment_status, credit_enabled, credit_limit, current_outstanding, available_credit
      ) VALUES (
        '${body.employeeCode.replace(/'/g, "''")}',
        ${body.csNo ? `'${body.csNo.replace(/'/g, "''")}'` : 'NULL'},
        ${body.grade ? `'${body.grade.replace(/'/g, "''")}'` : 'NULL'},
        '${effectiveCategory.replace(/'/g, "''")}',
        ${body.hrNo ? `'${body.hrNo.replace(/'/g, "''")}'` : 'NULL'},
        '${body.firstName.replace(/'/g, "''")}',
        '${(body.lastName || '.').replace(/'/g, "''")}',
        ${body.dateOfBirth ? `'${body.dateOfBirth}'` : 'NULL'},
        ${body.gender ? `'${body.gender}'` : 'NULL'},
        '${body.mobile.replace(/'/g, "''")}',
        ${body.alternateMobile ? `'${body.alternateMobile.replace(/'/g, "''")}'` : 'NULL'},
        ${body.email ? `'${body.email.replace(/'/g, "''")}'` : 'NULL'},
        ${body.currentAddress ? `'${body.currentAddress.replace(/'/g, "''")}'` : 'NULL'},
        ${body.permanentAddress ? `'${body.permanentAddress.replace(/'/g, "''")}'` : 'NULL'},
        ${body.departmentId || 'NULL'},
        ${body.designationId || 'NULL'},
        '${body.joiningDate}',
        '${body.employmentType}',
        '${body.employmentStatus}',
        ${body.creditEnabled ? 'TRUE' : 'FALSE'},
        ${body.creditLimit.toFixed(2)},
        0.00,
        ${availableCredit.toFixed(2)}
      ) RETURNING id;
    `);

    const newEmpId = insertResult.rows[0].id;

    // Insert initial salary if provided
    if (body.basicSalary > 0) {
      const gross = body.basicSalary + body.da + body.hra + body.otherAllowances;
      await executeRawSql(`
        INSERT INTO employee_salaries (
          employee_id, basic_salary, da, hra, other_allowances, net_base_salary, effective_date
        ) VALUES (
          ${newEmpId}, ${body.basicSalary.toFixed(2)}, ${body.da.toFixed(2)}, ${body.hra.toFixed(2)},
          ${body.otherAllowances.toFixed(2)}, ${gross.toFixed(2)}, '${body.joiningDate}'
        );
      `);
    }

    // Insert bank details if provided
    if (body.bankName && body.accountNumber && body.ifscCode) {
      await executeRawSql(`
        INSERT INTO employee_bank_details (
          employee_id, account_holder_name, bank_name, account_number, ifsc_code
        ) VALUES (
          ${newEmpId},
          '${(body.firstName + ' ' + body.lastName).replace(/'/g, "''")}',
          '${body.bankName.replace(/'/g, "''")}',
          '${body.accountNumber.replace(/'/g, "''")}',
          '${body.ifscCode.replace(/'/g, "''")}'
        );
      `);
    }

    await logAudit({
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'EMPLOYEE',
      entityId: newEmpId,
      newValues: body,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: 'Employee registered successfully',
      employeeId: newEmpId,
    });
  } catch (err) {
    next(err);
  }
});

// 5. Update Employee
employeesRouter.put('/:id', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const body = req.body;

    await executeRawSql(`
      UPDATE employees SET
        first_name = '${body.firstName.replace(/'/g, "''")}',
        last_name = '${body.lastName.replace(/'/g, "''")}',
        cs_no = ${body.csNo !== undefined ? (body.csNo ? `'${body.csNo.replace(/'/g, "''")}'` : 'NULL') : 'cs_no'},
        grade = ${body.grade !== undefined ? (body.grade ? `'${body.grade.replace(/'/g, "''")}'` : 'NULL') : 'grade'},
        category = ${body.category ? `'${body.category.replace(/'/g, "''")}'` : (body.grade === 'M' ? "'STAFF'" : body.grade === 'NM' ? "'WORKER'" : body.grade === 'Other' ? "'SPECIAL'" : 'category')},
        hr_no = ${body.hrNo !== undefined ? (body.hrNo ? `'${body.hrNo.replace(/'/g, "''")}'` : 'NULL') : 'hr_no'},
        mobile = '${body.mobile.replace(/'/g, "''")}',
        alternate_mobile = ${body.alternateMobile ? `'${body.alternateMobile.replace(/'/g, "''")}'` : 'NULL'},
        email = ${body.email ? `'${body.email.replace(/'/g, "''")}'` : 'NULL'},
        current_address = ${body.currentAddress ? `'${body.currentAddress.replace(/'/g, "''")}'` : 'NULL'},
        permanent_address = ${body.permanentAddress ? `'${body.permanentAddress.replace(/'/g, "''")}'` : 'NULL'},
        department_id = ${body.departmentId || 'NULL'},
        designation_id = ${body.designationId || 'NULL'},
        employment_status = '${body.employmentStatus || 'ACTIVE'}',
        updated_at = NOW()
      WHERE id = ${employeeId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'UPDATE',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: body,
      ipAddress: req.ip,
    });

    return res.json({ success: true, message: 'Employee updated successfully' });
  } catch (err) {
    next(err);
  }
});

// 6. Update Store Credit Configuration
employeesRouter.put('/:id/credit', authenticateToken, requireRole('SUPER_ADMIN'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const { creditEnabled, creditLimit, specialEligibility } = req.body;

    // Fetch current outstanding
    const emp = await executeRawSql(`SELECT current_outstanding, special_eligibility FROM employees WHERE id = ${employeeId}`);
    if (!emp.rows || emp.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const outstanding = parseFloat(emp.rows[0].current_outstanding);
    const newLimit = parseFloat(creditLimit);
    const newSpecial = specialEligibility !== undefined ? parseFloat(specialEligibility) : parseFloat(emp.rows[0].special_eligibility || '0');
    const newAvailable = Math.max(0, newLimit - outstanding);

    await executeRawSql(`
      UPDATE employees SET
        credit_enabled = ${creditEnabled ? 'TRUE' : 'FALSE'},
        credit_limit = ${newLimit.toFixed(2)},
        special_eligibility = ${newSpecial.toFixed(2)},
        available_credit = ${newAvailable.toFixed(2)},
        updated_at = NOW()
      WHERE id = ${employeeId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'UPDATE_CREDIT',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: { creditEnabled, creditLimit, newAvailable },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: 'Store credit settings updated successfully',
      creditLimit: newLimit,
      availableCredit: newAvailable,
    });
  } catch (err) {
    next(err);
  }
});

// 6b. Get Employee Coupon Wallet Balance & Transactions
employeesRouter.get('/:id/coupon-wallet', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const empRes = await executeRawSql(`
      SELECT id, employee_code, first_name, last_name, COALESCE(coupon_wallet_balance, 0) as coupon_wallet_balance
      FROM employees WHERE id = ${employeeId};
    `);
    if (!empRes.rows || empRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }
    const txRes = await executeRawSql(`
      SELECT id, transaction_type, amount, balance_after, coupon_code, reference_id, remarks, created_at
      FROM coupon_wallet_transactions
      WHERE employee_id = ${employeeId}
      ORDER BY created_at DESC, id DESC
      LIMIT 50;
    `);
    return res.json({
      success: true,
      balance: parseFloat(empRes.rows[0].coupon_wallet_balance || '0'),
      transactions: txRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

// 6c. Redeem / Load Coupon into Employee Wallet
employeesRouter.post('/:id/coupon-wallet/redeem', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'STORE_MANAGER', 'SALES_CASHIER'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const amount = parseFloat(req.body?.amount || '0');
    const couponCode = (req.body?.couponCode || '').trim();
    const remarks = (req.body?.remarks || '').trim();

    if (Number.isNaN(amount) || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Coupon amount must be greater than 0.' });
    }

    const empRes = await executeRawSql(`
      SELECT id, employee_code, first_name, last_name, COALESCE(coupon_wallet_balance, 0) as coupon_wallet_balance
      FROM employees WHERE id = ${employeeId};
    `);
    if (!empRes.rows || empRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const currentBalance = parseFloat(empRes.rows[0].coupon_wallet_balance || '0');
    const newBalance = Math.round((currentBalance + amount) * 100) / 100;

    await executeRawSql(`
      UPDATE employees SET
        coupon_wallet_balance = ${newBalance.toFixed(2)},
        updated_at = NOW()
      WHERE id = ${employeeId};
    `);

    const safeCode = couponCode ? `'${couponCode.replace(/'/g, "''")}'` : 'NULL';
    const safeRemarks = remarks
      ? `'${remarks.replace(/'/g, "''")}'`
      : `'Coupon redeemed to wallet${couponCode ? ` (${couponCode.replace(/'/g, "''")})` : ''}'`;

    await executeRawSql(`
      INSERT INTO coupon_wallet_transactions (
        employee_id, transaction_type, amount, balance_after, coupon_code, remarks, created_by
      ) VALUES (
        ${employeeId}, 'REDEEM_LOAD', ${amount.toFixed(2)}, ${newBalance.toFixed(2)}, ${safeCode}, ${safeRemarks}, ${req.user?.id || 'NULL'}
      );
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'COUPON_WALLET_REDEEM',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: { amount, couponCode, newBalance },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `₹${amount.toFixed(2)} added to coupon wallet. New balance: ₹${newBalance.toFixed(2)}.`,
      balance: newBalance,
    });
  } catch (err) {
    next(err);
  }
});

// 7. Update Employee Salary Structure
employeesRouter.put('/:id/salary', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const { basicSalary, da, hra, otherAllowances, statutoryDeductions, effectiveDate } = req.body;

    const basic = parseFloat(basicSalary || 0);
    const daVal = parseFloat(da || 0);
    const hraVal = parseFloat(hra || 0);
    const allowVal = parseFloat(otherAllowances || 0);
    const statVal = parseFloat(statutoryDeductions || 0);
    const gross = basic + daVal + hraVal + allowVal;

    await executeRawSql(`
      INSERT INTO employee_salaries (
        employee_id, basic_salary, da, hra, other_allowances, statutory_deductions, net_base_salary, effective_date
      ) VALUES (
        ${employeeId}, ${basic.toFixed(2)}, ${daVal.toFixed(2)}, ${hraVal.toFixed(2)},
        ${allowVal.toFixed(2)}, ${statVal.toFixed(2)}, ${gross.toFixed(2)},
        '${effectiveDate || new Date().toISOString().split('T')[0]}'
      );
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'UPDATE_SALARY',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: req.body,
      ipAddress: req.ip,
    });

    return res.json({ success: true, message: 'Salary structure updated successfully' });
  } catch (err) {
    next(err);
  }
});

// 8. Update Employee Bank Details
employeesRouter.put('/:id/bank', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const { accountHolderName, bankName, accountNumber, ifscCode, branch } = req.body;

    const existing = await executeRawSql(`SELECT id FROM employee_bank_details WHERE employee_id = ${employeeId}`);

    if (existing.rows && existing.rows.length > 0) {
      await executeRawSql(`
        UPDATE employee_bank_details SET
          account_holder_name = '${accountHolderName.replace(/'/g, "''")}',
          bank_name = '${bankName.replace(/'/g, "''")}',
          account_number = '${accountNumber.replace(/'/g, "''")}',
          ifsc_code = '${ifscCode.replace(/'/g, "''")}',
          branch = ${branch ? `'${branch.replace(/'/g, "''")}'` : 'NULL'}
        WHERE employee_id = ${employeeId};
      `);
    } else {
      await executeRawSql(`
        INSERT INTO employee_bank_details (
          employee_id, account_holder_name, bank_name, account_number, ifsc_code, branch
        ) VALUES (
          ${employeeId}, '${accountHolderName.replace(/'/g, "''")}', '${bankName.replace(/'/g, "''")}',
          '${accountNumber.replace(/'/g, "''")}', '${ifscCode.replace(/'/g, "''")}',
          ${branch ? `'${branch.replace(/'/g, "''")}'` : 'NULL'}
        );
      `);
    }

    await logAudit({
      userId: req.user?.id,
      action: 'UPDATE_BANK',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: req.body,
      ipAddress: req.ip,
    });

    return res.json({ success: true, message: 'Bank details saved successfully' });
  } catch (err) {
    next(err);
  }
});

// 9. Attach / Upload Document
employeesRouter.post('/:id/documents', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const { documentType, documentName, documentUrl, fileSize, mimeType } = req.body;

    const insertResult = await executeRawSql(`
      INSERT INTO employee_documents (
        employee_id, document_type, document_name, document_url, file_size, mime_type
      ) VALUES (
        ${employeeId}, '${documentType.replace(/'/g, "''")}', '${documentName.replace(/'/g, "''")}',
        '${(documentUrl || '#').replace(/'/g, "''")}', ${fileSize || 1024}, '${mimeType || 'application/pdf'}'
      ) RETURNING id;
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'UPLOAD_DOCUMENT',
      entity: 'EMPLOYEE',
      entityId: employeeId,
      newValues: { documentType, documentName },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: 'Document uploaded successfully',
      documentId: insertResult.rows[0].id,
    });
  } catch (err) {
    next(err);
  }
});

// 10. Delete Document
employeesRouter.delete('/:id/documents/:docId', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const employeeId = parseInt(req.params.id as string, 10);
    const docId = parseInt(req.params.docId as string, 10);

    await executeRawSql(`DELETE FROM employee_documents WHERE id = ${docId} AND employee_id = ${employeeId}`);

    return res.json({ success: true, message: 'Document removed successfully' });
  } catch (err) {
    next(err);
  }
});

// 11. Bulk Actions (Enable credit, Disable credit, Update employment status)
employeesRouter.post('/bulk-action', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const { employeeIds, action, value } = req.body;
    // action: 'SET_CREDIT' (value: boolean) | 'SET_STATUS' (value: 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED')

    if (!employeeIds || employeeIds.length === 0) {
      return res.status(400).json({ success: false, message: 'No employees selected' });
    }

    const idsList = employeeIds.map((id: number) => parseInt(id.toString(), 10)).join(',');

    if (action === 'SET_CREDIT') {
      const enableCredit = !!value;
      await executeRawSql(`
        UPDATE employees SET
          credit_enabled = ${enableCredit ? 'TRUE' : 'FALSE'},
          updated_at = NOW()
        WHERE id IN (${idsList});
      `);
    } else if (action === 'SET_STATUS') {
      const newStatus = (value as string).replace(/'/g, "''");
      await executeRawSql(`
        UPDATE employees SET
          employment_status = '${newStatus}',
          updated_at = NOW()
        WHERE id IN (${idsList});
      `);
    }

    await logAudit({
      userId: req.user?.id,
      action: `BULK_${action}`,
      entity: 'EMPLOYEE',
      newValues: { employeeIds, action, value },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Bulk action applied to ${employeeIds.length} employee accounts.`,
    });
  } catch (err) {
    next(err);
  }
});

// 12. Bulk Excel/CSV Import
employeesRouter.post('/import', authenticateToken, requireRole('SUPER_ADMIN', 'HR_PAYROLL'), async (req: Request, res: Response, next) => {
  try {
    const { rows } = req.body; // array of { employeeCode, firstName, lastName, mobile, departmentId, designationId, creditLimit, basicSalary }

    if (!rows || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No rows provided for import' });
    }

    let importedCount = 0;
    const errors: string[] = [];

    for (const r of rows) {
      try {
        const code = (r.employeeCode || '').trim();
        const first = (r.firstName || '').trim();
        const last = (r.lastName || '').trim();
        const mobile = (r.mobile || '').trim();

        if (!code || !first || !mobile) {
          errors.push(`Row missing required fields: ${JSON.stringify(r)}`);
          continue;
        }

        const existing = await executeRawSql(`SELECT id FROM employees WHERE employee_code = '${code.replace(/'/g, "''")}'`);
        if (existing.rows && existing.rows.length > 0) {
          errors.push(`Employee code '${code}' already exists`);
          continue;
        }

        const creditLimit = parseFloat(r.creditLimit || 10000);
        const joiningDate = r.joiningDate || new Date().toISOString().split('T')[0];

        await executeRawSql(`
          INSERT INTO employees (
            employee_code, first_name, last_name, mobile, email, department_id, designation_id,
            joining_date, employment_status, credit_enabled, credit_limit, current_outstanding, available_credit
          ) VALUES (
            '${code.replace(/'/g, "''")}', '${first.replace(/'/g, "''")}', '${last.replace(/'/g, "''")}',
            '${mobile.replace(/'/g, "''")}', ${r.email ? `'${r.email.replace(/'/g, "''")}'` : 'NULL'},
            ${r.departmentId || 'NULL'}, ${r.designationId || 'NULL'},
            '${joiningDate}', 'ACTIVE', TRUE, ${creditLimit.toFixed(2)}, 0.00, ${creditLimit.toFixed(2)}
          ) RETURNING id;
        `);

        importedCount++;
      } catch (err: any) {
        errors.push(err.message || 'Error processing row');
      }
    }

    await logAudit({
      userId: req.user?.id,
      action: 'BULK_IMPORT',
      entity: 'EMPLOYEE',
      newValues: { importedCount, errorCount: errors.length },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Successfully imported ${importedCount} employees.`,
      importedCount,
      errors: errors.slice(0, 5),
    });
  } catch (err) {
    next(err);
  }
});

// Upload or update employee profile photo
employeesRouter.post(
  '/:id/photo',
  authenticateToken,
  requireRole('SUPER_ADMIN', 'STORE_MANAGER', 'HR_PAYROLL', 'ACCOUNTS_OFFICER'),
  photoUpload.single('photo'),
  async (req: Request, res: Response, next) => {
    try {
      const employeeId = parseInt(String(req.params.id), 10);
      if (isNaN(employeeId)) {
        return res.status(400).json({ success: false, message: 'Invalid employee ID' });
      }
      if (!req.file) {
        return res.status(400).json({ success: false, message: 'No image file uploaded' });
      }

      const existingRes = await executeRawSql(
        `SELECT id, profile_image_url FROM employees WHERE id = $1 LIMIT 1;`,
        [employeeId]
      );
      if (!existingRes.rows || existingRes.rows.length === 0) {
        fs.unlink(req.file.path, () => {});
        return res.status(404).json({ success: false, message: 'Employee not found' });
      }

      const oldUrl = existingRes.rows[0].profile_image_url as string | null;
      const newUrl = `/api/uploads/employees/${req.file.filename}`;

      await executeRawSql(
        `UPDATE employees SET profile_image_url = $1, updated_at = NOW() WHERE id = $2;`,
        [newUrl, employeeId]
      );

      // Remove old local photo file if it was stored under /api/uploads/employees/
      if (oldUrl && oldUrl.startsWith('/api/uploads/employees/')) {
        const oldFilePath = path.join(employeePhotoDir, path.basename(oldUrl));
        if (oldFilePath !== req.file.path && fs.existsSync(oldFilePath)) {
          fs.unlink(oldFilePath, () => {});
        }
      }

      await logAudit({
        userId: req.user?.id,
        action: 'UPDATE_PHOTO',
        entity: 'EMPLOYEE',
        entityId: String(employeeId),
        newValues: { profileImageUrl: newUrl },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Employee profile photo updated successfully',
        profileImageUrl: newUrl,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Remove employee profile photo
employeesRouter.delete(
  '/:id/photo',
  authenticateToken,
  requireRole('SUPER_ADMIN', 'STORE_MANAGER', 'HR_PAYROLL', 'ACCOUNTS_OFFICER'),
  async (req: Request, res: Response, next) => {
    try {
      const employeeId = parseInt(String(req.params.id), 10);
      if (isNaN(employeeId)) {
        return res.status(400).json({ success: false, message: 'Invalid employee ID' });
      }

      const existingRes = await executeRawSql(
        `SELECT id, profile_image_url FROM employees WHERE id = $1 LIMIT 1;`,
        [employeeId]
      );
      if (!existingRes.rows || existingRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Employee not found' });
      }

      const oldUrl = existingRes.rows[0].profile_image_url as string | null;
      await executeRawSql(
        `UPDATE employees SET profile_image_url = NULL, updated_at = NOW() WHERE id = $1;`,
        [employeeId]
      );

      if (oldUrl && oldUrl.startsWith('/api/uploads/employees/')) {
        const oldFilePath = path.join(employeePhotoDir, path.basename(oldUrl));
        if (fs.existsSync(oldFilePath)) {
          fs.unlink(oldFilePath, () => {});
        }
      }

      await logAudit({
        userId: req.user?.id,
        action: 'DELETE_PHOTO',
        entity: 'EMPLOYEE',
        entityId: String(employeeId),
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Employee profile photo removed',
      });
    } catch (err) {
      next(err);
    }
  }
);

// Update 10-Head Cooperative Recovery & Deduction Fields (FoxPro OTHENT / Master Change)
employeesRouter.put(
  '/:id/recovery-heads',
  authenticateToken,
  requireRole('SUPER_ADMIN', 'ACCOUNTS_OFFICER', 'HR_PAYROLL', 'STORE_MANAGER'),
  async (req: Request, res: Response, next) => {
    try {
      const employeeId = parseInt(String(req.params.id), 10);
      if (isNaN(employeeId)) {
        return res.status(400).json({ success: false, message: 'Invalid employee ID' });
      }

      const {
        miscDeductions = 0,
        festivalAdvanceBalance = 0,
        festivalMonthYear = null,
        thriftDeposit = 0,
        additionalShares = 0,
        unrecoveredDues = 0,
        couponAmount = 0,
        directReceiptPayments = 0,
        domesticBalance = 0,
        oldDomesticBalance = 0,
      } = req.body;

      const empRes = await executeRawSql(
        `SELECT id, credit_limit, current_outstanding FROM employees WHERE id = $1 LIMIT 1;`,
        [employeeId]
      );
      if (!empRes.rows || empRes.rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Employee not found' });
      }

      const creditLimit = parseFloat(empRes.rows[0].credit_limit || '0');
      const currentOutstanding = parseFloat(empRes.rows[0].current_outstanding || '0');
      const unrec = parseFloat(unrecoveredDues) || 0;
      const recpay = parseFloat(directReceiptPayments) || 0;
      // FoxPro credit formula: eligi - billamt - unrec + recpay
      const newAvailableCredit = Math.max(0, creditLimit - currentOutstanding - unrec + recpay);

      await executeRawSql(
        `UPDATE employees SET
          misc_deductions = $1,
          festival_advance_balance = $2,
          festival_month_year = $3,
          thrift_deposit = $4,
          additional_shares = $5,
          unrecovered_dues = $6,
          coupon_amount = $7,
          direct_receipt_payments = $8,
          domestic_balance = $9,
          old_domestic_balance = $10,
          available_credit = $11,
          updated_at = NOW()
        WHERE id = $12;`,
        [
          parseFloat(miscDeductions) || 0,
          parseFloat(festivalAdvanceBalance) || 0,
          festivalMonthYear || null,
          parseFloat(thriftDeposit) || 0,
          parseFloat(additionalShares) || 0,
          unrec,
          parseFloat(couponAmount) || 0,
          recpay,
          parseFloat(domesticBalance) || 0,
          parseFloat(oldDomesticBalance) || 0,
          newAvailableCredit,
          employeeId,
        ]
      );

      await logAudit({
        userId: req.user?.id,
        action: 'UPDATE_RECOVERY_HEADS',
        entity: 'EMPLOYEE',
        entityId: String(employeeId),
        newValues: req.body,
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: '10-Head recovery & deduction balances updated successfully',
        availableCredit: newAvailableCredit,
      });
    } catch (err) {
      next(err);
    }
  }
);
