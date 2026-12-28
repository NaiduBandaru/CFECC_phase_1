import { Router, Request, Response } from 'express';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';
import { sendPosReceipt } from '../../services/whatsapp.service.js';

export const salesRouter = Router();

// 1. Sales Register with Filtering, Sorting, and Summary Metrics
salesRouter.get('/', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const {
      startDate,
      endDate,
      paymentMode,
      paymentStatus,
      saleType,
      search = '',
      sortBy = 'created_at',
      sortOrder = 'DESC',
      page = '1',
      limit = '50'
    } = req.query;

    const pageNum = parseInt(page as string, 10) || 1;
    const limitNum = parseInt(limit as string, 10) || 50;
    const offset = (pageNum - 1) * limitNum;

    let whereClauses = ['1=1'];

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(s.invoice_number) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.first_name, '')) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.last_name, '')) LIKE '%${q}%' OR 
        LOWER(COALESCE(e.employee_code, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(s.customer_name, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(s.customer_mobile, '')) LIKE '%${q}%'
      )`);
    }

    if (paymentMode && paymentMode !== 'ALL') {
      whereClauses.push(`s.payment_mode = '${(paymentMode as string).replace(/'/g, "''")}'`);
    }

    if (paymentStatus && paymentStatus !== 'ALL') {
      whereClauses.push(`s.payment_status = '${(paymentStatus as string).replace(/'/g, "''")}'`);
    }

    if (saleType && saleType !== 'ALL') {
      whereClauses.push(`s.sale_type = '${(saleType as string).replace(/'/g, "''")}'`);
    }

    if (startDate) {
      whereClauses.push(`s.created_at >= '${startDate} 00:00:00'`);
    }

    if (endDate) {
      whereClauses.push(`s.created_at <= '${endDate} 23:59:59'`);
    }

    const whereSql = whereClauses.join(' AND ');

    // Sorting
    const allowedSortColumns: Record<string, string> = {
      created_at: 's.created_at',
      invoice_number: 's.invoice_number',
      total_amount: 's.total_amount',
      customer_name: 's.customer_name',
    };
    const sortCol = allowedSortColumns[sortBy as string] || 's.created_at';
    const sortDir = (sortOrder as string).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    // Execute Count, Metrics and List in ONE single round trip
    const batchSql = `
      SELECT COUNT(*) as total FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      WHERE ${whereSql};

      SELECT 
        COUNT(*) as total_count,
        COALESCE(SUM(s.total_amount), 0.00) as total_revenue,
        COALESCE(SUM(CASE WHEN s.payment_mode = 'EMPLOYEE_CREDIT' THEN s.total_amount ELSE 0 END), 0.00) as credit_revenue,
        COALESCE(SUM(CASE WHEN s.payment_mode IN ('CASH', 'UPI', 'CARD') THEN s.total_amount ELSE 0 END), 0.00) as direct_revenue,
        COALESCE(SUM(s.tax_amount), 0.00) as total_tax
      FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      WHERE ${whereSql} AND s.payment_status = 'COMPLETED';

      SELECT 
        s.*,
        e.employee_code, e.cs_no, e.first_name, e.last_name, e.mobile as employee_mobile,
        d.name as department_name,
        usr.full_name as billed_by_name,
        (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as item_count
      FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN users usr ON s.billed_by = usr.id
      WHERE ${whereSql}
      ORDER BY ${sortCol} ${sortDir}
      LIMIT ${limitNum} OFFSET ${offset};
    `;

    const rawRes: any = await executeRawSql(batchSql);
    const results = Array.isArray(rawRes) ? rawRes : [rawRes];
    const total = parseInt(results[0]?.rows?.[0]?.total || '0', 10);
    const summary = results[1]?.rows?.[0] || {
      total_count: 0,
      total_revenue: '0.00',
      credit_revenue: '0.00',
      direct_revenue: '0.00',
      total_tax: '0.00',
    };
    const salesList = results[2]?.rows || [];

    res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
    return res.json({
      success: true,
      data: salesList,
      summary,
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

// 2. List All Sales Returns & Claims
salesRouter.get('/returns/list', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { page = '1', limit = '20', search = '' } = req.query;
    const pageNum = parseInt(page as string, 10) || 1;
    const limitNum = parseInt(limit as string, 10) || 20;
    const offset = (pageNum - 1) * limitNum;

    let whereClause = '1=1';
    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase().trim();
      whereClause += ` AND (
        LOWER(sr.return_number) LIKE '%${q}%' OR
        LOWER(s.invoice_number) LIKE '%${q}%' OR
        LOWER(COALESCE(e.first_name, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(e.last_name, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(e.cs_no, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(s.customer_name, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(sr.reason, '')) LIKE '%${q}%'
      )`;
    }

    const countRes = await executeRawSql(`
      SELECT COUNT(*) as total 
      FROM sale_returns sr
      JOIN sales s ON sr.sale_id = s.id
      LEFT JOIN employees e ON s.employee_id = e.id
      WHERE ${whereClause}
    `);
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    const returnsRes = await executeRawSql(`
      SELECT 
        sr.*,
        s.invoice_number, s.created_at as purchase_date, s.payment_mode,
        e.employee_code, e.first_name, e.last_name, e.cs_no, e.mobile as employee_mobile,
        s.customer_name, s.customer_mobile,
        u.full_name as processed_by_name,
        (SELECT COUNT(*) FROM sale_return_items WHERE return_id = sr.id) as items_count
      FROM sale_returns sr
      JOIN sales s ON sr.sale_id = s.id
      LEFT JOIN employees e ON s.employee_id = e.id
      LEFT JOIN users u ON sr.created_by = u.id
      WHERE ${whereClause}
      ORDER BY sr.return_date DESC
      LIMIT ${limitNum} OFFSET ${offset};
    `);

    return res.json({
      success: true,
      data: returnsRes.rows,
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

// 3. Single Sale Invoice Details
salesRouter.get('/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const saleId = parseInt(req.params.id as string, 10);

    const saleResult = await executeRawSql(`
      SELECT 
        s.*,
        e.employee_code, e.cs_no, e.first_name, e.last_name, e.mobile as employee_mobile,
        e.current_outstanding, e.available_credit, e.credit_limit,
        d.name as department_name, des.title as designation_title,
        usr.full_name as billed_by_name
      FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      LEFT JOIN departments d ON e.department_id = d.id
      LEFT JOIN designations des ON e.designation_id = des.id
      LEFT JOIN users usr ON s.billed_by = usr.id
      WHERE s.id = ${saleId};
    `);

    if (!saleResult.rows || saleResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Sale invoice not found' });
    }

    const sale = saleResult.rows[0];

    const itemsResult = await executeRawSql(`
      SELECT 
        si.*,
        i.name as item_name, i.item_code, i.brand, i.barcode, i.hsn_code,
        u.code as unit_code, u.name as unit_name
      FROM sale_items si
      JOIN items i ON si.item_id = i.id
      LEFT JOIN units u ON i.unit_id = u.id
      WHERE si.sale_id = ${saleId}
      ORDER BY si.id ASC;
    `);

    const returnsResult = await executeRawSql(`
      SELECT sr.*, u.full_name as processed_by_name
      FROM sale_returns sr
      LEFT JOIN users u ON sr.created_by = u.id
      WHERE sr.sale_id = ${saleId}
      ORDER BY sr.created_at DESC;
    `);

    // Fetch items for each return
    const returnIds = returnsResult.rows.map((r: any) => r.id);
    let returnItemsMap: Record<number, any[]> = {};
    if (returnIds.length > 0) {
      try {
        const sriRes = await executeRawSql(`
          SELECT sri.*, i.name as item_name, i.item_code, i.brand, u.code as unit_code
          FROM sale_return_items sri
          JOIN items i ON sri.item_id = i.id
          LEFT JOIN units u ON i.unit_id = u.id
          WHERE sri.return_id IN (${returnIds.join(',')})
        `);
        for (const item of sriRes.rows) {
          if (!returnItemsMap[item.return_id]) returnItemsMap[item.return_id] = [];
          returnItemsMap[item.return_id].push(item);
        }
      } catch {
        // Table might be freshly created
      }
    }

    const returnsWithItems = returnsResult.rows.map((r: any) => ({
      ...r,
      items: returnItemsMap[r.id] || [],
    }));

    // 14-Day Return Policy Status Calculation
    const saleDate = new Date(sale.created_at);
    const now = new Date();
    const daysSincePurchase = Math.floor((now.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24));
    const isReturnEligible = daysSincePurchase <= 14 &&
      sale.payment_status !== 'CANCELLED' &&
      sale.payment_status !== 'RETURNED';

    return res.json({
      success: true,
      sale,
      items: itemsResult.rows,
      returns: returnsWithItems,
      returnPolicy: {
        daysSincePurchase,
        maxAllowedDays: 14,
        isEligible: isReturnEligible,
        policyMessage: isReturnEligible
          ? `Eligible for return (${14 - daysSincePurchase} days remaining in 14-day window)`
          : `Return window expired (${daysSincePurchase} days since purchase; policy limit is 14 days)`,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 4. Process Sales Return & Claim (Enforces 14-day policy & categorized reasons)
salesRouter.post('/:id/return', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER', 'SALES_CASHIER'), async (req: Request, res: Response, next) => {
  try {
    const saleId = parseInt(req.params.id as string, 10);
    const {
      reasonCategory = 'OTHER',
      reasonDetails = '',
      items = [], // Array of { itemId: number, quantity: number, reasonCategory?: string }
      forceOverride = false, // Manager override flag
    } = req.body;

    const saleRes = await executeRawSql(`SELECT * FROM sales WHERE id = ${saleId}`);
    if (!saleRes.rows || saleRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Sale invoice not found' });
    }

    const sale = saleRes.rows[0];
    if (sale.payment_status === 'CANCELLED' || sale.payment_status === 'RETURNED') {
      return res.status(400).json({ success: false, message: 'This invoice has already been fully cancelled or returned.' });
    }

    // 14-Day Store Return Policy Enforcement
    const saleDate = new Date(sale.created_at);
    const now = new Date();
    const daysSincePurchase = Math.floor((now.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24));

    if (daysSincePurchase > 14 && !forceOverride) {
      return res.status(400).json({
        success: false,
        message: `Return Claim Rejected: Store policy strictly limits returns to within 14 days of purchase. This invoice was billed ${daysSincePurchase} days ago on ${saleDate.toLocaleDateString('en-IN')}.`,
        daysSincePurchase,
        policyLimitDays: 14,
      });
    }

    const saleItemsRes = await executeRawSql(`
      SELECT si.*, i.name as item_name, i.item_code
      FROM sale_items si
      JOIN items i ON si.item_id = i.id
      WHERE si.sale_id = ${saleId}
    `);
    const allSaleItems = saleItemsRes.rows;

    // Check previously returned items for this sale
    let returnedQtyMap: Record<number, number> = {};
    try {
      const prevReturnsRes = await executeRawSql(`
        SELECT sri.item_id, SUM(sri.quantity) as returned_qty
        FROM sale_return_items sri
        JOIN sale_returns sr ON sri.return_id = sr.id
        WHERE sr.sale_id = ${saleId}
        GROUP BY sri.item_id
      `);
      for (const r of prevReturnsRes.rows) {
        returnedQtyMap[r.item_id] = parseFloat(r.returned_qty);
      }
    } catch {
      // Table might be freshly created
    }

    // Determine return lines
    let returnLines: Array<{
      itemId: number;
      quantity: number;
      unitPrice: number;
      taxRate: number;
      taxAmount: number;
      refundAmount: number;
      reasonCategory: string;
      itemName: string;
      itemCode: string;
    }> = [];

    if (!items || items.length === 0) {
      // Full invoice return
      for (const itm of allSaleItems) {
        const origQty = parseFloat(itm.quantity);
        const alreadyReturned = returnedQtyMap[itm.item_id] || 0;
        const availableQty = Math.max(0, origQty - alreadyReturned);
        if (availableQty > 0) {
          const unitPrice = parseFloat(itm.unit_price);
          const taxRate = parseFloat(itm.tax_rate || '0');
          const lineTax = Math.round(((parseFloat(itm.tax_amount) / origQty) * availableQty) * 100) / 100;
          const origTotal = parseFloat(itm.total_price || (origQty * unitPrice).toString());
          const lineRefund = Math.round(((origTotal / origQty) * availableQty) * 100) / 100;
          returnLines.push({
            itemId: itm.item_id,
            quantity: availableQty,
            unitPrice,
            taxRate,
            taxAmount: lineTax,
            refundAmount: lineRefund,
            reasonCategory,
            itemName: itm.item_name,
            itemCode: itm.item_code,
          });
        }
      }
    } else {
      // Partial / specific items return
      for (const reqItm of items) {
        const matchingSaleItem = allSaleItems.find((s: any) => s.item_id === reqItm.itemId);
        if (!matchingSaleItem) {
          return res.status(400).json({ success: false, message: `Item ID ${reqItm.itemId} was not in this invoice.` });
        }
        const origQty = parseFloat(matchingSaleItem.quantity);
        const alreadyReturned = returnedQtyMap[reqItm.itemId] || 0;
        const maxReturnable = Math.max(0, origQty - alreadyReturned);
        const reqQty = parseFloat(reqItm.quantity);

        if (reqQty <= 0) continue;
        if (reqQty > maxReturnable) {
          return res.status(400).json({
            success: false,
            message: `Cannot return ${reqQty} units of ${matchingSaleItem.item_name}. Only ${maxReturnable} units are eligible for return.`,
          });
        }

        const unitPrice = parseFloat(matchingSaleItem.unit_price);
        const taxRate = parseFloat(matchingSaleItem.tax_rate || '0');
        const lineTax = Math.round(((parseFloat(matchingSaleItem.tax_amount) / origQty) * reqQty) * 100) / 100;
        const origTotal = parseFloat(matchingSaleItem.total_price || (origQty * unitPrice).toString());
        const lineRefund = Math.round(((origTotal / origQty) * reqQty) * 100) / 100;
        returnLines.push({
          itemId: reqItm.itemId,
          quantity: reqQty,
          unitPrice,
          taxRate,
          taxAmount: lineTax,
          refundAmount: lineRefund,
          reasonCategory: reqItm.reasonCategory || reasonCategory,
          itemName: matchingSaleItem.item_name,
          itemCode: matchingSaleItem.item_code,
        });
      }
    }

    if (returnLines.length === 0) {
      return res.status(400).json({ success: false, message: 'No eligible items to return on this invoice.' });
    }

    const totalRefundAmount = returnLines.reduce((acc, l) => acc + l.refundAmount, 0);

    // 1. Generate Return Note Number
    const countRes = await executeRawSql(`SELECT COUNT(*) as count FROM sale_returns`);
    const nextNum = parseInt(countRes.rows[0]?.count || '0', 10) + 1;
    const returnNumber = `RET-2026-${String(nextNum).padStart(4, '0')}`;

    const combinedReason = reasonDetails ? `[${reasonCategory}] ${reasonDetails}` : reasonCategory;

    // 2. Insert into sale_returns
    const insertReturnRes = await executeRawSql(`
      INSERT INTO sale_returns (
        return_number, sale_id, refund_amount, refund_method, reason, reason_category, days_since_purchase, created_by
      ) VALUES (
        '${returnNumber}', ${saleId}, ${totalRefundAmount.toFixed(2)},
        '${sale.payment_mode === 'EMPLOYEE_CREDIT' ? 'CREDIT_ADJUSTMENT' : sale.payment_mode}',
        '${combinedReason.replace(/'/g, "''")}', '${reasonCategory.replace(/'/g, "''")}',
        ${daysSincePurchase}, ${req.user?.id || 'NULL'}
      ) RETURNING id;
    `);
    const returnId = insertReturnRes.rows[0].id;

    // 3. Insert each item into sale_return_items, restock inventory & write stock_movements
    for (const line of returnLines) {
      await executeRawSql(`
        INSERT INTO sale_return_items (
          return_id, item_id, quantity, unit_price, tax_rate, tax_amount, refund_amount, reason_category
        ) VALUES (
          ${returnId}, ${line.itemId}, ${line.quantity.toFixed(3)}, ${line.unitPrice.toFixed(2)},
          ${line.taxRate.toFixed(2)}, ${line.taxAmount.toFixed(2)}, ${line.refundAmount.toFixed(2)},
          '${line.reasonCategory.replace(/'/g, "''")}'
        );
      `);

      // Restock inventory (both current_stock and Batch 1 SQTY1)
      await executeRawSql(`
        UPDATE items SET
          current_stock = current_stock + ${line.quantity.toFixed(3)},
          batch1_qty = COALESCE(batch1_qty, 0) + ${line.quantity.toFixed(3)},
          updated_at = NOW()
        WHERE id = ${line.itemId};
      `);

      const updatedStockRes = await executeRawSql(`SELECT current_stock FROM items WHERE id = ${line.itemId}`);
      const newStock = parseFloat(updatedStockRes.rows[0]?.current_stock || '0');

      await executeRawSql(`
        INSERT INTO stock_movements (
          item_id, movement_type, reference_type, reference_id, quantity, unit_cost, balance_after, notes, created_by
        ) VALUES (
          ${line.itemId}, 'SALE_RETURN', 'SALE_RETURN', '${returnNumber}',
          ${line.quantity.toFixed(3)}, ${line.unitPrice.toFixed(2)}, ${newStock.toFixed(3)},
          'Return claim [${line.reasonCategory}] within 14 days (${daysSincePurchase}d): ${combinedReason.replace(/'/g, "''")}',
          ${req.user?.id || 'NULL'}
        );
      `);
    }

    // 4. Reverse Coupon Wallet & Employee Credit if applicable
    const saleWalletUsed = parseFloat(sale.wallet_used || '0');
    const saleTotalAmt = Math.max(0.01, parseFloat(sale.total_amount || '0'));
    const walletRefundPart = saleWalletUsed > 0 && sale.employee_id
      ? Math.round(Math.min(saleWalletUsed, (saleWalletUsed / saleTotalAmt) * totalRefundAmount) * 100) / 100
      : 0;
    const creditRefundPart = Math.max(0, Math.round((totalRefundAmount - walletRefundPart) * 100) / 100);

    if (walletRefundPart > 0 && sale.employee_id) {
      const wRes = await executeRawSql(`SELECT COALESCE(coupon_wallet_balance, 0) as coupon_wallet_balance FROM employees WHERE id = ${sale.employee_id}`);
      const curW = parseFloat(wRes.rows[0]?.coupon_wallet_balance || '0');
      const newW = Math.round((curW + walletRefundPart) * 100) / 100;
      await executeRawSql(`
        UPDATE employees SET coupon_wallet_balance = ${newW.toFixed(2)}, updated_at = NOW() WHERE id = ${sale.employee_id};
      `);
      await executeRawSql(`
        INSERT INTO coupon_wallet_transactions (
          employee_id, transaction_type, amount, balance_after, reference_id, remarks, created_by
        ) VALUES (
          ${sale.employee_id}, 'POS_RETURN', ${walletRefundPart.toFixed(2)}, ${newW.toFixed(2)},
          '${returnNumber}', '14-Day Return Wallet Refund for ${sale.invoice_number}', ${req.user?.id || 'NULL'}
        );
      `);
    }

    if (sale.payment_mode === 'EMPLOYEE_CREDIT' && sale.employee_id && creditRefundPart > 0) {
      await executeRawSql(`
        UPDATE employees SET
          current_outstanding = GREATEST(0.00, current_outstanding - ${creditRefundPart.toFixed(2)}),
          current_month_bills = GREATEST(0.00, COALESCE(current_month_bills, 0) - ${creditRefundPart.toFixed(2)}),
          available_credit = LEAST(credit_limit, available_credit + ${creditRefundPart.toFixed(2)}),
          updated_at = NOW()
        WHERE id = ${sale.employee_id};
      `);

      // Append ledger entry
      const empRes = await executeRawSql(`SELECT current_outstanding FROM employees WHERE id = ${sale.employee_id}`);
      const runningBalance = parseFloat(empRes.rows[0]?.current_outstanding || '0');

      await executeRawSql(`
        INSERT INTO employee_ledger (
          employee_id, transaction_date, transaction_type, reference_type, reference_id,
          debit_amount, credit_amount, running_balance, remarks, created_by
        ) VALUES (
          ${sale.employee_id}, NOW(), 'CREDIT', 'SALE_RETURN', '${returnNumber}',
          0.00, ${creditRefundPart.toFixed(2)}, ${runningBalance.toFixed(2)},
          '14-Day Return Refund for ${sale.invoice_number} (${combinedReason.replace(/'/g, "''")})',
          ${req.user?.id || 'NULL'}
        );
      `);
    }

    // 5. Update Sale status
    const totalOriginalQty = allSaleItems.reduce((acc: number, itm: any) => acc + parseFloat(itm.quantity), 0);
    const newTotalReturnedQty = returnLines.reduce((acc, l) => acc + l.quantity, 0) +
      Object.values(returnedQtyMap).reduce((acc, q) => acc + q, 0);

    const isFullyReturned = newTotalReturnedQty >= totalOriginalQty;
    const newPaymentStatus = isFullyReturned ? 'RETURNED' : 'PARTIALLY_RETURNED';

    await executeRawSql(`
      UPDATE sales SET
        payment_status = '${newPaymentStatus}',
        notes = COALESCE(notes, '') || ' [Return ${returnNumber}: ₹${totalRefundAmount.toFixed(2)} - ${combinedReason.replace(/'/g, "''")}]'
      WHERE id = ${saleId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'RETURN',
      entity: 'SALE_RETURN',
      entityId: returnId,
      newValues: { returnNumber, saleId, totalRefundAmount, reasonCategory, daysSincePurchase, returnLines },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Return ${returnNumber} processed successfully. Refund of ₹${totalRefundAmount.toFixed(2)} credited/refunded.`,
      returnNumber,
      returnId,
      refundAmount: totalRefundAmount,
      daysSincePurchase,
      policyValid: true,
      newPaymentStatus,
      itemsReturned: returnLines.length,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Cancel / Refund Sales Invoice & Reverse Inventory and Employee Credit
salesRouter.post('/:id/cancel', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const saleId = parseInt(req.params.id as string, 10);
    const { reason = 'Customer return / order cancelled' } = req.body;

    const saleRes = await executeRawSql(`SELECT * FROM sales WHERE id = ${saleId}`);
    if (!saleRes.rows || saleRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Sale invoice not found' });
    }

    const sale = saleRes.rows[0];
    if (sale.payment_status === 'CANCELLED' || sale.payment_status === 'REFUNDED') {
      return res.status(400).json({ success: false, message: 'This invoice has already been cancelled or refunded.' });
    }

    const saleItemsRes = await executeRawSql(`SELECT * FROM sale_items WHERE sale_id = ${saleId}`);
    const items = saleItemsRes.rows;

    // 1. Restock items in inventory & write stock_movements
    for (const itm of items) {
      const qty = parseFloat(itm.quantity);
      await executeRawSql(`
        UPDATE items SET
          current_stock = current_stock + ${qty.toFixed(3)},
          batch1_qty = COALESCE(batch1_qty, 0) + ${qty.toFixed(3)},
          updated_at = NOW()
        WHERE id = ${itm.item_id};
      `);

      const updatedStockRes = await executeRawSql(`SELECT current_stock FROM items WHERE id = ${itm.item_id}`);
      const newStock = parseFloat(updatedStockRes.rows[0]?.current_stock || '0');

      await executeRawSql(`
        INSERT INTO stock_movements (
          item_id, movement_type, reference_type, reference_id, quantity, unit_cost, balance_after, notes, created_by
        ) VALUES (
          ${itm.item_id}, 'SALE_RETURN', 'INVOICE_CANCEL', '${sale.invoice_number}',
          ${qty.toFixed(3)}, ${parseFloat(itm.unit_price).toFixed(2)}, ${newStock.toFixed(3)},
          'Return/restock for cancelled invoice ${sale.invoice_number}', ${req.user?.id || 'NULL'}
        );
      `);
    }

    // 2. Reverse Coupon Wallet & Employee Credit if applicable
    const cancelWalletUsed = parseFloat(sale.wallet_used || '0');
    if (cancelWalletUsed > 0 && sale.employee_id) {
      const wRes = await executeRawSql(`SELECT COALESCE(coupon_wallet_balance, 0) as coupon_wallet_balance FROM employees WHERE id = ${sale.employee_id}`);
      const curW = parseFloat(wRes.rows[0]?.coupon_wallet_balance || '0');
      const newW = Math.round((curW + cancelWalletUsed) * 100) / 100;
      await executeRawSql(`
        UPDATE employees SET coupon_wallet_balance = ${newW.toFixed(2)}, updated_at = NOW() WHERE id = ${sale.employee_id};
      `);
      await executeRawSql(`
        INSERT INTO coupon_wallet_transactions (
          employee_id, transaction_type, amount, balance_after, reference_id, remarks, created_by
        ) VALUES (
          ${sale.employee_id}, 'POS_RETURN', ${cancelWalletUsed.toFixed(2)}, ${newW.toFixed(2)},
          '${sale.invoice_number}', 'Wallet refund for cancelled invoice ${sale.invoice_number}', ${req.user?.id || 'NULL'}
        );
      `);
    }

    if (sale.payment_mode === 'EMPLOYEE_CREDIT' && sale.employee_id) {
      const refundAmount = Math.max(0, parseFloat(sale.total_amount) - cancelWalletUsed);
      if (refundAmount > 0) {
        await executeRawSql(`
          UPDATE employees SET
            current_outstanding = GREATEST(0.00, current_outstanding - ${refundAmount.toFixed(2)}),
            current_month_bills = GREATEST(0.00, COALESCE(current_month_bills, 0) - ${refundAmount.toFixed(2)}),
            available_credit = LEAST(credit_limit, available_credit + ${refundAmount.toFixed(2)}),
            updated_at = NOW()
          WHERE id = ${sale.employee_id};
        `);
      }
    }

    // 3. Record Return Note
    const countRes = await executeRawSql(`SELECT COUNT(*) as count FROM sale_returns`);
    const nextNum = parseInt(countRes.rows[0]?.count || '0', 10) + 1;
    const returnNumber = `RET-2026-${String(nextNum).padStart(4, '0')}`;

    await executeRawSql(`
      INSERT INTO sale_returns (
        return_number, sale_id, refund_amount, refund_method, reason, created_by
      ) VALUES (
        '${returnNumber}', ${saleId}, ${parseFloat(sale.total_amount).toFixed(2)},
        '${sale.payment_mode === 'EMPLOYEE_CREDIT' ? 'CREDIT_ADJUSTMENT' : sale.payment_mode}',
        '${reason.replace(/'/g, "''")}', ${req.user?.id || 'NULL'}
      );
    `);

    // 4. Update sale status
    await executeRawSql(`
      UPDATE sales SET
        payment_status = 'CANCELLED',
        notes = COALESCE(notes, '') || ' [Cancelled: ${reason.replace(/'/g, "''")}]'
      WHERE id = ${saleId};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'CANCEL',
      entity: 'SALE_INVOICE',
      entityId: saleId,
      newValues: { returnNumber, reason },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Invoice ${sale.invoice_number} cancelled successfully. Inventory restocked and credit adjusted.`,
      returnNumber,
    });
  } catch (err) {
    next(err);
  }
});

// 4. Send Digital Receipt via WhatsApp
salesRouter.post('/:id/send-whatsapp', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const saleId = parseInt(req.params.id as string, 10);
    const saleRes = await executeRawSql(`
      SELECT s.*, e.first_name, e.last_name, e.mobile as emp_mobile
      FROM sales s
      LEFT JOIN employees e ON s.employee_id = e.id
      WHERE s.id = ${saleId};
    `);

    if (!saleRes.rows || saleRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Sale invoice not found' });
    }

    const sale = saleRes.rows[0];
    const phone = sale.emp_mobile || sale.customer_mobile;
    const customerName = sale.first_name ? `${sale.first_name} ${sale.last_name}` : sale.customer_name || 'Valued Customer';

    if (!phone) {
      return res.status(400).json({ success: false, message: 'No phone number available for this invoice.' });
    }

    const itemsRes = await executeRawSql(`
      SELECT si.*, i.name as item_name
      FROM sale_items si
      JOIN items i ON si.item_id = i.id
      WHERE si.sale_id = ${saleId}
    `);

    const result = await sendPosReceipt({
      phone,
      customerName,
      billNumber: sale.invoice_number,
      totalAmount: sale.total_amount,
      subtotal: sale.subtotal,
      taxAmount: sale.tax_amount,
      paymentMode: sale.payment_mode,
      itemsCount: itemsRes.rows.length,
      itemsList: itemsRes.rows.map((r: any) => ({
        name: r.item_name,
        quantity: r.quantity,
        unitPrice: r.unit_price,
        totalPrice: r.total_price,
      })),
      date: new Date(sale.created_at).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
      saleId: sale.id,
    });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: `WhatsApp Delivery Failed: ${result.errorMessage || 'Access Denied / Meta API Error'}`,
        recipient: phone,
        details: result,
      });
    }

    return res.json({
      success: true,
      message: result.mode === 'LIVE'
        ? `Invoice receipt dispatched to ${phone} .`
        : `Digital receipt logged for ${phone} .`,
      recipient: phone,
      details: result,
    });
  } catch (err) {
    next(err);
  }
});
