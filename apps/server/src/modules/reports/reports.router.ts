import { Router, Request, Response } from 'express';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { getVatGstSlabSummary } from '../../lib/foxproData.js';

export const reportsRouter = Router();

// Enforce reports access control: Admins, Store Managers & Accounts Officers only
reportsRouter.use(authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER', 'ACCOUNTS_OFFICER'));

// 1. Employee Outstanding Report
reportsRouter.get('/employee-outstanding', async (req: Request, res: Response, next) => {
  try {
    const { departmentId } = req.query;
    let whereClause = 'e.current_outstanding > 0';

    if (departmentId && departmentId !== 'ALL') {
      whereClause += ` AND e.department_id = ${parseInt(departmentId as string, 10)}`;
    }

    const result = await executeRawSql(`
      SELECT 
        e.id, e.employee_code, e.cs_no, e.category, e.hr_no, e.first_name, e.last_name, e.mobile,
        d.name as department_name, des.title as designation_title,
        e.credit_limit, e.current_outstanding, e.available_credit,
        e.share_capital, e.cum_thrift, e.thrift_deposit, e.domestic_balance,
        e.festival_advance_balance, e.unrecovered_dues, e.current_month_bills,
        (
          SELECT MAX(transaction_date) 
          FROM employee_ledger el 
          WHERE el.employee_id = e.id AND el.transaction_type = 'CREDIT_SALE'
        ) as last_purchase_date
      FROM employees e
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      WHERE ${whereClause}
      ORDER BY e.current_outstanding DESC;
    `);

    const totalOutstanding = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.current_outstanding), 0);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        employeeCount: result.rows.length,
        totalOutstanding,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 2. Stock Valuation & Inventory Report
reportsRouter.get('/inventory-valuation', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT 
        i.id, i.item_code, i.name, i.brand, i.hsn_code,
        c.name as category_name, u.code as unit_code,
        i.current_stock, i.min_stock, i.reorder_level,
        i.purchase_price, i.selling_price, i.employee_price,
        i.batch1_qty, i.batch1_rate, i.batch2_qty, i.batch2_rate,
        i.purchase_rate1, i.purchase_rate2, i.cgst_rate, i.sgst_rate,
        COALESCE(i.purchase_valuation, i.current_stock * i.purchase_price) as valuation_purchase,
        COALESCE(i.stock_value, i.current_stock * i.selling_price) as valuation_retail,
        (i.current_stock <= i.min_stock) as is_low_stock
      FROM items i
      LEFT JOIN item_categories c ON i.category_id = c.id
      LEFT JOIN units u ON i.unit_id = u.id
      WHERE i.is_active = TRUE
      ORDER BY COALESCE(i.purchase_valuation, i.current_stock * i.purchase_price) DESC;
    `);

    const totalValuation = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.valuation_purchase), 0);
    const lowStockCount = result.rows.filter((r: any) => r.is_low_stock).length;

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        totalItems: result.rows.length,
        totalValuation,
        lowStockCount,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 3. Sales Performance Report
reportsRouter.get('/sales-performance', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const paymentModeSummary = await executeRawSql(`
      SELECT payment_mode, COUNT(*) as invoice_count, SUM(total_amount) as total_amount
      FROM sales
      GROUP BY payment_mode
      ORDER BY total_amount DESC;
    `);

    const topSellingItems = await executeRawSql(`
      SELECT 
        i.name as item_name, i.item_code,
        SUM(si.quantity) as total_quantity_sold,
        SUM(si.total_price) as total_revenue
      FROM sale_items si
      JOIN items i ON si.item_id = i.id
      GROUP BY i.id, i.name, i.item_code
      ORDER BY total_quantity_sold DESC
      LIMIT 10;
    `);

    return res.json({
      success: true,
      paymentModeSummary: paymentModeSummary.rows,
      topSellingItems: topSellingItems.rows,
    });
  } catch (err) {
    next(err);
  }
});

// 4. Purchase Inward Register Report (Date-range, Vendor, Status)
reportsRouter.get('/purchases/register', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { startDate, endDate, vendorId, status, search } = req.query;
    let whereClauses: string[] = ['1=1'];

    if (startDate) {
      whereClauses.push(`pi.invoice_date >= '${(startDate as string).replace(/'/g, "''")}'`);
    }
    if (endDate) {
      whereClauses.push(`pi.invoice_date <= '${(endDate as string).replace(/'/g, "''")}'`);
    }
    if (vendorId && vendorId !== 'ALL') {
      whereClauses.push(`pi.vendor_id = ${parseInt(vendorId as string, 10)}`);
    }
    if (status && status !== 'ALL') {
      whereClauses.push(`pi.status = '${(status as string).replace(/'/g, "''")}'`);
    }
    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(pi.invoice_number) LIKE '%${q}%' OR 
        LOWER(pi.system_bill_number) LIKE '%${q}%' OR 
        LOWER(v.name) LIKE '%${q}%' OR 
        LOWER(v.vendor_code) LIKE '%${q}%'
      )`);
    }

    const whereSql = whereClauses.join(' AND ');

    const result = await executeRawSql(`
      SELECT 
        pi.id, pi.invoice_number, pi.system_bill_number, pi.vendor_id,
        v.name as vendor_name, v.vendor_code, v.gstin as vendor_gstin, v.phone as vendor_phone,
        pi.grn_id, grn.grn_number,
        pi.invoice_date, pi.due_date,
        pi.subtotal, pi.tax_amount, pi.total_amount, pi.paid_amount,
        (pi.total_amount - pi.paid_amount) as balance_due,
        pi.status, pi.notes, pi.created_at
      FROM purchase_invoices pi
      JOIN vendors v ON pi.vendor_id = v.id
      LEFT JOIN goods_receipts grn ON pi.grn_id = grn.id
      WHERE ${whereSql}
      ORDER BY pi.invoice_date DESC, pi.id DESC;
    `);

    const totalInvoiced = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_amount || 0), 0);
    const totalTax = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.tax_amount || 0), 0);
    const totalPaid = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.paid_amount || 0), 0);
    const totalOutstanding = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.balance_due || 0), 0);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        invoiceCount: result.rows.length,
        totalInvoiced,
        totalTax,
        totalPaid,
        totalOutstanding,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 5. Vendor-Wise Purchase & Payables Summary Report
reportsRouter.get('/purchases/vendor-summary', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT 
        v.id as vendor_id,
        v.vendor_code,
        v.name as vendor_name,
        v.contact_person,
        v.phone,
        v.gstin,
        v.payment_terms_days,
        v.current_outstanding,
        COUNT(pi.id) as total_invoices,
        COALESCE(SUM(pi.total_amount), 0.00) as total_purchased,
        COALESCE(SUM(pi.paid_amount), 0.00) as total_paid,
        COALESCE(SUM(pi.total_amount - pi.paid_amount), 0.00) as calculated_outstanding,
        MAX(pi.invoice_date) as last_invoice_date
      FROM vendors v
      LEFT JOIN purchase_invoices pi ON v.id = pi.vendor_id
      GROUP BY v.id, v.vendor_code, v.name, v.contact_person, v.phone, v.gstin, v.payment_terms_days, v.current_outstanding
      ORDER BY total_purchased DESC, v.current_outstanding DESC;
    `);

    const totalPurchased = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_purchased || 0), 0);
    const totalPaid = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_paid || 0), 0);
    const totalOutstanding = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.current_outstanding || 0), 0);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        vendorCount: result.rows.length,
        totalPurchased,
        totalPaid,
        totalOutstanding,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 6. Item-Wise Purchase Summary & Rate Analysis
