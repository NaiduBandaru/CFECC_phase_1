import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import path from 'path';
import fs from 'fs';
import * as schema from './schema/index.js';
import { config } from '../config/index.js';

let dbInstance: any = null;
let pgliteInstance: PGlite | null = null;
let pgPoolInstance: pg.Pool | null = null;

export async function initDatabase() {
  if (dbInstance) return dbInstance;

  const isExplicitPglite = process.env.USE_PGLITE === 'true' || process.env.NODE_ENV === 'test';
  let connectedRemote = false;

  if (!isExplicitPglite && config.databaseUrl && config.databaseUrl.trim() !== '') {
    const isSupabase = config.databaseUrl.includes('supabase.co') ||
      config.databaseUrl.includes('pooler.supabase.com') ||
      config.databaseUrl.includes('sslmode=require');

    try {
      console.log(`[Database] Connecting to PostgreSQL instance (${isSupabase ? 'Supabase with SSL' : 'Standard'})...`);
      const pool = new pg.Pool({
        connectionString: config.databaseUrl,
        ssl: isSupabase ? { rejectUnauthorized: false } : undefined,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 30000,
        max: 20,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10000,
      });

      pool.on('error', (err: any) => {
        console.warn(`[Database Pool Warning]: ${err?.message || err}`);
      });

      // Test connectivity
      const client = await pool.connect();
      client.release();
      pgPoolInstance = pool;
      dbInstance = drizzlePg(pgPoolInstance, { schema });
      connectedRemote = true;
      console.log('[Database] Successfully connected to remote PostgreSQL instance.');
    } catch (err: any) {
      console.warn(`[Database] Remote PostgreSQL connection failed (${err.message}). Falling back to local embedded PGlite storage.`);
      pgPoolInstance = null;
      dbInstance = null;
    }
  }

  if (!connectedRemote) {
    // Zero-config embedded PostgreSQL via PGlite
    let rootDir = process.cwd();
    let cur = rootDir;
    while (cur && cur !== path.dirname(cur)) {
      if (fs.existsSync(path.join(cur, 'pnpm-workspace.yaml'))) {
        rootDir = cur;
        break;
      }
      cur = path.dirname(cur);
    }
    const defaultDataDir = path.resolve(rootDir, '.data', 'pglite');
    const dataDir = process.env.PGLITE_DATA_DIR || defaultDataDir;
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const pidFile = path.join(dataDir, 'postmaster.pid');
    if (fs.existsSync(pidFile)) {
      try {
        fs.unlinkSync(pidFile);
      } catch (err: any) {
        // Ignored if actively locked
      }
    }
    console.log(`[Database] Initializing embedded PostgreSQL storage at ${dataDir}...`);
    pgliteInstance = new PGlite(dataDir);
    dbInstance = drizzlePglite(pgliteInstance, { schema });
  }

  // Ensure tables exist on boot
  await ensureTablesCreated();

  // Synchronize PostgreSQL serial sequences to prevent duplicate primary key violations
  await syncDatabaseSequences();

  return dbInstance;
}

export async function syncDatabaseSequences() {
  const tables = [
    'roles',
    'departments',
    'designations',
    'employees',
    'users',
    'item_categories',
    'units',
    'items',
    'item_price_history',
    'stock_movements',
    'vendors',
    'purchase_orders',
    'purchase_order_items',
    'goods_receipts',
    'goods_receipt_items',
    'purchase_invoices',
    'vendor_payments',
    'pos_shifts',
    'sales',
    'sale_items',
    'sale_returns',
    'employee_ledger',
    'billing_periods',
    'employee_invoices',
    'payments',
    'recovery_records',
    'payroll_periods',
    'payroll_entries',
    'audit_logs',
    'backup_logs',
  ];

  for (const table of tables) {
    try {
      await executeRawSql(`
        SELECT setval(
          pg_get_serial_sequence('${table}', 'id'),
          (SELECT GREATEST(COALESCE(MAX(id), 1), 1) FROM "${table}")
        );
      `);
    } catch {
      // Ignore if table has no serial sequence
    }
  }
}

