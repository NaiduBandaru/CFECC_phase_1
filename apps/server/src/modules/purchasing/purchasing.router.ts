import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { executeRawSql } from '../../db/index.js';
import { authenticateToken, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../../middleware/audit.js';

export const purchasingRouter = Router();

const createPoSchema = z.object({
  vendorId: z.number().int(),
  orderDate: z.string(),
  expectedDeliveryDate: z.string().optional().nullable(),
  vendorInvoiceNumber: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(z.object({
    itemId: z.number().int(),
    orderedQty: z.number().positive(),
    unitPrice: z.number().nonnegative(),
    taxRate: z.number().nonnegative().optional().default(0),
    cgstRate: z.number().nonnegative().optional().default(0),
    sgstRate: z.number().nonnegative().optional().default(0),
    igstRate: z.number().nonnegative().optional().default(0),
    salePrice: z.number().optional().nullable(),
    mrp: z.number().optional().nullable(),
    expiryDate: z.string().optional().nullable(),
  })).min(1, 'At least one item is required in the purchase order'),
});

const receiveGrnSchema = z.object({
  poId: z.number().int().optional().nullable(),
  vendorId: z.number().int(),
  receiptDate: z.string(),
  deliveryChallanNumber: z.string().optional().nullable(),
  vehicleNumber: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(z.object({
    itemId: z.number().int(),
    receivedQty: z.number().nonnegative(),
    acceptedQty: z.number().nonnegative(),
    rejectedQty: z.number().nonnegative().default(0),
    unitCost: z.number().nonnegative(),
    expiryDate: z.string().optional().nullable(),
    rejectionReason: z.string().optional().nullable(),
  })).min(1, 'At least one item must be received'),
});

const vendorPaymentSchema = z.object({
  vendorId: z.number().int(),
  paymentDate: z.string().optional(),
  paymentMode: z.enum(['NEFT_RTGS', 'CHEQUE', 'UPI', 'CASH']),
  amount: z.number().positive(),
  referenceNumber: z.string().optional().nullable(),
  purchaseInvoiceId: z.number().int().optional().nullable(),
  notes: z.string().optional().nullable(),
});

// 1. List Purchase Orders with Filtering
purchasingRouter.get('/orders', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { status, vendorId, search } = req.query;
    let whereClauses: string[] = ['1=1'];

    if (status && status !== 'ALL') {
      whereClauses.push(`po.status = '${(status as string).replace(/'/g, "''")}'`);
    }

    if (vendorId && vendorId !== 'ALL') {
      whereClauses.push(`po.vendor_id = ${parseInt(vendorId as string, 10)}`);
    }

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(po.po_number) LIKE '%${q}%' OR 
        LOWER(v.name) LIKE '%${q}%' OR 
        LOWER(v.vendor_code) LIKE '%${q}%' OR
        LOWER(COALESCE(po.notes, '')) LIKE '%${q}%' OR
        LOWER(COALESCE(pi.invoice_number, '')) LIKE '%${q}%'
      )`);
    }

    const whereSql = whereClauses.join(' AND ');

    const orders = await executeRawSql(`
      SELECT 
        po.*, 
        v.name as vendor_name, 
        v.vendor_code,
        v.gstin as vendor_gstin,
        v.state as vendor_state,
        v.city as vendor_city,
        gr.id as grn_id,
        gr.grn_number,
        gr.receipt_date as grn_date,
        pi.invoice_number as vendor_invoice_number,
        COALESCE(poi_agg.item_count, 0) as item_count,
        COALESCE(poi_agg.cgst_amount, 0) as cgst_amount,
        COALESCE(poi_agg.sgst_amount, 0) as sgst_amount,
        COALESCE(poi_agg.igst_amount, 0) as igst_amount
      FROM purchase_orders po
      JOIN vendors v ON po.vendor_id = v.id
      LEFT JOIN goods_receipts gr ON gr.po_id = po.id
      LEFT JOIN purchase_invoices pi ON pi.grn_id = gr.id
      LEFT JOIN (
        SELECT 
          po_id, 
          CAST(COUNT(*) AS INTEGER) as item_count, 
          COALESCE(SUM(cgst_amount), 0) as cgst_amount, 
          COALESCE(SUM(sgst_amount), 0) as sgst_amount, 
          COALESCE(SUM(igst_amount), 0) as igst_amount
        FROM purchase_order_items
        GROUP BY po_id
      ) poi_agg ON poi_agg.po_id = po.id
      WHERE ${whereSql}
      ORDER BY po.order_date DESC, po.id DESC;
    `);

    return res.json({ success: true, data: orders.rows });
  } catch (err) {
    next(err);
  }
});

// 2. Get Single Purchase Order Details with Line Items
purchasingRouter.get('/orders/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const poId = parseInt(req.params.id as string, 10);
    const orderRes = await executeRawSql(`
      SELECT po.*, v.name as vendor_name, v.vendor_code, v.phone as vendor_phone, v.gstin as vendor_gstin
      FROM purchase_orders po
      JOIN vendors v ON po.vendor_id = v.id
      WHERE po.id = ${poId};
    `);

    if (!orderRes.rows || orderRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Purchase Order not found' });
    }

    const itemsRes = await executeRawSql(`
      SELECT 
        poi.*,
        i.name as item_name,
        i.item_code,
        u.code as unit_code,
        COALESCE(i.selling_price, i.batch1_rate, 0) as sale_price,
        COALESCE(i.selling_price, i.batch1_rate, 0) as mrp,
        COALESCE(poi.cgst_rate, i.cgst_rate, 0) as cgst_rate,
        COALESCE(poi.sgst_rate, i.sgst_rate, 0) as sgst_rate,
        COALESCE(poi.igst_rate, 0) as igst_rate
      FROM purchase_order_items poi
      JOIN items i ON poi.item_id = i.id
      LEFT JOIN units u ON i.unit_id = u.id
      WHERE poi.po_id = ${poId};
    `);

    return res.json({
      success: true,
      data: {
        ...orderRes.rows[0],
        items: itemsRes.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 3. Create Purchase Order
purchasingRouter.post('/orders', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const body = createPoSchema.parse(req.body);

    const numRes = await executeRawSql(`SELECT COALESCE(MAX(id), 0) + 1 as next_num FROM purchase_orders`);
    let nextNum = parseInt(numRes.rows[0]?.next_num || '1', 10);
    let poNumber = `PO-2026-${String(nextNum).padStart(4, '0')}`;
    let poAttempt = 0;
    while (true) {
      const check = await executeRawSql(`SELECT id FROM purchase_orders WHERE po_number = '${poNumber}'`);
      if (!check.rows || check.rows.length === 0) break;
      poAttempt++;
      poNumber = `PO-2026-${String(nextNum + poAttempt).padStart(4, '0')}`;
    }

    let subtotal = 0;
    let taxAmount = 0;

    for (const itm of body.items) {
      const lineSubtotal = itm.orderedQty * itm.unitPrice;
      const cgstR = itm.cgstRate ?? 0;
      const sgstR = itm.sgstRate ?? 0;
      const igstR = itm.igstRate ?? 0;
      const effectiveTaxRate = (cgstR + sgstR + igstR) > 0 ? (cgstR + sgstR + igstR) : (itm.taxRate ?? 0);
      const lineTax = lineSubtotal * (effectiveTaxRate / 100);
      subtotal += lineSubtotal;
      taxAmount += lineTax;
    }

    const totalAmount = subtotal + taxAmount;

    const poResult = await executeRawSql(`
      INSERT INTO purchase_orders (
        po_number, vendor_id, order_date, expected_delivery_date,
        subtotal, tax_amount, total_amount, status, notes, created_by
      ) VALUES (
        '${poNumber}', ${body.vendorId}, '${body.orderDate}', 
        ${body.expectedDeliveryDate ? `'${body.expectedDeliveryDate}'` : 'NULL'},
        ${subtotal.toFixed(2)}, ${taxAmount.toFixed(2)}, ${totalAmount.toFixed(2)},
        'APPROVED', ${body.notes ? `'${body.notes.replace(/'/g, "''")}'` : 'NULL'},
        ${req.user?.id || 'NULL'}
      ) RETURNING id;
    `);

    const poId = poResult.rows[0].id;

    for (const itm of body.items) {
      const lineSubtotal = itm.orderedQty * itm.unitPrice;
      const cgstR = itm.cgstRate ?? 0;
      const sgstR = itm.sgstRate ?? 0;
      const igstR = itm.igstRate ?? 0;
      const effectiveTaxRate = (cgstR + sgstR + igstR) > 0 ? (cgstR + sgstR + igstR) : (itm.taxRate ?? 0);
      const cgstAmt = lineSubtotal * (cgstR / 100);
      const sgstAmt = lineSubtotal * (sgstR / 100);
      const igstAmt = lineSubtotal * (igstR / 100);
      const lineTax = (cgstAmt + sgstAmt + igstAmt) > 0 ? (cgstAmt + sgstAmt + igstAmt) : lineSubtotal * (effectiveTaxRate / 100);
      const lineTotal = lineSubtotal + lineTax;

      await executeRawSql(`
        INSERT INTO purchase_order_items (
          po_id, item_id, ordered_qty, unit_price, tax_rate, tax_amount, total_price,
          cgst_rate, sgst_rate, igst_rate, cgst_amount, sgst_amount, igst_amount
        ) VALUES (
          ${poId}, ${itm.itemId}, ${itm.orderedQty.toFixed(3)},
          ${itm.unitPrice.toFixed(2)}, ${effectiveTaxRate.toFixed(2)},
          ${lineTax.toFixed(2)}, ${lineTotal.toFixed(2)},
          ${cgstR.toFixed(2)}, ${sgstR.toFixed(2)}, ${igstR.toFixed(2)},
          ${cgstAmt.toFixed(2)}, ${sgstAmt.toFixed(2)}, ${igstAmt.toFixed(2)}
        );
      `);
    }

    await logAudit({
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'PURCHASE_ORDER',
      entityId: poId,
      newValues: { poNumber, vendorId: body.vendorId, totalAmount },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: 'Purchase Order created successfully',
      poNumber,
      poId,
    });
  } catch (err) {
    next(err);
  }
});

// 4. Update PO Status (Approve / Cancel)
purchasingRouter.put('/orders/:id/status', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const poId = parseInt(req.params.id as string, 10);
    const { status } = req.body;

    if (!['PENDING', 'APPROVED', 'CANCELLED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    await executeRawSql(`UPDATE purchase_orders SET status = '${status}', updated_at = NOW() WHERE id = ${poId}`);
    return res.json({ success: true, message: `PO status updated to ${status}` });
  } catch (err) {
    next(err);
  }
});

// 5. List Goods Receipts (GRN)
purchasingRouter.get('/receipts', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const receipts = await executeRawSql(`
      SELECT 
        gr.*,
        v.name as vendor_name,
        v.vendor_code,
        po.po_number,
        COALESCE(gri_agg.item_count, 0) as item_count
      FROM goods_receipts gr
      JOIN vendors v ON gr.vendor_id = v.id
      LEFT JOIN purchase_orders po ON gr.po_id = po.id
      LEFT JOIN (
        SELECT grn_id, CAST(COUNT(*) AS INTEGER) as item_count
        FROM goods_receipt_items
        GROUP BY grn_id
      ) gri_agg ON gri_agg.grn_id = gr.id
      ORDER BY gr.receipt_date DESC, gr.id DESC;
    `);

    return res.json({ success: true, data: receipts.rows });
  } catch (err) {
    next(err);
  }
});

// 5b. Get Single Goods Receipt (GRN) Details with Line Items
purchasingRouter.get('/receipts/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const grnId = parseInt(req.params.id as string, 10);
    const grnRes = await executeRawSql(`
      SELECT 
        gr.*,
        v.name as vendor_name,
        v.vendor_code,
        v.phone as vendor_phone,
        v.gstin as vendor_gstin,
        po.po_number,
        po.order_date as po_date,
        u.full_name as receiver_name,
        pi.system_bill_number,
        pi.total_amount as invoice_amount
      FROM goods_receipts gr
      JOIN vendors v ON gr.vendor_id = v.id
      LEFT JOIN purchase_orders po ON gr.po_id = po.id
      LEFT JOIN users u ON gr.created_by = u.id
      LEFT JOIN purchase_invoices pi ON pi.grn_id = gr.id
      WHERE gr.id = ${grnId};
    `);

    if (!grnRes.rows || grnRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Goods Receipt Note not found' });
    }

    let itemsRows: any[] = [];
    try {
      const itemsRes = await executeRawSql(`
        SELECT 
          gri.*,
          i.name as item_name,
          i.item_code,
          u.code as unit_code,
          COALESCE(gri.unit_cost, i.purchase_price, 0) as purchase_cost,
          COALESCE(i.selling_price, i.batch1_rate, 0) as sale_price,
          COALESCE(i.selling_price, i.batch1_rate, 0) as mrp,
          COALESCE(poi.cgst_rate, i.cgst_rate, 0) as cgst_rate,
          COALESCE(poi.sgst_rate, i.sgst_rate, 0) as sgst_rate,
          COALESCE(poi.igst_rate, i.igst_rate, 0) as igst_rate,
          COALESCE(poi.tax_rate, i.tax_rate, 0) as tax_rate,
          COALESCE(gri.expiry_date, i.batch1_expiry, i.batch2_expiry) as expiry_date,
          (gri.accepted_qty * gri.unit_cost) as total_accepted_cost
        FROM goods_receipt_items gri
        JOIN goods_receipts gr ON gri.grn_id = gr.id
        JOIN items i ON gri.item_id = i.id
        LEFT JOIN units u ON i.unit_id = u.id
        LEFT JOIN purchase_order_items poi ON poi.po_id = gr.po_id AND poi.item_id = gri.item_id
        WHERE gri.grn_id = ${grnId};
      `);
      itemsRows = itemsRes.rows;
    } catch (err: any) {
      if (err?.code === '42703' || err?.message?.includes('expiry_date')) {
        // Auto-heal schema on database if column missing
        try {
          await executeRawSql(`ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS expiry_date DATE;`);
        } catch {}

        const fallbackRes = await executeRawSql(`
          SELECT 
            gri.id,
            gri.grn_id,
            gri.item_id,
            gri.received_qty,
            gri.accepted_qty,
            gri.rejected_qty,
            gri.unit_cost,
            gri.rejection_reason,
            i.name as item_name,
            i.item_code,
            u.code as unit_code,
            COALESCE(gri.unit_cost, i.purchase_price, 0) as purchase_cost,
            COALESCE(i.selling_price, i.batch1_rate, 0) as sale_price,
            COALESCE(i.selling_price, i.batch1_rate, 0) as mrp,
            COALESCE(poi.cgst_rate, i.cgst_rate, 0) as cgst_rate,
            COALESCE(poi.sgst_rate, i.sgst_rate, 0) as sgst_rate,
            COALESCE(poi.igst_rate, i.igst_rate, 0) as igst_rate,
            COALESCE(poi.tax_rate, i.tax_rate, 0) as tax_rate,
            COALESCE(i.batch1_expiry, i.batch2_expiry) as expiry_date,
            (gri.accepted_qty * gri.unit_cost) as total_accepted_cost
          FROM goods_receipt_items gri
          JOIN goods_receipts gr ON gri.grn_id = gr.id
          JOIN items i ON gri.item_id = i.id
          LEFT JOIN units u ON i.unit_id = u.id
          LEFT JOIN purchase_order_items poi ON poi.po_id = gr.po_id AND poi.item_id = gri.item_id
          WHERE gri.grn_id = ${grnId};
        `);
        itemsRows = fallbackRes.rows;
      } else {
        throw err;
      }
    }

    return res.json({
      success: true,
      data: {
        ...grnRes.rows[0],
        items: itemsRows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 6. Record Goods Receipt Note (GRN) & update inventory & calculate matching
purchasingRouter.post('/receipts', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const body = receiveGrnSchema.parse(req.body);

    const numRes = await executeRawSql(`SELECT COALESCE(MAX(id), 0) + 1 as next_num FROM goods_receipts`);
    let nextNum = parseInt(numRes.rows[0]?.next_num || '1', 10);
    let grnNumber = `GRN-2026-${String(nextNum).padStart(4, '0')}`;
    let grnAttempt = 0;
    while (true) {
      const check = await executeRawSql(`SELECT id FROM goods_receipts WHERE grn_number = '${grnNumber}'`);
      if (!check.rows || check.rows.length === 0) break;
      grnAttempt++;
      grnNumber = `GRN-2026-${String(nextNum + grnAttempt).padStart(4, '0')}`;
    }

    const grnResult = await executeRawSql(`
      INSERT INTO goods_receipts (
        grn_number, po_id, vendor_id, receipt_date, delivery_challan_number, vehicle_number, notes, created_by
      ) VALUES (
        '${grnNumber}', ${body.poId || 'NULL'}, ${body.vendorId}, '${body.receiptDate}',
        ${body.deliveryChallanNumber ? `'${body.deliveryChallanNumber.replace(/'/g, "''")}'` : 'NULL'},
        ${body.vehicleNumber ? `'${body.vehicleNumber.replace(/'/g, "''")}'` : 'NULL'},
        ${body.notes ? `'${body.notes.replace(/'/g, "''")}'` : 'NULL'},
        ${req.user?.id || 'NULL'}
      ) RETURNING id;
    `);

    const grnId = grnResult.rows[0].id;
    let grnTotalAcceptedAmount = 0;
    let grnTaxAmount = 0;

    try {
      await executeRawSql(`ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS expiry_date DATE;`);
    } catch {}

    for (const itm of body.items) {
      const acceptedQty = itm.acceptedQty;
      const unitCost = itm.unitCost;
      const lineCost = acceptedQty * unitCost;

      await executeRawSql(`
        INSERT INTO goods_receipt_items (
          grn_id, item_id, received_qty, accepted_qty, rejected_qty, unit_cost, expiry_date, rejection_reason
        ) VALUES (
          ${grnId}, ${itm.itemId}, ${itm.receivedQty.toFixed(3)},
          ${acceptedQty.toFixed(3)}, ${itm.rejectedQty.toFixed(3)},
          ${unitCost.toFixed(2)},
          ${itm.expiryDate ? `'${itm.expiryDate}'` : 'NULL'},
          ${itm.rejectionReason ? `'${itm.rejectionReason.replace(/'/g, "''")}'` : 'NULL'}
        );
      `);

      if (acceptedQty > 0) {
        // Fetch current stock, batch balances, & tax rate
        const itemRes = await executeRawSql(`SELECT * FROM items WHERE id = ${itm.itemId}`);
        const dbItem = itemRes.rows[0];
        const prevStock = parseFloat(dbItem?.current_stock || '0');
        const taxRate = parseFloat(dbItem?.tax_rate || '0');
        const newStock = prevStock + acceptedQty;

        const lineTax = lineCost * (taxRate / 100);
        grnTotalAcceptedAmount += lineCost;
        grnTaxAmount += lineTax;

        const b1Qty = parseFloat(dbItem?.batch1_qty || '0');
        const b1Rate = parseFloat(dbItem?.batch1_rate || dbItem?.selling_price || '0');
        const pRate1 = parseFloat(dbItem?.purchase_rate1 || dbItem?.purchase_price || '0');
        const b2Qty = parseFloat(dbItem?.batch2_qty || '0');

        let newB1Qty = b1Qty;
        let newB1Rate = b1Rate;
        let newPRate1 = pRate1;
        let newB1Expiry = dbItem?.batch1_expiry ? String(dbItem.batch1_expiry).split('T')[0] : null;
        let newB2Qty = b2Qty;
        let newB2Rate = parseFloat(dbItem?.batch2_rate || '0');
        let newPRate2 = parseFloat(dbItem?.purchase_rate2 || '0');
        let newB2Expiry = dbItem?.batch2_expiry ? String(dbItem.batch2_expiry).split('T')[0] : null;

        // FoxPro Goods Inward Logic (str2.prg lines 924-930):
        // If Batch 1 is 0 (shelf empty), new stock fills Batch 1 directly!
        // If Batch 1 has stock, new stock is queued into Batch 2 behind Batch 1!
        if (b1Qty <= 0) {
          newB1Qty = acceptedQty;
          newPRate1 = unitCost;
          newB1Rate = b1Rate > 0 ? b1Rate : unitCost;
          if (itm.expiryDate) newB1Expiry = itm.expiryDate;
        } else {
          newB2Qty = b2Qty + acceptedQty;
          newPRate2 = unitCost;
          newB2Rate = newB2Rate > 0 ? newB2Rate : (b1Rate > 0 ? b1Rate : unitCost);
          if (itm.expiryDate) newB2Expiry = itm.expiryDate;
        }

        const newStockVal = (newB1Qty * newB1Rate) + (newB2Qty * newB2Rate);

        // Update items stock and batches
        await executeRawSql(`
          UPDATE items SET
            current_stock = ${newStock.toFixed(3)},
            batch1_qty = ${newB1Qty.toFixed(3)},
            batch1_rate = ${newB1Rate.toFixed(2)},
            purchase_rate1 = ${newPRate1.toFixed(2)},
            batch1_expiry = ${newB1Expiry ? `'${newB1Expiry}'` : 'NULL'},
            batch2_qty = ${newB2Qty.toFixed(3)},
            batch2_rate = ${newB2Rate.toFixed(2)},
            purchase_rate2 = ${newPRate2.toFixed(2)},
            batch2_expiry = ${newB2Expiry ? `'${newB2Expiry}'` : 'NULL'},
            purchase_price = ${unitCost.toFixed(2)},
            selling_price = ${newB1Rate.toFixed(2)},
            stock_value = ${newStockVal.toFixed(2)},
            updated_at = NOW()
          WHERE id = ${itm.itemId};
        `);

        // Record stock movement
        await executeRawSql(`
          INSERT INTO stock_movements (
            item_id, movement_type, reference_type, reference_id, quantity, unit_cost, balance_after, notes, created_by
          ) VALUES (
            ${itm.itemId}, 'PURCHASE_RECEIPT', 'GOODS_RECEIPT', '${grnNumber}',
            ${acceptedQty.toFixed(3)}, ${unitCost.toFixed(2)}, ${newStock.toFixed(3)},
            'Stock received via GRN ${grnNumber}', ${req.user?.id || 'NULL'}
          );
        `);

        // Update PO item received quantity if linked to PO
        if (body.poId) {
          await executeRawSql(`
            UPDATE purchase_order_items SET
              received_qty = received_qty + ${acceptedQty.toFixed(3)}
            WHERE po_id = ${body.poId} AND item_id = ${itm.itemId};
          `);
        }
      }
    }

    // Check if PO is partially or completely received
    if (body.poId) {
      const poItemsRes = await executeRawSql(`
        SELECT ordered_qty, received_qty FROM purchase_order_items WHERE po_id = ${body.poId};
      `);
      let allCompleted = true;
      let anyReceived = false;

      for (const row of poItemsRes.rows) {
        const ord = parseFloat(row.ordered_qty);
        const rec = parseFloat(row.received_qty);
        if (rec < ord) allCompleted = false;
        if (rec > 0) anyReceived = true;
      }

      const newStatus = allCompleted ? 'COMPLETED' : anyReceived ? 'PARTIALLY_RECEIVED' : 'APPROVED';
      await executeRawSql(`UPDATE purchase_orders SET status = '${newStatus}', updated_at = NOW() WHERE id = ${body.poId};`);
    }

    // Generate Purchase Invoice for accounting
    const invCountRes = await executeRawSql(`SELECT COALESCE(MAX(id), 0) + 1 as next_num FROM purchase_invoices`);
    let invNum = parseInt(invCountRes.rows[0]?.next_num || '1', 10);
    let systemBillNumber = `PINV-2026-${String(invNum).padStart(4, '0')}`;
    let invAttempt = 0;
    while (true) {
      const check = await executeRawSql(`SELECT id FROM purchase_invoices WHERE system_bill_number = '${systemBillNumber}'`);
      if (!check.rows || check.rows.length === 0) break;
      invAttempt++;
      systemBillNumber = `PINV-2026-${String(invNum + invAttempt).padStart(4, '0')}`;
    }
    const invoiceTotal = grnTotalAcceptedAmount + grnTaxAmount;

    await executeRawSql(`
      INSERT INTO purchase_invoices (
        invoice_number, system_bill_number, vendor_id, grn_id,
        invoice_date, due_date, subtotal, tax_amount, total_amount, paid_amount, status, created_by
      ) VALUES (
        '${body.deliveryChallanNumber || grnNumber}', '${systemBillNumber}', ${body.vendorId}, ${grnId},
        '${body.receiptDate}', CURRENT_DATE + INTERVAL '30 days',
        ${grnTotalAcceptedAmount.toFixed(2)}, ${grnTaxAmount.toFixed(2)}, ${invoiceTotal.toFixed(2)},
        0.00, 'UNPAID', ${req.user?.id || 'NULL'}
      );
    `);

    // Increment vendor current outstanding
    await executeRawSql(`
      UPDATE vendors SET
        current_outstanding = current_outstanding + ${invoiceTotal.toFixed(2)},
        updated_at = NOW()
      WHERE id = ${body.vendorId};
    `);

    return res.status(201).json({
      success: true,
      message: 'Goods Receipt recorded, inventory replenished, and purchase invoice generated',
      grnNumber,
      grnId,
      systemBillNumber,
    });
  } catch (err) {
    next(err);
  }
});

// 7. List Purchase Invoices
purchasingRouter.get('/invoices', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const { status, vendorId, search } = req.query;
    let whereClauses: string[] = ['1=1'];

    if (status && status !== 'ALL') {
      whereClauses.push(`pi.status = '${(status as string).replace(/'/g, "''")}'`);
    }

    if (vendorId && vendorId !== 'ALL') {
      whereClauses.push(`pi.vendor_id = ${parseInt(vendorId as string, 10)}`);
    }

    if (search) {
      const q = (search as string).replace(/'/g, "''").toLowerCase();
      whereClauses.push(`(
        LOWER(pi.system_bill_number) LIKE '%${q}%' OR 
        LOWER(pi.invoice_number) LIKE '%${q}%' OR 
        LOWER(v.name) LIKE '%${q}%' OR 
        LOWER(v.vendor_code) LIKE '%${q}%' OR
        LOWER(COALESCE(gr.grn_number, '')) LIKE '%${q}%'
      )`);
    }

    const whereSql = whereClauses.join(' AND ');

    const invoices = await executeRawSql(`
      SELECT 
        pi.*,
        COALESCE(pi.due_date, pi.invoice_date + INTERVAL '30 days') as effective_due_date,
        v.name as vendor_name,
        v.vendor_code,
        v.gstin as vendor_gstin,
        v.state as vendor_state,
        gr.grn_number,
        (pi.total_amount - pi.paid_amount) as balance_due,
        CASE 
          WHEN COALESCE(pi.due_date, pi.invoice_date + INTERVAL '30 days') < CURRENT_DATE AND pi.status != 'PAID' 
          THEN TRUE 
          ELSE FALSE 
        END as is_overdue,
        GREATEST(0, (CURRENT_DATE - COALESCE(pi.due_date, pi.invoice_date + INTERVAL '30 days')::date)) as overdue_days
      FROM purchase_invoices pi
      JOIN vendors v ON pi.vendor_id = v.id
      LEFT JOIN goods_receipts gr ON pi.grn_id = gr.id
      WHERE ${whereSql}
      ORDER BY pi.invoice_date DESC, pi.id DESC;
    `);

    // Financial Metrics Summary
    const summaryRes = await executeRawSql(`
      SELECT 
        COUNT(*) as total_count,
        COALESCE(SUM(total_amount), 0.00) as total_invoiced,
        COALESCE(SUM(paid_amount), 0.00) as total_paid,
        COALESCE(SUM(total_amount - paid_amount), 0.00) as total_outstanding,
        COALESCE(SUM(CASE WHEN COALESCE(due_date, invoice_date + INTERVAL '30 days') < CURRENT_DATE AND status != 'PAID' THEN (total_amount - paid_amount) ELSE 0 END), 0.00) as overdue_amount,
        COALESCE(SUM(CASE WHEN COALESCE(due_date, invoice_date + INTERVAL '30 days') < CURRENT_DATE AND status != 'PAID' THEN 1 ELSE 0 END), 0) as overdue_count
      FROM purchase_invoices pi
      WHERE status != 'CANCELLED';
    `);

    return res.json({ 
      success: true, 
      data: invoices.rows,
      summary: summaryRes.rows[0] || {
        total_count: 0,
        total_invoiced: '0.00',
        total_paid: '0.00',
        total_outstanding: '0.00',
        overdue_amount: '0.00',
      }
    });
  } catch (err) {
    next(err);
  }
});