reportsRouter.get('/purchases/item-summary', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const result = await executeRawSql(`
      SELECT 
        i.id as item_id,
        i.item_code,
        i.name as item_name,
        i.brand,
        c.name as category_name,
        u.code as unit_code,
        i.current_stock,
        i.purchase_price as current_purchase_price,
        i.selling_price as current_selling_price,
        COALESCE(SUM(poi.ordered_qty), 0.000) as total_ordered_qty,
        COALESCE(SUM(poi.received_qty), 0.000) as total_received_qty,
        COALESCE(SUM(poi.total_price), 0.00) as total_purchase_spend,
        CASE 
          WHEN SUM(poi.ordered_qty) > 0 THEN (SUM(poi.total_price) / SUM(poi.ordered_qty))
          ELSE i.purchase_price
        END as weighted_avg_cost,
        COUNT(DISTINCT poi.po_id) as po_count
      FROM items i
      LEFT JOIN item_categories c ON i.category_id = c.id
      LEFT JOIN units u ON i.unit_id = u.id
      LEFT JOIN purchase_order_items poi ON i.id = poi.item_id
      GROUP BY i.id, i.item_code, i.name, i.brand, c.name, u.code, i.current_stock, i.purchase_price, i.selling_price
      ORDER BY total_purchase_spend DESC;
    `);

    const totalSpend = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_purchase_spend || 0), 0);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        itemCount: result.rows.length,
        totalSpend,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 7. Goods Receipt Notes (GRN) & Inward Receiving Audit Register
