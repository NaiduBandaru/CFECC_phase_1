import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { BillingPeriod, EmployeeStatement } from '../../types/index.js';
import { StatusBadge } from '../../components/ui/StatusBadge.js';
import { Modal } from '../../components/ui/Modal.js';
import { STORE_INFO } from '../../config/store.js';
import { formatISTDate } from '../../lib/date.js';
import {
  CreditCard,
  Play,
  CheckCircle,
  Plus,
  Send,
  IndianRupee,
  Calendar,
  AlertCircle,
  Search,
  Download,
  Eye,
  Printer,
  FileText,
  Clock,
  User,
  ShoppingBag,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

const formatCurrency = (val: number | string | undefined | null) => {
  const num = parseFloat((val ?? 0).toString());
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const calcCooperativeCycle = () => {
  const d = new Date();
  const day = d.getDate();
  let cycleMonth = d.getMonth();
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
};

export const BillingPage: React.FC = () => {
  const [periods, setPeriods] = useState<BillingPeriod[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [statements, setStatements] = useState<EmployeeStatement[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [dispatchingId, setDispatchingId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'M_STAFF' | 'NM_STAFF' | 'CORP'>('ALL');
  const [sortKey, setSortKey] = useState<string>('net');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nonZeroOnly, setNonZeroOnly] = useState<boolean>(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Statement Detail Modal
  const [isDetailModalOpen, setIsDetailModalOpen] = useState<boolean>(false);
  const [loadingDetails, setLoadingDetails] = useState<boolean>(false);
  const [statementDetails, setStatementDetails] = useState<{
    statement: any;
    sales: any[];
    payments: any[];
    recoveries: any[];
  } | null>(null);

  // New Period Modal
  const [isNewPeriodModalOpen, setIsNewPeriodModalOpen] = useState<boolean>(false);
  const [periodForm, setPeriodForm] = useState(calcCooperativeCycle);

  // Open modal with freshly calculated cycle
  const openNewPeriodModal = () => {
    setPeriodForm(calcCooperativeCycle());
    setIsNewPeriodModalOpen(true);
  };

  // Direct Payment Collection Modal
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);
  const [paymentForm, setPaymentForm] = useState({
    employeeId: '',
    paymentMode: 'UPI',
    amount: '',
    transactionReference: '',
    remarks: 'Monthly settlement payment',
  });

  useEffect(() => {
    fetchPeriods();
  }, []);

  useEffect(() => {
    if (selectedPeriodId) {
      fetchStatements(selectedPeriodId);
    }
  }, [selectedPeriodId]);

  const fetchPeriods = async () => {
    try {
      setLoading(true);
      const res = await api.get('/billing/periods');
      if (res.data.success && res.data.data.length > 0) {
        setPeriods(res.data.data);
        if (!selectedPeriodId) {
          setSelectedPeriodId(res.data.data[0].id.toString());
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchStatements = async (periodId: string) => {
    try {
      setLoading(true);
      const res = await api.get(`/billing/statements?periodId=${periodId}`);
      if (res.data.success) {
        setStatements(res.data.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // Run Billing Engine
  const handleGenerateBilling = async () => {
    if (!selectedPeriodId) return;
    setIsProcessing(true);
    setMessage(null);

    try {
      const res = await api.post('/billing/generate', { periodId: parseInt(selectedPeriodId, 10) });
      if (res.data.success) {
        setMessage({ type: 'success', text: res.data.message });
        await fetchPeriods();
        await fetchStatements(selectedPeriodId);
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to generate billing' });
    } finally {
      setIsProcessing(false);
    }
  };

  // Finalize Billing
  const handleFinalizeBilling = async () => {
    if (!selectedPeriodId) return;
    if (!confirm('Are you sure you want to finalize this billing period?\n\nThis will:\n1. Lock monthly statements & schedule salary deduction with Corporate Payroll.\n2. Reset member store usage to ₹0.00 and restore 100% available credit limit.\n3. Automatically roll over to the next cycle (21st to 20th).')) return;

    setIsProcessing(true);
    setMessage(null);

    try {
      const res = await api.post('/billing/finalize', { periodId: parseInt(selectedPeriodId, 10) });
      if (res.data.success) {
        setMessage({ type: 'success', text: res.data.message });
        await fetchPeriods();
        if (res.data.nextPeriodId) {
          setSelectedPeriodId(res.data.nextPeriodId.toString());
        } else {
          await fetchStatements(selectedPeriodId);
        }
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to finalize billing' });
    } finally {
      setIsProcessing(false);
    }
  };

  // View Statement Details
  const handleViewStatement = async (statementId: number) => {
    setIsDetailModalOpen(true);
    setLoadingDetails(true);
    try {
      const res = await api.get(`/billing/statements/${statementId}`);
      if (res.data.success) {
        setStatementDetails(res.data.data);
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to load statement details' });
      setIsDetailModalOpen(false);
    } finally {
      setLoadingDetails(false);
    }
  };

  // WhatsApp Dispatch
  const handleSendWhatsApp = async (statementId: number) => {
    setDispatchingId(statementId);
    try {
      const res = await api.post('/whatsapp/send-statement', { invoiceId: statementId });
      if (res.data.success) {
        setMessage({ type: 'success', text: res.data.message });
        await fetchStatements(selectedPeriodId);
      } else {
        setMessage({ type: 'error', text: res.data.message });
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to dispatch statement' });
    } finally {
      setDispatchingId(null);
    }
  };

  // Bulk WhatsApp Dispatch
  const handleBulkSendWhatsApp = async () => {
    if (!selectedPeriodId) return;
    if (!confirm('Are you sure you want to dispatch WhatsApp statements to all employees in this period?')) return;
    try {
      setIsProcessing(true);
      const res = await api.post('/whatsapp/bulk-dispatch-statements', { billingPeriodId: selectedPeriodId });
      if (res.data.success) {
        setMessage({ type: 'success', text: res.data.message });
        await fetchStatements(selectedPeriodId);
      }
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to dispatch bulk statements' });
    } finally {
      setIsProcessing(false);
    }
  };

  // Record Direct Payment
  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/billing/payments', {
        employeeId: parseInt(paymentForm.employeeId, 10),
        paymentMode: paymentForm.paymentMode,
        amount: parseFloat(paymentForm.amount),
        transactionReference: paymentForm.transactionReference,
        remarks: paymentForm.remarks,
      });
      if (res.data.success) {
        setIsPaymentModalOpen(false);
        setMessage({ type: 'success', text: res.data.message });
        fetchStatements(selectedPeriodId);
        setPaymentForm({
          employeeId: '',
          paymentMode: 'UPI',
          amount: '',
          transactionReference: '',
          remarks: 'Monthly settlement payment',
        });
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to record payment');
    }
  };

  // Create New Billing Period
  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/billing/periods', periodForm);
      setMessage({ type: 'success', text: `Billing period ${periodForm.periodCode} created successfully!` });
      setIsNewPeriodModalOpen(false);
      await fetchPeriods();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Failed to create billing period.' });
    }
  };

  // Export CSV
  const handleExportCsv = () => {
    if (statements.length === 0) return;
    const periodCode = selectedPeriod?.period_code || 'BILLING';
    const headers = [
      'Statement #',
      'CS #',
      'Employee Code',
      'Category',
      'Employee Name',
      'Mobile',
      'Bills Amt (INR)',
      'Domestic (INR)',
      'Old Domestic (INR)',
      'Festival (INR)',
      'Misc Ded (INR)',
      'Thrift Dep (INR)',
      'Add Shares (INR)',
      'Unrecovery (INR)',
      'Gross Ded (INR)',
      'Coupon (-) (INR)',
      'Bank Paid (-) (INR)',
      'Net Recovery (INR)',
      'Status',
      'WhatsApp Status',
    ];
    const rows = filteredStatements.map((s: any) => [
      s.invoice_number,
      s.cs_no || '',
      s.employee_code,
      s.category === 'STAFF' ? 'M Staff' : s.category === 'WORKER' ? 'NM Staff' : 'Corp / Club',
      `"${s.first_name} ${s.last_name !== '.' ? s.last_name : ''}".trim()`,
      s.mobile || '',
      parseFloat(s.current_purchases?.toString() || '0').toFixed(2),
      parseFloat(s.domestic_installment?.toString() || '0').toFixed(2),
      parseFloat(s.old_domestic?.toString() || '0').toFixed(2),
      parseFloat(s.festival_advance?.toString() || '0').toFixed(2),
      parseFloat(s.misc_deductions?.toString() || '0').toFixed(2),
      parseFloat(s.thrift_deposit?.toString() || '0').toFixed(2),
      parseFloat(s.additional_shares?.toString() || '0').toFixed(2),
      parseFloat(s.unrecovered_dues?.toString() || '0').toFixed(2),
      parseFloat(s.gross_deduction?.toString() || s.current_purchases?.toString() || '0').toFixed(2),
      parseFloat(s.coupon_amount?.toString() || '0').toFixed(2),
      parseFloat(s.direct_receipt_payments?.toString() || s.payments_received?.toString() || '0').toFixed(2),
      parseFloat(s.net_recovery?.toString() || s.closing_outstanding?.toString() || '0').toFixed(2),
      s.status,
      s.whatsapp_status || 'PENDING',
    ]);

    const csvString = '\ufeff' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `CFECC_Employee_Billing_${periodCode}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const selectedPeriod = periods.find((p) => p.id.toString() === selectedPeriodId);

  const totalPeriodBilled = statements.reduce(
    (acc, s) => acc + parseFloat(s.closing_outstanding?.toString() || '0'),
    0
  );

  const getColumnValue = (s: any, key: string): string | number => {
    switch (key) {
      case 'empCode': return s.employee_code || '';
      case 'member': return `${s.first_name || ''} ${s.last_name || ''}`.trim().toLowerCase();
      case 'bills': return parseFloat(s.current_purchases || 0);
      case 'domestic': return parseFloat(s.domestic_installment || 0);
      case 'oldDomestic': return parseFloat(s.old_domestic || 0);
      case 'festMisc': return parseFloat(s.festival_advance || 0) + parseFloat(s.misc_deductions || 0);
      case 'thrift': return parseFloat(s.thrift_deposit || 0);
      case 'addShare': return parseFloat(s.additional_shares || 0);
      case 'unrec': return parseFloat(s.unrecovered_dues || 0);
      case 'gross': return parseFloat(s.gross_deduction || s.current_purchases || 0);
      case 'coupon': return parseFloat(s.coupon_amount || 0);
      case 'bank': return parseFloat(s.direct_receipt_payments || s.payments_received || 0);
      case 'net': return parseFloat(s.net_recovery || s.closing_outstanding || 0);
      case 'whatsapp': return ['SENT', 'DELIVERED', 'READ'].includes(s.whatsapp_status || '') ? 1 : 0;
      default: return 0;
    }
  };

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'empCode' || key === 'member' ? 'asc' : 'desc');
    }
  };

  const filteredStatements = statements
    .filter((stmt: any) => {
      if (categoryFilter === 'M_STAFF' && stmt.category !== 'STAFF') return false;
      if (categoryFilter === 'NM_STAFF' && stmt.category !== 'WORKER') return false;
      if (categoryFilter === 'CORP' && (stmt.category === 'STAFF' || stmt.category === 'WORKER')) return false;
      if (nonZeroOnly && !['empCode', 'member', 'whatsapp'].includes(sortKey)) {
        const val = Number(getColumnValue(stmt, sortKey));
        if (val === 0) return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        stmt.invoice_number?.toLowerCase().includes(q) ||
        stmt.first_name?.toLowerCase().includes(q) ||
        stmt.last_name?.toLowerCase().includes(q) ||
        stmt.employee_code?.toLowerCase().includes(q) ||
        stmt.cs_no?.toLowerCase().includes(q) ||
        stmt.mobile?.includes(q)
      );
    })
    .sort((a: any, b: any) => {
      const va = getColumnValue(a, sortKey);
      const vb = getColumnValue(b, sortKey);
      if (typeof va === 'string' && typeof vb === 'string') {
        return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
      }
      return sortDir === 'asc' ? Number(va) - Number(vb) : Number(vb) - Number(va);
    });

  const foxproTotals = filteredStatements.reduce(
    (acc: any, s: any) => {
      acc.bills += parseFloat(s.current_purchases || 0);
      acc.domestic += parseFloat(s.domestic_installment || 0);
      acc.oldDomestic += parseFloat(s.old_domestic || 0);
      acc.festMisc += parseFloat(s.festival_advance || 0) + parseFloat(s.misc_deductions || 0);
      acc.thrift += parseFloat(s.thrift_deposit || 0);
      acc.addShare += parseFloat(s.additional_shares || 0);
      acc.unrec += parseFloat(s.unrecovered_dues || 0);
      acc.gross += parseFloat(s.gross_deduction || s.current_purchases || 0);
      acc.coupon += parseFloat(s.coupon_amount || 0);
      acc.bank += parseFloat(s.direct_receipt_payments || s.payments_received || 0);
      acc.net += parseFloat(s.net_recovery || s.closing_outstanding || 0);
      return acc;
    },
    { bills: 0, domestic: 0, oldDomestic: 0, festMisc: 0, thrift: 0, addShare: 0, unrec: 0, gross: 0, coupon: 0, bank: 0, net: 0 }
  );

  const deliveredCount = statements.filter(
    (s) => ['SENT', 'DELIVERED', 'READ'].includes(s.whatsapp_status || '')
  ).length;

  return (
    <div className="space-y-4">
      {/* Unified Compact Header & Billing Cycle Control Bar */}
      <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle space-y-3 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h2 className="text-lg font-bold text-navy-800 leading-tight">Monthly Employee Billing Engine</h2>
              <p className="text-[11px] text-textSecondary">
                10-head cooperative credit consolidation, reconciliation &amp; WhatsApp statements
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => window.print()}
              disabled={filteredStatements.length === 0}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-navy-800 text-white text-xs font-semibold hover:bg-navy-900 transition-colors shadow-2xs disabled:opacity-50"
              title="Print all filtered member billing records"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print All</span>
            </button>

            <button
              onClick={handleExportCsv}
              disabled={statements.length === 0}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-surface border border-borderLine text-xs font-semibold text-textPrimary hover:bg-slate-50 transition-colors shadow-2xs disabled:opacity-50"
              title="Export billing schedule to CSV"
            >
              <Download className="w-3.5 h-3.5 text-textSecondary" />
              <span>Export CSV</span>
            </button>

            <button
              onClick={() => setIsPaymentModalOpen(true)}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-surface border border-borderLine text-xs font-semibold text-textPrimary hover:bg-slate-50 transition-colors shadow-2xs"
            >
              <IndianRupee className="w-3.5 h-3.5 text-emerald-600" />
              <span>Record Payment</span>
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-borderLine flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Calendar className="w-4 h-4 text-primary flex-shrink-0" />
            <select
              value={selectedPeriodId}
              onChange={(e) => setSelectedPeriodId(e.target.value)}
              className="px-3 py-1.5 text-xs font-bold text-navy-800 bg-slate-50 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary max-w-sm"
            >
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.period_name} ({p.period_code}) &bull; {p.status}
                </option>
              ))}
            </select>
            {selectedPeriod && (
              <>
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                  {selectedPeriod.start_date} &rarr; {selectedPeriod.end_date}
                </span>
                <StatusBadge status={selectedPeriod.status} />
              </>
            )}
          </div>

          {selectedPeriod && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right pr-3 border-r border-borderLine">
                <span className="text-[10px] text-textSecondary uppercase block font-semibold">Total Outstanding Billed</span>
                <span className="text-sm font-black text-navy-800 tabular-nums font-mono">
                  {formatCurrency(totalPeriodBilled)}
                </span>
              </div>

              <button
                onClick={handleGenerateBilling}
                disabled={isProcessing || selectedPeriod.status === 'FINALIZED'}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-navy-800 text-white text-xs font-semibold hover:bg-navy-900 transition-colors shadow-2xs disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 text-primary" />
                <span>{isProcessing ? 'Computing...' : 'Run Billing Engine'}</span>
              </button>

              <button
                onClick={handleFinalizeBilling}
                disabled={isProcessing || selectedPeriod.status === 'FINALIZED'}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors shadow-2xs disabled:opacity-50"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>Finalize &amp; Approve</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {message && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between print:hidden ${
            message.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-status-danger'
          }`}
        >
          <div className="flex items-center space-x-2">
            {message.type === 'success' ? <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />}
            <span>{message.text}</span>
          </div>
          <button onClick={() => setMessage(null)} className="text-xs font-bold opacity-60 hover:opacity-100 ml-4">
            &times;
          </button>
        </div>
      )}

      {/* Statements Table */}
      <div className="bg-surface rounded-cfecc border border-borderLine shadow-subtle overflow-hidden print:border-none print:shadow-none">
        {/* Print-Only Header */}
        <div className="hidden print:block text-center py-3 border-b border-slate-300">
          <h2 className="text-sm font-black uppercase">{STORE_INFO.name}</h2>
          <p className="text-[11px] font-bold">
            Monthly Employee Billing Statement &bull; {selectedPeriod?.period_name || selectedPeriod?.period_code} ({filteredStatements.length} Members)
          </p>
        </div>

        <div className="p-3.5 border-b border-borderLine flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
          <div>
            <h3 className="text-sm font-bold text-navy-800">
              Consolidated Employee Statements & Ledger Reconciliations
            </h3>
            <span className="text-xs text-textSecondary">
              {filteredStatements.length} statements {searchQuery && `matching "${searchQuery}"`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Category Filter Pills */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-borderLine text-[11px]">
              {(['ALL', 'M_STAFF', 'NM_STAFF', 'CORP'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-all ${
                    categoryFilter === cat
                      ? 'bg-white text-navy-800 shadow-2xs'
                      : 'text-textSecondary hover:text-navy-800'
                  }`}
                >
                  {cat === 'ALL' ? 'All' : cat === 'M_STAFF' ? 'M Staff' : cat === 'NM_STAFF' ? 'NM Staff' : 'Corp / Club'}
                </button>
              ))}
            </div>

            {!['empCode', 'member', 'whatsapp'].includes(sortKey) && (
              <button
                type="button"
                onClick={() => setNonZeroOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all ${
                  nonZeroOnly
                    ? 'bg-primary text-white border-primary shadow-2xs'
                    : 'bg-slate-50 text-textSecondary border-borderLine hover:text-navy-800'
                }`}
                title="Show only members with non-zero values in the currently sorted column"
              >
                Non-Zero Only
              </button>
            )}

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-textSecondary" />
              <input
                type="text"
                placeholder="Search employee, ID, mobile..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 text-xs focus:bg-white focus:outline-none w-56"
              />
            </div>

            <button
              onClick={handleBulkSendWhatsApp}
              disabled={isProcessing || statements.length === 0}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors shadow-subtle disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Dispatch All WhatsApp Statements</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[360px] print:max-h-none print:overflow-visible">
          <table className="w-full text-left text-xs border-collapse min-w-[1000px] print:min-w-full print:text-[10px]">
            <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs border-b border-borderLine shadow-2xs">
              <tr className="text-[10px] font-bold text-slate-700 uppercase tracking-wider select-none">
                {[
                  { key: 'empCode', label: 'Emp / CS #', align: 'left', cls: 'px-3' },
                  { key: 'member', label: 'Member', align: 'left', cls: 'px-3' },
                  { key: 'net', label: 'Net Recovery', align: 'right', cls: 'px-3 font-black text-amber-900 bg-amber-100/60' },
                  { key: 'bills', label: 'Bills Amt', align: 'right', cls: 'px-2.5' },
                  { key: 'domestic', label: 'Domestic', align: 'right', cls: 'px-2.5' },
                  { key: 'oldDomestic', label: 'Old Dom.', align: 'right', cls: 'px-2.5' },
                  { key: 'festMisc', label: 'Fest/Misc', align: 'right', cls: 'px-2.5' },
                  { key: 'thrift', label: 'Thrift', align: 'right', cls: 'px-2.5' },
                  { key: 'addShare', label: 'Add Share', align: 'right', cls: 'px-2.5' },
                  { key: 'unrec', label: 'Unrec.', align: 'right', cls: 'px-2.5' },
                  { key: 'gross', label: 'Gross Ded', align: 'right', cls: 'px-2.5' },
                  { key: 'bank', label: 'Bank (-)', align: 'right', cls: 'px-2.5 text-emerald-700' },
                  { key: 'coupon', label: 'Coupon (-)', align: 'right', cls: 'px-2.5 text-emerald-700' },
                  { key: 'whatsapp', label: 'WhatsApp', align: 'center', cls: 'px-2.5' },
                ].map((col) => {
                  const isActive = sortKey === col.key;
                  return (
                    <th
                      key={col.key}
                      onClick={() => handleSort(col.key)}
                      className={`py-2.5 ${col.cls} cursor-pointer hover:bg-slate-200/70 transition-colors whitespace-nowrap ${col.key === 'whatsapp' ? 'print:hidden' : ''}`}
                      title={`Click to sort by ${col.label}`}
                    >
                      <div className={`inline-flex items-center gap-1 ${col.align === 'right' ? 'justify-end w-full' : col.align === 'center' ? 'justify-center w-full' : ''}`}>
                        <span>{col.label}</span>
                        {isActive ? (
                          sortDir === 'asc' ? <ArrowUp className="w-3 h-3 text-primary" /> : <ArrowDown className="w-3 h-3 text-primary" />
                        ) : (
                          <ArrowUpDown className="w-2.5 h-2.5 text-slate-400 opacity-60" />
                        )}
                      </div>
                    </th>
                  );
                })}
                <th className="py-2.5 px-2.5 text-center print:hidden">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderLine">
              {loading ? (
                <tr>
                  <td colSpan={15} className="py-8 text-center text-textSecondary">
                    <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
                    <div>Loading statements...</div>
                  </td>
                </tr>
              ) : filteredStatements.length === 0 ? (
                <tr>
                  <td colSpan={15} className="py-8 text-center text-textSecondary">
                    <CreditCard className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                    <div>
                      {searchQuery
                        ? `No statements matching "${searchQuery}"`
                        : "No statements for this period. Click 'Run Billing Engine' to compute."}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredStatements.map((stmt: any) => {
                  const isDelivered = ['SENT', 'DELIVERED', 'READ'].includes(stmt.whatsapp_status || '');
                  const isDispatchingThis = dispatchingId === stmt.id;
                  const festMisc = parseFloat(stmt.festival_advance || 0) + parseFloat(stmt.misc_deductions || 0);
                  const grossDed = parseFloat(stmt.gross_deduction || stmt.current_purchases || 0);
                  const bankPaid = parseFloat(stmt.direct_receipt_payments || stmt.payments_received || 0);
                  const netRec = parseFloat(stmt.net_recovery || stmt.closing_outstanding || 0);

                  return (
                    <tr
                      key={stmt.id}
                      className="hover:bg-slate-50/70 transition-colors cursor-pointer"
                      onClick={() => handleViewStatement(stmt.id)}
                    >
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                        <div className="font-bold text-navy-800">{stmt.employee_code}</div>
                        {stmt.cs_no && <div className="text-[10px] text-slate-500">CS #{stmt.cs_no}</div>}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-navy-800 whitespace-nowrap">
                          {stmt.first_name} {stmt.last_name !== '.' ? stmt.last_name : ''}
                        </div>
                        <div className="text-[10px] text-textSecondary flex items-center space-x-1">
                          <span className={`px-1 rounded font-semibold ${
                            stmt.category === 'STAFF'
                              ? 'bg-purple-100 text-purple-800'
                              : stmt.category === 'WORKER'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {stmt.category === 'STAFF' ? 'M Staff' : stmt.category === 'WORKER' ? 'NM Staff' : 'Corp / Club'}
                          </span>
                          <span className="font-mono">{stmt.invoice_number}</span>
                        </div>
                      </td>
                      <td className={`py-2.5 px-3 text-right tabular-nums font-black bg-amber-50/60 ${
                        netRec < 0 ? 'text-emerald-700' : 'text-amber-900'
                      }`}>
                        {formatCurrency(netRec)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums font-semibold text-primary">
                        {formatCurrency(stmt.current_purchases)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(stmt.domestic_installment)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(stmt.old_domestic)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(festMisc)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(stmt.thrift_deposit)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(stmt.additional_shares)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums">{formatCurrency(stmt.unrecovered_dues)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums font-semibold text-slate-700">{formatCurrency(grossDed)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-emerald-700">{formatCurrency(bankPaid)}</td>
                      <td className="py-2.5 px-2.5 text-right tabular-nums text-emerald-700">{formatCurrency(stmt.coupon_amount)}</td>
                      <td className="py-2.5 px-2.5 text-center print:hidden" onClick={(e) => e.stopPropagation()}>
                        {isDelivered ? (
                          <span className="inline-flex items-center text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            <CheckCircle className="w-3 h-3 mr-0.5 text-emerald-600" />
                            Sent
                          </span>
                        ) : (
                          <button
                            onClick={() => handleSendWhatsApp(stmt.id)}
                            disabled={isDispatchingThis}
                            className="inline-flex items-center space-x-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold transition-colors shadow-subtle disabled:opacity-50"
                          >
                            <Send className="w-2.5 h-2.5" />
                            <span>{isDispatchingThis ? '...' : 'Send'}</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-center print:hidden" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleViewStatement(stmt.id)}
                          className="p-1 rounded text-textSecondary hover:text-navy-800 hover:bg-slate-100 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredStatements.length > 0 && (
              <tfoot className="sticky bottom-0 z-10 bg-navy-900 text-white font-mono text-[11px] font-bold">
                <tr>
                  <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider">TOTALS ({filteredStatements.length} Members)</td>
                  <td className="py-2.5 px-3 text-right text-amber-300 font-black">{formatCurrency(foxproTotals.net)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.bills)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.domestic)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.oldDomestic)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.festMisc)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.thrift)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.addShare)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.unrec)}</td>
                  <td className="py-2.5 px-2.5 text-right">{formatCurrency(foxproTotals.gross)}</td>
                  <td className="py-2.5 px-2.5 text-right text-emerald-300">{formatCurrency(foxproTotals.bank)}</td>
                  <td className="py-2.5 px-2.5 text-right text-emerald-300">{formatCurrency(foxproTotals.coupon)}</td>
                  <td colSpan={2} className="print:hidden" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Standard Floating Summary Footer */}
        <div className="sticky bottom-0 z-10 bg-slate-50/95 backdrop-blur-xs border-t border-borderLine px-4 py-2.5 flex items-center justify-between text-xs text-textSecondary select-none print:hidden">
          <div>
            Showing <span className="font-bold text-navy-800 font-mono">{filteredStatements.length}</span> member statements &bull; Total Closing Outstanding:{' '}
            <strong className="text-navy-900 font-mono text-sm font-black">
              {formatCurrency(totalPeriodBilled)}
            </strong>
          </div>
          <div className="flex items-center space-x-3 text-[11px]">
            <span className="text-emerald-700 font-medium font-mono">
              Delivered via WhatsApp: {deliveredCount} / {statements.length}
            </span>
          </div>
        </div>
      </div>

      {/* Statement Detail / Breakdown Modal */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title="Employee Monthly Store Statement"
        subtitle={statementDetails?.statement?.invoice_number || 'Statement Details'}
        maxWidth="4xl"
      >
        {loadingDetails ? (
          <div className="py-12 text-center text-textSecondary">
            <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
            <div>Loading statement details...</div>
          </div>
        ) : statementDetails ? (
          <div className="space-y-4 text-xs">
            {/* Printable Statement Container */}
            <div className="p-4 border border-borderLine rounded-lg bg-white space-y-4 print:border-none print:p-0">
              {/* Header */}
              <div className="text-center pb-3 border-b border-borderLine">
                <h3 className="font-bold text-navy-800 text-sm tracking-wide uppercase">{STORE_INFO.name}</h3>
                <p className="text-[11px] text-textSecondary">{STORE_INFO.regdAndLocation} &bull; Employee Credit Ledger</p>
                <p className="text-[10px] text-textSecondary font-mono mt-0.5">
                  GST: {STORE_INFO.gstin} &bull; SAC Code: {STORE_INFO.sacCode} &bull; Vendor Code: {STORE_INFO.vendorCode}
                </p>
                <span className="inline-block mt-1 font-mono text-[11px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded">
                  {statementDetails.statement.period_name} ({statementDetails.statement.period_code})
                </span>
              </div>

              {/* Employee Info Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-lg border border-borderLine text-[11px]">
                <div className="space-y-1 min-w-0">
                  <div className="text-textSecondary flex items-center space-x-1">
                    <User className="w-3.5 h-3.5 text-primary" />
                    <span>Employee:</span>
                  </div>
                  <div className="font-bold text-navy-800 text-xs flex flex-wrap items-center gap-1.5">
                    <span className="truncate">
                      {statementDetails.statement.first_name}
                      {statementDetails.statement.last_name && statementDetails.statement.last_name !== '.' ? ` ${statementDetails.statement.last_name}` : ''}
                    </span>
                    {statementDetails.statement.cs_no && statementDetails.statement.cs_no !== '0' && (
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 whitespace-nowrap">
                        CS #{statementDetails.statement.cs_no}
                      </span>
                    )}
                  </div>
                  <div className="text-textSecondary font-mono text-[10px] flex flex-wrap items-center gap-1.5">
                    <span>ID: {statementDetails.statement.employee_code}</span>
                    <span className={`px-1.5 py-0.2 rounded font-semibold ${
                      statementDetails.statement.category === 'STAFF'
                        ? 'bg-purple-100 text-purple-800'
                        : statementDetails.statement.category === 'WORKER'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}>
                      {statementDetails.statement.category === 'STAFF' ? 'M Staff' : statementDetails.statement.category === 'WORKER' ? 'NM Staff' : 'Corp / Club'}
                    </span>
                    <span>&bull; Dept: {statementDetails.statement.department_name || 'N/A'}</span>
                  </div>
                </div>

                <div className="space-y-1 text-right">
                  <div className="text-textSecondary flex items-center justify-end space-x-1">
                    <Clock className="w-3.5 h-3.5 text-textSecondary" />
                    <span>Billing Window:</span>
                  </div>
                  <div className="font-mono font-medium text-navy-800">
                    {statementDetails.statement.period_start_date} to {statementDetails.statement.period_end_date}
                  </div>
                  <div className="text-textSecondary font-mono">
                    Phone: {statementDetails.statement.mobile || 'N/A'}
                  </div>
                </div>
              </div>

              {/* FoxPro 10-Head Cooperative Society Breakdown */}
              <div className="border border-borderLine rounded-lg overflow-hidden">
                <div className="bg-slate-100 px-3 py-1.5 font-bold text-[10px] uppercase tracking-wider text-navy-800 border-b border-borderLine flex justify-between">
                  <span>10-Head Cooperative Stores Recovery Breakdown</span>
                  <span>Credit Limit: {formatCurrency(statementDetails.statement.credit_limit)}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-borderLine text-[11px]">
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Bills Amt</span><strong className="font-mono text-primary">{formatCurrency(statementDetails.statement.current_purchases)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Domestic</span><strong className="font-mono">{formatCurrency(statementDetails.statement.domestic_installment)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Old Domestic</span><strong className="font-mono">{formatCurrency(statementDetails.statement.old_domestic)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Festival Adv.</span><strong className="font-mono">{formatCurrency(statementDetails.statement.festival_advance)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Misc Ded.</span><strong className="font-mono">{formatCurrency(statementDetails.statement.misc_deductions)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Thrift Dep.</span><strong className="font-mono">{formatCurrency(statementDetails.statement.thrift_deposit)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Add Shares</span><strong className="font-mono">{formatCurrency(statementDetails.statement.additional_shares)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Unrecovery</span><strong className="font-mono">{formatCurrency(statementDetails.statement.unrecovered_dues)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Coupon (-)</span><strong className="font-mono text-emerald-700">{formatCurrency(statementDetails.statement.coupon_amount)}</strong></div>
                  <div className="bg-white p-2"><span className="text-textSecondary block text-[10px]">Bank Paid (-)</span><strong className="font-mono text-emerald-700">{formatCurrency(statementDetails.statement.direct_receipt_payments || statementDetails.statement.payments_received)}</strong></div>
                </div>
                <div className="bg-navy-50 px-3 py-2 flex items-center justify-between border-t border-borderLine text-xs">
                  <span>Gross Deduction: <strong className="font-mono">{formatCurrency(statementDetails.statement.gross_deduction || statementDetails.statement.current_purchases)}</strong></span>
                  <span className="text-navy-900 font-black">Net Recovery Due: <span className="font-mono text-sm">{formatCurrency(statementDetails.statement.net_recovery || statementDetails.statement.closing_outstanding)}</span></span>
                </div>
              </div>

              {/* Credit Purchases Breakdown */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-navy-800 text-xs flex items-center space-x-1.5">
                    <ShoppingBag className="w-3.5 h-3.5 text-primary" />
                    <span>Monthly Store Invoices / Purchases ({statementDetails.sales.length})</span>
                  </h4>
                  <span className="text-[11px] text-textSecondary font-mono">
                    Total: {formatCurrency(statementDetails.statement.current_purchases)}
                  </span>
                </div>

                {statementDetails.sales.length === 0 ? (
                  <div className="p-4 bg-slate-50 border border-borderLine rounded-lg text-center text-textSecondary text-[11px]">
                    No store credit receipts logged in this billing window.
                  </div>
                ) : (
                  <div className="border border-borderLine rounded-lg overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-100 text-[10px] uppercase font-bold text-slate-700 border-b border-borderLine">
                        <tr>
                          <th className="py-2.5 px-3 whitespace-nowrap">Invoice #</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                          <th className="py-2.5 px-3 text-center whitespace-nowrap">Items</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Subtotal</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Tax</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-borderLine">
                        {statementDetails.sales.map((sl: any) => (
                          <tr key={sl.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono font-semibold text-primary whitespace-nowrap">{sl.invoice_number}</td>
                            <td className="py-2 px-3 text-textSecondary whitespace-nowrap">
                              {formatISTDate(sl.created_at)}
                            </td>
                            <td className="py-2 px-3 text-center font-mono whitespace-nowrap">{sl.item_count || 1} line(s)</td>
                            <td className="py-2 px-3 text-right font-mono text-textSecondary whitespace-nowrap">{formatCurrency(sl.subtotal)}</td>
                            <td className="py-2 px-3 text-right font-mono text-textSecondary whitespace-nowrap">{formatCurrency(sl.tax_amount)}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-navy-800 whitespace-nowrap">{formatCurrency(sl.total_amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-borderLine">
              <div className="text-[11px] text-textSecondary flex items-center space-x-1">
                <span>WhatsApp Status:</span>
                <span className="font-bold text-navy-800 uppercase">
                  {statementDetails.statement.whatsapp_status || 'NOT_DISPATCHED'}
                </span>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    handleSendWhatsApp(statementDetails.statement.id);
                    setIsDetailModalOpen(false);
                  }}
                  className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs transition-colors shadow-subtle"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send via WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-navy-800 hover:bg-navy-900 text-white font-semibold text-xs transition-colors shadow-subtle"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Statement</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Record Direct Payment Modal */}
      <Modal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        title="Record Direct Employee Payment / Collection"
        subtitle="Post cash/UPI settlement against employee store ledger"
        maxWidth="md"
      >
        <form onSubmit={handleRecordPayment} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Select Employee *</label>
            <select
              required
              value={paymentForm.employeeId}
              onChange={(e) => setPaymentForm({ ...paymentForm, employeeId: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
            >
              <option value="">Select Employee</option>
              {statements.map((s) => (
                <option key={s.employee_id} value={s.employee_id}>
                  {s.first_name} {s.last_name} {s.cs_no ? `(CS #${s.cs_no} • ${s.employee_code})` : `(${s.employee_code})`} - Outstanding: {formatCurrency(s.closing_outstanding)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Payment Method</label>
            <select
              value={paymentForm.paymentMode}
              onChange={(e) => setPaymentForm({ ...paymentForm, paymentMode: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
            >
              <option value="UPI">UPI / QR Code</option>
              <option value="CASH">Cash Deposit</option>
              <option value="BANK_TRANSFER">Direct Bank Transfer</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Payment Amount (₹) *</label>
            <input
              type="number"
              step="0.01"
              required
              placeholder="Enter amount in ₹"
              value={paymentForm.amount}
              onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none font-bold tabular-nums"
            />
          </div>

          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Transaction Ref / UTR</label>
            <input
              type="text"
              placeholder="e.g. UPI Ref / Cash Memo No"
              value={paymentForm.transactionReference}
              onChange={(e) => setPaymentForm({ ...paymentForm, transactionReference: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none font-mono"
            />
          </div>

          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-borderLine">
            <button
              type="button"
              onClick={() => setIsPaymentModalOpen(false)}
              className="px-4 py-2 font-semibold text-textSecondary hover:text-textPrimary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white font-semibold transition-all shadow-subtle"
            >
              Record Payment
            </button>
          </div>
        </form>
      </Modal>

      {/* Create New Billing Period Modal */}
      <Modal
        isOpen={isNewPeriodModalOpen}
        onClose={() => setIsNewPeriodModalOpen(false)}
        title="Create New Billing Period"
      >
        <form onSubmit={handleCreatePeriod} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Period Code *</label>
            <input
              type="text"
              required
              value={periodForm.periodCode}
              onChange={(e) => setPeriodForm({ ...periodForm, periodCode: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Period Name *</label>
            <input
              type="text"
              required
              value={periodForm.periodName}
              onChange={(e) => setPeriodForm({ ...periodForm, periodName: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-textSecondary uppercase mb-1">Start Date *</label>
              <input
                type="date"
                required
                value={periodForm.startDate}
                onChange={(e) => setPeriodForm({ ...periodForm, startDate: e.target.value })}
                className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-textSecondary uppercase mb-1">End Date *</label>
              <input
                type="date"
                required
                value={periodForm.endDate}
                onChange={(e) => setPeriodForm({ ...periodForm, endDate: e.target.value })}
                className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-textSecondary uppercase mb-1">Billing Date *</label>
            <input
              type="date"
              required
              value={periodForm.billingDate}
              onChange={(e) => setPeriodForm({ ...periodForm, billingDate: e.target.value })}
              className="w-full px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-borderLine">
            <button
              type="button"
              onClick={() => setIsNewPeriodModalOpen(false)}
              className="px-4 py-2 font-semibold text-textSecondary hover:text-textPrimary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white font-semibold transition-all shadow-subtle"
            >
              Create Period
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
