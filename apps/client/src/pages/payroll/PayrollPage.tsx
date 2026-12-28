import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { StatusBadge } from '../../components/ui/StatusBadge.js';
import { Modal } from '../../components/ui/Modal.js';
import { STORE_INFO } from '../../config/store.js';
import { formatISTDate } from '../../lib/date.js';
import {
  Banknote,
  Plus,
  Play,
  CheckCircle,
  FileText,
  Printer,
  ShieldCheck,
  Receipt,
  Download,
  Search,
  MessageSquare,
  AlertCircle,
  User,
  History,
} from 'lucide-react';
import { PayrollPeriod, PayrollEntry, RecoveryRecord } from '../../types/index.js';
import { HistoricalRecoveryArchive } from './HistoricalRecoveryArchive.js';

const formatCurrency = (val: number | string | undefined | null) => {
  const num = parseFloat((val ?? 0).toString());
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface PayrollPageProps {
  initialTab?: 'PAYROLL' | 'RECOVERY' | 'ARCHIVE';
}

export const PayrollPage: React.FC<PayrollPageProps> = ({ initialTab = 'PAYROLL' }) => {
  const [activeTab, setActiveTab] = useState<'PAYROLL' | 'RECOVERY' | 'ARCHIVE'>(initialTab);

  // Payroll Period State
  const [periods, setPeriods] = useState<PayrollPeriod[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [billingPeriods, setBillingPeriods] = useState<any[]>([]);
  const [selectedBillingPeriodId, setSelectedBillingPeriodId] = useState<string>('');
  const [entries, setEntries] = useState<PayrollEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isDisbursing, setIsDisbursing] = useState<boolean>(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // New Cycle Modal State
  const [isNewCycleModalOpen, setIsNewCycleModalOpen] = useState<boolean>(false);
  const [newPeriodCode, setNewPeriodCode] = useState<string>('PAY-2026-04');
  const [newMonthYear, setNewMonthYear] = useState<string>('2026-04');
  const [newStartDate, setNewStartDate] = useState<string>('2026-04-01');
  const [newEndDate, setNewEndDate] = useState<string>('2026-04-30');
  const [newPayoutDate, setNewPayoutDate] = useState<string>('2026-05-01');

  // Recovery Records State
  const [recoveryRecords, setRecoveryRecords] = useState<RecoveryRecord[]>([]);
  const [recoverySearch, setRecoverySearch] = useState<string>('');
  const [recoveryLoading, setRecoveryLoading] = useState<boolean>(false);

  // Payslip Modal State
  const [selectedEntry, setSelectedEntry] = useState<PayrollEntry | null>(null);
  const [isPayslipModalOpen, setIsPayslipModalOpen] = useState<boolean>(false);

  useEffect(() => {
    fetchPayrollPeriods();
    fetchBillingPeriods();
    fetchRecoveryRecords();
  }, []);

  const fetchBillingPeriods = async () => {
    try {
      const res = await api.get('/billing/periods');
      if (res.data.success && res.data.data.length > 0) {
        setBillingPeriods(res.data.data);
        const openPeriod = res.data.data.find((b: any) => b.status === 'OPEN') || res.data.data[0];
        if (openPeriod) {
          setSelectedBillingPeriodId(openPeriod.id.toString());
        }
      }
    } catch (err) {
      console.error('Error fetching billing periods:', err);
    }
  };

  const [isClosingMonth, setIsClosingMonth] = useState(false);
  const [payrollSearch, setPayrollSearch] = useState('');
  const [payrollCategoryFilter, setPayrollCategoryFilter] = useState<'ALL' | 'M_STAFF' | 'NM_STAFF' | 'CORP'>('ALL');

  const handleMonthEndClose = async () => {
    const now = new Date();
    const defaultCode = `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
    const monthCode = window.prompt(
      'FOXPRO MONTH-END CLOSE (MONEND):\nThis will archive all active members\' 10-head balances to Recovery History and reset monthly store bill counters to 0.\n\nEnter Month Code (MMYYYY):',
      defaultCode
    );
    if (!monthCode || !/^\d{6}$/.test(monthCode.trim())) {
      if (monthCode !== null) alert('Invalid Month Code. Please enter 6 digits in MMYYYY format (e.g. 122026).');
      return;
    }
    try {
      setIsClosingMonth(true);
      const res = await api.post('/payroll/month-end-close', { monthCode: monthCode.trim() });
      if (res.data.success) {
        alert(res.data.message);
        if (selectedPeriodId) fetchPayrollEntries(selectedPeriodId);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Month-End Close failed');
    } finally {
      setIsClosingMonth(false);
    }
  };

  useEffect(() => {
    if (selectedPeriodId) {
      fetchPayrollEntries(selectedPeriodId);
    }
  }, [selectedPeriodId]);

  const fetchPayrollPeriods = async () => {
    try {
      setLoading(true);
      const res = await api.get('/payroll/periods');
      if (res.data.success && res.data.data.length > 0) {
        setPeriods(res.data.data);
        if (!selectedPeriodId) {
          setSelectedPeriodId(res.data.data[0].id.toString());
        }
      } else {
        // Create initial default payroll period if none exists
        const createRes = await api.post('/payroll/periods', {
          periodCode: 'PAY-2026-03',
          monthYear: '2026-03',
          startDate: '2026-03-01',
          endDate: '2026-03-31',
          payoutDate: '2026-04-01',
        });
        if (createRes.data.success) {
          fetchPayrollPeriods();
        }
      }
    } catch (err) {
      console.error('Error fetching payroll periods:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchPayrollEntries = async (periodId: string) => {
    try {
      setLoading(true);
      const res = await api.get(`/payroll/entries?periodId=${periodId}`);
      if (res.data.success) {
        setEntries(res.data.data);
      }
    } catch (err) {
      console.error('Error fetching payroll entries:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchRecoveryRecords = async () => {
    try {
      setRecoveryLoading(true);
      const res = await api.get('/payroll/recovery-records');
      if (res.data.success) {
        setRecoveryRecords(res.data.data);
      }
    } catch (err) {
      console.error('Error fetching recovery records:', err);
    } finally {
      setRecoveryLoading(false);
    }
  };

  const handleComputePayroll = async () => {
    if (!selectedPeriodId) return;
    setIsProcessing(true);
    setMessage(null);

    try {
      const res = await api.post('/payroll/calculate', {
        payrollPeriodId: parseInt(selectedPeriodId, 10),
        billingPeriodId: selectedBillingPeriodId ? parseInt(selectedBillingPeriodId, 10) : undefined,
      });
      if (res.data.success) {
        setMessage({
          type: 'success',
          text: res.data.message || 'Payroll calculations and store recoveries successfully computed!',
        });
        await fetchPayrollEntries(selectedPeriodId);
        await fetchPayrollPeriods();
      }
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to compute payroll',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDisbursePayroll = async () => {
    if (!selectedPeriodId) return;
    const confirmDisburse = window.confirm(
      'Are you sure you want to approve and disburse this payroll?\n\n' +
      'This will:\n' +
      '1. Mark salaries as PAID\n' +
      '2. Generate official store Recovery Records (REC-2026-XXXX)\n' +
      '3. Automatically decrement employees outstanding balances and replenish their store credit limits\n' +
      '4. Record PAYROLL_RECOVERY transactions in the employee audit ledger'
    );
    if (!confirmDisburse) return;

    setIsDisbursing(true);
    setMessage(null);
    try {
      const res = await api.post('/payroll/disburse', {
        payrollPeriodId: parseInt(selectedPeriodId, 10),
        billingPeriodId: selectedBillingPeriodId ? parseInt(selectedBillingPeriodId, 10) : undefined,
      });
      if (res.data.success) {
        setMessage({
          type: 'success',
          text: res.data.message || 'Payroll disbursed and Store Credit Recoveries executed successfully!',
        });
        await fetchPayrollEntries(selectedPeriodId);
        await fetchPayrollPeriods();
        await fetchRecoveryRecords();
      }
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to disburse payroll',
      });
    } finally {
      setIsDisbursing(false);
    }
  };

  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await api.post('/payroll/periods', {
        periodCode: newPeriodCode,
        monthYear: newMonthYear,
        startDate: newStartDate,
        endDate: newEndDate,
        payoutDate: newPayoutDate,
      });
      if (res.data.success) {
        setIsNewCycleModalOpen(false);
        setMessage({ type: 'success', text: `Payroll period ${newPeriodCode} initialized successfully!` });
        await fetchPayrollPeriods();
        setSelectedPeriodId(res.data.data.id.toString());
      }
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to create payroll period',
      });
    }
  };

  const handleViewPayslip = (entry: PayrollEntry) => {
    setSelectedEntry(entry);
    setIsPayslipModalOpen(true);
  };

  const [waSendingEntryId, setWaSendingEntryId] = useState<number | null>(null);
  const [waBulkSending, setWaBulkSending] = useState(false);

  const handleSendWhatsAppPayslip = async (entryId: number) => {
    try {
      setWaSendingEntryId(entryId);
      setMessage(null);
      const res = await api.post('/whatsapp/send-payroll-advice', { payrollEntryId: entryId });
      setMessage({
        type: res.data.success ? 'success' : 'error',
        text: res.data.message || (res.data.success ? 'WhatsApp recovery advice dispatched!' : 'Failed to dispatch WhatsApp message'),
      });
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to dispatch WhatsApp message',
      });
    } finally {
      setWaSendingEntryId(null);
    }
  };

  const handleBulkSendWhatsAppPayroll = async () => {
    if (!selectedPeriodId) return;
    if (!window.confirm('Dispatch WhatsApp payroll deduction notices to all employees in this period?')) return;
    try {
      setWaBulkSending(true);
      setMessage(null);
      const res = await api.post('/whatsapp/bulk-payroll-advice', { payrollPeriodId: parseInt(selectedPeriodId, 10) });
      setMessage({
        type: res.data.success ? 'success' : 'error',
        text: res.data.message || (res.data.success ? 'WhatsApp notices dispatched successfully!' : 'Failed to dispatch bulk notices'),
      });
    } catch (err: any) {
      setMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to dispatch bulk notices',
      });
    } finally {
      setWaBulkSending(false);
    }
  };

  const handleExportRecoveriesCSV = () => {
    if (recoveryRecords.length === 0) {
      alert('No recovery records to export.');
      return;
    }
    const headers = [
      'Recovery Number',
      'Date',
      'Employee Code',
      'Employee Name',
      'Department',
      'Payroll Period',
      'Recovery Source',
      'Amount Deducted (INR)',
      'Status',
      'Remarks',
    ];
    const rows = recoveryRecords.map((r) => [
      r.recovery_number,
      formatISTDate(r.recovered_at),
      r.employee_code,
      `"${r.first_name} ${r.last_name}"`,
      r.department_name || '',
      r.payroll_period_code || '',
      r.recovery_source,
      r.amount_deducted,
      r.status,
      `"${r.remarks || ''}"`,
    ]);
    const csvString = '\ufeff' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `CFECC_Recovery_Records_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportSchedule = async (format: 'csv' | 'excel' | 'dbf' | 'sup' | 'nm') => {
    if (!selectedPeriodId) return;
    try {
      const res = await api.get(`/payroll/export-recovery-schedule?periodId=${selectedPeriodId}&format=${format}`, {
        responseType: 'blob',
      });
      const mime = format === 'dbf'
        ? 'application/x-dbf'
        : format === 'excel'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : (format === 'sup' || format === 'nm')
        ? 'text/plain'
        : 'text/csv';
      const blob = new Blob([res.data], { type: mime });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const periodTag = activePeriod?.month_year.replace('-', '') || '202603';
      const filename = format === 'sup'
        ? `SUP_${periodTag}.DAT`
        : format === 'nm'
        ? `NM_${periodTag}.DAT`
        : format === 'dbf'
        ? `CFECC_PAYROLL_${activePeriod?.month_year || '2026-03'}.DBF`
        : format === 'excel'
        ? `CFECC_Store_Recovery_Advice_${activePeriod?.month_year || '2026-03'}.xlsx`
        : `CFECC_Store_Recovery_Schedule_${activePeriod?.month_year || '2026-03'}.csv`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed', err);
      alert('Failed to export store recovery schedule');
    }
  };

  const activePeriod = periods.find((p) => p.id.toString() === selectedPeriodId);
  const isPeriodDisbursed = activePeriod?.status === 'DISBURSED';

  const totalGross = entries.reduce((s, e) => s + parseFloat((e.gross_salary as any) || 0), 0);
  const totalStoreRecovery = entries.reduce((s, e) => s + parseFloat((e.store_recovery_amount as any) || 0), 0);
  const totalStatutory = entries.reduce((s, e) => s + parseFloat((e.statutory_deductions as any) || 0), 0);
  const totalNet = entries.reduce((s, e) => s + parseFloat((e.net_salary as any) || 0), 0);

  // Filtered recovery records
  const filteredRecoveries = recoveryRecords.filter((r) => {
    const q = recoverySearch.toLowerCase().trim();
    if (!q) return true;
    return (
      r.recovery_number.toLowerCase().includes(q) ||
      r.employee_code.toLowerCase().includes(q) ||
      `${r.first_name} ${r.last_name}`.toLowerCase().includes(q) ||
      (r.department_name && r.department_name.toLowerCase().includes(q))
    );
  });

  const totalHistoricalRecoveries = recoveryRecords.reduce(
    (s, r) => s + parseFloat((r.amount_deducted as any) || 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* Header and Workflow Tabs */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-navy-800">Payroll & Store Purchase Recovery</h2>
          <p className="text-xs text-textSecondary mt-0.5">
            Synchronized payroll deduction linking monthly store credit bills to employee salary disbursement
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-borderLine">
          <button
            onClick={() => setActiveTab('PAYROLL')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${activeTab === 'PAYROLL'
                ? 'bg-white text-navy-800 shadow-xs'
                : 'text-textSecondary hover:text-navy-800'
              }`}
          >
            <Banknote className="w-3.5 h-3.5 text-primary" />
            <span>Payroll & Salary Register</span>
          </button>
          <button
            onClick={() => setActiveTab('RECOVERY')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${activeTab === 'RECOVERY'
                ? 'bg-white text-navy-800 shadow-xs'
                : 'text-textSecondary hover:text-navy-800'
              }`}
          >
            <Receipt className="w-3.5 h-3.5 text-amber-600" />
            <span>Store Recovery Records ({recoveryRecords.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('ARCHIVE')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${activeTab === 'ARCHIVE'
                ? 'bg-white text-navy-800 shadow-xs'
                : 'text-textSecondary hover:text-navy-800'
              }`}
          >
            <History className="w-3.5 h-3.5 text-indigo-600" />
            <span>Historical Recovery Ledger (STRDED.DBF)</span>
          </button>
        </div>
      </div>

      {/* Message Notification Banner */}
      {message && (
        <div
          className={`p-3.5 rounded-lg border text-xs font-semibold flex items-center justify-between shadow-subtle ${
            message.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{message.text}</span>
          </div>
          <button
            onClick={() => setMessage(null)}
            className="text-slate-400 hover:text-slate-600 font-bold ml-4 text-sm"
          >
            &times;
          </button>
        </div>
      )}

      {/* TAB 1: PAYROLL & SALARY REGISTER */}
      {activeTab === 'PAYROLL' && (
        <div className="space-y-6">
          {/* Cycle Selection & Actions Bar */}
          <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle space-y-3">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
              {/* Left Group: Cycle Selectors */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center space-x-2 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-borderLine">
                  <span className="text-xs font-bold text-navy-800 whitespace-nowrap">Payroll Cycle:</span>
                  <select
                    value={selectedPeriodId}
                    onChange={(e) => setSelectedPeriodId(e.target.value)}
                    className="px-2.5 py-1 text-xs font-semibold text-navy-800 bg-white border border-borderLine rounded-md focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs"
                  >
                    {periods.map((p) => (
                      <option key={p.id} value={p.id.toString()}>
                        {p.period_code} ({p.month_year}) - {p.status}
                      </option>
                    ))}
                  </select>
                  {activePeriod && (
                    <div className="flex items-center space-x-1.5 pl-1">
                      <StatusBadge status={activePeriod.status} />
                      <span className="text-[11px] text-textSecondary font-medium hidden sm:inline">
                        Payout: <strong className="text-navy-800">{formatISTDate(activePeriod.payout_date, { day: 'numeric', month: 'short' })}</strong>
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center space-x-2 bg-amber-50/50 px-2.5 py-1.5 rounded-lg border border-amber-200">
                  <span className="text-xs font-bold text-amber-900 whitespace-nowrap flex items-center space-x-1">
                    <Receipt className="w-3.5 h-3.5 text-amber-700" />
                    <span>Store Bills:</span>
                  </span>
                  <select
                    value={selectedBillingPeriodId}
                    onChange={(e) => setSelectedBillingPeriodId(e.target.value)}
                    className="px-2 py-1 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-md focus:outline-none focus:ring-1 focus:ring-amber-500 shadow-2xs"
                    title="Monthly store credit purchases statement linked for salary deductions"
                  >
                    {billingPeriods.length === 0 ? (
                      <option value="">Default Active Billing</option>
                    ) : (
                      billingPeriods.map((bp) => (
                        <option key={bp.id} value={bp.id.toString()}>
                          {bp.period_code} ({bp.period_name}) - {bp.status}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setIsNewCycleModalOpen(true)}
                  className="flex items-center space-x-1 px-3 py-2 rounded-lg border border-borderLine bg-white hover:bg-slate-50 text-xs font-semibold text-navy-800 transition-colors shadow-2xs h-9"
                  title="Initialize new monthly payroll period"
                >
                  <Plus className="w-3.5 h-3.5 text-primary" />
                  <span>New Cycle</span>
                </button>
              </div>

              {/* Right Group: Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleComputePayroll}
                  disabled={isProcessing || isPeriodDisbursed}
                  className="flex items-center justify-center space-x-1.5 px-3.5 py-2 rounded-lg bg-white border border-primary text-primary hover:bg-primary/5 text-xs font-semibold transition-colors disabled:opacity-50 shadow-2xs whitespace-nowrap h-9"
                >
                  <Play className="w-3.5 h-3.5 text-primary" />
                  <span>{isProcessing ? 'Computing...' : 'Calculate Deductions'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDisbursePayroll}
                  disabled={isDisbursing || entries.length === 0 || isPeriodDisbursed}
                  className={`flex items-center justify-center space-x-1.5 px-3.5 py-2 rounded-lg text-white text-xs font-semibold transition-colors shadow-subtle whitespace-nowrap h-9 ${isPeriodDisbursed
                      ? 'bg-emerald-600 opacity-90 cursor-default'
                      : 'bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50'
                    }`}
                >
                  {isPeriodDisbursed ? (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>Advice Finalized</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{isDisbursing ? 'Finalizing...' : 'Approve Recovery Advice'}</span>
                    </>
                  )}
                </button>

                {/* Export Schedule Dropdown/Buttons */}
                <div className="flex items-center bg-slate-50 p-1 rounded-lg border border-borderLine shadow-2xs h-9">
                  <span className="text-[10px] uppercase font-bold text-slate-500 px-1.5">Export:</span>
                  <button
                    type="button"
                    onClick={() => handleExportSchedule('csv')}
                    className="px-2 py-1 text-xs font-semibold text-slate-700 hover:text-navy-900 hover:bg-white rounded transition-colors"
                    title="Export CSV deduction schedule for payroll"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSchedule('excel')}
                    className="px-2 py-1 text-xs font-semibold text-emerald-700 hover:text-emerald-900 hover:bg-white rounded transition-colors"
                    title="Export styled Excel deduction schedule"
                  >
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSchedule('dbf')}
                    className="px-2 py-1 text-xs font-bold text-amber-700 hover:text-amber-900 hover:bg-white rounded transition-colors"
                    title="Export standard PAYROLL.DBF for live FoxPro system"
                  >
                    FoxPro (DBF)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSchedule('sup')}
                    className="px-2 py-1 text-xs font-bold text-purple-700 hover:text-purple-900 hover:bg-white rounded transition-colors"
                    title="Export CIL Management staff fixed-width text file (SUP.DAT)"
                  >
                    CIL Mgmt (SUP)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSchedule('nm')}
                    className="px-2 py-1 text-xs font-bold text-blue-700 hover:text-blue-900 hover:bg-white rounded transition-colors"
                    title="Export CIL Non-Management / Worker fixed-width text file (NM.DAT)"
                  >
                    CIL Worker (NM)
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => window.print()}
                  disabled={entries.length === 0}
                  className="flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-navy-800 hover:bg-navy-900 text-white text-xs font-semibold transition-colors disabled:opacity-50 shadow-subtle whitespace-nowrap h-9"
                  title="Print Monthly Deductions Statement (FoxPro Format)"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Statement</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkSendWhatsAppPayroll}
                  disabled={waBulkSending || entries.length === 0}
                  className="flex items-center justify-center space-x-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 shadow-subtle whitespace-nowrap h-9"
                  title="Dispatch WhatsApp recovery slips to all employees"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-white" />
                  <span>{waBulkSending ? 'Sending...' : 'WhatsApp Slips'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleMonthEndClose}
                  disabled={isClosingMonth}
                  className="flex items-center justify-center space-x-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 shadow-subtle whitespace-nowrap h-9"
                  title="FoxPro Month-End Job: Archive 10-head balances to Recovery History and reset monthly bill counters"
                >
                  <span>{isClosingMonth ? 'Closing Month...' : 'Month-End Close'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-surface p-4 rounded-cfecc border border-amber-300 bg-amber-50/30 shadow-subtle">
              <span className="text-xs text-amber-900 font-semibold flex items-center justify-between">
                <span>Total Store Recovery Advice</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-200 text-amber-900 font-bold">10 Heads</span>
              </span>
              <div className="text-xl font-black text-amber-800 mt-1 tabular-nums">
                {formatCurrency(totalStoreRecovery)}
              </div>
              <span className="text-[11px] text-amber-900/80">Scheduled for CFL Corporate salary deduction</span>
            </div>

            <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
              <span className="text-xs text-textSecondary font-semibold">Current Month Store Bills</span>
              <div className="text-xl font-bold text-navy-800 mt-1 tabular-nums">
                {formatCurrency(entries.reduce((s, e) => s + parseFloat((e.current_month_bills || e.store_recovery_amount || 0) as any), 0))}
              </div>
              <span className="text-[11px] text-textSecondary">Merchandise purchases at CFECC Store</span>
            </div>

            <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
              <span className="text-xs text-textSecondary font-semibold">Store Loans & Thrift</span>
              <div className="text-xl font-bold text-navy-800 mt-1 tabular-nums">
                {formatCurrency(entries.reduce((s, e) => s + (parseFloat((e.domestic_installment || 0) as any) + parseFloat((e.festival_advance || 0) as any) + parseFloat((e.thrift_deposit || 0) as any)), 0))}
              </div>
              <span className="text-[11px] text-textSecondary">Domestic, festival advances & thrift fund</span>
            </div>

            <div className="bg-surface p-4 rounded-cfecc border border-emerald-200 bg-emerald-50/20 shadow-subtle">
              <span className="text-xs text-emerald-800 font-semibold">Members Deducted</span>
              <div className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">
                {entries.filter(e => parseFloat((e.total_store_deduction || e.store_recovery_amount || 0) as any) > 0).length} <span className="text-xs font-normal text-emerald-800">of {entries.length} members</span>
              </div>
              <span className="text-[11px] text-emerald-800/80">Active member deduction accounts</span>
            </div>
          </div>

          {/* Store Recovery Advice Register Table */}
          {(() => {
            const filteredEntries = entries.filter((entry: any) => {
              if (payrollCategoryFilter === 'M_STAFF' && entry.category !== 'STAFF') return false;
              if (payrollCategoryFilter === 'NM_STAFF' && entry.category !== 'WORKER') return false;
              if (payrollCategoryFilter === 'CORP' && (entry.category === 'STAFF' || entry.category === 'WORKER')) return false;
              if (!payrollSearch.trim()) return true;
              const q = payrollSearch.toLowerCase();
              return (
                entry.employee_code?.toLowerCase().includes(q) ||
                entry.cs_no?.toLowerCase().includes(q) ||
                entry.first_name?.toLowerCase().includes(q) ||
                entry.last_name?.toLowerCase().includes(q)
              );
            });

            const totals = filteredEntries.reduce(
              (acc: any, e: any) => {
                const bills = parseFloat(e.current_month_bills || e.store_recovery_amount || 0);
                const dom = parseFloat(e.domestic_installment || 0);
                const oldDom = parseFloat(e.old_domestic || 0);
                const festMisc = parseFloat(e.festival_advance || 0) + parseFloat(e.misc_deductions || 0);
                const thrift = parseFloat(e.thrift_deposit || 0);
                const addShare = parseFloat(e.additional_shares || 0);
                const unrec = parseFloat(e.unrecovered_dues || 0);
                const gross = bills + dom + oldDom + festMisc + thrift + addShare + unrec;
                const coupon = parseFloat(e.coupon_amount || 0);
                const bank = parseFloat(e.direct_receipt_payments || 0);
                const netDed = parseFloat(e.total_store_deduction || e.store_recovery_amount || 0);
                acc.bills += bills;
                acc.dom += dom;
                acc.oldDom += oldDom;
                acc.festMisc += festMisc;
                acc.thrift += thrift;
                acc.addShare += addShare;
                acc.unrec += unrec;
                acc.gross += gross;
                acc.coupon += coupon;
                acc.bank += bank;
                acc.netDed += netDed;
                return acc;
              },
              { bills: 0, dom: 0, oldDom: 0, festMisc: 0, thrift: 0, addShare: 0, unrec: 0, gross: 0, coupon: 0, bank: 0, netDed: 0 }
            );

            return (
          <div className="bg-surface rounded-cfecc border border-borderLine shadow-subtle overflow-hidden">
            {/* Print-Only FoxPro Header */}
            <div className="hidden print:block text-center py-3 border-b border-slate-300">
              <h2 className="text-base font-black uppercase">C F L CO-OP STORES, VSKP</h2>
              <p className="text-xs font-bold">
                Monthly Deductions Statement for {activePeriod?.month_year || activePeriod?.period_code || 'Current Month'}
              </p>
            </div>

            <div className="p-4 border-b border-borderLine flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 print:hidden">
              <div>
                <h3 className="text-sm font-bold text-navy-800">Monthly Deductions Statement (10-Head Recovery)</h3>
                <p className="text-[11px] text-textSecondary mt-0.5">
                  FoxPro 10-Head formula: Bills + Domestic + Old Dom + Fest/Misc + Thrift + Add Shares + Unrec - Coupon - Bank Paid
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-borderLine text-[11px]">
                  {(['ALL', 'M_STAFF', 'NM_STAFF', 'CORP'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setPayrollCategoryFilter(cat)}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-all ${
                        payrollCategoryFilter === cat ? 'bg-white text-navy-800 shadow-2xs' : 'text-textSecondary hover:text-navy-800'
                      }`}
                    >
                      {cat === 'ALL' ? 'All' : cat === 'M_STAFF' ? 'M Staff' : cat === 'NM_STAFF' ? 'NM Staff' : 'Corp / Club'}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="Search Emp #, CS #, Name..."
                  value={payrollSearch}
                  onChange={(e) => setPayrollSearch(e.target.value)}
                  className="px-3 py-1.5 border border-borderLine rounded-lg bg-slate-50 text-xs focus:bg-white focus:outline-none w-48"
                />
                <span className="text-xs text-textSecondary font-semibold">
                  Members: <span className="text-navy-800 font-bold">{filteredEntries.length}</span>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[360px] print:max-h-none print:overflow-visible">
              <table className="w-full text-left text-xs border-collapse min-w-[1250px] print:min-w-full print:text-[10px]">
                <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs border-b border-borderLine shadow-2xs">
                  <tr className="text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                    <th className="py-2.5 px-3">Emp / CS #</th>
                    <th className="py-2.5 px-3">Name &amp; Cat</th>
                    <th className="py-2.5 px-3 text-right font-black text-amber-900 bg-amber-100/60">Recovery</th>
                    <th className="py-2.5 px-2 text-right">Bills Amt</th>
                    <th className="py-2.5 px-2 text-right">Domestic</th>
                    <th className="py-2.5 px-2 text-right">Old Dom.</th>
                    <th className="py-2.5 px-2 text-right">Misc/Fest</th>
                    <th className="py-2.5 px-2 text-right">Thrift</th>
                    <th className="py-2.5 px-2 text-right">Add Share</th>
                    <th className="py-2.5 px-2 text-right">Unrec.</th>
                    <th className="py-2.5 px-2 text-right">Total Ded</th>
                    <th className="py-2.5 px-2 text-right text-emerald-700">Bank (-)</th>
                    <th className="py-2.5 px-2 text-right text-emerald-700">Coupon (-)</th>
                    <th className="py-2.5 px-2 text-center print:hidden">Advice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderLine">
                  {loading ? (
                    <tr>
                      <td colSpan={14} className="py-8 text-center text-textSecondary">
                        <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
                        <div>Loading store recovery advice records...</div>
                      </td>
                    </tr>
                  ) : filteredEntries.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-8 text-center text-textSecondary">
                        <Banknote className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                        <div className="font-semibold text-navy-800">No store recovery entries found for this filter</div>
                        <div className="text-xs mt-1">Click &lsquo;Calculate Deductions&rsquo; to compute the 10 deduction heads.</div>
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((entry: any) => {
                      const bills = parseFloat(entry.current_month_bills || entry.store_recovery_amount || 0);
                      const dom = parseFloat(entry.domestic_installment || 0);
                      const oldDom = parseFloat(entry.old_domestic || 0);
                      const festMisc = parseFloat(entry.festival_advance || 0) + parseFloat(entry.misc_deductions || 0);
                      const thrift = parseFloat(entry.thrift_deposit || 0);
                      const addShare = parseFloat(entry.additional_shares || 0);
                      const unrec = parseFloat(entry.unrecovered_dues || 0);
                      const gross = bills + dom + oldDom + festMisc + thrift + addShare + unrec;
                      const coupon = parseFloat(entry.coupon_amount || 0);
                      const bank = parseFloat(entry.direct_receipt_payments || 0);
                      const netDed = parseFloat(entry.total_store_deduction || entry.store_recovery_amount || 0);

                      return (
                      <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2 px-3 font-mono whitespace-nowrap">
                          <div className="font-bold text-primary">{entry.employee_code}</div>
                          {entry.cs_no && <div className="text-[10px] text-slate-600">CS #{entry.cs_no}</div>}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-bold text-navy-800 whitespace-nowrap">
                            {entry.first_name} {entry.last_name !== '.' ? entry.last_name : ''}
                          </div>
                          <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold uppercase ${
                            entry.category === 'STAFF'
                              ? 'bg-purple-100 text-purple-800'
                              : entry.category === 'WORKER'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {entry.category === 'STAFF' ? 'M Staff' : entry.category === 'WORKER' ? 'NM Staff' : 'Corp / Club'}
                          </span>
                        </td>
                        <td className={`py-2 px-3 text-right tabular-nums font-bold font-mono bg-amber-50/60 ${
                          netDed < 0 ? 'text-emerald-700' : 'text-amber-900'
                        }`}>
                          {formatCurrency(netDed)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(bills)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(dom)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(oldDom)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(festMisc)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(thrift)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(addShare)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono">{formatCurrency(unrec)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono font-semibold text-slate-700">{formatCurrency(gross)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono text-emerald-700">{formatCurrency(bank)}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-mono text-emerald-700">{formatCurrency(coupon)}</td>
                        <td className="py-2 px-2 text-center print:hidden">
                          <div className="flex items-center justify-center space-x-1">
                            <button
                              disabled={waSendingEntryId === entry.id}
                              onClick={() => handleSendWhatsAppPayslip(entry.id)}
                              className="p-1 rounded text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                              title={entry.mobile ? `Send WhatsApp Advice to ${entry.mobile}` : 'Send WhatsApp Recovery Advice'}
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleViewPayslip(entry)}
                              className="inline-flex items-center space-x-1 px-2 py-1 rounded bg-slate-100 hover:bg-navy-800 hover:text-white text-navy-800 text-[10px] font-semibold transition-colors"
                            >
                              <FileText className="w-3 h-3" />
                              <span>Slip</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
                {filteredEntries.length > 0 && (
                  <tfoot className="sticky bottom-0 z-10 bg-navy-900 text-white font-mono text-[10px] font-bold">
                    <tr>
                      <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider">TOTALS ({filteredEntries.length})</td>
                      <td className="py-2.5 px-3 text-right text-amber-300 font-black">{formatCurrency(totals.netDed)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.bills)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.dom)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.oldDom)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.festMisc)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.thrift)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.addShare)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.unrec)}</td>
                      <td className="py-2.5 px-2 text-right">{formatCurrency(totals.gross)}</td>
                      <td className="py-2.5 px-2 text-right text-emerald-300">{formatCurrency(totals.bank)}</td>
                      <td className="py-2.5 px-2 text-right text-emerald-300">{formatCurrency(totals.coupon)}</td>
                      <td className="print:hidden" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Standard Floating Summary Footer */}
            <div className="bg-slate-50/95 border-t border-borderLine px-4 py-2.5 flex items-center justify-between text-xs text-textSecondary select-none print:hidden">
              <div>
                Showing <span className="font-bold text-navy-800 font-mono">{filteredEntries.length}</span> member deduction records for cycle{' '}
                <span className="font-bold text-navy-800 font-mono">{activePeriod?.period_code || 'Active Cycle'}</span>
              </div>
              <div className="flex items-center space-x-3 text-[11px]">
                <span className="text-amber-800 font-bold font-mono">
                  Total Store Deductions Scheduled: {formatCurrency(totals.netDed)}
                </span>
              </div>
            </div>
          </div>
            );
          })()}
        </div>
      )}

      {/* TAB 2: STORE RECOVERY RECORDS REGISTER */}
      {activeTab === 'RECOVERY' && (
        <div className="space-y-6">
          {/* Top Control & KPI */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
              <span className="text-xs text-textSecondary font-semibold">Total Recovered from Salaries</span>
              <div className="text-xl font-bold text-amber-700 mt-1 tabular-nums">
                {formatCurrency(totalHistoricalRecoveries)}
              </div>
              <span className="text-[11px] text-textSecondary">Cumulative CFECC store credit recoveries</span>
            </div>

            <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
              <span className="text-xs text-textSecondary font-semibold">Recovery Transactions Logged</span>
              <div className="text-xl font-bold text-navy-800 mt-1 tabular-nums">
                {recoveryRecords.length} Records
              </div>
              <span className="text-[11px] text-textSecondary">Verified payroll deductions</span>
            </div>

            <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle">
              <span className="text-xs text-textSecondary font-semibold">Ledger Integration</span>
              <div className="text-xl font-bold text-emerald-700 mt-1 flex items-center space-x-1">
                <CheckCircle className="w-5 h-5" />
                <span>100% Synchronized</span>
              </div>
              <span className="text-[11px] text-textSecondary">Balances automatically replenished in real-time</span>
            </div>
          </div>

          {/* Search and Export Bar */}
          <div className="bg-surface p-4 rounded-cfecc border border-borderLine shadow-subtle flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-3.5 h-3.5 text-textSecondary absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by REC number, employee code, name..."
                value={recoverySearch}
                onChange={(e) => setRecoverySearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary focus:bg-white"
              />
            </div>

            <button
              onClick={handleExportRecoveriesCSV}
              className="w-full sm:w-auto flex items-center justify-center space-x-1.5 px-3.5 py-1.5 rounded-lg border border-borderLine bg-white hover:bg-slate-50 text-xs font-semibold text-navy-800 transition-colors shadow-subtle"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Recovery Ledger (CSV)</span>
            </button>
          </div>

          {/* Recovery Records Table */}
          <div className="bg-surface rounded-cfecc border border-borderLine shadow-subtle overflow-hidden">
            <div className="p-4 border-b border-borderLine">
              <h3 className="text-sm font-bold text-navy-800">Store Credit Recovery Audit Ledger</h3>
              <p className="text-[11px] text-textSecondary mt-0.5">
                Official recovery records generated during monthly payroll disbursements. Each deduction is credited against the employee&apos;s store liability.
              </p>
            </div>

            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[360px]">
              <table className="w-full text-left text-xs border-collapse min-w-[1050px]">
                <thead className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs border-b border-borderLine shadow-2xs">
                  <tr className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    <th className="py-3 px-4">Recovery Ref #</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Payroll Cycle</th>
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4 text-right">Amount Deducted (₹)</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4">Audit Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderLine">
                  {recoveryLoading ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-textSecondary">
                        <div className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-2" />
                        <div>Loading recovery records...</div>
                      </td>
                    </tr>
                  ) : filteredRecoveries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-textSecondary">
                        <Receipt className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                        <div className="font-semibold text-navy-800">No Store Recovery Records Found</div>
                        <div className="text-xs mt-1">
                          When you approve &amp; disburse a payroll cycle with store deductions, recovery records (REC-2026-XXXX) will appear here.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredRecoveries.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono font-bold text-navy-800">
                          {rec.recovery_number}
                        </td>
                        <td className="py-3 px-4 text-textSecondary whitespace-nowrap">
                          {formatISTDate(rec.recovered_at, {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-navy-800">{rec.first_name} {rec.last_name}</div>
                          <div className="text-[11px] text-textSecondary font-mono">{rec.employee_code} &bull; {rec.department_name}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-textSecondary">
                          {rec.payroll_period_code || 'PAY-2026-03'}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                            {rec.recovery_source}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-bold text-amber-700">
                          {formatCurrency(rec.amount_deducted)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                            {rec.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-textSecondary text-[11px] max-w-xs truncate">
                          {rec.remarks || 'Deducted via payroll disbursement'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Standard Floating Summary Footer */}
            <div className="sticky bottom-0 z-10 bg-slate-50/95 backdrop-blur-xs border-t border-borderLine px-4 py-2.5 flex items-center justify-between text-xs text-textSecondary select-none">
              <div>
                Showing <span className="font-bold text-navy-800 font-mono">{filteredRecoveries.length}</span> store credit recovery ledger records
              </div>
              <div className="flex items-center space-x-3 text-[11px]">
                <span className="text-amber-700 font-medium font-mono">
                  Total Deductions: ₹{filteredRecoveries.reduce((acc, r) => acc + parseFloat((r.amount_deducted as any) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: HISTORICAL RECOVERY LEDGER ARCHIVE (STRDED.DBF) */}
      {activeTab === 'ARCHIVE' && <HistoricalRecoveryArchive />}

      {/* New Payroll Cycle Modal */}
      <Modal
        isOpen={isNewCycleModalOpen}
        onClose={() => setIsNewCycleModalOpen(false)}
        title="Create New Monthly Payroll Cycle"
        subtitle="Initialize salary computation cycle for CFECC employees"
        maxWidth="md"
      >
        <form onSubmit={handleCreatePeriod} className="space-y-4 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-navy-800 uppercase tracking-wider mb-1">
              Period Code
            </label>
            <input
              type="text"
              required
              value={newPeriodCode}
              onChange={(e) => setNewPeriodCode(e.target.value)}
              className="w-full px-3 py-2 border border-borderLine rounded-lg font-mono focus:outline-none focus:ring-1 focus:ring-primary"
              placeholder="e.g. PAY-2026-04"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-navy-800 uppercase tracking-wider mb-1">
              Month & Year (YYYY-MM)
            </label>
            <input
              type="month"
              required
              value={newMonthYear}
              onChange={(e) => setNewMonthYear(e.target.value)}
              className="w-full px-3 py-2 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-navy-800 uppercase tracking-wider mb-1">
                Start Date
              </label>
              <input
                type="date"
                required
                value={newStartDate}
                onChange={(e) => setNewStartDate(e.target.value)}
                className="w-full px-3 py-2 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-navy-800 uppercase tracking-wider mb-1">
                End Date
              </label>
              <input
                type="date"
                required
                value={newEndDate}
                onChange={(e) => setNewEndDate(e.target.value)}
                className="w-full px-3 py-2 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-navy-800 uppercase tracking-wider mb-1">
              Disbursement / Payout Date
            </label>
            <input
              type="date"
              required
              value={newPayoutDate}
              onChange={(e) => setNewPayoutDate(e.target.value)}
              className="w-full px-3 py-2 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex justify-end space-x-2 pt-3 border-t border-borderLine">
            <button
              type="button"
              onClick={() => setIsNewCycleModalOpen(false)}
              className="px-3.5 py-1.5 rounded-lg border border-borderLine text-textSecondary hover:bg-slate-50 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white font-semibold shadow-subtle"
            >
              Initialize Period
            </button>
          </div>
        </form>
      </Modal>

      {/* Official CFECC Printable Payslip Modal */}
      <Modal
        isOpen={isPayslipModalOpen}
        onClose={() => setIsPayslipModalOpen(false)}
        title="Official Employee Salary Payslip"
        subtitle={`${STORE_INFO.name} (${STORE_INFO.regdNo})`}
        maxWidth="4xl"
      >
        {selectedEntry && (
          <div className="space-y-4 text-xs font-sans print:p-0">
            {/* Payslip Header */}
            <div className="border-b-2 border-navy-800 pb-3 flex justify-between items-start">
              <div>
                <h1 className="text-sm font-bold text-navy-800 uppercase tracking-wide">
                  {STORE_INFO.name}
                </h1>
                <p className="text-[11px] text-textSecondary">
                  {STORE_INFO.regdAndLocation}
                </p>
                <div className="text-[11px] font-bold text-primary mt-1">
                  SALARY & STORE CREDIT RECOVERY SLIP &mdash; {activePeriod?.month_year || 'MARCH 2026'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-mono font-bold text-navy-800">
                  SLIP REF: {selectedEntry.employee_code}-{(activePeriod?.period_code || 'PAY-2026-03')}
                </div>
                <div className="text-[10px] text-textSecondary">
                  Payout Date: {activePeriod?.payout_date || '2026-04-01'}
                </div>
              </div>
            </div>

            {/* Employee Particulars Grid */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 bg-slate-50 p-3 rounded-lg border border-borderLine text-[11px]">
              <div>
                <span className="text-textSecondary block text-[10px] uppercase font-bold">Employee Name</span>
                <span className="font-bold text-navy-800">{selectedEntry.first_name} {selectedEntry.last_name}</span>
              </div>
              <div>
                <span className="text-textSecondary block text-[10px] uppercase font-bold">Employee ID / Code</span>
                <span className="font-mono font-bold text-navy-800">{selectedEntry.employee_code}</span>
              </div>
              <div>
                <span className="text-textSecondary block text-[10px] uppercase font-bold">Department</span>
                <span className="font-semibold text-navy-800">{selectedEntry.department_name || 'Operations'}</span>
              </div>
              <div>
                <span className="text-textSecondary block text-[10px] uppercase font-bold">Mobile / WhatsApp</span>
                <span className="font-semibold text-emerald-800">{selectedEntry.mobile || 'Not Registered'}</span>
              </div>
              <div>
                <span className="text-textSecondary block text-[10px] uppercase font-bold">Bank Name & A/C</span>
                <span className="font-mono text-navy-800">
                  {selectedEntry.bank_name || 'State Bank of India'} &bull; {selectedEntry.account_number ? `...${selectedEntry.account_number.slice(-4)}` : 'XXXX5739'}
                </span>
              </div>
            </div>

            {/* Earnings & Deductions Breakdown */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Earnings Table */}
              <div className="border border-borderLine rounded-lg overflow-hidden">
                <div className="bg-navy-800 text-white font-bold text-[11px] px-3 py-1.5 flex justify-between">
                  <span>EARNINGS HEAD</span>
                  <span>AMOUNT (₹)</span>
                </div>
                <div className="divide-y divide-borderLine p-3 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-textSecondary">Basic Salary</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.basic_salary)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5">
                    <span className="text-textSecondary">Dearness Allowance (DA)</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.da)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5">
                    <span className="text-textSecondary">House Rent Allowance (HRA)</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.hra)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5">
                    <span className="text-textSecondary">Special Allowances</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.other_allowances)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t-2 border-borderLine font-bold text-navy-800">
                    <span>GROSS EARNINGS</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.gross_salary)}</span>
                  </div>
                </div>
              </div>

              {/* Deductions Table */}
              <div className="border border-borderLine rounded-lg overflow-hidden">
                <div className="bg-amber-700 text-white font-bold text-[11px] px-3 py-1.5 flex justify-between">
                  <span>DEDUCTIONS & STORE RECOVERIES</span>
                  <span>AMOUNT (₹)</span>
                </div>
                <div className="divide-y divide-borderLine p-3 space-y-2 text-xs">
                  {/* Store Purchase Recovery */}
                  <div className="flex justify-between font-bold text-amber-800 bg-amber-50/60 p-1.5 rounded">
                    <span>CFECC Store Credit Purchases Recovery</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.store_recovery_amount)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5">
                    <span className="text-textSecondary">Provident Fund (PF) & Statutory</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.statutory_deductions)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5">
                    <span className="text-textSecondary">Professional Tax (PT)</span>
                    <span className="font-mono tabular-nums">₹0.00</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t-2 border-borderLine font-bold text-amber-800">
                    <span>TOTAL DEDUCTIONS</span>
                    <span className="font-mono tabular-nums">{formatCurrency(selectedEntry.total_deductions)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Net Salary Summary */}
            <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-lg flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <span className="text-xs font-bold text-emerald-900 block">NET TAKE-HOME SALARY</span>
                <span className="text-[11px] text-emerald-700">Amount transferred directly to employee bank account</span>
              </div>
              <div className="text-xl font-bold font-mono text-emerald-800 tabular-nums">
                {formatCurrency(selectedEntry.net_salary)}
              </div>
            </div>

            {/* Note & Signatures */}
            <div className="pt-4 border-t border-borderLine text-[10px] text-textSecondary flex justify-between items-end">
              <div>
                <p>Note: CFECC Store Credit Recovery has been settled against active store billing statements.</p>
                <p>Computer generated statement &mdash; valid without physical signature for internal audit.</p>
              </div>
              <div className="text-right">
                <div className="w-40 border-b border-navy-800 mb-1" />
                <span className="font-bold text-navy-800">Authorized Accounts Officer</span>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-borderLine print:hidden">
              <div className="flex items-center space-x-2 text-xs text-textSecondary w-full sm:w-auto">
                <span>WhatsApp Notice:</span>
                <span className="font-semibold text-emerald-800">
                  {selectedEntry.mobile ? selectedEntry.mobile : 'No Mobile Registered'}
                </span>
              </div>
              <div className="flex items-center space-x-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  disabled={waSendingEntryId === selectedEntry.id}
                  onClick={() => handleSendWhatsAppPayslip(selectedEntry.id)}
                  className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-subtle transition-colors disabled:opacity-50"
                  title="Dispatch payslip and store deduction details to employee's WhatsApp"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{waSendingEntryId === selectedEntry.id ? 'Sending...' : 'Send WhatsApp Payslip'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-navy-800 hover:bg-navy-900 text-white font-semibold text-xs shadow-subtle transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Official Payslip</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
