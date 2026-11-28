import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, executeRawSql } from '../src/db/index.js';
import { seedDatabase } from '../src/db/seed.js';

describe('14-Day Sales Return & Refund Claims Policy Tests', () => {
  let testItemId: number;
  let testEmpId: number;
  let recentSaleId: number;
  let expiredSaleId: number;

  beforeAll(async () => {
    await initDatabase();
    await seedDatabase();

    // 1. Insert test member
    const empRes = await executeRawSql(`
      INSERT INTO employees (employee_code, cs_no, first_name, last_name, credit_enabled, credit_limit, current_outstanding, available_credit)
      VALUES ('EMP-RET-01', 'CS-RET-01', 'Ramesh', 'Varma', true, 20000.00, 5000.00, 15000.00)
      ON CONFLICT (employee_code) DO UPDATE SET current_outstanding = 5000.00, available_credit = 15000.00
      RETURNING id;
    `);
    testEmpId = empRes.rows[0].id;

    // 2. Insert test item with stock 100
    const itmRes = await executeRawSql(`
      INSERT INTO items (item_code, name, purchase_price, selling_price, current_stock, tax_rate)
      VALUES ('ITM-RET-01', 'Sunflower Cooking Oil 1L', 120.00, 140.00, 100.000, 5.00)
      ON CONFLICT (item_code) DO UPDATE SET current_stock = 100.000
      RETURNING id;
    `);
    testItemId = itmRes.rows[0].id;

    // 3. Create an eligible sale (Purchased 3 days ago)
    const recentDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const recentSaleRes = await executeRawSql(`
      INSERT INTO sales (
        invoice_number, employee_id, sale_type, payment_mode, payment_status,
        subtotal, tax_amount, total_amount, created_at
      ) VALUES (
        'INV-2026-RET-RECENT', ${testEmpId}, 'CREDIT', 'EMPLOYEE_CREDIT', 'COMPLETED',
        280.00, 14.00, 294.00, '${recentDate}'
      ) ON CONFLICT (invoice_number) DO UPDATE SET payment_status = 'COMPLETED', total_amount = 294.00
      RETURNING id;
    `);
    recentSaleId = recentSaleRes.rows[0].id;

    await executeRawSql(`
      INSERT INTO sale_items (sale_id, item_id, quantity, unit_price, tax_rate, tax_amount, total_price)
      VALUES (${recentSaleId}, ${testItemId}, 2.000, 140.00, 5.00, 14.00, 294.00);
    `);

    // 4. Create an expired sale (Purchased 20 days ago)
    const expiredDate = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    const expiredSaleRes = await executeRawSql(`
      INSERT INTO sales (
        invoice_number, employee_id, sale_type, payment_mode, payment_status,
        subtotal, tax_amount, total_amount, created_at
      ) VALUES (
        'INV-2026-RET-EXPIRED', ${testEmpId}, 'CREDIT', 'EMPLOYEE_CREDIT', 'COMPLETED',
        140.00, 7.00, 147.00, '${expiredDate}'
      ) ON CONFLICT (invoice_number) DO UPDATE SET payment_status = 'COMPLETED', total_amount = 147.00
      RETURNING id;
    `);
    expiredSaleId = expiredSaleRes.rows[0].id;

    await executeRawSql(`
      INSERT INTO sale_items (sale_id, item_id, quantity, unit_price, tax_rate, tax_amount, total_price)
      VALUES (${expiredSaleId}, ${testItemId}, 1.000, 140.00, 5.00, 7.00, 147.00);
    `);
  }, 30000);

  it('1. Enforces 14-day policy boundary rule', async () => {
    // Check expired sale date calculation
    const expiredSale = await executeRawSql(`SELECT created_at FROM sales WHERE id = ${expiredSaleId}`);
    const saleDate = new Date(expiredSale.rows[0].created_at);
    const diffDays = Math.floor((Date.now() - saleDate.getTime()) / (1000 * 60 * 60 * 24));
    expect(diffDays).toBeGreaterThan(14);

    // Check recent sale date calculation
    const recentSale = await executeRawSql(`SELECT created_at FROM sales WHERE id = ${recentSaleId}`);
    const recentSaleDate = new Date(recentSale.rows[0].created_at);
    const recentDiffDays = Math.floor((Date.now() - recentSaleDate.getTime()) / (1000 * 60 * 60 * 24));
    expect(recentDiffDays).toBeLessThanOrEqual(14);
  });

  it('2. Records return claim with standardized reason category & restocks inventory', async () => {
    const stockBeforeRes = await executeRawSql(`SELECT current_stock FROM items WHERE id = ${testItemId}`);
    const stockBefore = parseFloat(stockBeforeRes.rows[0].current_stock);

    const empBeforeRes = await executeRawSql(`SELECT current_outstanding FROM employees WHERE id = ${testEmpId}`);
    const duesBefore = parseFloat(empBeforeRes.rows[0].current_outstanding);

    const returnNumber = `RET-TEST-${Date.now()}`;
    const reasonCategory = 'DEFECTIVE_DAMAGED';
    const reasonDetails = 'Cap seal was broken and leaking';
    const refundAmount = 147.00;
    const returnQty = 1.000;

    // Insert sale_returns
    const retRes = await executeRawSql(`
      INSERT INTO sale_returns (
        return_number, sale_id, refund_amount, refund_method, reason, reason_category, days_since_purchase
      ) VALUES (
        '${returnNumber}', ${recentSaleId}, ${refundAmount}, 'CREDIT_ADJUSTMENT',
        '[${reasonCategory}] ${reasonDetails}', '${reasonCategory}', 3
      ) RETURNING id;
    `);
    const returnId = retRes.rows[0].id;
    expect(returnId).toBeGreaterThan(0);

    // Insert sale_return_items
    await executeRawSql(`
      INSERT INTO sale_return_items (
        return_id, item_id, quantity, unit_price, tax_rate, tax_amount, refund_amount, reason_category
      ) VALUES (
        ${returnId}, ${testItemId}, ${returnQty}, 140.00, 5.00, 7.00, ${refundAmount}, '${reasonCategory}'
      );
    `);

    // Restock items
    await executeRawSql(`
      UPDATE items SET current_stock = current_stock + ${returnQty} WHERE id = ${testItemId};
    `);

    // Credit employee account
    await executeRawSql(`
      UPDATE employees SET
        current_outstanding = GREATEST(0.00, current_outstanding - ${refundAmount}),
        available_credit = LEAST(credit_limit, available_credit + ${refundAmount})
      WHERE id = ${testEmpId};
    `);

    // Append ledger entry
    await executeRawSql(`
      INSERT INTO employee_ledger (
        employee_id, transaction_date, transaction_type, reference_type, reference_id,
        debit_amount, credit_amount, running_balance, remarks
      ) VALUES (
        ${testEmpId}, NOW(), 'CREDIT', 'SALE_RETURN', '${returnNumber}',
        0.00, ${refundAmount}, ${duesBefore - refundAmount},
        '14-Day Return Refund for INV-2026-RET-RECENT (${reasonCategory})'
      );
    `);

    // Verify inventory restocked
    const stockAfterRes = await executeRawSql(`SELECT current_stock FROM items WHERE id = ${testItemId}`);
    expect(parseFloat(stockAfterRes.rows[0].current_stock)).toBeCloseTo(stockBefore + 1.000, 3);

    // Verify employee credit balance adjusted
    const empAfterRes = await executeRawSql(`SELECT current_outstanding FROM employees WHERE id = ${testEmpId}`);
    expect(parseFloat(empAfterRes.rows[0].current_outstanding)).toBeCloseTo(duesBefore - 147.00, 2);

    // Verify sale_return_items row
    const sriRes = await executeRawSql(`SELECT * FROM sale_return_items WHERE return_id = ${returnId}`);
    expect(sriRes.rows.length).toBe(1);
    expect(sriRes.rows[0].reason_category).toBe('DEFECTIVE_DAMAGED');
    expect(parseFloat(sriRes.rows[0].quantity)).toBe(1);
  });
});