export function getDb() {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

export async function executeRawSql(sql: string, params?: any[]) {
  if (pgPoolInstance) {
    try {
      return await pgPoolInstance.query(sql, params);
    } catch (err: any) {
      const isTransientConnectionIssue =
        err?.message?.includes('Connection terminated') ||
        err?.message?.includes('connection timeout') ||
        err?.message?.includes('timeout') ||
        err?.message?.includes('socket') ||
        err?.message?.includes('client has already been released') ||
        err?.code === 'ECONNRESET' ||
        err?.code === '57P01';

      if (isTransientConnectionIssue) {
        console.warn(`[Database] Transient PostgreSQL connection reset (${err?.message || err}). Retrying query with fresh connection...`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        return await pgPoolInstance.query(sql, params);
      }
      throw err;
    }
  } else if (pgliteInstance) {
    // If multiple statements, use exec, otherwise query
    if (sql.includes(';') && (sql.includes('CREATE TABLE') || sql.includes('INSERT INTO') && sql.split(';').filter(s => s.trim()).length > 1)) {
      await pgliteInstance.exec(sql);
      return { rows: [] };
    }
    return await pgliteInstance.query(sql, params);
  }
  throw new Error('No active database client to execute SQL');
}

export async function executeScript(sql: string) {
  if (pgPoolInstance) {
    try {
      return await pgPoolInstance.query(sql);
    } catch (err: any) {
      const isTransient =
        err?.message?.includes('Connection terminated') ||
        err?.message?.includes('timeout') ||
        err?.code === 'ECONNRESET';
      if (isTransient) {
        console.warn(`[Database] Transient script execution error (${err?.message || err}). Retrying once...`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        return await pgPoolInstance.query(sql);
      }
      throw err;
    }
  } else if (pgliteInstance) {
    return await pgliteInstance.exec(sql);
  }
  throw new Error('No active database client to execute SQL');
}

async function ensureTablesCreated() {
  const ddl = `
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id SERIAL PRIMARY KEY,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id SERIAL PRIMARY KEY,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS departments (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS designations (
      id SERIAL PRIMARY KEY,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      title TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      employee_code TEXT NOT NULL UNIQUE,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      date_of_birth DATE,
      gender TEXT,
      profile_image_url TEXT,
      marital_status TEXT,
      mobile TEXT NOT NULL,
      alternate_mobile TEXT,
      email TEXT,
      current_address TEXT,
      permanent_address TEXT,
      department_id INTEGER REFERENCES departments(id),
      designation_id INTEGER REFERENCES designations(id),
      joining_date DATE NOT NULL,
      employment_type TEXT NOT NULL DEFAULT 'PERMANENT',
      reporting_manager_id INTEGER,
      employment_status TEXT NOT NULL DEFAULT 'ACTIVE',
      exit_date DATE,
      credit_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      credit_limit NUMERIC(12, 2) NOT NULL DEFAULT 10000.00,
      current_outstanding NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      available_credit NUMERIC(12, 2) NOT NULL DEFAULT 10000.00,
      billing_cycle_day INTEGER NOT NULL DEFAULT 25,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER REFERENCES employees(id),
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      old_values JSONB,
      new_values JSONB,
      ip_address TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id SERIAL PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      description TEXT,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employee_salaries (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      basic_salary NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      da NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      hra NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      other_allowances NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      statutory_deductions NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      net_base_salary NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      effective_date DATE NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employee_bank_details (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      account_holder_name TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      account_number TEXT NOT NULL,
      ifsc_code TEXT NOT NULL,
      branch TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employee_documents (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      document_name TEXT NOT NULL,
      document_url TEXT NOT NULL,
      file_size INTEGER,
      mime_type TEXT,
      uploaded_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS item_categories (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      parent_id INTEGER,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS units (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      precision INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      item_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category_id INTEGER REFERENCES item_categories(id),
      subcategory TEXT,
      brand TEXT,
      description TEXT,
      unit_id INTEGER REFERENCES units(id),
      sku TEXT,
      barcode TEXT UNIQUE,
      hsn_code TEXT,
      purchase_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      employee_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      current_stock NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
      min_stock NUMERIC(12, 3) NOT NULL DEFAULT 5.000,
      reorder_level NUMERIC(12, 3) NOT NULL DEFAULT 10.000,
      tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      image_url TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS item_price_history (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      old_purchase_price NUMERIC(12, 2) NOT NULL,
      new_purchase_price NUMERIC(12, 2) NOT NULL,
      old_selling_price NUMERIC(12, 2) NOT NULL,
      new_selling_price NUMERIC(12, 2) NOT NULL,
      old_employee_price NUMERIC(12, 2) NOT NULL,
      new_employee_price NUMERIC(12, 2) NOT NULL,
      reason TEXT,
      changed_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES items(id),
      movement_type TEXT NOT NULL,
      reference_type TEXT,
      reference_id TEXT,
      quantity NUMERIC(12, 3) NOT NULL,
      unit_cost NUMERIC(12, 2) NOT NULL,
      balance_after NUMERIC(12, 3) NOT NULL,
      notes TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id SERIAL PRIMARY KEY,
      vendor_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      contact_person TEXT,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      city TEXT DEFAULT 'Visakhapatnam',
      state TEXT DEFAULT 'Andhra Pradesh',
      gstin TEXT,
      category TEXT DEFAULT 'Provisions & Groceries',
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      bank_name TEXT,
      account_number TEXT,
      ifsc_code TEXT,
      opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      current_outstanding NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS vendor_payments (
      id SERIAL PRIMARY KEY,
      payment_number TEXT NOT NULL UNIQUE,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      payment_date TIMESTAMP NOT NULL DEFAULT NOW(),
      payment_mode TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL,
      reference_number TEXT,
      purchase_invoice_id INTEGER,
      notes TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id SERIAL PRIMARY KEY,
      po_number TEXT NOT NULL UNIQUE,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      order_date DATE NOT NULL,
      expected_delivery_date DATE,
      subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      status TEXT NOT NULL DEFAULT 'PENDING',
      notes TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id SERIAL PRIMARY KEY,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      ordered_qty NUMERIC(12, 3) NOT NULL,
      received_qty NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
      unit_price NUMERIC(12, 2) NOT NULL,
      tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_price NUMERIC(12, 2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goods_receipts (
      id SERIAL PRIMARY KEY,
      grn_number TEXT NOT NULL UNIQUE,
      po_id INTEGER REFERENCES purchase_orders(id),
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      receipt_date DATE NOT NULL,
      delivery_challan_number TEXT,
      vehicle_number TEXT,
      status TEXT NOT NULL DEFAULT 'RECEIVED',
      notes TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS goods_receipt_items (
      id SERIAL PRIMARY KEY,
      grn_id INTEGER NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      received_qty NUMERIC(12, 3) NOT NULL,
      accepted_qty NUMERIC(12, 3) NOT NULL,
      rejected_qty NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
      unit_cost NUMERIC(12, 2) NOT NULL,
      rejection_reason TEXT,
      expiry_date DATE
    );

    CREATE TABLE IF NOT EXISTS purchase_invoices (
      id SERIAL PRIMARY KEY,
      invoice_number TEXT NOT NULL,
      system_bill_number TEXT NOT NULL UNIQUE,
      vendor_id INTEGER NOT NULL REFERENCES vendors(id),
      grn_id INTEGER REFERENCES goods_receipts(id),
      invoice_date DATE NOT NULL,
      due_date DATE,
      subtotal NUMERIC(12, 2) NOT NULL,
      tax_amount NUMERIC(12, 2) NOT NULL,
      total_amount NUMERIC(12, 2) NOT NULL,
      paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      status TEXT NOT NULL DEFAULT 'UNPAID',
      attachment_url TEXT,
      notes TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pos_shifts (
      id SERIAL PRIMARY KEY,
      shift_number TEXT NOT NULL UNIQUE,
      cashier_id INTEGER REFERENCES users(id),
      terminal_id TEXT NOT NULL DEFAULT 'POS-01',
      start_time TIMESTAMP NOT NULL DEFAULT NOW(),
      end_time TIMESTAMP,
      opening_float NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      closing_cash_counted NUMERIC(12, 2),
      expected_cash NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      cash_variance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_cash_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_upi_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_credit_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_sales NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_transactions INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN',
      closing_notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sales (
      id SERIAL PRIMARY KEY,
      shift_id INTEGER REFERENCES pos_shifts(id),
      invoice_number TEXT NOT NULL UNIQUE,
      sale_type TEXT NOT NULL DEFAULT 'EMPLOYEE_CREDIT',
      employee_id INTEGER REFERENCES employees(id),
      customer_name TEXT,
      customer_mobile TEXT,
      subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      payment_mode TEXT NOT NULL DEFAULT 'EMPLOYEE_CREDIT',
      payment_status TEXT NOT NULL DEFAULT 'COMPLETED',
      billed_by INTEGER,
      notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id SERIAL PRIMARY KEY,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      quantity NUMERIC(12, 3) NOT NULL,
      unit_price NUMERIC(12, 2) NOT NULL,
      discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_price NUMERIC(12, 2) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sale_returns (
      id SERIAL PRIMARY KEY,
      return_number TEXT NOT NULL UNIQUE,
      sale_id INTEGER NOT NULL REFERENCES sales(id),
      return_date TIMESTAMP NOT NULL DEFAULT NOW(),
      refund_amount NUMERIC(12, 2) NOT NULL,
      refund_method TEXT NOT NULL DEFAULT 'CREDIT_ADJUSTMENT',
      reason TEXT NOT NULL,
      reason_category TEXT NOT NULL DEFAULT 'OTHER',
      days_since_purchase INTEGER DEFAULT 0,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sale_return_items (
      id SERIAL PRIMARY KEY,
      return_id INTEGER NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
      item_id INTEGER NOT NULL REFERENCES items(id),
      quantity NUMERIC(10, 3) NOT NULL,
      unit_price NUMERIC(12, 2) NOT NULL,
      tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      refund_amount NUMERIC(12, 2) NOT NULL,
      reason_category TEXT DEFAULT 'OTHER',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employee_ledger (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      transaction_date TIMESTAMP NOT NULL DEFAULT NOW(),
      transaction_type TEXT NOT NULL,
      reference_type TEXT,
      reference_id TEXT,
      debit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      credit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      running_balance NUMERIC(12, 2) NOT NULL,
      remarks TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS billing_periods (
      id SERIAL PRIMARY KEY,
      period_code TEXT NOT NULL UNIQUE,
      period_name TEXT NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      billing_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      total_employees_billed INTEGER NOT NULL DEFAULT 0,
      total_billed_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      total_recovered_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      finalized_at TIMESTAMP,
      finalized_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employee_invoices (
      id SERIAL PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      billing_period_id INTEGER NOT NULL REFERENCES billing_periods(id),
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      current_purchases NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      adjustments NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      payments_received NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      recoveries_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      closing_outstanding NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      status TEXT NOT NULL DEFAULT 'GENERATED',
      pdf_url TEXT,
      whatsapp_sent_at TIMESTAMP,
      whatsapp_status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      payment_number TEXT NOT NULL UNIQUE,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      payment_date TIMESTAMP NOT NULL DEFAULT NOW(),
      payment_mode TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL,
      transaction_reference TEXT,
      remarks TEXT,
      received_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS recovery_records (
      id SERIAL PRIMARY KEY,
      recovery_number TEXT NOT NULL UNIQUE,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      billing_period_id INTEGER NOT NULL REFERENCES billing_periods(id),
      employee_invoice_id INTEGER REFERENCES employee_invoices(id),
      recovery_source TEXT NOT NULL DEFAULT 'PAYROLL_DEDUCTION',
      amount_deducted NUMERIC(12, 2) NOT NULL,
      payroll_period_id INTEGER,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      recovered_at TIMESTAMP NOT NULL DEFAULT NOW(),
      remarks TEXT
    );

    CREATE TABLE IF NOT EXISTS payroll_periods (
      id SERIAL PRIMARY KEY,
      period_code TEXT NOT NULL UNIQUE,
      month_year TEXT NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      payout_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      total_gross_salary NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      total_store_recovery NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      total_net_salary NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      processed_at TIMESTAMP,
      approved_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS payroll_entries (
      id SERIAL PRIMARY KEY,
      payroll_period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      basic_salary NUMERIC(12, 2) NOT NULL,
      da NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      hra NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      other_allowances NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      gross_salary NUMERIC(12, 2) NOT NULL,
      store_recovery_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      statutory_deductions NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      other_deductions NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      total_deductions NUMERIC(12, 2) NOT NULL,
      net_salary NUMERIC(12, 2) NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'PENDING',
      notes TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS whatsapp_logs (
      id SERIAL PRIMARY KEY,
      recipient_phone TEXT NOT NULL,
      recipient_name TEXT,
      message_type TEXT NOT NULL,
      reference_type TEXT,
      reference_id TEXT,
      template_name TEXT NOT NULL,
      payload JSONB,
      status TEXT NOT NULL DEFAULT 'PENDING',
      provider_message_id TEXT,
      error_message TEXT,
      sent_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS backup_logs (
      id SERIAL PRIMARY KEY,
      filename TEXT NOT NULL,
      file_path TEXT,
      file_size BIGINT NOT NULL DEFAULT 0,
      backup_type TEXT NOT NULL DEFAULT 'MANUAL',
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      record_count_summary JSONB,
      error_message TEXT,
      created_by TEXT DEFAULT 'System',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sales ADD COLUMN IF NOT EXISTS shift_id INTEGER REFERENCES pos_shifts(id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_entries_period_emp ON payroll_entries(payroll_period_id, employee_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_employee_ledger_ref ON employee_ledger(employee_id, reference_type, reference_id);

    -- Cooperative Society Enhancements (FoxPro Real Data Migration)
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS cs_no TEXT;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS grade TEXT;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'WORKER';
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS hr_no TEXT;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS share_capital NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS cum_thrift NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS thrift_deposit NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS domestic_balance NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS old_domestic_balance NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS festival_advance_balance NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS festival_month_year TEXT;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS unrecovered_dues NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS misc_deductions NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS additional_shares NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS coupon_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS direct_receipt_payments NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS current_month_bills NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ALTER COLUMN mobile DROP NOT NULL;
    ALTER TABLE employees ALTER COLUMN joining_date DROP NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_employees_cs_no ON employees(cs_no);

    -- Dual-Batch Inventory Fields
    ALTER TABLE items ADD COLUMN IF NOT EXISTS batch1_qty NUMERIC(12, 3) DEFAULT 0.000;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS batch1_rate NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS batch2_qty NUMERIC(12, 3) DEFAULT 0.000;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS batch2_rate NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS purchase_rate1 NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS purchase_rate2 NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS cgst_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS sgst_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS physical_qty NUMERIC(12, 3) DEFAULT 0.000;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS stock_value NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS purchase_valuation NUMERIC(12, 2) DEFAULT 0.00;
    CREATE INDEX IF NOT EXISTS idx_items_item_code ON items(item_code);

    -- Store Recovery Advice 10-Head Fields
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS cs_no TEXT;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS category TEXT;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS current_month_bills NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS domestic_installment NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS old_domestic NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS festival_advance NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS misc_deductions NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS unrecovered_dues NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS additional_shares NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS thrift_deposit NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS coupon_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS direct_receipt_payments NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ADD COLUMN IF NOT EXISTS total_store_deduction NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE payroll_entries ALTER COLUMN total_deductions DROP NOT NULL;
    ALTER TABLE payroll_entries ALTER COLUMN basic_salary DROP NOT NULL;
    ALTER TABLE payroll_entries ALTER COLUMN gross_salary DROP NOT NULL;
    ALTER TABLE payroll_entries ALTER COLUMN net_salary DROP NOT NULL;

    -- POS Sale Item Batch tracking
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS item_code TEXT;
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS batch_number INTEGER DEFAULT 1;

    -- User single-session tracking (auto-logout previous session on concurrent login)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS current_session_id TEXT;

    -- Vendors optional phone & category
    ALTER TABLE vendors ALTER COLUMN phone DROP NOT NULL;
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'Provisions & Groceries';

    -- Sales Returns & 14-Day Product Return Claim Enhancements
    ALTER TABLE sale_returns ADD COLUMN IF NOT EXISTS reason_category TEXT DEFAULT 'OTHER';
    ALTER TABLE sale_returns ADD COLUMN IF NOT EXISTS days_since_purchase INTEGER DEFAULT 0;

    -- Goods Receipt items expiry date tracking & safe schema alignment
    ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS expiry_date DATE;
    ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
    ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS vendor_invoice_number TEXT;

    -- Purchase Order Items separate GST rates & amounts
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS cgst_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS sgst_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS igst_rate NUMERIC(5, 2) DEFAULT 0.00;
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2) DEFAULT 0.00;

    -- FoxPro Parity Missing Fields (Vendors Pincode, Purchase Hamal/Discount/Other, Employee Special Eligi, Sale Item PurRate)
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS pincode TEXT;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS hamal_charges NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS other_charges NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS special_eligibility NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS coupon_wallet_balance NUMERIC(12, 2) DEFAULT 0.00 NOT NULL;
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS purchase_rate NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE sales ADD COLUMN IF NOT EXISTS wallet_used NUMERIC(12, 2) DEFAULT 0.00 NOT NULL;

    CREATE TABLE IF NOT EXISTS coupon_wallet_transactions (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      transaction_type TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL,
      balance_after NUMERIC(12, 2) NOT NULL,
      coupon_code TEXT,
      reference_id TEXT,
      remarks TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_coupon_wallet_tx_emp ON coupon_wallet_transactions(employee_id, created_at DESC);

    -- Sale items & Employee Invoices FoxPro 10-head snapshots
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS domestic_installment NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS old_domestic NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS festival_advance NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS misc_deductions NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS unrecovered_dues NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS additional_shares NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS thrift_deposit NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS coupon_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS direct_receipt_payments NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS gross_deduction NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE employee_invoices ADD COLUMN IF NOT EXISTS net_recovery NUMERIC(12, 2) DEFAULT 0.00;

    -- High-Performance Dashboard & Reporting Indexes
    CREATE TABLE IF NOT EXISTS daily_stock_valuations (
      id SERIAL PRIMARY KEY,
      valuation_date DATE NOT NULL UNIQUE,
      stock_value NUMERIC(14, 2) DEFAULT 0.00 NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_daily_stkval_date ON daily_stock_valuations(valuation_date DESC);

    CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_order_date ON purchase_orders(order_date DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_payment_date ON payments(payment_date DESC);
    CREATE INDEX IF NOT EXISTS idx_recovery_records_recovered_at ON recovery_records(recovered_at DESC);
    CREATE INDEX IF NOT EXISTS idx_items_current_stock ON items(current_stock);
    CREATE INDEX IF NOT EXISTS idx_items_category_id ON items(category_id);
    CREATE INDEX IF NOT EXISTS idx_items_is_active ON items(is_active);

    -- Ensure 'Others' department and designation exist
    INSERT INTO departments (code, name, is_active)
    VALUES ('OTHERS', 'Others', TRUE)
    ON CONFLICT (code) DO NOTHING;

    INSERT INTO designations (department_id, title, is_active)
    SELECT d.id, 'Others', TRUE
    FROM departments d
    WHERE d.code = 'OTHERS'
    AND NOT EXISTS (SELECT 1 FROM designations WHERE title = 'Others');

    -- Ensure default item categories exist
    INSERT INTO item_categories (code, name, description, is_active)
    VALUES 
      ('PROVISIONS', 'Provisions & Groceries', 'Flour, rice, pulses, spices, oils, staples', TRUE),
      ('DAIRY', 'Dairy & Refrigerated', 'Milk, curd, butter, ghee, paneer, cheese', TRUE),
      ('SNACKS', 'Beverages & Snacks', 'Tea, coffee, biscuits, drinks, snacks, confectioneries', TRUE),
      ('PERSONAL', 'Personal Care & Hygiene', 'Soaps, shampoos, detergents, oral care, cosmetics', TRUE),
      ('STATIONERY', 'Stationery & Household', 'Stationery, office supplies, household essentials, pooja items', TRUE)
    ON CONFLICT (code) DO NOTHING;

    -- Categorize unassigned inventory items based on standard commodity keywords
    UPDATE items SET category_id = (SELECT id FROM item_categories WHERE code = 'DAIRY' LIMIT 1)
    WHERE category_id IS NULL AND name ~* '\\y(MILK|CURD|BUTTER|PANEER|GHEE|CHEESE|YOGURT|DAIRY)\\y';

    UPDATE items SET category_id = (SELECT id FROM item_categories WHERE code = 'SNACKS' LIMIT 1)
    WHERE category_id IS NULL AND name ~* '\\y(TEA|COFFEE|BISCUIT|BISCUITS|BISKET|COOKIES|JUICE|DRINK|SODA|COLA|MIXTURE|CHEGODI|CHIPS|FRIES|NAMKEEN|CHOCOLATE|CANDY|HORLICKS|BOOST|BOURNVITA|COMPLAN|WATER|SNACK|SNACKS|RUSK|WAFER|NOODLES|MAGGI|PASTA|JAM|SAUCE|KETCHUP|LADDU|BURFI|CHIKKI|CAKE|SWEET|SWEETS|GULAB|JAMUN|HALWA)\\y';

    UPDATE items SET category_id = (SELECT id FROM item_categories WHERE code = 'PERSONAL' LIMIT 1)
    WHERE category_id IS NULL AND name ~* '\\y(SOAP|SHAMPOO|PASTE|TOOTHPASTE|TOOTHBRUSH|BRUSH|CREAM|LOTION|POWDER|TALC|DEO|PERFUME|DETERGENT|SURF|RIN|ARIEL|TIDE|VIM|HARPIC|COLIN|LIZOL|DETTOL|SAVLON|SANITIZER|WASH|WASHING|CLEANER|SHAVING|BLADE|RAZOR|HAIR|COLOGNE|BODYWASH|DIAPER|NAPKIN|SENSODYNE|COLGATE|PEPSODENT|CLOSEUP|DOVE|LUX|LIFEBUOY|HAMAM|CINTHOL|MEDIMIX|PEARS|SANTOOR|FIAMA|DENVER|AXE|FOGG|NEVIA|NIVEA|VASELINE|FAIR|GLOW|PONDS|HIMALAYA)\\y';

    UPDATE items SET category_id = (SELECT id FROM item_categories WHERE code = 'STATIONERY' LIMIT 1)
    WHERE category_id IS NULL AND name ~* '\\y(NOTEBOOK|BOOK|PEN|PENCIL|ERASER|SHARPENER|SCALE|REGISTER|PAPER|FILE|FOLDER|BATTERY|PENCELL|BULB|BROOM|MOP|BUCKET|MUG|PLASTIC|MATCH|CANDLE|AGARBATTI|DHOOP|FOIL|SCISSORS|TAPE|GLUE|STATIONERY|OFFICE|UMBRELLA|LOCK|BULB|LED|TORCH|KHARPOORAM|POOJA|CAMPHOR|WIC|WICKS)\\y';

    UPDATE items SET category_id = (SELECT id FROM item_categories WHERE code = 'PROVISIONS' LIMIT 1)
    WHERE category_id IS NULL;

    -- Phase 2: Cooperative Double-Entry Accounting & Member Scheme Sub-Ledgers
    CREATE TABLE IF NOT EXISTS account_heads (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_group TEXT NOT NULL,
      sub_group TEXT NOT NULL DEFAULT 'OTHER',
      opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      opening_type TEXT NOT NULL DEFAULT 'DR',
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS account_vouchers (
      id SERIAL PRIMARY KEY,
      voucher_number TEXT NOT NULL UNIQUE,
      voucher_date DATE NOT NULL,
      voucher_type TEXT NOT NULL,
      narration TEXT,
      party_type TEXT,
      party_id INTEGER,
      party_name TEXT,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      reference_no TEXT,
      total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_account_vouchers_date ON account_vouchers(voucher_date DESC);

    CREATE TABLE IF NOT EXISTS account_voucher_lines (
      id SERIAL PRIMARY KEY,
      voucher_id INTEGER NOT NULL REFERENCES account_vouchers(id) ON DELETE CASCADE,
      account_head_id INTEGER NOT NULL REFERENCES account_heads(id),
      debit_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      credit_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
      line_narration TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_account_voucher_lines_head ON account_voucher_lines(account_head_id);

    CREATE TABLE IF NOT EXISTS member_scheme_accounts (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      scheme_type TEXT NOT NULL,
      account_no TEXT,
      principal_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      interest_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
      monthly_installment NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      current_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      start_date DATE,
      maturity_date DATE,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      remarks TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_member_scheme_emp ON member_scheme_accounts(employee_id, scheme_type);

    CREATE TABLE IF NOT EXISTS member_scheme_transactions (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      scheme_type TEXT NOT NULL,
      tx_date DATE NOT NULL,
      tx_type TEXT NOT NULL,
      debit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      credit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      balance_after NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      reference_no TEXT,
      remarks TEXT,
      created_by INTEGER,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_member_scheme_tx_emp ON member_scheme_transactions(employee_id, scheme_type, tx_date DESC);

    -- Seed Standard Cooperative Chart of Accounts
    INSERT INTO account_heads (code, name, account_group, sub_group, opening_balance, opening_type, is_system)
    VALUES
      ('1001', 'Cash in Hand (Main Counter)', 'ASSET', 'CASH', 0.00, 'DR', TRUE),
      ('1002', 'Bank Account - SBI Current A/c', 'ASSET', 'BANK', 0.00, 'DR', TRUE),
      ('1003', 'Bank Account - Co-op / Other Bank', 'ASSET', 'BANK', 0.00, 'DR', TRUE),
      ('1101', 'Sundry Debtors (Corporate & Contract Jobs)', 'ASSET', 'DEBTORS', 0.00, 'DR', TRUE),
      ('1102', 'Member Store Credit Receivable', 'ASSET', 'DEBTORS', 0.00, 'DR', TRUE),
      ('1201', 'Homeneeds Loans Receivable', 'ASSET', 'LOAN', 0.00, 'DR', TRUE),
      ('1202', 'Vehicle Loans Receivable', 'ASSET', 'LOAN', 0.00, 'DR', TRUE),
      ('1301', 'Closing Stock Inventory', 'ASSET', 'STOCK', 0.00, 'DR', TRUE),
      ('2001', 'Member Share Capital A/c', 'LIABILITY', 'CAPITAL', 0.00, 'CR', TRUE),
      ('2002', 'Member Thrift Deposit A/c', 'LIABILITY', 'DEPOSIT', 0.00, 'CR', TRUE),
      ('2003', 'Member Additional Thrift A/c', 'LIABILITY', 'DEPOSIT', 0.00, 'CR', TRUE),
      ('2004', 'Member Fixed Deposits A/c', 'LIABILITY', 'DEPOSIT', 0.00, 'CR', TRUE),
      ('2005', 'Homeneeds Loan 10% Deposit A/c', 'LIABILITY', 'DEPOSIT', 0.00, 'CR', TRUE),
      ('2006', 'Vehicle Loan 10% Deposit A/c', 'LIABILITY', 'DEPOSIT', 0.00, 'CR', TRUE),
      ('2101', 'Sundry Creditors (Vendors)', 'LIABILITY', 'CREDITORS', 0.00, 'CR', TRUE),
      ('3001', 'Store Retail & Credit Sales', 'INCOME', 'SALES', 0.00, 'CR', TRUE),
      ('3002', 'Interest & Misc Store Income', 'INCOME', 'OTHER', 0.00, 'CR', TRUE),
      ('4001', 'Store Goods Purchases A/c', 'EXPENSE', 'PURCHASE', 0.00, 'DR', TRUE),
      ('5001', 'Establishment - Staff Salaries & Wages', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE),
      ('5002', 'Establishment - Electricity & Water', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE),
      ('5003', 'Establishment - Rent, Rates & Taxes', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE),
      ('5004', 'Establishment - Printing & Stationery', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE),
      ('5005', 'Establishment - Hamal & Freight Charges', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE),
      ('5006', 'Establishment - Repairs, Audit & Misc', 'EXPENSE', 'ESTABLISHMENT', 0.00, 'DR', TRUE)
    ON CONFLICT (code) DO NOTHING;
  `;

  await executeScript(ddl);
}