reportsRouter.get('/purchases/grn-register', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { startDate, endDate, status } = req.query;
    let whereClauses: string[] = ['1=1'];

    if (startDate) {
      whereClauses.push(`grn.receipt_date >= '${(startDate as string).replace(/'/g, "''")}'`);
    }
    if (endDate) {
      whereClauses.push(`grn.receipt_date <= '${(endDate as string).replace(/'/g, "''")}'`);
    }
    if (status && status !== 'ALL') {
      whereClauses.push(`grn.status = '${(status as string).replace(/'/g, "''")}'`);
    }

    const whereSql = whereClauses.join(' AND ');

    const result = await executeRawSql(`
      SELECT 
        grn.id, grn.grn_number, grn.receipt_date,
        v.name as vendor_name, v.vendor_code,
        po.po_number,
        grn.delivery_challan_number, grn.vehicle_number,
        grn.status, grn.notes, grn.created_at,
        COUNT(gri.id) as item_count,
        COALESCE(SUM(gri.received_qty), 0.000) as total_received_qty,
        COALESCE(SUM(gri.accepted_qty), 0.000) as total_accepted_qty,
        COALESCE(SUM(gri.rejected_qty), 0.000) as total_rejected_qty
      FROM goods_receipts grn
      JOIN vendors v ON grn.vendor_id = v.id
      LEFT JOIN purchase_orders po ON grn.po_id = po.id
      LEFT JOIN goods_receipt_items gri ON grn.id = gri.grn_id
      WHERE ${whereSql}
      GROUP BY grn.id, grn.grn_number, grn.receipt_date, v.name, v.vendor_code, po.po_number, grn.delivery_challan_number, grn.vehicle_number, grn.status, grn.notes, grn.created_at
      ORDER BY grn.receipt_date DESC, grn.id DESC;
    `);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        grnCount: result.rows.length,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 8. Purchase Tax & Input Tax Credit (ITC - GSTR-2B) Reconciliation Report
reportsRouter.get('/purchases/gst-itc', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { startDate, endDate } = req.query;
    let whereClauses: string[] = ['1=1'];

    if (startDate) {
      whereClauses.push(`pi.invoice_date >= '${(startDate as string).replace(/'/g, "''")}'`);
    }
    if (endDate) {
      whereClauses.push(`pi.invoice_date <= '${(endDate as string).replace(/'/g, "''")}'`);
    }

    const whereSql = whereClauses.join(' AND ');

    const result = await executeRawSql(`
      SELECT 
        pi.id, pi.system_bill_number, pi.invoice_number, pi.invoice_date,
        v.name as vendor_name, v.vendor_code, v.gstin as vendor_gstin,
        pi.subtotal as taxable_amount,
        pi.tax_amount as total_gst,
        (pi.tax_amount / 2) as cgst_amount,
        (pi.tax_amount / 2) as sgst_amount,
        pi.total_amount as invoice_total,
        pi.status as payment_status
      FROM purchase_invoices pi
      JOIN vendors v ON pi.vendor_id = v.id
      WHERE ${whereSql}
      ORDER BY pi.invoice_date DESC, pi.id DESC;
    `);

    const totalTaxable = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.taxable_amount || 0), 0);
    const totalGst = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_gst || 0), 0);
    const totalCgst = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.cgst_amount || 0), 0);
    const totalSgst = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.sgst_amount || 0), 0);
    const totalInvoiceVal = result.rows.reduce((sum: number, r: any) => sum + parseFloat(r.invoice_total || 0), 0);

    return res.json({
      success: true,
      data: result.rows,
      summary: {
        recordCount: result.rows.length,
        totalTaxable,
        totalGst,
        totalCgst,
        totalSgst,
        totalInvoiceVal,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 9. Monthly GSTR-3B Slab-Wise Summary (Consolidated Tax Return)
reportsRouter.get('/gst-slab-summary', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { monthCode } = req.query;
    const summary = await getVatGstSlabSummary(monthCode as string);
    return res.json(summary);
  } catch (err) {
    next(err);
  }
});

// 10. FoxPro Daily Sales Register (dlysale)
reportsRouter.get('/foxpro/daily-sales', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const dateStr = (req.query.date as string) || new Date().toISOString().slice(0, 10);
    const safeDate = dateStr.replace(/[^0-9-]/g, '');

    const result = await executeRawSql(`
      SELECT
        s.id,
        s.invoice_number,
        s.sale_type,
        s.payment_mode,
        s.payment_status,
        s.total_amount,
        s.tax_amount,
        s.created_at,
        e.employee_code,
        e.cs_no,
        COALESCE(NULLIF(TRIM(CONCAT(e.first_name, ' ', COALESCE(NULLIF(e.last_name, '.'), ''))), ''), s.customer_name) as member_name
      FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      WHERE DATE(s.created_at AT TIME ZONE 'Asia/Kolkata') = '${safeDate}'
      ORDER BY s.id ASC;
    `);

    const rows = result.rows || [];
    const activeBills = rows.filter((r: any) => r.payment_status !== 'CANCELLED');
    const totalAmount = activeBills.reduce((acc: number, r: any) => acc + parseFloat(r.total_amount || 0), 0);

    return res.json({
      success: true,
      date: safeDate,
      data: rows,
      summary: {
        totalBills: rows.length,
        activeBills: activeBills.length,
        cancelledBills: rows.length - activeBills.length,
        totalAmount,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 11. FoxPro Item-wise Sales & Profit Analysis (itsale / itemsale)
reportsRouter.get('/foxpro/item-wise-sales', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = ((req.query.fromDate as string) || today).replace(/[^0-9-]/g, '');
    const toDate = ((req.query.toDate as string) || today).replace(/[^0-9-]/g, '');
    const itemCode = ((req.query.itemCode as string) || '').replace(/'/g, "''").trim();

    const itemFilter = itemCode ? `AND LOWER(i.item_code) = LOWER('${itemCode}')` : '';

    const result = await executeRawSql(`
      SELECT
        i.id as item_id,
        i.item_code,
        i.name as item_name,
        COALESCE(SUM(si.quantity), 0) as total_qty,
        COALESCE(SUM(si.total_price), 0) as sale_value,
        COALESCE(SUM(si.quantity * COALESCE(NULLIF(si.purchase_rate, 0), i.purchase_price)), 0) as purchase_value,
        COALESCE(SUM(si.total_price) - SUM(si.quantity * COALESCE(NULLIF(si.purchase_rate, 0), i.purchase_price)), 0) as net_profit,
        COUNT(DISTINCT si.sale_id) as bill_count
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN items i ON si.item_id = i.id
      WHERE s.payment_status != 'CANCELLED'
        AND DATE(s.created_at AT TIME ZONE 'Asia/Kolkata') >= '${fromDate}'
        AND DATE(s.created_at AT TIME ZONE 'Asia/Kolkata') <= '${toDate}'
        ${itemFilter}
      GROUP BY i.id, i.item_code, i.name
      ORDER BY sale_value DESC;
    `);

    const rows = result.rows || [];
    const totalSaleValue = rows.reduce((sum: number, r: any) => sum + parseFloat(r.sale_value || 0), 0);
    const totalPurchaseValue = rows.reduce((sum: number, r: any) => sum + parseFloat(r.purchase_value || 0), 0);

    return res.json({
      success: true,
      data: rows,
      summary: {
        itemCount: rows.length,
        totalSaleValue,
        totalPurchaseValue,
        totalProfit: totalSaleValue - totalPurchaseValue,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 12. FoxPro Employee-wise Sales Statement (empsale1)
reportsRouter.get('/foxpro/employee-wise-sales', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = ((req.query.fromDate as string) || today).replace(/[^0-9-]/g, '');
    const toDate = ((req.query.toDate as string) || today).replace(/[^0-9-]/g, '');

    const result = await executeRawSql(`
      SELECT
        e.id as employee_id,
        e.employee_code,
        e.cs_no,
        e.category,
        TRIM(CONCAT(e.first_name, ' ', COALESCE(NULLIF(e.last_name, '.'), ''))) as employee_name,
        COUNT(s.id) as bill_count,
        COALESCE(SUM(s.total_amount), 0) as total_sales
      FROM employees e
      JOIN sales s ON s.employee_id = e.id
      WHERE s.payment_status != 'CANCELLED'
        AND DATE(s.created_at AT TIME ZONE 'Asia/Kolkata') >= '${fromDate}'
        AND DATE(s.created_at AT TIME ZONE 'Asia/Kolkata') <= '${toDate}'
      GROUP BY e.id, e.employee_code, e.cs_no, e.category, e.first_name, e.last_name
      ORDER BY total_sales DESC;
    `);

    const rows = result.rows || [];
    const grandTotal = rows.reduce((sum: number, r: any) => sum + parseFloat(r.total_sales || 0), 0);

    return res.json({
      success: true,
      data: rows,
      summary: {
        employeeCount: rows.length,
        grandTotal,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 13. FoxPro Sales vs Purchases Period Register (salerep)
reportsRouter.get('/foxpro/sales-vs-purchases', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const fromDate = ((req.query.fromDate as string) || today).replace(/[^0-9-]/g, '');
    const toDate = ((req.query.toDate as string) || today).replace(/[^0-9-]/g, '');

    const salesRes = await executeRawSql(`
      SELECT
        DATE(created_at AT TIME ZONE 'Asia/Kolkata')::text as txn_date,
        COUNT(*) as sales_bills,
        COALESCE(SUM(CASE WHEN payment_status != 'CANCELLED' THEN total_amount ELSE 0 END), 0) as sales_amount,
        COUNT(*) FILTER (WHERE employee_id IS NULL) as non_member_bills,
        COALESCE(SUM(CASE WHEN payment_status != 'CANCELLED' AND employee_id IS NULL THEN total_amount ELSE 0 END), 0) as non_member_amount
      FROM sales
      WHERE DATE(created_at AT TIME ZONE 'Asia/Kolkata') >= '${fromDate}'
        AND DATE(created_at AT TIME ZONE 'Asia/Kolkata') <= '${toDate}'
      GROUP BY DATE(created_at AT TIME ZONE 'Asia/Kolkata')
      ORDER BY txn_date ASC;
    `);

    const purRes = await executeRawSql(`
      SELECT
        invoice_date::text as txn_date,
        COUNT(*) as purchase_bills,
        COALESCE(SUM(total_amount), 0) as purchase_amount
      FROM purchase_invoices
      WHERE invoice_date >= '${fromDate}'
        AND invoice_date <= '${toDate}'
      GROUP BY invoice_date
      ORDER BY txn_date ASC;
    `);

    const dayMap = new Map<string, any>();
    for (const s of salesRes.rows || []) {
      dayMap.set(s.txn_date, {
        date: s.txn_date,
        salesBills: parseInt(s.sales_bills || 0, 10),
        salesAmount: parseFloat(s.sales_amount || 0),
        nonMemberBills: parseInt(s.non_member_bills || 0, 10),
        nonMemberAmount: parseFloat(s.non_member_amount || 0),
        purchaseBills: 0,
        purchaseAmount: 0,
      });
    }
    for (const p of purRes.rows || []) {
      const existing = dayMap.get(p.txn_date) || {
        date: p.txn_date,
        salesBills: 0,
        salesAmount: 0,
        nonMemberBills: 0,
        nonMemberAmount: 0,
        purchaseBills: 0,
        purchaseAmount: 0,
      };
      existing.purchaseBills = parseInt(p.purchase_bills || 0, 10);
      existing.purchaseAmount = parseFloat(p.purchase_amount || 0);
      dayMap.set(p.txn_date, existing);
    }

    const rows = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const totalSales = rows.reduce((s, r) => s + r.salesAmount, 0);
    const totalNonMember = rows.reduce((s, r) => s + r.nonMemberAmount, 0);
    const totalPurchases = rows.reduce((s, r) => s + r.purchaseAmount, 0);

    return res.json({
      success: true,
      data: rows,
      summary: {
        totalSalesBills: rows.reduce((s, r) => s + r.salesBills, 0),
        totalSales,
        totalNonMemberBills: rows.reduce((s, r) => s + r.nonMemberBills, 0),
        totalNonMember,
        netMemberSales: totalSales - totalNonMember,
        totalPurchaseBills: rows.reduce((s, r) => s + r.purchaseBills, 0),
        totalPurchases,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 14. FoxPro Dual-Batch Inventory Valuation (invlist) + Daily STKVALUE History
reportsRouter.get('/foxpro/dual-batch-valuation', authenticateToken, async (_req: Request, res: Response, next) => {
  try {
    const itemsRes = await executeRawSql(`
      SELECT
        id, item_code, name,
        batch1_qty, batch1_rate, purchase_rate1,
        batch2_qty, batch2_rate, purchase_rate2,
        current_stock, selling_price, purchase_price,
        (batch1_qty * batch1_rate) as batch1_sale_val,
        (batch2_qty * batch2_rate) as batch2_sale_val,
        (batch1_qty * purchase_rate1) as batch1_pur_val,
        (batch2_qty * purchase_rate2) as batch2_pur_val
      FROM items
      WHERE (batch1_qty > 0 OR batch2_qty > 0 OR current_stock > 0)
      ORDER BY item_code ASC;
    `);

    const historyRes = await executeRawSql(`
      SELECT valuation_date::text as date, stock_value
      FROM daily_stock_valuations
      ORDER BY valuation_date DESC
      LIMIT 30;
    `).catch(() => ({ rows: [] }));

    const rows = itemsRes.rows || [];
    const totalBatch1Sale = rows.reduce((s: number, r: any) => s + parseFloat(r.batch1_sale_val || 0), 0);
    const totalBatch2Sale = rows.reduce((s: number, r: any) => s + parseFloat(r.batch2_sale_val || 0), 0);
    const totalBatch1Pur = rows.reduce((s: number, r: any) => s + parseFloat(r.batch1_pur_val || 0), 0);
    const totalBatch2Pur = rows.reduce((s: number, r: any) => s + parseFloat(r.batch2_pur_val || 0), 0);

    return res.json({
      success: true,
      data: rows,
      history: historyRes.rows || [],
      summary: {
        itemCount: rows.length,
        totalBatch1Sale,
        totalBatch2Sale,
        totalSaleValue: totalBatch1Sale + totalBatch2Sale,
        totalBatch1Pur,
        totalBatch2Pur,
        totalPurchaseValue: totalBatch1Pur + totalBatch2Pur,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 15. FoxPro Printable Member Directory List (memblist)
reportsRouter.get('/foxpro/member-list', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const category = (req.query.category as string) || 'ALL';
    const sortBy = (req.query.sortBy as string) || 'EMP';

    let whereSql = `employment_status = 'ACTIVE'`;
    if (category === 'M_STAFF' || category === 'STAFF') {
      whereSql += ` AND category = 'STAFF'`;
    } else if (category === 'NM_STAFF' || category === 'WORKER') {
      whereSql += ` AND category = 'WORKER'`;
    } else if (category === 'CORP' || category === 'INSTITUTIONAL') {
      whereSql += ` AND category NOT IN ('STAFF', 'WORKER')`;
    }

    if (sortBy === 'CS') {
      whereSql += ` AND cs_no IS NOT NULL AND cs_no != '' AND cs_no != '0'`;
    }

    const orderSql = sortBy === 'CS'
      ? `ORDER BY LPAD(REGEXP_REPLACE(COALESCE(cs_no, '0'), '[^0-9]', '', 'g'), 10, '0') ASC, employee_code ASC`
      : `ORDER BY employee_code ASC`;

    const result = await executeRawSql(`
      SELECT
        id, employee_code, cs_no, category,
        TRIM(CONCAT(first_name, ' ', COALESCE(NULLIF(last_name, '.'), ''))) as full_name,
        credit_limit, current_outstanding, available_credit
      FROM employees
      WHERE ${whereSql}
      ${orderSql};
    `);

    return res.json({
      success: true,
      data: result.rows || [],
      total: (result.rows || []).length,
    });
  } catch (err) {
    next(err);
  }
});