// 7b. Single Purchase Invoice Details & Disbursements
purchasingRouter.get('/invoices/:id', authenticateToken, async (req: Request, res: Response, next) => {
  try {
    const invoiceId = parseInt(req.params.id as string, 10);
    const invoiceRes = await executeRawSql(`
      SELECT 
        pi.*,
        v.name as vendor_name,
        v.vendor_code,
        v.phone as vendor_phone,
        v.email as vendor_email,
        v.gstin as vendor_gstin,
        v.bank_name,
        v.account_number,
        v.ifsc_code,
        gr.grn_number,
        gr.delivery_challan_number,
        gr.vehicle_number
      FROM purchase_invoices pi
      JOIN vendors v ON pi.vendor_id = v.id
      LEFT JOIN goods_receipts gr ON pi.grn_id = gr.id
      WHERE pi.id = ${invoiceId};
    `);

    if (!invoiceRes.rows || invoiceRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Purchase invoice not found' });
    }

    const inv = invoiceRes.rows[0];
    let itemsRows: any[] = [];
    if (inv.grn_id) {
      try {
        const itemsRes = await executeRawSql(`
          SELECT 
            gri.id,
            gri.item_id,
            i.item_code,
            i.name as item_name,
            i.brand,
            i.hsn_code,
            COALESCE(u.code, 'PCS') as unit_code,
            gri.received_qty,
            gri.accepted_qty,
            gri.rejected_qty,
            gri.unit_cost,
            COALESCE(poi.tax_rate, i.tax_rate, 0) as tax_rate,
            COALESCE(poi.cgst_rate, 0) as cgst_rate,
            COALESCE(poi.sgst_rate, 0) as sgst_rate,
            COALESCE(poi.igst_rate, 0) as igst_rate,
            ROUND(gri.accepted_qty * gri.unit_cost, 2) as line_subtotal,
            ROUND(gri.accepted_qty * gri.unit_cost * (COALESCE(poi.tax_rate, i.tax_rate, 0) / 100), 2) as line_tax,
            ROUND(gri.accepted_qty * gri.unit_cost * (1 + COALESCE(poi.tax_rate, i.tax_rate, 0) / 100), 2) as line_total
          FROM goods_receipt_items gri
          JOIN goods_receipts gr ON gri.grn_id = gr.id
          JOIN items i ON gri.item_id = i.id
          LEFT JOIN units u ON i.unit_id = u.id
          LEFT JOIN purchase_order_items poi ON poi.po_id = gr.po_id AND poi.item_id = gri.item_id
          WHERE gri.grn_id = ${inv.grn_id}
          ORDER BY i.item_code ASC;
        `);
        itemsRows = itemsRes.rows;
      } catch (e) {
        console.error('Error fetching invoice items:', e);
      }
    }

    const paymentsRes = await executeRawSql(`
      SELECT vp.*, u.full_name as recorded_by_name
      FROM vendor_payments vp
      LEFT JOIN users u ON vp.created_by = u.id
      WHERE vp.purchase_invoice_id = ${invoiceId}
      ORDER BY vp.payment_date DESC;
    `);

    return res.json({
      success: true,
      data: {
        invoice: invoiceRes.rows[0],
        items: itemsRows,
        payments: paymentsRes.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// 7c. Create Purchase Invoice (Manual / Direct Bill)
purchasingRouter.post('/invoices', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const { vendorId, invoiceNumber, grnId, invoiceDate, dueDate, subtotal, taxAmount, hamalCharges = 0, discountAmount = 0, otherCharges = 0, totalAmount, notes } = req.body;

    const countRes = await executeRawSql(`SELECT COUNT(*) as count FROM purchase_invoices`);
    const nextNum = parseInt(countRes.rows[0]?.count || '0', 10) + 1;
    const systemBillNumber = `PINV-2026-${String(nextNum).padStart(4, '0')}`;

    const numSubtotal = parseFloat(subtotal || '0');
    const numTax = parseFloat(taxAmount || '0');
    const numHamal = parseFloat(hamalCharges || '0');
    const numDisc = parseFloat(discountAmount || '0');
    const numOther = parseFloat(otherCharges || '0');
    const numTotal = parseFloat(totalAmount || (numSubtotal + numTax - numHamal - numDisc + numOther).toString());

    await executeRawSql(`
      INSERT INTO purchase_invoices (
        invoice_number, system_bill_number, vendor_id, grn_id,
        invoice_date, due_date, subtotal, tax_amount, hamal_charges, discount_amount, other_charges, total_amount, paid_amount, status, notes, created_by
      ) VALUES (
        '${(invoiceNumber || systemBillNumber).replace(/'/g, "''")}', '${systemBillNumber}', ${parseInt(vendorId, 10)},
        ${grnId ? parseInt(grnId, 10) : 'NULL'},
        '${invoiceDate || new Date().toISOString().split('T')[0]}',
        ${dueDate ? `'${dueDate}'` : 'CURRENT_DATE + INTERVAL \'30 days\''},
        ${numSubtotal.toFixed(2)}, ${numTax.toFixed(2)}, ${numHamal.toFixed(2)}, ${numDisc.toFixed(2)}, ${numOther.toFixed(2)}, ${numTotal.toFixed(2)}, 0.00, 'UNPAID',
        ${notes ? `'${notes.replace(/'/g, "''")}'` : 'NULL'},
        ${req.user?.id || 'NULL'}
      );
    `);

    // Increment vendor current outstanding
    await executeRawSql(`
      UPDATE vendors SET
        current_outstanding = current_outstanding + ${numTotal.toFixed(2)},
        updated_at = NOW()
      WHERE id = ${parseInt(vendorId, 10)};
    `);

    return res.status(201).json({
      success: true,
      message: 'Purchase Invoice registered successfully',
      systemBillNumber,
    });
  } catch (err) {
    next(err);
  }
});

// 8. Record Vendor Payment against Purchase Invoice
purchasingRouter.post('/invoices/:id/payment', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER', 'ACCOUNTS_OFFICER'), async (req: Request, res: Response, next) => {
  try {
    const invoiceId = parseInt(req.params.id as string, 10);
    const body = vendorPaymentSchema.parse(req.body);

    const invRes = await executeRawSql(`SELECT * FROM purchase_invoices WHERE id = ${invoiceId}`);
    if (!invRes.rows || invRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Purchase invoice not found' });
    }

    const invoice = invRes.rows[0];
    const remainingDue = parseFloat(invoice.total_amount) - parseFloat(invoice.paid_amount);

    if (body.amount > remainingDue + 0.01) {
      return res.status(400).json({
        success: false,
        message: `Payment amount ₹${body.amount.toFixed(2)} exceeds unpaid invoice balance of ₹${remainingDue.toFixed(2)}`,
      });
    }

    // Generate Payment Reference
    const countRes = await executeRawSql(`SELECT COUNT(*) as count FROM vendor_payments`);
    const nextNum = parseInt(countRes.rows[0]?.count || '0', 10) + 1;
    const paymentNumber = `VPAY-2026-${String(nextNum).padStart(4, '0')}`;

    await executeRawSql(`
      INSERT INTO vendor_payments (
        payment_number, vendor_id, payment_date, payment_mode, amount, reference_number, purchase_invoice_id, notes, created_by
      ) VALUES (
        '${paymentNumber}', ${invoice.vendor_id}, NOW(), '${body.paymentMode}',
        ${body.amount.toFixed(2)},
        ${body.referenceNumber ? `'${body.referenceNumber.replace(/'/g, "''")}'` : 'NULL'},
        ${invoiceId},
        ${body.notes ? `'${body.notes.replace(/'/g, "''")}'` : 'NULL'},
        ${req.user?.id || 'NULL'}
      );
    `);

    const newPaidAmount = parseFloat(invoice.paid_amount) + body.amount;
    const newStatus = newPaidAmount >= parseFloat(invoice.total_amount) - 0.01 ? 'PAID' : 'PARTIALLY_PAID';

    await executeRawSql(`
      UPDATE purchase_invoices SET
        paid_amount = ${newPaidAmount.toFixed(2)},
        status = '${newStatus}'
      WHERE id = ${invoiceId};
    `);

    // Decrement vendor's current outstanding
    await executeRawSql(`
      UPDATE vendors SET
        current_outstanding = GREATEST(0.00, current_outstanding - ${body.amount.toFixed(2)}),
        updated_at = NOW()
      WHERE id = ${invoice.vendor_id};
    `);

    await logAudit({
      userId: req.user?.id,
      action: 'PAYMENT',
      entity: 'VENDOR_PAYMENT',
      entityId: invoiceId,
      newValues: { paymentNumber, amount: body.amount, newStatus },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Payment of ₹${body.amount.toFixed(2)} recorded successfully via ${body.paymentMode}`,
      paymentNumber,
      newStatus,
    });
  } catch (err) {
    next(err);
  }
});

