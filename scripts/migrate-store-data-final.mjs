import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const serverRequire = createRequire(path.join(rootDir, 'apps/server/package.json'));
const dotenv = serverRequire('dotenv');
const pg = serverRequire('pg');
const { PGlite } = serverRequire('@electric-sql/pglite');

dotenv.config({ path: path.join(rootDir, 'apps/server/.env') });

const FINAL_DIR = path.join(rootDir, 'store_data_final');
const LEGACY_DIR = process.env.FOXPRO_DIR || 'C:\\Users\\naidu\\CFECC Stores data';

console.log('====================================================');
console.log(' CFECC Phase 1: FINAL Client Data Migration');
console.log(' Source Folder:', FINAL_DIR);
console.log(' Action: Purge Existing Data & Ingest Final DBFs');
console.log('====================================================\n');

function parseDbfHeader(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const hdr = Buffer.alloc(32);
  fs.readSync(fd, hdr, 0, 32, 0);
  const numRecords = hdr.readUInt32LE(4);
  const headerLen = hdr.readUInt16LE(8);
  const recordLen = hdr.readUInt16LE(10);

  const hdrBuf = Buffer.alloc(headerLen);
  fs.readSync(fd, hdrBuf, 0, headerLen, 0);
  fs.closeSync(fd);

  const fields = [];
  let offset = 32;
  let cursor = 1;
  while (offset < headerLen && hdrBuf[offset] !== 0x0D) {
    const name = hdrBuf.slice(offset, offset + 11).toString('ascii').replace(/\0/g, '').trim();
    const type = String.fromCharCode(hdrBuf[offset + 11]);
    const length = hdrBuf[offset + 16];
    fields.push({ name, type, length, start: cursor });
    cursor += length;
    offset += 32;
  }
  return { numRecords, headerLen, recordLen, fields };
}

function parseDbf(filePath, maxRecords = Infinity) {
  if (!fs.existsSync(filePath)) throw new Error(`DBF not found: ${filePath}`);
  const buf = fs.readFileSync(filePath);
  const numRecords = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);

  const fields = [];
  let offset = 32;
  let cursor = 1;
  while (offset < headerLen && buf[offset] !== 0x0D) {
    const name = buf.slice(offset, offset + 11).toString('ascii').replace(/\0/g, '').trim();
    const type = String.fromCharCode(buf[offset + 11]);
    const length = buf[offset + 16];
    fields.push({ name, type, length, start: cursor });
    cursor += length;
    offset += 32;
  }

  const records = [];
  const limit = Math.min(numRecords, maxRecords);
  for (let i = 0; i < limit; i++) {
    const pos = headerLen + i * recordLen;
    if (pos + recordLen > buf.length) break;
    if (buf[pos] === 0x2A) continue; // skip deleted
    const rec = { _index: i + 1 };
    for (const f of fields) {
      rec[f.name] = buf.slice(pos + f.start, pos + f.start + f.length).toString('latin1').trim();
    }
    records.push(rec);
  }
  return records;
}

function scanTransForBills(filePath, targetBillSet) {
  if (!fs.existsSync(filePath)) return [];
  const { numRecords, headerLen, recordLen, fields } = parseDbfHeader(filePath);
  const tbillField = fields.find(f => f.name === 'TBILLNO');
  if (!tbillField) return [];

  const fd = fs.openSync(filePath, 'r');
  const CHUNK_RECS = 5000;
  const chunkBuf = Buffer.alloc(CHUNK_RECS * recordLen);
  const matched = [];

  let processed = 0;
  while (processed < numRecords) {
    const toRead = Math.min(CHUNK_RECS, numRecords - processed);
    const bytesRead = fs.readSync(fd, chunkBuf, 0, toRead * recordLen, headerLen + processed * recordLen);
    const recsRead = Math.floor(bytesRead / recordLen);

    for (let i = 0; i < recsRead; i++) {
      const base = i * recordLen;
      if (chunkBuf[base] === 0x2A) continue;
      const billStr = chunkBuf.slice(base + tbillField.start, base + tbillField.start + tbillField.length).toString('latin1').trim();
      if (!targetBillSet.has(billStr)) continue;

      const rec = {};
      for (const f of fields) {
        rec[f.name] = chunkBuf.slice(base + f.start, base + f.start + f.length).toString('latin1').trim();
      }
      matched.push(rec);
    }
    processed += recsRead;
    if (recsRead === 0) break;
  }
  fs.closeSync(fd);
  return matched;
}

function formatDbfDate(raw, fallback = '2026-12-21') {
  if (raw && raw.length === 8 && /^\d+$/.test(raw)) {
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }
  return fallback;
}

