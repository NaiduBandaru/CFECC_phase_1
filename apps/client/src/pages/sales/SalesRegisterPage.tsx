import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Sale } from '../../types/index.js';
import { StatusBadge } from '../../components/ui/StatusBadge.js';
import { Modal } from '../../components/ui/Modal.js';
import { STORE_INFO } from '../../config/store.js';
import { formatISTDateTime } from '../../lib/date.js';
import {
  Receipt,
  Search,
  Eye,
  Printer,
  CreditCard,
  Download,
  RotateCcw,
  Send,
  CheckCircle,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  ShoppingBag,
  TrendingUp,
  Check,
  Undo2,
  Calendar,
} from 'lucide-react';

export const RETURN_REASONS = [
  { code: 'DEFECTIVE_DAMAGED', label: 'Defective / Damaged Commodity', desc: 'Item arrived broken, punctured, leaking, or physically damaged' },
  { code: 'EXPIRED_NEAR_EXPIRY', label: 'Expired or Near Expiry Date', desc: 'Product reached or is near expiration date' },
  { code: 'QUALITY_ISSUE', label: 'Quality / Taste / Spoilage Issue', desc: 'Substandard quality, foul smell, discoloration or spoiled' },
  { code: 'WRONG_ITEM', label: 'Wrong Commodity Handed / Billed', desc: 'Mismatch between billed SKU and handed item' },
  { code: 'MIND_CHANGED', label: 'Member Mind Changed / Not Needed', desc: 'Unopened, sealed product returned within 14-day policy window' },
  { code: 'BILLING_ERROR', label: 'Billing Error / Duplicate Scan', desc: 'Excess quantity scanned or billing discrepancy' },
  { code: 'TAMPERED_PACKAGING', label: 'Broken Seal / Tampered Packaging', desc: 'Outer seal broken or packaging compromised' },
  { code: 'OTHER', label: 'Other Reason (Specify Below)', desc: 'Other authorized cooperative return or specific member grievance' },
];