// 9. Record Purchase Return
purchasingRouter.post('/returns', authenticateToken, requireRole('SUPER_ADMIN', 'STORE_MANAGER'), async (req: Request, res: Response, next) => {
  try {
    const { vendorId, itemId, returnQty, unitPrice, reason } = req.body;
    const qty = parseFloat(returnQty);
    const price = parseFloat(unitPrice);
    const totalCredit = qty * price;

    // Check stock
    const itmRes = await executeRawSql(`SELECT current_stock, name FROM items WHERE id = ${itemId}`);
    if (!itmRes.rows || itmRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const currentStock = parseFloat(itmRes.rows[0].current_stock);
    if (currentStock < qty) {
      return res.status(400).json({
        success: false,
        message: `Insufficient inventory: current stock (${currentStock}) is less than return quantity (${qty})`,
      });
    }

    const newStock = currentStock - qty;

    // Decrement stock
    await executeRawSql(`
      UPDATE items SET
        current_stock = ${newStock.toFixed(3)},
        updated_at = NOW()
      WHERE id = ${itemId};
    `);

    // Record Stock Movement
    await executeRawSql(`
      INSERT INTO stock_movements (
        item_id, movement_type, reference_type, reference_id, quantity, unit_cost, balance_after, notes, created_by
      ) VALUES (
        ${itemId}, 'PURCHASE_RETURN', 'VENDOR_RETURN', 'PRET-${Date.now()}',
        -${qty.toFixed(3)}, ${price.toFixed(2)}, ${newStock.toFixed(3)},
        'Return to vendor: ${(reason || 'Damaged goods').replace(/'/g, "''")}', ${req.user?.id || 'NULL'}
      );
    `);

    // Credit vendor balance
    await executeRawSql(`
      UPDATE vendors SET
        current_outstanding = GREATEST(0.00, current_outstanding - ${totalCredit.toFixed(2)}),
        updated_at = NOW()
      WHERE id = ${vendorId};
    `);

    return res.json({
      success: true,
      message: `Purchase return of ${qty} unit(s) recorded and stock adjusted`,
      creditedAmount: totalCredit,
    });
  } catch (err) {
    next(err);
  }
});