async function migrateDatabase(db, dbLabel) {
  console.log(`\n>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>`);
  console.log(` Migrating FINAL Data on [${dbLabel}]...`);
  console.log(`<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<`);

  // 1. Purge existing data cleanly
  console.log('\n[Step 1/9] Purging existing data...');
  await db.query(`
    UPDATE users SET employee_id = NULL,
      full_name = CASE
        WHEN username = 'admin' THEN 'CFECC Administrator'
        WHEN username = 'manager' THEN 'Store Manager'
        WHEN username = 'cashier' THEN 'Store Cashier'
        ELSE full_name
      END;
  `).catch(() => {});

  const purgeTables = [
    'whatsapp_logs', 'audit_logs', 'sale_returns', 'sale_items', 'sales', 'pos_shifts',
    'vendor_payments', 'purchase_invoices', 'goods_receipt_items', 'goods_receipts',
    'purchase_order_items', 'purchase_orders', 'recovery_records', 'payments',
    'employee_invoices', 'employee_ledger', 'payroll_entries', 'payroll_periods',
    'billing_periods', 'employee_salaries', 'employee_bank_details', 'employee_documents',
    'stock_movements', 'item_price_history', 'items', 'vendors', 'employees',
    'historical_vat_returns', 'historical_stock_adjustment_items', 'historical_stock_adjustments',
    'daily_stock_valuations'
  ];
  for (const t of purgeTables) {
    await db.query(`DELETE FROM "${t}";`).catch(() => {});
  }
  console.log('✓ Purged existing data.');

  // 2. Ensure schema columns/tables
  console.log('\n[Step 2/9] Verifying schema...');
  await db.query(`
    CREATE TABLE IF NOT EXISTS daily_stock_valuations (
      id SERIAL PRIMARY KEY,
      valuation_date DATE NOT NULL UNIQUE,
      stock_value NUMERIC(14, 2) DEFAULT 0.00 NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS historical_vat_returns (
      id SERIAL PRIMARY KEY, month_code VARCHAR(10) NOT NULL UNIQUE,
      pur0 NUMERIC(15,2) DEFAULT 0, sales0 NUMERIC(15,2) DEFAULT 0,
      pur3 NUMERIC(15,2) DEFAULT 0, sales3 NUMERIC(15,2) DEFAULT 0,
      pur5 NUMERIC(15,2) DEFAULT 0, sales5 NUMERIC(15,2) DEFAULT 0,
      pur12 NUMERIC(15,2) DEFAULT 0, sales12 NUMERIC(15,2) DEFAULT 0,
      pur18 NUMERIC(15,2) DEFAULT 0, sales18 NUMERIC(15,2) DEFAULT 0,
      pur28 NUMERIC(15,2) DEFAULT 0, sales28 NUMERIC(15,2) DEFAULT 0,
      pur40 NUMERIC(15,2) DEFAULT 0, sales40 NUMERIC(15,2) DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS historical_stock_adjustments (
      id SERIAL PRIMARY KEY, bill_number INTEGER NOT NULL UNIQUE,
      emp_no VARCHAR(50), cs_no VARCHAR(50), item_count INTEGER DEFAULT 0,
      total_amount NUMERIC(15,2) DEFAULT 0, bill_date DATE, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS historical_stock_adjustment_items (
      id SERIAL PRIMARY KEY, bill_number INTEGER NOT NULL,
      item_no VARCHAR(50), item_code VARCHAR(50), quantity NUMERIC(12,2) DEFAULT 0,
      rate NUMERIC(12,2) DEFAULT 0, amount NUMERIC(15,2) DEFAULT 0,
      item_date DATE, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE employees ALTER COLUMN mobile DROP NOT NULL;
    ALTER TABLE employees ALTER COLUMN joining_date DROP NOT NULL;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS special_eligibility NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE vendors ALTER COLUMN phone DROP NOT NULL;
    ALTER TABLE vendors ADD COLUMN IF NOT EXISTS pincode TEXT;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS hamal_charges NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE purchase_invoices ADD COLUMN IF NOT EXISTS other_charges NUMERIC(12, 2) DEFAULT 0.00;
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS item_code TEXT;
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS batch_number INTEGER DEFAULT 1;
    ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS purchase_rate NUMERIC(12, 2) DEFAULT 0.00;
  `);

  // 3. Ingest STMAS.DBF (1,910 items)
  console.log('\n[Step 3/9] Ingesting STMAS.DBF...');
  const stmasRecords = parseDbf(path.join(FINAL_DIR, 'STMAS.DBF'));
  const seenItemCodes = new Set();
  for (let i = 0; i < stmasRecords.length; i += 50) {
    const chunk = stmasRecords.slice(i, i + 50);
    const values = [];
    const placeholders = [];
    let p = 1;
    for (const r of chunk) {
      let itemCode = r.SITEM;
      if (!itemCode) continue;
      if (seenItemCodes.has(itemCode)) itemCode = `${itemCode}-B`;
      seenItemCodes.add(itemCode);

      const name = r.SNAME || `Item ${itemCode}`;
      let qty1 = parseFloat(r.SQTY1) || 0;
      let rate1 = parseFloat(r.SRATE1) || 0;
      let qty2 = parseFloat(r.SQTY2) || 0;
      let rate2 = parseFloat(r.SRATE2) || 0;
      let prate1 = parseFloat(r.PRATE1) || 0;
      let prate2 = parseFloat(r.PRATE2) || 0;

      if (qty1 === 0 && qty2 > 0) {
        qty1 = qty2;
        rate1 = rate2 > 0 ? rate2 : rate1;
        prate1 = prate2 > 0 ? prate2 : prate1;
        qty2 = 0; rate2 = 0; prate2 = 0;
      }

      const totalQty = qty1 + qty2;
      const sellingPrice = (qty1 > 0 && rate1 > 0) ? rate1 : (qty2 > 0 && rate2 > 0) ? rate2 : (rate1 || rate2 || 0);
      const purchasePrice = (qty1 > 0 && prate1 > 0) ? prate1 : (qty2 > 0 && prate2 > 0) ? prate2 : (prate1 || prate2 || 0);
      const stockVal = Math.round(((qty1 * (rate1 || sellingPrice)) + (qty2 * (rate2 || sellingPrice))) * 100) / 100;
      const purVal = Math.round(((qty1 * (prate1 || purchasePrice)) + (qty2 * (prate2 || purchasePrice))) * 100) / 100;
      const cgst = parseFloat(r.CGST) || 0;
      const sgst = parseFloat(r.SGST) || 0;
      const vat = parseFloat(r.VAT) || 0;
      const taxRate = (cgst + sgst) > 0 ? (cgst + sgst) : vat;
      const igst = taxRate;
      const rol = parseFloat(r.ROL) || 10;

      placeholders.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},5,$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},true,NOW())`);
      values.push(
        itemCode, name, purchasePrice, sellingPrice, sellingPrice,
        totalQty, rol, taxRate, r.HSNNO || null,
        qty1, rate1, qty2, rate2,
        prate1, prate2, cgst, sgst, igst, vat,
        totalQty, stockVal, purVal
      );
    }
    if (placeholders.length > 0) {
      await db.query(`
        INSERT INTO items (
          item_code, name, purchase_price, selling_price, employee_price,
          current_stock, min_stock, reorder_level, tax_rate, hsn_code,
          batch1_qty, batch1_rate, batch2_qty, batch2_rate,
          purchase_rate1, purchase_rate2, cgst_rate, sgst_rate, igst_rate, vat_rate,
          physical_qty, stock_value, purchase_valuation, is_active, updated_at
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT (item_code) DO UPDATE SET
          name = EXCLUDED.name, purchase_price = EXCLUDED.purchase_price,
          selling_price = EXCLUDED.selling_price, current_stock = EXCLUDED.current_stock,
          batch1_qty = EXCLUDED.batch1_qty, batch1_rate = EXCLUDED.batch1_rate,
          batch2_qty = EXCLUDED.batch2_qty, batch2_rate = EXCLUDED.batch2_rate,
          updated_at = NOW();
      `, values);
    }
  }
  console.log(`✓ Ingested ${stmasRecords.length} items.`);

  // 4. Ingest VENDOR.DBF (276 vendors)
  console.log('\n[Step 4/9] Ingesting VENDOR.DBF...');
  const vendorRecords = parseDbf(path.join(FINAL_DIR, 'VENDOR.DBF'));
  for (let i = 0; i < vendorRecords.length; i += 50) {
    const chunk = vendorRecords.slice(i, i + 50);
    const values = [];
    const placeholders = [];
    let p = 1;
    for (let j = 0; j < chunk.length; j++) {
      const v = chunk[j];
      const code = v.VENDCODE || `VND-${String(i + j + 1).padStart(3, '0')}`;
      const name = v.VENDNAME || `Supplier ${code}`;
      const address = [v.VENDADR1, v.VENDADR2, v.VENDADR3].filter(Boolean).join(', ') || null;
      placeholders.push(`($${p++},$${p++},$${p++},'Visakhapatnam','Andhra Pradesh',$${p++},$${p++},$${p++},true,NOW())`);
      values.push(code, name, address, v.PINCODE || null, v.TELNO || '', v.GSTNO || null);
    }
    if (placeholders.length > 0) {
      await db.query(`
        INSERT INTO vendors (vendor_code, name, address, city, state, pincode, phone, gstin, is_active, updated_at)
        VALUES ${placeholders.join(',')}
        ON CONFLICT (vendor_code) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address, pincode = EXCLUDED.pincode, phone = EXCLUDED.phone, gstin = EXCLUDED.gstin;
      `, values);
    }
  }
  console.log(`✓ Ingested ${vendorRecords.length} vendors.`);

  const vendRows = (await db.query(`SELECT id, vendor_code FROM vendors`, [])).rows || [];
  const vendorMap = new Map(vendRows.map(v => [v.vendor_code, v.id]));
  const defaultVendorId = vendRows[0]?.id || 1;

  // 5. Ingest EMPMAST.DBF (685 members)
  console.log('\n[Step 5/9] Ingesting EMPMAST.DBF...');
  const empRecords = parseDbf(path.join(FINAL_DIR, 'EMPMAST.DBF'));
  for (let i = 0; i < empRecords.length; i += 50) {
    const chunk = empRecords.slice(i, i + 50);
    const values = [];
    const placeholders = [];
    let p = 1;
    for (let j = 0; j < chunk.length; j++) {
      const e = chunk[j];
      if ((!e.ENO && !e.NAME) || e.ENO === '99999999') continue;
      let empCode = e.ENO;
      const csNo = e.CSNO || null;
      if (!empCode) empCode = csNo ? `CFE-${csNo}` : `EMP-${String(i + j + 1).padStart(4, '0')}`;

      const fullName = e.NAME || `Member ${csNo || empCode}`;
      const parts = fullName.split(' ');
      const firstName = parts[0] || fullName;
      const lastName = parts.slice(1).join(' ') || '.';
      // FoxPro Categories: '1' = M Staff ('STAFF'), '2'/'3' = NM Staff ('WORKER'), '0'/'' = Corporate/Club ('INSTITUTIONAL')
      const category = e.CATEGORY === '1' ? 'STAFF' : (e.CATEGORY === '2' || e.CATEGORY === '3') ? 'WORKER' : 'INSTITUTIONAL';
      const grade = e.CATEGORY === '1' ? 'M' : (e.CATEGORY === '2' || e.CATEGORY === '3') ? 'NM' : 'Corp';

      const shareCap = parseFloat(e.SHARECAP) || 0;
      const cumThrift = parseFloat(e.CUMTHRIFT) || 0;
      const thrift = parseFloat(e.THRIFT) || 0;
      const creditLimit = parseFloat(e.ELIGI) || 10000;
      const specialEligibility = parseFloat(e.SPLELGI) || 0;
      const coupAmt = parseFloat(e.COUPAMT) || 0;
      const billAmt = parseFloat(e.BILLAMT) || 0;
      const domestic = parseFloat(e.DOMESTIC) || 0;
      const oldDome = parseFloat(e.OLDDOME) || 0;
      const fest = parseFloat(e.FEST) || 0;
      const festMmYy = e.FESTMMYY || null;
      const miscDed = parseFloat(e.MISCDED) || 0;
      const unrec = parseFloat(e.UNREC) || 0;
      const recPay = parseFloat(e.RECPAY) || 0;
      const addShare = parseFloat(e.ADDSHARE) || 0;

      // FoxPro formula: wamt = eligi - billamt - unrec + recpay
      const availableCredit = Math.max(0, creditLimit - billAmt - unrec + recPay);
      const doj = formatDbfDate(e.DOJ, null);

      placeholders.push(`($${p++},$${p++},$${p++},'', $${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},true,$${p++},$${p++},$${p++},$${p++},$${p++},'ACTIVE','PERMANENT',25,NOW())`);
      values.push(
        empCode, firstName, lastName, csNo, category, grade,
        shareCap, cumThrift, thrift, domestic, oldDome,
        fest, festMmYy, unrec, miscDed,
        addShare, coupAmt, recPay, billAmt,
        creditLimit, specialEligibility, billAmt, availableCredit, doj
      );
    }
    if (placeholders.length > 0) {
      await db.query(`
        INSERT INTO employees (
          employee_code, first_name, last_name, mobile, cs_no, category, grade,
          share_capital, cum_thrift, thrift_deposit, domestic_balance, old_domestic_balance,
          festival_advance_balance, festival_month_year, unrecovered_dues, misc_deductions,
          additional_shares, coupon_amount, direct_receipt_payments, current_month_bills,
          credit_enabled, credit_limit, special_eligibility, current_outstanding, available_credit,
          joining_date, employment_status, employment_type, billing_cycle_day, updated_at
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT (employee_code) DO UPDATE SET
          first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
          cs_no = EXCLUDED.cs_no, category = EXCLUDED.category, grade = EXCLUDED.grade,
          credit_limit = EXCLUDED.credit_limit, special_eligibility = EXCLUDED.special_eligibility,
          current_outstanding = EXCLUDED.current_outstanding, available_credit = EXCLUDED.available_credit, updated_at = NOW();
      `, values);
    }
  }
  console.log(`✓ Ingested ${empRecords.length} employees.`);

  const empRows = (await db.query(`SELECT id, employee_code, cs_no, category, first_name, last_name FROM employees`, [])).rows || [];
  const empCodeToRow = new Map(empRows.map(e => [e.employee_code, e]));
  const csNoToRow = new Map(empRows.filter(e => e.cs_no && e.cs_no !== '0').map(e => [e.cs_no, e]));

  // 6. Ingest PURMAST.DBF (Latest 1,500 purchase bills up to 2026-12-19)
  console.log('\n[Step 6/9] Ingesting PURMAST.DBF...');
  const purRecords = parseDbf(path.join(FINAL_DIR, 'PURMAST.DBF'));
  const activePurchases = purRecords.filter(r => (r.BILLDATE || '').startsWith('2026'));
  const activeBillCodes = new Set(activePurchases.map(p => p.BILLCODE));

  for (let i = 0; i < activePurchases.length; i += 50) {
    const chunk = activePurchases.slice(i, i + 50);
    const poVals = [], poPh = [];
    let p = 1;
    for (const r of chunk) {
      const billCode = r.BILLCODE || String(r._index);
      const poNum = `PO-${billCode.padStart(5, '0')}`;
      const vendorId = vendorMap.get(r.VENDOR) || defaultVendorId;
      const invDate = formatDbfDate(r.BILLDATE, '2026-12-19');
      const subtotal = parseFloat(r.GROSSAMT) || 0;
      const taxAmt = parseFloat(r.TAX) || 0;
      const totalAmt = parseFloat(r.INVAMT) || (subtotal + taxAmt);
      poPh.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},'COMPLETED',$${p++},NOW())`);
      poVals.push(poNum, vendorId, invDate, invDate, subtotal, taxAmt, totalAmt, `Invoice: ${r.INVNO || billCode}`);
    }
    if (poPh.length > 0) {
      await db.query(`
        INSERT INTO purchase_orders (po_number, vendor_id, order_date, expected_delivery_date, subtotal, tax_amount, total_amount, status, notes, created_at)
        VALUES ${poPh.join(',')} ON CONFLICT (po_number) DO NOTHING;
      `, poVals);
    }
  }
  const poRows = (await db.query(`SELECT id, po_number, vendor_id FROM purchase_orders`, [])).rows || [];
  const poMap = new Map(poRows.map(p => [p.po_number, p]));

  for (let i = 0; i < activePurchases.length; i += 50) {
    const chunk = activePurchases.slice(i, i + 50);
    const grnVals = [], grnPh = [];
    let p = 1;
    for (const r of chunk) {
      const billCode = r.BILLCODE || String(r._index);
      const po = poMap.get(`PO-${billCode.padStart(5, '0')}`);
      const grnNum = `GRN-${billCode.padStart(5, '0')}`;
      const invDate = formatDbfDate(r.BILLDATE, '2026-12-19');
      grnPh.push(`($${p++},$${p++},$${p++},$${p++},$${p++},'AP 31 TT 9999','VERIFIED','Verified inward receipt',NOW())`);
      grnVals.push(grnNum, po?.id || null, po?.vendor_id || defaultVendorId, invDate, r.INVNO || billCode);
    }
    if (grnPh.length > 0) {
      await db.query(`
        INSERT INTO goods_receipts (grn_number, po_id, vendor_id, receipt_date, delivery_challan_number, vehicle_number, status, notes, created_at)
        VALUES ${grnPh.join(',')} ON CONFLICT (grn_number) DO NOTHING;
      `, grnVals);
    }
  }
  const grnRows = (await db.query(`SELECT id, grn_number FROM goods_receipts`, [])).rows || [];
  const grnMap = new Map(grnRows.map(g => [g.grn_number, g.id]));

  for (let i = 0; i < activePurchases.length; i += 50) {
    const chunk = activePurchases.slice(i, i + 50);
    const piVals = [], piPh = [];
    let p = 1;
    for (const r of chunk) {
      const billCode = r.BILLCODE || String(r._index);
      const sysBillNo = `PINV-${billCode.padStart(5, '0')}`;
      const grnId = grnMap.get(`GRN-${billCode.padStart(5, '0')}`) || null;
      const vendorId = vendorMap.get(r.VENDOR) || defaultVendorId;
      const invDate = formatDbfDate(r.BILLDATE, '2026-12-19');
      const subtotal = parseFloat(r.GROSSAMT) || 0;
      const taxAmt = parseFloat(r.TAX) || 0;
      const hamal = parseFloat(r.HAMAL) || 0;
      const disc = parseFloat(r.DISCOUNT) || 0;
      const othAmt = parseFloat(r.OTHAMT) || 0;
      const totalAmt = parseFloat(r.INVAMT) || (subtotal + taxAmt - hamal - disc + othAmt);
      piPh.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},'PAID',NOW())`);
      piVals.push(r.INVNO || billCode, sysBillNo, vendorId, grnId, invDate, subtotal, taxAmt, hamal, disc, othAmt, totalAmt, totalAmt);
    }
    if (piPh.length > 0) {
      await db.query(`
        INSERT INTO purchase_invoices (invoice_number, system_bill_number, vendor_id, grn_id, invoice_date, subtotal, tax_amount, hamal_charges, discount_amount, other_charges, total_amount, paid_amount, status, created_at)
        VALUES ${piPh.join(',')} ON CONFLICT (system_bill_number) DO NOTHING;
      `, piVals);
    }
  }
  console.log(`✓ Ingested ${activePurchases.length} 2026 purchase bills.`);

  // Optional PURDETL.DBF from legacy dir if available for matching 2026 bills
  const legacyPurDetl = path.join(LEGACY_DIR, 'PURDETL.DBF');
  const itemRows = (await db.query(`SELECT id, item_code, tax_rate, cgst_rate, sgst_rate, igst_rate FROM items`, [])).rows || [];
  const itemMap = new Map(itemRows.map(it => [it.item_code, it]));
  const defaultItem = itemRows[0] || { id: 1, tax_rate: 0, cgst_rate: 0, sgst_rate: 0, igst_rate: 0 };

  if (fs.existsSync(legacyPurDetl)) {
    const detlRecords = parseDbf(legacyPurDetl).filter(d => activeBillCodes.has(d.BILLCODE));
    for (let i = 0; i < detlRecords.length; i += 200) {
      const chunk = detlRecords.slice(i, i + 200);
      const poVals = [], poPh = [], grnVals = [], grnPh = [];
      let pIdx = 1, gIdx = 1;
      for (const d of chunk) {
        const po = poMap.get(`PO-${d.BILLCODE.padStart(5, '0')}`);
        const grnId = grnMap.get(`GRN-${d.BILLCODE.padStart(5, '0')}`);
        if (!po || !grnId) continue;
        const itm = itemMap.get(d.ITEMCODE) || defaultItem;
        const qty = parseFloat(d.QTY) || 1;
        const purRate = parseFloat(d.PURRATE) || 0;
        const amt = parseFloat(d.AMT) || (qty * purRate);
        const cgstR = parseFloat(itm.cgst_rate) || 0;
        const sgstR = parseFloat(itm.sgst_rate) || 0;
        const igstR = parseFloat(itm.igst_rate) || 0;
        const taxR = parseFloat(itm.tax_rate) || (cgstR + sgstR);
        const lineTax = amt * (taxR / 100);
        poPh.push(`($${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++})`);
        poVals.push(po.id, itm.id, qty, qty, purRate, taxR, lineTax, amt + lineTax, cgstR, sgstR, igstR, amt * (cgstR / 100), amt * (sgstR / 100), 0);
        grnPh.push(`($${gIdx++},$${gIdx++},$${gIdx++},$${gIdx++},0,$${gIdx++})`);
        grnVals.push(grnId, itm.id, qty, qty, purRate);
      }
      if (poPh.length > 0) {
        await db.query(`INSERT INTO purchase_order_items (po_id, item_id, ordered_qty, received_qty, unit_price, tax_rate, tax_amount, total_price, cgst_rate, sgst_rate, igst_rate, cgst_amount, sgst_amount, igst_amount) VALUES ${poPh.join(',')};`, poVals);
        await db.query(`INSERT INTO goods_receipt_items (grn_id, item_id, received_qty, accepted_qty, rejected_qty, unit_cost) VALUES ${grnPh.join(',')};`, grnVals);
      }
    }
    console.log(`✓ Ingested ${detlRecords.length} PO/GRN line items from PURDETL.DBF.`);
  }

  // 7. Ingest TRNMAST.DBF + TRANS.DBF (Latest 2,500 POS bills WITH full item lines!)
  console.log('\n[Step 7/9] Ingesting TRNMAST.DBF + TRANS.DBF (Latest 2,500 POS bills with line items)...');
  const trnMeta = parseDbfHeader(path.join(FINAL_DIR, 'TRNMAST.DBF'));
  const allTrn = parseDbf(path.join(FINAL_DIR, 'TRNMAST.DBF'));
  const recentTrn = allTrn.slice(Math.max(0, allTrn.length - 2500));
  const targetBillSet = new Set(recentTrn.map(t => t.BILLNO).filter(Boolean));

  for (let i = 0; i < recentTrn.length; i += 50) {
    const chunk = recentTrn.slice(i, i + 50);
    const values = [], ph = [];
    let p = 1;
    for (const t of chunk) {
      const billNo = t.BILLNO || String(t._index);
      const invNo = `INV-${billNo.padStart(6, '0')}`;
      const emp = empCodeToRow.get(t.EMPNO) || csNoToRow.get(t.CSNO) || null;
      const isCancelled = t.STATUS === 'C';
      const totalAmt = parseFloat(t.BILLAMT) || 0;
      const vat = parseFloat(t.VAT) || 0;
      const subtotal = Math.max(0, totalAmt - vat);
      const saleDate = formatDbfDate(t.BILLDATE, '2026-12-21');

      const saleType = emp ? 'EMPLOYEE_CREDIT' : 'CASH';
      const customerName = emp ? `${emp.first_name} ${emp.last_name}`.trim() : `Coupon / Non-Member (${t.EMPNO || 'Walk-in'})`;
      const payStatus = isCancelled ? 'CANCELLED' : 'COMPLETED';

      ph.push(`($${p++},$${p++},$${p++},$${p++},$${p++},0.00,$${p++},$${p++},$${p++},$${p++},$${p++}::timestamp)`);
      values.push(invNo, saleType, emp ? emp.id : null, customerName, subtotal, vat, totalAmt, saleType, payStatus, `${saleDate} 10:00:00`);
    }
    if (ph.length > 0) {
      await db.query(`
        INSERT INTO sales (invoice_number, sale_type, employee_id, customer_name, subtotal, discount_amount, tax_amount, total_amount, payment_mode, payment_status, created_at)
        VALUES ${ph.join(',')} ON CONFLICT (invoice_number) DO NOTHING;
      `, values);
    }
  }

  const saleRows = (await db.query(`SELECT id, invoice_number, employee_id, total_amount, created_at, payment_status FROM sales`, [])).rows || [];
  const invToSale = new Map(saleRows.map(s => [s.invoice_number, s]));

  // Stream TRANS.DBF for matching line items
  const transMatches = scanTransForBills(path.join(FINAL_DIR, 'TRANS.DBF'), targetBillSet);
  console.log(`Found ${transMatches.length} line items in TRANS.DBF for the latest ${recentTrn.length} bills.`);

  for (let i = 0; i < transMatches.length; i += 200) {
    const chunk = transMatches.slice(i, i + 200);
    const values = [], ph = [];
    let p = 1;
    for (const m of chunk) {
      const invNo = `INV-${m.TBILLNO.padStart(6, '0')}`;
      const sale = invToSale.get(invNo);
      if (!sale) continue;
      const itm = itemMap.get(m.TITEM) || defaultItem;
      const qty = parseFloat(m.TQTY) || 1;
      const rate = parseFloat(m.TRATE) || 0;
      const purRate = parseFloat(m.PURRATE) || 0;
      const cgst = parseFloat(m.CGST) || 0;
      const sgst = parseFloat(m.SGST) || 0;
      const taxAmt = cgst + sgst || parseFloat(m.VAT) || 0;
      const taxRate = (parseFloat(m.CGSTPERC) || 0) + (parseFloat(m.SGSTPERC) || 0);
      const totalLine = Math.round((qty * rate) * 100) / 100;

      ph.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`);
      values.push(sale.id, itm.id, m.TITEM || null, qty, rate, purRate, taxRate, taxAmt, totalLine);
    }
    if (ph.length > 0) {
      await db.query(`
        INSERT INTO sale_items (sale_id, item_id, item_code, quantity, unit_price, purchase_rate, tax_rate, tax_amount, total_price)
        VALUES ${ph.join(',')};
      `, values);
    }
  }

  // Ledger entries for member credit sales
  const creditSales = saleRows.filter(s => s.employee_id && s.payment_status !== 'CANCELLED');
  for (let i = 0; i < creditSales.length; i += 100) {
    const chunk = creditSales.slice(i, i + 100);
    const values = [], ph = [];
    let p = 1;
    for (const s of chunk) {
      ph.push(`($${p++},$${p++},'CREDIT_SALE','SALE',$${p++},$${p++},0.00,$${p++},$${p++},NOW())`);
      values.push(s.employee_id, s.created_at, s.invoice_number, s.total_amount, s.total_amount, `CFECC POS Sale ${s.invoice_number}`);
    }
    if (ph.length > 0) {
      await db.query(`
        INSERT INTO employee_ledger (employee_id, transaction_date, transaction_type, reference_type, reference_id, debit_amount, credit_amount, running_balance, remarks, created_at)
        VALUES ${ph.join(',')};
      `, values);
    }
  }
  console.log(`✓ Ingested ${saleRows.length} sales, ${transMatches.length} sale_items, and ${creditSales.length} ledger postings.`);

  // 8. Payroll Period + 10-Head Store Recovery Advice (PAY-2026-12)
  console.log('\n[Step 8/9] Generating Store Recovery Advice (PAY-2026-12)...');
  const periodRes = await db.query(`
    INSERT INTO payroll_periods (period_code, month_year, start_date, end_date, payout_date, status)
    VALUES ('PAY-2026-12', '2026-12', '2026-12-01', '2026-12-31', '2027-01-01', 'DRAFT')
    ON CONFLICT (period_code) DO UPDATE SET status = 'DRAFT' RETURNING id;
  `, []);
  const periodId = periodRes.rows[0].id;

  await db.query(`
    INSERT INTO billing_periods (period_code, period_name, start_date, end_date, billing_date, status)
    VALUES ('BILL-2026-12', 'December 2026 Store Billing', '2026-12-01', '2026-12-31', '2026-12-25', 'OPEN')
    ON CONFLICT (period_code) DO NOTHING;
  `);

  let totalDeductionSum = 0;
  for (let i = 0; i < empRecords.length; i += 50) {
    const chunk = empRecords.slice(i, i + 50);
    const values = [], ph = [];
    let p = 1;
    for (const e of chunk) {
      const empRow = empCodeToRow.get(e.ENO) || csNoToRow.get(e.CSNO);
      if (!empRow) continue;
      const billAmt = parseFloat(e.BILLAMT) || 0;
      const domestic = parseFloat(e.DOMESTIC) || 0;
      const oldDome = parseFloat(e.OLDDOME) || 0;
      const fest = parseFloat(e.FEST) || 0;
      const miscDed = parseFloat(e.MISCDED) || 0;
      const unrec = parseFloat(e.UNREC) || 0;
      const addShare = parseFloat(e.ADDSHARE) || 0;
      const thrift = parseFloat(e.THRIFT) || 0;
      const coupAmt = parseFloat(e.COUPAMT) || 0;
      const recPay = parseFloat(e.RECPAY) || 0;
      const storeDeduction = billAmt + domestic + oldDome + fest + miscDed + unrec + addShare + thrift - coupAmt - recPay;
      totalDeductionSum += storeDeduction;

      ph.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},0,0,0,'PENDING',NOW())`);
      values.push(periodId, empRow.id, e.CSNO || null, empRow.category, billAmt, domestic, oldDome, fest, miscDed, unrec, addShare, thrift, coupAmt, recPay, storeDeduction, storeDeduction, storeDeduction);
    }
    if (ph.length > 0) {
      await db.query(`
        INSERT INTO payroll_entries (
          payroll_period_id, employee_id, cs_no, category,
          current_month_bills, domestic_installment, old_domestic, festival_advance,
          misc_deductions, unrecovered_dues, additional_shares, thrift_deposit,
          coupon_amount, direct_receipt_payments, total_store_deduction,
          store_recovery_amount, total_deductions, basic_salary, gross_salary, net_salary,
          payment_status, created_at
        ) VALUES ${ph.join(',')} ON CONFLICT (payroll_period_id, employee_id) DO NOTHING;
      `, values);
    }
  }
  await db.query(`UPDATE payroll_periods SET total_store_recovery = $1 WHERE id = $2;`, [totalDeductionSum, periodId]);

  // 9. Historical VAT, Stock Adjustments & Daily STKVALUE
  console.log('\n[Step 9/9] Ingesting VAT.DBF, ADJMAST/ADJDETL.DBF & STKVALUE.DBF...');
  const vatRecords = parseDbf(path.join(FINAL_DIR, 'VAT.DBF'));
  for (const r of vatRecords) {
    if (!r.MONTHCODE) continue;
    await db.query(`
      INSERT INTO historical_vat_returns (month_code, pur0, sales0, pur3, sales3, pur5, sales5, pur12, sales12, pur18, sales18, pur28, sales28, pur40, sales40)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT (month_code) DO UPDATE SET pur5 = EXCLUDED.pur5, sales5 = EXCLUDED.sales5;
    `, [
      r.MONTHCODE, parseFloat(r.PUR0)||0, parseFloat(r.SALES0)||0, parseFloat(r.PUR3)||0, parseFloat(r.SALES3)||0,
      parseFloat(r.PUR5)||0, parseFloat(r.SALES5)||0, parseFloat(r.PUR12||r.PUR14)||0, parseFloat(r.SALES12||r.SALES14)||0,
      parseFloat(r.PUR18)||0, parseFloat(r.SALES18)||0, parseFloat(r.PUR28)||0, parseFloat(r.SALES28)||0,
      parseFloat(r.PUR40)||0, parseFloat(r.SALES40)||0
    ]);
  }

  const adjMast = parseDbf(path.join(FINAL_DIR, 'ADJMAST.DBF'));
  for (const r of adjMast) {
    const bno = parseInt(r.BILLNO || '0', 10);
    if (!bno) continue;
    await db.query(`
      INSERT INTO historical_stock_adjustments (bill_number, emp_no, cs_no, item_count, total_amount, bill_date)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (bill_number) DO NOTHING;
    `, [bno, r.EMPNO || null, r.CSNO || null, parseInt(r.ITEMS||'0',10), parseFloat(r.BILLAMT)||0, formatDbfDate(r.BILLDATE, null)]);
  }

  const adjDetl = parseDbf(path.join(FINAL_DIR, 'ADJDETL.DBF'));
  for (let i = 0; i < adjDetl.length; i += 200) {
    const chunk = adjDetl.slice(i, i + 200);
    const values = [], ph = [];
    let p = 1;
    for (const r of chunk) {
      const bno = parseInt(r.TBILLNO || '0', 10);
      if (!bno) continue;
      const qty = parseFloat(r.TQTY) || 0;
      const rate = parseFloat(r.TRATE) || 0;
      ph.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`);
      values.push(bno, r.TITEMNO || '', r.TITEM || '', qty, rate, qty * rate, formatDbfDate(r.TDATE, null));
    }
    if (ph.length > 0) {
      await db.query(`INSERT INTO historical_stock_adjustment_items (bill_number, item_no, item_code, quantity, rate, amount, item_date) VALUES ${ph.join(',')};`, values);
    }
  }

  const stkValRecords = parseDbf(path.join(FINAL_DIR, 'STKVALUE.DBF'));
  for (let i = 0; i < stkValRecords.length; i += 200) {
    const chunk = stkValRecords.slice(i, i + 200);
    const values = [], ph = [];
    let p = 1;
    for (const r of chunk) {
      const dt = formatDbfDate(r.DATE, null);
      if (!dt) continue;
      ph.push(`($${p++},$${p++})`);
      values.push(dt, parseFloat(r.STKVAL) || 0);
    }
    if (ph.length > 0) {
      await db.query(`INSERT INTO daily_stock_valuations (valuation_date, stock_value) VALUES ${ph.join(',')} ON CONFLICT (valuation_date) DO UPDATE SET stock_value = EXCLUDED.stock_value;`, values);
    }
  }

  // Re-sync sequences
  for (const t of ['items', 'vendors', 'employees', 'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'purchase_invoices', 'sales', 'sale_items', 'employee_ledger', 'payroll_periods', 'payroll_entries', 'daily_stock_valuations']) {
    await db.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), (SELECT GREATEST(COALESCE(MAX(id), 1), 1) FROM "${t}"));`).catch(() => {});
  }

  console.log(`\n✨ [${dbLabel}] FINAL MIGRATION COMPLETE! ✨`);
}

async function main() {
  // 1. Embedded PGlite
  const pgliteDir = path.join(rootDir, '.data', 'pglite');
  if (!fs.existsSync(pgliteDir)) fs.mkdirSync(pgliteDir, { recursive: true });
  for (const lock of ['postmaster.pid', '.s.PGSQL.5432.lock.out']) {
    const lp = path.join(pgliteDir, lock);
    if (fs.existsSync(lp)) fs.unlinkSync(lp);
  }
  const pglite = new PGlite(pgliteDir);
  const pgliteClient = {
    query: async (sql, params) => {
      if (!params || params.length === 0) {
        const res = await pglite.exec(sql);
        if (Array.isArray(res)) {
          return res[res.length - 1] || { rows: [] };
        }
        return res;
      }
      return pglite.query(sql, params);
    },
    close: () => pglite.close(),
  };
  try {
    await migrateDatabase(pgliteClient, 'Embedded PGlite');
  } finally {
    await pgliteClient.close();
  }

  // 2. Remote PostgreSQL (if configured)
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl && dbUrl.trim() !== '' && process.env.USE_PGLITE !== 'true') {
    const isSupabase = dbUrl.includes('supabase.co') || dbUrl.includes('pooler.supabase.com');
    console.log(`\nConnecting to Remote PostgreSQL (${isSupabase ? 'Supabase SSL' : 'Standard'})...`);
    try {
      const pool = new pg.Pool({
        connectionString: dbUrl,
        ssl: isSupabase ? { rejectUnauthorized: false } : undefined,
        connectionTimeoutMillis: 10000,
      });
      const client = await pool.connect();
      const pgClient = {
        query: (sql, params) => pool.query(sql, params),
        close: async () => { client.release(); await pool.end(); },
      };
      try {
        await migrateDatabase(pgClient, 'Remote PostgreSQL');
      } finally {
        await pgClient.close();
      }
    } catch (err) {
      console.warn(`[Remote DB Notice]: ${err.message}`);
    }
  }
}

main().catch(err => {
  console.error('❌ Migration Failed:', err);
  process.exit(1);
});