export const getReturnEligibility = (createdAt: string, paymentStatus: string) => {
  if (paymentStatus === 'CANCELLED' || paymentStatus === 'RETURNED') {
    return { eligible: false, days: 0, remainingDays: 0, status: 'PROCESSED', text: 'Return Processed' };
  }
  const saleDate = new Date(createdAt);
  const diffDays = Math.floor((Date.now() - saleDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 14) {
    return {
      eligible: true,
      days: diffDays,
      remainingDays: 14 - diffDays,
      status: 'ELIGIBLE',
      text: diffDays === 0 ? 'Today • 14d left' : `${diffDays}d ago • ${14 - diffDays}d left`,
    };
  }
  return {
    eligible: false,
    days: diffDays,
    remainingDays: 0,
    status: 'EXPIRED',
    text: `Expired (${diffDays}d > 14d)`,
  };
};

const formatCurrency = (val: number | string | undefined | null) => {
  const num = parseFloat((val ?? 0).toString());
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const SalesRegisterPage: React.FC = () => {
  const navigate = useNavigate();
  const [sales, setSales] = useState<Sale[]>([]);
  const [summary, setSummary] = useState({
    total_count: 0,
    total_revenue: '0.00',
    credit_revenue: '0.00',
    direct_revenue: '0.00',
    total_tax: '0.00',
  });
  const [loading, setLoading] = useState<boolean>(true);

  // Filters & Sorting
  const [search, setSearch] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<string>('ALL');
  const [paymentStatus, setPaymentStatus] = useState<string>('ALL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('created_at');
  const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('DESC');

  // View / Print Invoice Modal
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState<boolean>(false);
  const [selectedSale, setSelectedSale] = useState<any | null>(null);
  const [saleItems, setSaleItems] = useState<any[]>([]);
  const [saleReturns, setSaleReturns] = useState<any[]>([]);
  const [loadingInvoice, setLoadingInvoice] = useState<boolean>(false);
  const [whatsappSending, setWhatsappSending] = useState<boolean>(false);
  const [whatsappSuccess, setWhatsappSuccess] = useState<string | null>(null);
  const [whatsappError, setWhatsappError] = useState<string | null>(null);

  // Cancel Invoice Modal
  const [isCancelModalOpen, setIsCancelModalOpen] = useState<boolean>(false);
  const [cancelReason, setCancelReason] = useState<string>('Customer return / billing mistake');
  const [cancelling, setCancelling] = useState<boolean>(false);

  // 14-Day Product Return & Claim Modal
  const [isReturnModalOpen, setIsReturnModalOpen] = useState<boolean>(false);
  const [returnSale, setReturnSale] = useState<any | null>(null);
  const [returnItems, setReturnItems] = useState<any[]>([]);
  const [selectedReturnItems, setSelectedReturnItems] = useState<Record<number, { selected: boolean; returnQty: number }>>({});
  const [returnReasonCategory, setReturnReasonCategory] = useState<string>('DEFECTIVE_DAMAGED');
  const [returnReasonDetails, setReturnReasonDetails] = useState<string>('');
  const [processingReturn, setProcessingReturn] = useState<boolean>(false);
  const [returnPolicyInfo, setReturnPolicyInfo] = useState<{ daysSincePurchase: number; isEligible: boolean; remainingDays: number } | null>(null);

  useEffect(() => {
    fetchSales();
  }, [search, paymentMode, paymentStatus, startDate, endDate, sortBy, sortOrder]);

  const fetchSales = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        search,
        paymentMode,
        paymentStatus,
        sortBy,
        sortOrder,
      });
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);

      const res = await api.get(`/sales?${params.toString()}`);
      if (res.data.success) {
        setSales(res.data.data);
        if (res.data.summary) {
          setSummary(res.data.summary);
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 'ASC' ? 'DESC' : 'ASC');
    } else {
      setSortBy(column);
      setSortOrder('DESC');
    }
  };

  const handleViewInvoice = async (id: number) => {
    setLoadingInvoice(true);
    setWhatsappSuccess(null);
    setWhatsappError(null);
    setIsInvoiceModalOpen(true);
    try {
      const res = await api.get(`/sales/${id}`);
      if (res.data.success) {
        setSelectedSale(res.data.sale);
        setSaleItems(res.data.items);
        setSaleReturns(res.data.returns || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingInvoice(false);
    }
  };

  const handleSendWhatsApp = async () => {
    if (!selectedSale) return;
    setWhatsappSending(true);
    setWhatsappSuccess(null);
    setWhatsappError(null);
    try {
      const res = await api.post(`/sales/${selectedSale.id}/send-whatsapp`);
      if (res.data.success) {
        setWhatsappSuccess(res.data.message);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Failed to send WhatsApp receipt';
      setWhatsappError(msg);
    } finally {
      setWhatsappSending(false);
    }
  };

  const openCancelModal = (sale: any) => {
    setSelectedSale(sale);
    setCancelReason('Customer return / billing mistake');
    setIsCancelModalOpen(true);
  };

  // Direct, robust 80mm thermal receipt printing without modal CSS conflicts
  const printReceiptDirectly = (sale: any, items: any[]) => {
    if (!sale) return;
    const printWindow = window.open('', '_blank', 'width=420,height=600');
    if (!printWindow) {
      window.print();
      return;
    }

    const itemsHtml = (items || []).map((it: any, idx: number) => {
      const code = it.item_code || it.itemCode || '';
      const name = it.item_name || it.name || 'Item';
      const qty = parseFloat(it.quantity || 1);
      const qtyDisplay = Number.isInteger(qty) ? String(qty) : qty.toFixed(3);
      const rate = parseFloat(it.unit_price || it.unitPrice || 0);
      const gstRate = parseFloat(it.tax_rate ?? it.taxRate ?? 0);
      const halfGst = (gstRate / 2).toFixed(1);
      const amt = (qty * rate).toFixed(2);
      return `
        <tr>
          <td style="padding: 2px 3px 2px 0; vertical-align: top; white-space: nowrap;">${idx + 1}</td>
          <td style="padding: 2px 4px 2px 0; vertical-align: top; white-space: nowrap;">${code}</td>
          <td style="padding: 2px 4px 2px 0; max-width: 85px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${name}</td>
          <td style="padding: 2px 6px 2px 2px; text-align: right; white-space: nowrap;">${qtyDisplay}</td>
          <td style="padding: 2px 4px 2px 2px; text-align: right; white-space: nowrap;">${halfGst}%/${halfGst}%</td>
          <td style="padding: 2px 4px 2px 2px; text-align: right; white-space: nowrap;">${rate.toFixed(2)}</td>
          <td style="padding: 2px 0 2px 2px; text-align: right; font-weight: bold; white-space: nowrap;">${amt}</td>
        </tr>
      `;
    }).join('');

    const taxVal = parseFloat(sale.tax_amount || sale.totalTax || 0).toFixed(2);
    const basicPriceVal = (
      sale.subtotal !== undefined && sale.subtotal !== null
        ? parseFloat(sale.subtotal)
        : Math.max(0, parseFloat(sale.total_amount || 0) - parseFloat(taxVal))
    ).toFixed(2);
    const discountVal = parseFloat(sale.discount_amount || 0);
    const walletVal = parseFloat(sale.wallet_used || 0);
    const totalVal = parseFloat(sale.total_amount || 0).toFixed(2);
    const netDueAfterWalletVal = Math.max(0, parseFloat(totalVal) - walletVal).toFixed(2);
    const isCredit = sale.payment_mode === 'EMPLOYEE_CREDIT';
    const nowTime = new Date(sale.created_at || Date.now()).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

    const customerName = sale.first_name ? `${sale.first_name} ${sale.last_name}` : sale.customer_name || 'Walk-in Customer';

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Receipt - ${sale.invoice_number}</title>
          <style>
            @page { margin: 0; size: 80mm auto; }
            * { box-sizing: border-box; }
            body {
              margin: 0;
              padding: 4mm 3mm;
              font-family: 'Courier New', Courier, monospace;
              font-size: 10px;
              line-height: 1.3;
              color: #000;
              background: #fff;
              width: 74mm;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .font-bold { font-weight: bold; }
            .dashed-border { border-top: 1px dashed #000; border-bottom: 1px dashed #000; }
            .dashed-top { border-top: 1px dashed #000; }
            .dashed-bottom { border-bottom: 1px dashed #000; }
            .my-1 { margin: 4px 0; }
            .py-1 { padding: 4px 0; }
            .flex-row { display: flex; justify-content: space-between; gap: 6px; }
            table { width: 100%; border-collapse: collapse; margin: 4px 0; font-size: 8.5px; }
            th { border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 3px 2px; text-align: left; white-space: nowrap; }
          </style>
        </head>
        <body>
          <div class="text-center">
            <div class="font-bold" style="font-size: 12px;">${STORE_INFO.name}</div>
            <div style="font-size: 9.5px;">${STORE_INFO.regdAndLocation}</div>
            <div style="font-size: 11px; font-weight: bold; margin-top: 2px; letter-spacing: 0.5px;">${isCredit ? 'CREDIT BILL' : 'CASH / RETAIL BILL'}</div>
            <div class="dashed-bottom my-1"></div>
          </div>
          <div style="font-size: 9.5px; margin: 4px 0;">
            ${(sale.employee_code || sale.cs_no) ? `<div class="flex-row"><span><strong>EMP No.:</strong> ${sale.employee_code || '—'}</span><span><strong>CS No.:</strong> ${sale.cs_no || '—'}</span></div>` : ''}
            <div><strong>BILL No.:</strong> ${sale.invoice_number}</div>
            <div><strong>DATE    :</strong> ${formatISTDateTime(sale.created_at || new Date())}</div>
            <div><strong>NAME    :</strong> ${customerName}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="padding-left: 0; padding-right: 3px;">SNo</th>
                <th style="padding-left: 0; padding-right: 4px;">ITEM</th>
                <th style="padding-left: 0; padding-right: 4px;">DESCRIPTION</th>
                <th style="padding-right: 6px; text-align: right;">QTY</th>
                <th style="padding-right: 4px; text-align: right;">C/SGST</th>
                <th style="padding-right: 4px; text-align: right;">RATE</th>
                <th style="padding-right: 0; text-align: right;">AMT</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
            </tbody>
          </table>
          <div class="dashed-top dashed-bottom py-1 my-1" style="font-size: 9.5px;">
            <div class="flex-row"><span>TOTAL (CGST+SGST + BASIC):</span><span>₹${taxVal} + ₹${basicPriceVal}</span></div>
            ${discountVal > 0 ? `<div class="flex-row font-bold"><span>Meal Coupon/Disc:</span><span>-₹${discountVal.toFixed(2)}</span></div>` : ''}
            ${walletVal > 0 ? `<div class="flex-row font-bold"><span>Coupon Wallet Used:</span><span>-₹${walletVal.toFixed(2)}</span></div>` : ''}
            <div class="flex-row font-bold" style="font-size: 11.5px; margin-top: 3px;">
              <span>${walletVal > 0 ? 'NET CREDIT/DUE:' : 'NET TOTAL:'}</span>
              <span>₹${walletVal > 0 ? netDueAfterWalletVal : totalVal}</span>
            </div>
          </div>
          <div style="font-size: 8.5px; margin-top: 4px;">
            <div>* Goods once sold will not be taken back..</div>
            <div class="flex-row" style="margin-top: 14px; padding-bottom: 4px;">
              <span>Signature of MEMBER</span>
              <span>${nowTime}</span>
              <span>Signature of Salesman</span>
            </div>
          </div>
          <div class="dashed-top text-center" style="padding-top: 3px; font-size: 8.5px;">
            <div class="flex-row"><span>PAN NO: ${STORE_INFO.pan}</span><span>GST No: ${STORE_INFO.gstin}</span></div>
            <div style="margin-top: 3px;">*** THANK YOU - VISIT AGAIN ***</div>
          </div>
        </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 250);
  };

  const handleCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSale) return;

    setCancelling(true);
    try {
      const res = await api.post(`/sales/${selectedSale.id}/cancel`, {
        reason: cancelReason,
      });
      if (res.data.success) {
        setIsCancelModalOpen(false);
        setIsInvoiceModalOpen(false);
        alert(res.data.message);
        fetchSales();
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to cancel invoice');
    } finally {
      setCancelling(false);
    }
  };

  const openReturnModal = async (sale: any) => {
    setReturnSale(sale);
    setReturnReasonCategory('DEFECTIVE_DAMAGED');
    setReturnReasonDetails('');

    const saleDate = new Date(sale.created_at);
    const diffDays = Math.floor((Date.now() - saleDate.getTime()) / (1000 * 60 * 60 * 24));
    setReturnPolicyInfo({
      daysSincePurchase: diffDays,
      isEligible: diffDays <= 14,
      remainingDays: Math.max(0, 14 - diffDays),
    });

    try {
      const res = await api.get(`/sales/${sale.id}`);
      if (res.data.success) {
        const items = res.data.items || [];
        setReturnItems(items);

        // Calculate already returned quantities
        const alreadyReturned: Record<number, number> = {};
        for (const ret of res.data.returns || []) {
          for (const itm of ret.items || []) {
            alreadyReturned[itm.item_id] = (alreadyReturned[itm.item_id] || 0) + parseFloat(itm.quantity);
          }
        }

        const initialSelection: Record<number, { selected: boolean; returnQty: number }> = {};
        for (const itm of items) {
          const origQty = parseFloat(itm.quantity);
          const returned = alreadyReturned[itm.item_id] || 0;
          const maxAvailable = Math.max(0, origQty - returned);
          initialSelection[itm.item_id] = {
            selected: maxAvailable > 0,
            returnQty: maxAvailable,
          };
        }
        setSelectedReturnItems(initialSelection);
      }
    } catch (err) {
      console.error('Failed to fetch sale items for return:', err);
    }

    setIsReturnModalOpen(true);
  };

  const handleProcessReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnSale) return;

    const itemsToReturn = Object.entries(selectedReturnItems)
      .filter(([_, val]) => val.selected && val.returnQty > 0)
      .map(([itemId, val]) => ({
        itemId: parseInt(itemId, 10),
        quantity: val.returnQty,
        reasonCategory: returnReasonCategory,
      }));

    if (itemsToReturn.length === 0) {
      alert('Please select at least one item with a valid return quantity.');
      return;
    }

    setProcessingReturn(true);
    try {
      const res = await api.post(`/sales/${returnSale.id}/return`, {
        reasonCategory: returnReasonCategory,
        reasonDetails: returnReasonDetails,
        items: itemsToReturn,
      });

      if (res.data.success) {
        setIsReturnModalOpen(false);
        setIsInvoiceModalOpen(false);
        alert(`Success! Return Receipt ${res.data.returnNumber} generated. Refund of ${formatCurrency(res.data.refundAmount)} processed.`);
        fetchSales();
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to process return claim');
    } finally {
      setProcessingReturn(false);
    }
  };

  const printReturnSlipDirectly = (sale: any, ret: any, items: any[] = []) => {
    const printWindow = window.open('', '_blank', 'width=380,height=600');
    if (!printWindow) {
      alert('Pop-up blocked. Please allow pop-ups for cfeccstores.in to print return slips.');
      return;
    }

    const itemsHtml = (items.length > 0 ? items : (saleItems.length > 0 ? saleItems : returnItems)).map((itm: any) => {
      const qty = parseFloat(itm.quantity || '1');
      const rate = parseFloat(itm.unit_price || '0').toFixed(2);
      const amt = parseFloat(itm.refund_amount || itm.total_price || '0').toFixed(2);
      return `
        <tr>
          <td style="padding: 2px 0;">
            <div style="font-weight: bold;">${itm.item_name || 'Commodity'}</div>
            <div style="font-size: 8.5px; color: #555;">[${itm.item_code || ''}]</div>
          </td>
          <td style="text-align: center; vertical-align: top; padding: 2px 0;">${qty}</td>
          <td style="text-align: right; vertical-align: top; padding: 2px 0;">₹${rate}</td>
          <td style="text-align: right; vertical-align: top; padding: 2px 0; font-weight: bold;">₹${amt}</td>
        </tr>
      `;
    }).join('');

    const refundVal = parseFloat(ret.refund_amount || sale.total_amount).toFixed(2);

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Return Slip - ${ret.return_number || 'RET'}</title>
          <style>
            @page { size: 80mm auto; margin: 0; }
            body {
              font-family: 'Courier New', monospace;
              width: 76mm;
              margin: 0 auto;
              padding: 4mm 2mm;
              color: #000;
              font-size: 11px;
              line-height: 1.25;
            }
            .text-center { text-align: center; }
            .font-bold { font-weight: bold; }
            .dashed-top { border-top: 1px dashed #000; }
            .dashed-bottom { border-bottom: 1px dashed #000; }
            .flex-row { display: flex; justify-content: space-between; margin-bottom: 2px; }
            table { width: 100%; border-collapse: collapse; font-size: 10px; margin: 4px 0; }
          </style>
        </head>
        <body>
          <div class="text-center">
            <div class="font-bold" style="font-size: 13px;">${STORE_INFO.name}</div>
            <div style="font-size: 9px;">${STORE_INFO.regdAndLocation}</div>
            <div style="font-size: 9px; margin-top: 2px;">GSTIN: ${STORE_INFO.gstin}</div>
          </div>
          <div class="dashed-top dashed-bottom text-center py-1 my-1" style="font-weight: bold; font-size: 12px; margin: 5px 0;">
            *** SALES RETURN & CREDIT SLIP ***
          </div>
          <div style="font-size: 10px;">
            <div class="flex-row"><span>Return No:</span><span class="font-bold">${ret.return_number}</span></div>
            <div class="flex-row"><span>Original Bill:</span><span>${sale.invoice_number}</span></div>
            <div class="flex-row"><span>Return Date:</span><span>${formatISTDateTime(ret.return_date || ret.created_at)}</span></div>
            <div class="flex-row"><span>Purchase Date:</span><span>${formatISTDateTime(sale.created_at)}</span></div>
            <div class="flex-row"><span>Return Window:</span><span>${ret.days_since_purchase || 0} days (&le; 14 days policy)</span></div>
            <div class="flex-row"><span>Member/Customer:</span><span class="font-bold">${sale.first_name ? `${sale.first_name} ${sale.last_name}` : sale.customer_name || 'Walk-in'}</span></div>
            ${sale.employee_code ? `<div class="flex-row"><span>Member CS/Code:</span><span>${sale.cs_no || sale.employee_code}</span></div>` : ''}
            <div class="flex-row"><span>Reason:</span><span class="font-bold">${ret.reason_category || 'Customer Claim'}</span></div>
            ${ret.reason ? `<div style="font-size: 9px; font-style: italic; margin-top: 1px;">Note: ${ret.reason}</div>` : ''}
          </div>
          <table class="dashed-top dashed-bottom">
            <thead>
              <tr style="border-bottom: 1px dashed #000;">
                <th style="width: 48%; text-align: left;">Returned Item</th>
                <th style="width: 14%; text-align: center;">Qty</th>
                <th style="width: 18%; text-align: right;">Rate</th>
                <th style="width: 20%; text-align: right;">Refund</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml}
            </tbody>
          </table>
          <div class="dashed-bottom" style="font-size: 11px; padding-bottom: 4px; margin-bottom: 4px;">
            <div class="flex-row font-bold" style="font-size: 12px;">
              <span>TOTAL REFUND:</span>
              <span>₹${refundVal}</span>
            </div>
            <div class="flex-row" style="font-size: 9.5px; margin-top: 2px;">
              <span>Refund Tender:</span>
              <span>${ret.refund_method === 'CREDIT_ADJUSTMENT' ? 'CREDIT TO MEMBER LEDGER' : ret.refund_method}</span>
            </div>
          </div>
          <div style="margin-top: 15px; font-size: 9px; display: flex; justify-content: space-between;">
            <div>Cashier / Store Manager</div>
            <div>Member Signature</div>
          </div>
          <div class="text-center" style="margin-top: 8px; font-size: 9px;">
            <div>CFECC Consumers Co-op. Stores Ltd.</div>
          </div>
        </body>
      </html>
    `;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 250);
  };

  const setDateFilter = (type: 'TODAY' | 'MONTH' | 'ALL') => {
    const today = new Date().toISOString().split('T')[0];
    if (type === 'TODAY') {
      setStartDate(today);
      setEndDate(today);
    } else if (type === 'MONTH') {
      const d = new Date();
      const firstDay = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().split('T')[0];
      setStartDate(firstDay);
      setEndDate(today);
    } else {
      setStartDate('');
      setEndDate('');
    }
  };

  const handleExportCSV = () => {
    if (sales.length === 0) {
      alert('No sales records to export.');
      return;
    }

    const headers = [
      'Invoice Number',
      'Date & Time',
      'Customer / Employee Name',
      'Employee Code',
      'Department',
      'Payment Mode',
      'Coupon Applied',
      'Payment Status',
      'Subtotal (₹)',
      'Coupon / Discount (₹)',
      'Tax Amount (₹)',
      'Total Amount (₹)',
      'Billed By',
    ];

    const rows = sales.map((s: any) => [
      `"${s.invoice_number}"`,
      `"${formatISTDateTime(s.created_at)}"`,
      `"${(s.first_name ? `${s.first_name} ${s.last_name}` : s.customer_name || 'Walk-in').replace(/"/g, '""')}"`,
      `"${s.employee_code || ''}"`,
      `"${s.department_name || ''}"`,
      `"${s.payment_mode}"`,
      parseFloat(s.discount_amount?.toString() || '0') > 0 ? `"₹${parseFloat(s.discount_amount.toString()).toFixed(2)}"` : '"-"',
      `"${s.payment_status}"`,
      parseFloat(s.subtotal.toString()).toFixed(2),
      parseFloat(s.discount_amount?.toString() || '0').toFixed(2),
      parseFloat(s.tax_amount.toString()).toFixed(2),
      parseFloat(s.total_amount.toString()).toFixed(2),
      `"${s.billed_by_name || 'Cashier'}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `cfecc_sales_register_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-navy-800">Sales Register & Invoices</h2>
          <p className="text-xs text-textSecondary mt-0.5">
            Audit trail of store retail invoices, subsidized employee credit settlements, tax breakdowns and receipts
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={handleExportCSV}
            className="flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-surface border border-borderLine text-textSecondary text-xs font-semibold hover:bg-slate-50 transition-colors shadow-subtle"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={() => navigate('/pos')}
            className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-primary text-white text-xs font-semibold hover:bg-primary-hover transition-colors shadow-subtle"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Open POS Terminal</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-textSecondary uppercase">Total Sales Revenue</span>
            <TrendingUp className="w-4 h-4 text-primary" />
          </div>
          <div className="text-xl font-bold text-navy-800 mt-2 tabular-nums">
            ₹{parseFloat(summary.total_revenue).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-textSecondary mt-1">{summary.total_count} Completed Invoices</div>
        </div>

        <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-primary uppercase">Employee Store Credit</span>
            <CreditCard className="w-4 h-4 text-primary" />
          </div>
          <div className="text-xl font-bold text-primary mt-2 tabular-nums">
            ₹{parseFloat(summary.credit_revenue).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-textSecondary mt-1">
            {parseFloat(summary.total_revenue) > 0
              ? `${((parseFloat(summary.credit_revenue) / parseFloat(summary.total_revenue)) * 100).toFixed(1)}% of total volume`
              : 'Recovered via monthly billing'}
          </div>
        </div>

        <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-700 uppercase">Direct Cash / UPI</span>
            <Receipt className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-bold text-emerald-700 mt-2 tabular-nums">
            ₹{parseFloat(summary.direct_revenue).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-textSecondary mt-1">Instant counter collections</div>
        </div>

        <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-textSecondary uppercase">GST Tax Collected</span>
            <Receipt className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-bold text-navy-800 mt-2 tabular-nums">
            ₹{parseFloat(summary.total_tax).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-textSecondary mt-1">Statutory output tax</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative w-full sm:w-96">
            <Search className="w-4 h-4 text-textSecondary absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by invoice #, employee name, ID, or phone..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-borderLine rounded-lg focus:outline-none"
            >
              <option value="ALL">All Payment Methods</option>
              <option value="EMPLOYEE_CREDIT">Employee Credit</option>
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="CARD">Card</option>
            </select>

            <select
              value={paymentStatus}
              onChange={(e) => setPaymentStatus(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-borderLine rounded-lg focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="PARTIALLY_RETURNED">Partially Returned</option>
              <option value="RETURNED">Fully Returned</option>
              <option value="CANCELLED">Cancelled / Voided</option>
            </select>
          </div>
        </div>

        {/* Date Filters & Quick Shortcuts */}
        <div className="flex flex-wrap items-center justify-between pt-2 border-t border-borderLine gap-2 text-xs">
          <div className="flex items-center space-x-2">
            <span className="text-textSecondary font-semibold">Date Range:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1 border border-borderLine rounded bg-slate-50 text-xs"
            />
            <span className="text-textSecondary">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1 border border-borderLine rounded bg-slate-50 text-xs"
            />
          </div>

          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => {
                const d = new Date();
                const todayStr = d.toISOString().split('T')[0];
                const past14 = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
                const past14Str = past14.toISOString().split('T')[0];
                setStartDate(past14Str);
                setEndDate(todayStr);
              }}
              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded font-semibold text-xs transition-colors flex items-center space-x-1"
              title="Show sales within the 14-day policy return window"
            >
              <RotateCcw className="w-3 h-3 text-amber-600" />
              <span>Within 14d Window</span>
            </button>
            <button
              onClick={() => setDateFilter('TODAY')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-navy-800 rounded font-semibold text-xs transition-colors"
            >
              Today
            </button>
            <button
              onClick={() => setDateFilter('MONTH')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-navy-800 rounded font-semibold text-xs transition-colors"
            >
              This Month
            </button>
            <button
              onClick={() => setDateFilter('ALL')}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-textSecondary rounded font-semibold text-xs transition-colors"
            >
              Clear Dates
            </button>
          </div>
        </div>
      </div>

      {/* Sales Invoices Table with Standard Format and Auto Screen Adjust */}
      <div className="bg-surface rounded-xl border border-borderLine shadow-subtle overflow-hidden flex flex-col">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[360px]">
          <table className="w-full text-left text-xs border-collapse min-w-[1000px]">
            <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs border-b border-borderLine shadow-2xs">
              <tr className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <th
                  onClick={() => handleSort('invoice_number')}
                  className="py-3 px-4 cursor-pointer hover:text-navy-800"
                >
                  <div className="flex items-center space-x-1">
                    <span>Invoice #</span>
                    {sortBy === 'invoice_number' && (
                      sortOrder === 'ASC' ? <ArrowUp className="w-3 h-3 text-primary" /> : <ArrowDown className="w-3 h-3 text-primary" />
                    )}
                  </div>
                </th>
                <th
                  onClick={() => handleSort('created_at')}
                  className="py-3 px-4 cursor-pointer hover:text-navy-800"
                >
                  <div className="flex items-center space-x-1">
                    <span>Date & Time</span>
                    {sortBy === 'created_at' && (
                      sortOrder === 'ASC' ? <ArrowUp className="w-3 h-3 text-primary" /> : <ArrowDown className="w-3 h-3 text-primary" />
                    )}
                  </div>
                </th>
                <th className="py-3 px-4">Billed To (Customer / Employee)</th>
                <th className="py-3 px-4">Payment Method</th>
                <th className="py-3 px-4 text-center">Items</th>
                <th className="py-3 px-4 text-right">Subtotal</th>
                <th className="py-3 px-4 text-right">Tax (GST)</th>
                <th
                  onClick={() => handleSort('total_amount')}
                  className="py-3 px-4 text-right cursor-pointer hover:text-navy-800"
                >
                  <div className="flex items-center justify-end space-x-1">
                    <span>Total Amount (₹)</span>
                    {sortBy === 'total_amount' && (
                      sortOrder === 'ASC' ? <ArrowUp className="w-3 h-3 text-primary" /> : <ArrowDown className="w-3 h-3 text-primary" />
                    )}
                  </div>
                </th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderLine">
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-textSecondary">
                    <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
                    <div>Loading sales history...</div>
                  </td>
                </tr>
              ) : sales.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-textSecondary">
                    <Receipt className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                    <div>No sales transactions found matching criteria.</div>
                  </td>
                </tr>
              ) : (
                sales.map((sale: any) => {
                  const isCredit = sale.payment_mode === 'EMPLOYEE_CREDIT';
                  const policy = getReturnEligibility(sale.created_at, sale.payment_status);
                  return (
                    <tr key={sale.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-navy-800">{sale.invoice_number}</td>

                      <td className="py-3 px-4 text-textSecondary">
                        {formatISTDateTime(sale.created_at, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-bold text-navy-800">
                          {sale.first_name ? `${sale.first_name} ${sale.last_name}` : sale.customer_name || 'Walk-in'}
                        </div>
                        {sale.employee_code && (
                          <div className="text-[11px] text-textSecondary font-mono">
                            {sale.employee_code} &bull; {sale.department_name || 'Staff'}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                              isCredit
                                ? 'bg-blue-50 text-primary border border-blue-200'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {sale.payment_mode.replace('_', ' ')}
                          </span>
                          {(parseFloat(sale.discount_amount || '0') > 0 || (sale.notes && sale.notes.includes('Meal Coupon'))) && (
                            <span
                              className="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-300"
                              title={`Meal Coupon Redeemed: ₹${parseFloat(sale.discount_amount || '0').toFixed(2)}`}
                            >
                              Coupon ₹{parseFloat(sale.discount_amount || '0').toFixed(0)}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center font-medium">{sale.item_count || 1} line(s)</td>

                      <td className="py-3 px-4 text-right font-medium text-textSecondary tabular-nums">
                        {formatCurrency(sale.subtotal)}
                      </td>

                      <td className="py-3 px-4 text-right font-medium text-textSecondary tabular-nums">
                        {formatCurrency(sale.tax_amount)}
                      </td>

                      <td className="py-3 px-4 text-right font-bold text-navy-800 tabular-nums">
                        {formatCurrency(sale.total_amount)}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="flex flex-col items-center justify-center space-y-1">
                          <StatusBadge status={sale.payment_status} />
                          {policy.status === 'ELIGIBLE' && (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs whitespace-nowrap"
                              title="Eligible for return within 14-day policy window"
                            >
                              14d: {policy.remainingDays}d left
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center space-x-1.5">
                          <button
                            onClick={() => handleViewInvoice(sale.id)}
                            className="p-1.5 rounded text-textSecondary hover:text-navy-800 hover:bg-slate-100 transition-colors"
                            title="View & Print Official Receipt"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {policy.status === 'ELIGIBLE' && (
                            <button
                              onClick={() => openReturnModal(sale)}
                              className="p-1.5 rounded text-amber-600 hover:text-amber-800 hover:bg-amber-50 transition-colors"
                              title={`Claim 14-Day Product Return / Refund (${policy.remainingDays} days remaining)`}
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Standard Floating Summary Footer */}
        <div className="sticky bottom-0 z-10 bg-slate-50/95 backdrop-blur-xs border-t border-borderLine px-4 py-2.5 flex items-center justify-between text-xs text-textSecondary select-none">
          <div>
            Showing <span className="font-bold text-navy-800 font-mono">{sales.length}</span> invoices &bull; Total Sales:{' '}
            <strong className="text-navy-900 font-mono text-sm font-black">
              ₹{parseFloat(summary.total_revenue || '0').toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div className="flex items-center space-x-3 text-[11px]">
            <span className="text-primary font-medium font-mono">
              Credit: ₹{parseFloat(summary.credit_revenue || '0').toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
            <span className="text-slate-400">&bull;</span>
            <span className="text-emerald-700 font-medium font-mono">
              Direct/UPI: ₹{parseFloat(summary.direct_revenue || '0').toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      </div>

      {/* Official Tax Invoice & Receipt Modal */}
      <Modal
        isOpen={isInvoiceModalOpen}
        onClose={() => setIsInvoiceModalOpen(false)}
        title={selectedSale?.invoice_number || 'Tax Invoice & Receipt'}
        subtitle={`${STORE_INFO.name} (${STORE_INFO.regdNo})`}
        maxWidth="4xl"
      >
        {loadingInvoice ? (
          <div className="py-12 text-center text-textSecondary">
            <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
            <div>Loading invoice specifications...</div>
          </div>
        ) : selectedSale ? (
          <div className="space-y-4 text-xs">
            {whatsappSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg flex items-center space-x-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>{whatsappSuccess}</span>
              </div>
            )}

            {whatsappError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                <span>{whatsappError}</span>
              </div>
            )}

            {/* Printable Receipt Container */}
            <div className="p-4 border border-borderLine rounded-lg bg-white space-y-4 print:border-none print:p-0">
              {/* Receipt Header */}
              <div className="text-center pb-3 border-b border-borderLine">
                <h3 className="font-bold text-navy-800 text-sm tracking-wide uppercase">{STORE_INFO.name}</h3>
                <p className="text-[11px] text-textSecondary font-medium">{STORE_INFO.regdAndLocation}</p>
                <p className="text-[10px] text-textSecondary font-mono mt-0.5">GSTIN: {STORE_INFO.gstin} &bull; Store Code: {STORE_INFO.storeCode}</p>
                <div className="mt-2 inline-block px-3 py-0.5 bg-slate-100 rounded-full font-bold text-[10px] uppercase text-navy-800">
                  Retail Sales Receipt / Tax Invoice
                </div>
              </div>

              {/* Invoice & Customer Meta */}
              <div className="grid grid-cols-2 gap-4 pb-3 border-b border-borderLine">
                <div>
                  <span className="text-[10px] text-textSecondary uppercase font-bold block">Billed To</span>
                  <span className="font-bold text-navy-800 text-sm block">
                    {selectedSale.first_name ? `${selectedSale.first_name} ${selectedSale.last_name}` : selectedSale.customer_name || 'Walk-in Customer'}
                  </span>
                  {(selectedSale.employee_code || selectedSale.cs_no) && (
                    <div className="text-[11px] text-textSecondary font-mono mt-0.5">
                      Emp No: {selectedSale.employee_code || '—'} &bull; CS No: {selectedSale.cs_no || '—'} &bull; {selectedSale.department_name} ({selectedSale.designation_title || 'Staff'})
                    </div>
                  )}
                  {selectedSale.employee_mobile && (
                    <div className="text-[11px] text-textSecondary">Mobile: {selectedSale.employee_mobile}</div>
                  )}
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-textSecondary uppercase font-bold block">Invoice Information</span>
                  <span className="font-mono font-bold text-navy-800 block">{selectedSale.invoice_number}</span>
                  <span className="text-textSecondary block mt-0.5">
                    {formatISTDateTime(selectedSale.created_at)}
                  </span>
                  <span className="text-[11px] text-textSecondary block">Payment: <strong className="text-navy-800">{selectedSale.payment_mode.replace('_', ' ')}</strong></span>
                  <span className="text-[10px] text-textSecondary block">Billed By: {selectedSale.billed_by_name || 'Store Cashier'}</span>
                </div>
              </div>

              {/* Employee Store Credit Ledger Box */}
              {selectedSale.payment_mode === 'EMPLOYEE_CREDIT' && selectedSale.employee_code && (() => {
                const creditCharged = Math.max(0, parseFloat(selectedSale.total_amount || '0') - parseFloat(selectedSale.wallet_used || '0'));
                return (
                  <div className="bg-blue-50/70 p-3 rounded-lg border border-blue-200/70 grid grid-cols-3 gap-2 text-center text-xs">
                    <div>
                      <span className="text-[10px] text-primary uppercase font-bold block">Previous Outstanding</span>
                      <span className="font-mono font-bold text-navy-800">
                        {formatCurrency(parseFloat(selectedSale.current_outstanding || '0') - creditCharged)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-primary uppercase font-bold block">Current Bill (Credit)</span>
                      <span className="font-mono font-bold text-primary">
                        +{formatCurrency(creditCharged)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-primary uppercase font-bold block">Updated Store Balance</span>
                      <span className="font-mono font-bold text-rose-600">
                        {formatCurrency(selectedSale.current_outstanding)}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Line Items Table */}
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-borderLine text-[10px] font-bold text-textSecondary uppercase">
                    <th className="py-2 px-2 text-center w-8">#</th>
                    <th className="py-2 px-3">Item Description</th>
                    <th className="py-2 px-3 text-center">Qty</th>
                    <th className="py-2 px-3 text-right">Price (₹)</th>
                    <th className="py-2 px-3 text-right">GST %</th>
                    <th className="py-2 px-3 text-right">Tax (₹)</th>
                    <th className="py-2 px-3 text-right">Line Total (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderLine">
                  {saleItems.map((itm, idx) => (
                    <tr key={itm.id} className="hover:bg-slate-50">
                      <td className="py-2 px-2 text-center text-textSecondary">{idx + 1}</td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-navy-800">{itm.item_name}</div>
                        <div className="text-[10px] font-mono text-textSecondary">
                          {itm.item_code} {itm.brand ? `• ${itm.brand}` : ''} {itm.hsn_code ? `• HSN: ${itm.hsn_code}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-center font-mono">
                        {Number.isInteger(parseFloat(itm.quantity)) ? parseFloat(itm.quantity) : parseFloat(itm.quantity).toFixed(3)} {itm.unit_code}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {formatCurrency(itm.unit_price)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-textSecondary">
                        {parseFloat(itm.tax_rate)}%
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-textSecondary">
                        {formatCurrency(itm.tax_amount)}
                      </td>
                      <td className="py-2 px-3 text-right font-bold font-mono text-navy-800">
                        {formatCurrency(itm.total_price)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Bill Totals Summary */}
              <div className="pt-3 border-t border-borderLine space-y-1 text-right text-xs">
                <div className="flex justify-between text-textSecondary">
                  <span>Basic Price (Excl. GST):</span>
                  <span className="font-mono tabular-nums">{formatCurrency(selectedSale.subtotal)}</span>
                </div>
                <div className="flex justify-between text-textSecondary">
                  <span>GST Output Tax (Incl.):</span>
                  <span className="font-mono tabular-nums">{formatCurrency(selectedSale.tax_amount)}</span>
                </div>
                {parseFloat(selectedSale.discount_amount || '0') > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>
                      {selectedSale.notes && selectedSale.notes.includes('Meal Coupon')
                        ? 'Meal Coupon (COUPAMT) Deducted:'
                        : 'Discount / Coupon Applied:'}
                    </span>
                    <span className="font-mono tabular-nums">-{formatCurrency(selectedSale.discount_amount)}</span>
                  </div>
                )}
                {parseFloat(selectedSale.wallet_used || '0') > 0 && (
                  <div className="flex justify-between text-amber-800 font-semibold">
                    <span>Coupon Wallet Used:</span>
                    <span className="font-mono tabular-nums">-{formatCurrency(selectedSale.wallet_used)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-navy-800 text-sm pt-2 border-t border-borderLine">
                  <span>{parseFloat(selectedSale.wallet_used || '0') > 0 ? 'Net Due (After Wallet):' : 'Grand Total (Net Payable):'}</span>
                  <span className="font-mono tabular-nums text-primary font-bold">
                    {formatCurrency(Math.max(0, parseFloat(selectedSale.total_amount || '0') - parseFloat(selectedSale.wallet_used || '0')))}
                  </span>
                </div>
              </div>

              {/* Sales Returns & Refunds History if present */}
              {saleReturns.length > 0 && (
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs space-y-2">
                  <div className="font-bold flex items-center justify-between text-amber-900">
                    <span className="flex items-center space-x-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                      <span>Processed Returns & Refunds (14-Day Store Policy)</span>
                    </span>
                    <span className="text-[10px] font-mono bg-amber-100 text-amber-800 px-2 py-0.5 rounded">
                      {saleReturns.length} Return Note(s)
                    </span>
                  </div>

                  <div className="divide-y divide-amber-200/60">
                    {saleReturns.map((ret: any) => (
                      <div key={ret.id} className="pt-2 pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-mono font-bold text-navy-800 flex items-center space-x-2">
                            <span>{ret.return_number}</span>
                            <span className="text-[10px] px-1.5 py-0.2 bg-amber-100 text-amber-900 rounded font-sans">
                              {ret.reason_category || 'Customer Claim'}
                            </span>
                            <span className="text-[10px] font-normal text-textSecondary">
                              ({ret.days_since_purchase || 0}d since purchase)
                            </span>
                          </div>
                          <div className="text-[11px] text-textSecondary mt-0.5">
                            {ret.reason} &bull; Processed on: {formatISTDateTime(ret.return_date || ret.created_at)}
                            {ret.processed_by_name && ` by ${ret.processed_by_name}`}
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          <div className="text-right">
                            <span className="text-[10px] text-textSecondary block">Refunded:</span>
                            <span className="font-mono font-bold text-amber-900 text-xs">
                              {formatCurrency(ret.refund_amount)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => printReturnSlipDirectly(selectedSale, ret, ret.items || [])}
                            className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded font-semibold text-[10px] flex items-center space-x-1"
                            title="Print Return Slip / Credit Note"
                          >
                            <Printer className="w-3 h-3" />
                            <span>Print Slip</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Return / Cancel Note if present */}
              {selectedSale.payment_status === 'CANCELLED' && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs">
                  <div className="font-bold flex items-center space-x-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    <span>THIS INVOICE HAS BEEN CANCELLED & VOIDED</span>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-borderLine">
              <div>
                {selectedSale.payment_status !== 'CANCELLED' && selectedSale.payment_status !== 'RETURNED' && (
                  <button
                    onClick={() => {
                      setIsInvoiceModalOpen(false);
                      openReturnModal(selectedSale);
                    }}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold text-xs transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                    <span>Claim Return (Within 14d)</span>
                  </button>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  disabled={whatsappSending}
                  onClick={handleSendWhatsApp}
                  className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs transition-colors shadow-subtle disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{whatsappSending ? 'Sending...' : 'Send via WhatsApp'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => printReceiptDirectly(selectedSale, saleItems)}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-navy-800 hover:bg-navy-900 text-white font-semibold text-xs transition-colors shadow-subtle active:scale-95"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Receipt</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 14-Day Sales Return & Refund Claim Modal */}
      <Modal
        isOpen={isReturnModalOpen}
        onClose={() => setIsReturnModalOpen(false)}
        title={`Product Return & Refund: ${returnSale?.invoice_number || ''}`}
        subtitle="14-Day Consumer Return Policy • Item Restocking & Member Credit Adjustment"
        maxWidth="4xl"
      >
        {returnSale && (
          <form onSubmit={handleProcessReturn} className="space-y-4 text-xs">
            {/* Policy Status Banner */}
            <div
              className={`p-3 rounded-lg border flex items-start space-x-2.5 ${
                returnPolicyInfo?.isEligible
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {returnPolicyInfo?.isEligible ? (
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="flex-1">
                <div className="font-bold">
                  {returnPolicyInfo?.isEligible
                    ? `✓ Within 14-Day Return Window (${returnPolicyInfo.daysSincePurchase} days elapsed • ${returnPolicyInfo.remainingDays} days remaining)`
                    : `⚠ 14-Day Return Window Expired (${returnPolicyInfo?.daysSincePurchase} days since purchase)`}
                </div>
                <div className="text-[11px] opacity-90 mt-0.5">
                  CFECC consumer bylaws permit members to return commodities within 14 days of purchase. Returned commodities are restocked in store inventory and refund is credited to member account.
                </div>
              </div>
            </div>

            {/* Bill & Member Info */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-lg border border-borderLine text-xs">
              <div>
                <span className="text-[10px] text-textSecondary uppercase font-bold block">Invoice No</span>
                <span className="font-mono font-bold text-navy-800">{returnSale.invoice_number}</span>
              </div>
              <div>
                <span className="text-[10px] text-textSecondary uppercase font-bold block">Billed Date</span>
                <span className="text-textSecondary">{formatISTDateTime(returnSale.created_at)}</span>
              </div>
              <div>
                <span className="text-[10px] text-textSecondary uppercase font-bold block">Member / Customer</span>
                <span className="font-bold text-navy-800">
                  {returnSale.first_name ? `${returnSale.first_name} ${returnSale.last_name}` : returnSale.customer_name || 'Walk-in'}
                </span>
                {returnSale.cs_no && (
                  <span className="block text-[10px] font-mono text-textSecondary">CS: {returnSale.cs_no}</span>
                )}
              </div>
              <div>
                <span className="text-[10px] text-textSecondary uppercase font-bold block">Payment Tender</span>
                <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-primary border border-blue-200 uppercase mt-0.5">
                  {returnSale.payment_mode ? returnSale.payment_mode.replace('_', ' ') : 'STORE CREDIT'}
                </span>
              </div>
            </div>

            {/* Reason Category Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-textSecondary uppercase mb-1">
                  Return Reason Category *
                </label>
                <select
                  value={returnReasonCategory}
                  onChange={(e) => setReturnReasonCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-borderLine rounded-lg bg-slate-50 focus:bg-white text-xs font-semibold focus:outline-none"
                >
                  {RETURN_REASONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-textSecondary mt-1">
                  {RETURN_REASONS.find((r) => r.code === returnReasonCategory)?.desc}
                </p>
              </div>

              <div>
                <label className="block font-semibold text-textSecondary uppercase mb-1">
                  Specific Reason Details / Customer Feedback
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Package seal was broken, wrong brand variant handed over, milk packet leaking..."
                  value={returnReasonDetails}
                  onChange={(e) => setReturnReasonDetails(e.target.value)}
                  className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white text-xs focus:outline-none"
                />
              </div>
            </div>

            {/* Return Items Selection Table */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="font-semibold text-textSecondary uppercase">
                  Select Commodities to Return & Adjust Stock
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = Object.values(selectedReturnItems).every((v) => v.selected);
                    const updated = { ...selectedReturnItems };
                    for (const k of Object.keys(updated)) {
                      updated[Number(k)].selected = !allSelected;
                    }
                    setSelectedReturnItems(updated);
                  }}
                  className="text-primary hover:underline text-[11px] font-semibold"
                >
                  {Object.values(selectedReturnItems).every((v) => v.selected) ? 'Deselect All' : 'Select All Items'}
                </button>
              </div>

              <div className="border border-borderLine rounded-lg overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[550px]">
                  <thead>
                    <tr className="bg-slate-100 text-[10px] font-bold text-textSecondary uppercase sticky top-0 z-10">
                      <th className="py-2 px-2.5 text-center w-8">Return</th>
                      <th className="py-2 px-3">Item Description</th>
                      <th className="py-2 px-2 text-center">Billed Qty</th>
                      <th className="py-2 px-2 text-center w-24">Return Qty</th>
                      <th className="py-2 px-3 text-right">Unit Rate (₹)</th>
                      <th className="py-2 px-3 text-right">Refund (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderLine">
                    {returnItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-textSecondary">
                          Loading commodities...
                        </td>
                      </tr>
                    ) : (
                      returnItems.map((itm) => {
                        const sel = selectedReturnItems[itm.item_id] || { selected: false, returnQty: 0 };
                        const origQty = parseFloat(itm.quantity);
                        const unitPrice = parseFloat(itm.unit_price);
                        const origTotal = parseFloat(itm.total_price || (origQty * unitPrice).toString());
                        const lineRefund = sel.selected ? Math.round(((origTotal / origQty) * sel.returnQty) * 100) / 100 : 0;

                        return (
                          <tr
                            key={itm.id}
                            className={`hover:bg-slate-50 ${sel.selected ? 'bg-amber-50/40' : ''}`}
                          >
                            <td className="py-2 px-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={sel.selected}
                                onChange={(e) =>
                                  setSelectedReturnItems({
                                    ...selectedReturnItems,
                                    [itm.item_id]: {
                                      ...sel,
                                      selected: e.target.checked,
                                      returnQty: e.target.checked ? (sel.returnQty > 0 ? sel.returnQty : origQty) : 0,
                                    },
                                  })
                                }
                                className="w-4 h-4 rounded text-primary focus:ring-primary border-slate-300"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-bold text-navy-800">{itm.item_name}</div>
                              <div className="text-[10px] font-mono text-textSecondary">
                                [{itm.item_code}] {itm.brand ? `• ${itm.brand}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-center font-mono">
                              {Number.isInteger(origQty) ? origQty : origQty.toFixed(3)} {itm.unit_code}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                min="0.001"
                                max={origQty}
                                step="any"
                                disabled={!sel.selected}
                                value={sel.returnQty}
                                onChange={(e) =>
                                  setSelectedReturnItems({
                                    ...selectedReturnItems,
                                    [itm.item_id]: {
                                      ...sel,
                                      returnQty: Math.min(origQty, Math.max(0, parseFloat(e.target.value) || 0)),
                                    },
                                  })
                                }
                                className="w-20 px-2 py-1 border border-borderLine rounded text-center font-bold tabular-nums bg-white disabled:bg-slate-100 disabled:opacity-50"
                              />
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {formatCurrency(itm.unit_price)}
                            </td>
                            <td className="py-2 px-3 text-right font-bold font-mono text-navy-800">
                              {formatCurrency(lineRefund)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Refund Total Summary */}
            {(() => {
              const totalRefundCalc = returnItems.reduce((acc, itm) => {
                const sel = selectedReturnItems[itm.item_id];
                if (!sel || !sel.selected || sel.returnQty <= 0) return acc;
                const unitPrice = parseFloat(itm.unit_price || '0');
                const origQty = parseFloat(itm.quantity || '1');
                const origTotal = parseFloat(itm.total_price || (origQty * unitPrice).toString());
                return acc + Math.round(((origTotal / origQty) * sel.returnQty) * 100) / 100;
              }, 0);

              return (
                <div className="p-3 bg-slate-50 border border-borderLine rounded-lg space-y-2">
                  <div className="flex justify-between items-center text-sm font-bold text-navy-800">
                    <span>Total Refund Amount to Issue:</span>
                    <span className="font-mono text-primary text-base tabular-nums">
                      {formatCurrency(totalRefundCalc)}
                    </span>
                  </div>

                  <div className="text-[11px] text-textSecondary pt-1 border-t border-borderLine">
                    {returnSale.payment_mode === 'EMPLOYEE_CREDIT' ? (
                      <span className="text-emerald-700 font-semibold flex items-center space-x-1">
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {formatCurrency(totalRefundCalc)} will be credited back to member's account, reducing their outstanding recovery dues.
                        </span>
                      </span>
                    ) : (
                      <span>
                        Refund of {formatCurrency(totalRefundCalc)} will be issued via {returnSale.payment_mode}.
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="flex justify-end space-x-3 pt-3 border-t border-borderLine">
              <button
                type="button"
                onClick={() => setIsReturnModalOpen(false)}
                className="px-4 py-2 font-semibold text-textSecondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  processingReturn ||
                  !Object.values(selectedReturnItems).some((v) => v.selected && v.returnQty > 0)
                }
                className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shadow-subtle disabled:opacity-50 flex items-center space-x-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{processingReturn ? 'Processing Return...' : 'Confirm Return & Refund'}</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Cancel / Void Invoice Modal */}
      <Modal
        isOpen={isCancelModalOpen}
        onClose={() => setIsCancelModalOpen(false)}
        title={`Cancel Invoice: ${selectedSale?.invoice_number || ''}`}
        subtitle="Reverse sales transaction, restock inventory items and restore employee credit"
        maxWidth="md"
      >
        <form onSubmit={handleCancelInvoice} className="space-y-4 text-xs">
          <div className="bg-rose-50 border border-rose-200 p-3 rounded-lg text-rose-900 space-y-1">
            <div className="font-bold flex items-center space-x-1">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              <span>Are you sure you want to cancel this invoice?</span>
            </div>
            <p className="text-[11px] text-rose-700">
              Total Amount: <strong>{formatCurrency(selectedSale?.total_amount)}</strong> via{' '}
              <strong>{selectedSale?.payment_mode}</strong>
            </p>
            <p className="text-[10px] text-rose-600">
              All line items will be restocked in warehouse inventory with an auditable stock movement. If billed under Employee Credit, the employee's outstanding balance will be credited automatically.
            </p>
          </div>

          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Reason for Cancellation *</label>
            <input
              type="text"
              required
              placeholder="e.g. Returned items, billing error, wrong employee selected"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex justify-end space-x-3 pt-3 border-t border-borderLine">
            <button
              type="button"
              onClick={() => setIsCancelModalOpen(false)}
              className="px-4 py-2 font-semibold text-textSecondary"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={cancelling}
              className="px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shadow-subtle disabled:opacity-50"
            >
              {cancelling ? 'Voiding...' : 'Confirm Void & Restock'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
