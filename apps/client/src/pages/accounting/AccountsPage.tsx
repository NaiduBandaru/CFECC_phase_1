import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { STORE_INFO } from '../../config/store.js';
import { Modal } from '../../components/ui/Modal.js';
import {
  BookOpen,
  Plus,
  Printer,
  Landmark,
  Banknote,
  FileSpreadsheet,
  Users,
  Briefcase,
  CheckCircle,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';

type TabKey = 'vouchers' | 'cash-bank' | 'general-ledger' | 'statements' | 'member-schemes' | 'party-ledgers';

const fmt = (val: any) =>
  '₹' +
  parseFloat((val ?? 0).toString()).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const SCHEME_LABELS: Record<string, string> = {
  SHARE_CAPITAL: 'Share Capital',
  THRIFT: 'Thrift Deposit',
  ADD_THRIFT: 'Additional Thrift',
  FIXED_DEPOSIT: 'Fixed Deposit (FD)',
  HOMENEEDS_LOAN: 'Homeneeds Loan A/C',
  HOMENEEDS_DEPOSIT_10: 'Homeneeds 10% Deposit',
  VEHICLE_LOAN: 'Vehicle Loan A/C',
  VEHICLE_DEPOSIT_10: 'Vehicle 10% Deposit',
};

export const AccountsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('vouchers');
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);
  const [loading, setLoading] = useState(false);

  // Heads & Vouchers
  const [heads, setHeads] = useState<any[]>([]);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [isVoucherModalOpen, setIsVoucherModalOpen] = useState(false);
  const [selectedVoucher, setSelectedVoucher] = useState<any>(null);
  const [voucherForm, setVoucherForm] = useState({
    voucherDate: today,
    voucherType: 'PAYMENT',
    partyName: '',
    paymentMode: 'CASH',
    referenceNo: '',
    narration: '',
    debitHeadId: '',
    creditHeadId: '',
    amount: '',
  });
  const [voucherError, setVoucherError] = useState<string | null>(null);

  // New / Edit Head
  const [isHeadModalOpen, setIsHeadModalOpen] = useState(false);
  const [headForm, setHeadForm] = useState({
    code: '',
    name: '',
    accountGroup: 'EXPENSE',
    subGroup: 'ESTABLISHMENT',
    openingBalance: '0',
    openingType: 'DR',
  });

  // Cash Book & General Ledger
  const [cashBook, setCashBook] = useState<any>(null);
  const [selectedHeadId, setSelectedHeadId] = useState<string>('');
  const [glData, setGlData] = useState<any>(null);
  const [isEditOpeningOpen, setIsEditOpeningOpen] = useState(false);
  const [editOpeningForm, setEditOpeningForm] = useState({ openingBalance: '0', openingType: 'DR' });

  // Financial Statements
  const [statements, setStatements] = useState<any>(null);

  // Member Schemes
  const [empSearch, setEmpSearch] = useState('');
  const [empResults, setEmpResults] = useState<any[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [memberSchemeData, setMemberSchemeData] = useState<any>(null);
  const [schemeFilter, setSchemeFilter] = useState<string>('ALL');
  const [schemeTxForm, setSchemeTxForm] = useState({
    schemeType: 'FIXED_DEPOSIT',
    txType: 'DEPOSIT',
    amount: '',
    interestRate: '8.0',
    referenceNo: '',
    remarks: '',
  });

  // Party Ledgers
  const [partyType, setPartyType] = useState<'CREDITOR' | 'DEBTOR' | 'CONTRACT_JOB'>('CREDITOR');
  const [partyData, setPartyData] = useState<any>({ parties: [], rows: [] });
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');

  const fetchHeads = async () => {
    const res = await api.get('/accounting/heads');
    if (res.data.success) {
      setHeads(res.data.data || []);
      if (!selectedHeadId && res.data.data?.length > 0) {
        setSelectedHeadId(String(res.data.data[0].id));
      }
    }
  };

  const fetchVouchers = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/accounting/vouchers?fromDate=${fromDate}&toDate=${toDate}`);
      if (res.data.success) setVouchers(res.data.data || []);
    } finally {
      setLoading(false);
    }
  };

  const fetchCashBook = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/accounting/cash-book?fromDate=${fromDate}&toDate=${toDate}`);
      if (res.data.success) setCashBook(res.data);
    } finally {
      setLoading(false);
    }
  };

  const fetchGeneralLedger = async (headId = selectedHeadId) => {
    if (!headId) return;
    setLoading(true);
    try {
      const res = await api.get(`/accounting/general-ledger?accountId=${headId}&fromDate=${fromDate}&toDate=${toDate}`);
      if (res.data.success) setGlData(res.data);
    } finally {
      setLoading(false);
    }
  };

  const fetchStatements = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/accounting/financial-statements?fromDate=${fromDate}&toDate=${toDate}`);
      if (res.data.success) setStatements(res.data);
    } finally {
      setLoading(false);
    }
  };

  const fetchPartyLedger = async (type = partyType, pId = selectedPartyId) => {
    setLoading(true);
    try {
      const res = await api.get(`/accounting/party-ledger?type=${type}&partyId=${pId}&fromDate=${fromDate}&toDate=${toDate}`);
      if (res.data.success) setPartyData(res.data);
    } finally {
      setLoading(false);
    }
  };

  const fetchMemberScheme = async (empId: number) => {
    setSelectedMemberId(empId);
    const res = await api.get(`/accounting/member-schemes/${empId}`);
    if (res.data.success) setMemberSchemeData(res.data);
  };

  useEffect(() => {
    fetchHeads();
  }, []);

  useEffect(() => {
    if (activeTab === 'vouchers') fetchVouchers();
    else if (activeTab === 'cash-bank') fetchCashBook();
    else if (activeTab === 'general-ledger') fetchGeneralLedger();
    else if (activeTab === 'statements') fetchStatements();
    else if (activeTab === 'party-ledgers') fetchPartyLedger();
  }, [activeTab, fromDate, toDate]);

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setVoucherError(null);
    const amt = parseFloat(voucherForm.amount);
    if (!voucherForm.debitHeadId || !voucherForm.creditHeadId || Number.isNaN(amt) || amt <= 0) {
      setVoucherError('Select Debit Head, Credit Head, and enter a valid amount.');
      return;
    }
    if (voucherForm.debitHeadId === voucherForm.creditHeadId) {
      setVoucherError('Debit Head and Credit Head cannot be the same account.');
      return;
    }
    try {
      const res = await api.post('/accounting/vouchers', {
        voucherDate: voucherForm.voucherDate,
        voucherType: voucherForm.voucherType,
        partyName: voucherForm.partyName,
        paymentMode: voucherForm.paymentMode,
        referenceNo: voucherForm.referenceNo,
        narration: voucherForm.narration,
        lines: [
          { accountHeadId: voucherForm.debitHeadId, debitAmount: amt, creditAmount: 0, lineNarration: voucherForm.narration },
          { accountHeadId: voucherForm.creditHeadId, debitAmount: 0, creditAmount: amt, lineNarration: voucherForm.narration },
        ],
      });
      if (res.data.success) {
        setIsVoucherModalOpen(false);
        setVoucherForm({ ...voucherForm, amount: '', narration: '', partyName: '', referenceNo: '' });
        fetchVouchers();
        fetchHeads();
      }
    } catch (err: any) {
      setVoucherError(err.response?.data?.message || 'Failed to post voucher');
    }
  };

  const handleViewVoucher = async (id: number) => {
    const res = await api.get(`/accounting/vouchers/${id}`);
    if (res.data.success) setSelectedVoucher(res.data.data);
  };

  const handlePrintVoucher = (v: any) => {
    const win = window.open('', '_blank', 'width=720,height=600');
    if (!win) return;
    const linesHtml = (v.lines || [])
      .map(
        (l: any) => `
      <tr>
        <td style="padding:6px;border:1px solid #cbd5e1;">${l.account_code} - ${l.account_name}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:right;">${parseFloat(l.debit_amount) > 0 ? parseFloat(l.debit_amount).toFixed(2) : ''}</td>
        <td style="padding:6px;border:1px solid #cbd5e1;text-align:right;">${parseFloat(l.credit_amount) > 0 ? parseFloat(l.credit_amount).toFixed(2) : ''}</td>
      </tr>`
      )
      .join('');
    win.document.write(`
      <html><head><title>${v.voucher_number}</title></head>
      <body style="font-family:Arial,sans-serif;padding:24px;color:#0f172a;">
        <div style="text-align:center;border-bottom:2px solid #1e3a5f;padding-bottom:10px;margin-bottom:16px;">
          <h2 style="margin:0;">${STORE_INFO.name}</h2>
          <p style="margin:4px 0;font-size:12px;">${STORE_INFO.regdAndLocation} &bull; GSTIN: ${STORE_INFO.gstin}</p>
          <h3 style="margin:8px 0 0;text-transform:uppercase;">${v.voucher_type} VOUCHER</h3>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:14px;">
          <div><strong>Voucher No:</strong> ${v.voucher_number}<br/><strong>Party:</strong> ${v.party_name || 'General'}</div>
          <div style="text-align:right;"><strong>Date:</strong> ${String(v.voucher_date).slice(0, 10)}<br/><strong>Mode:</strong> ${v.payment_mode} ${v.reference_no ? `(${v.reference_no})` : ''}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="background:#f1f5f9;">
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:left;">Account Head</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:right;">Debit (₹)</th>
            <th style="padding:6px;border:1px solid #cbd5e1;text-align:right;">Credit (₹)</th>
          </tr></thead>
          <tbody>${linesHtml}</tbody>
        </table>
        <p style="font-size:13px;margin-top:12px;"><strong>Narration:</strong> ${v.narration || '—'}</p>
        <div style="display:flex;justify-content:space-between;margin-top:48px;font-size:12px;">
          <span>Prepared By</span><span>Accounts Officer</span><span>Authorized Signatory / Receiver</span>
        </div>
      </body></html>
    `);
    win.document.close();
    win.print();
  };

  const handleCreateHead = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/accounting/heads', headForm);
      if (res.data.success) {
        setIsHeadModalOpen(false);
        setHeadForm({ code: '', name: '', accountGroup: 'EXPENSE', subGroup: 'ESTABLISHMENT', openingBalance: '0', openingType: 'DR' });
        fetchHeads();
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to add account head');
    }
  };

  const handleSearchMembers = async (q: string) => {
    setEmpSearch(q);
    if (!q.trim()) {
      setEmpResults([]);
      return;
    }
    const res = await api.get(`/pos/lookup-employee?query=${encodeURIComponent(q)}`);
    if (res.data.success) setEmpResults(res.data.employees || []);
  };

  const handlePostSchemeTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId) return;
    try {
      const res = await api.post(`/accounting/member-schemes/${selectedMemberId}/transaction`, schemeTxForm);
      if (res.data.success) {
        setSchemeTxForm({ ...schemeTxForm, amount: '', referenceNo: '', remarks: '' });
        fetchMemberScheme(selectedMemberId);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || 'Failed to post scheme transaction');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-navy-800">Cooperative Stores Accounts & Member Ledgers</h2>
          <p className="text-xs text-textSecondary mt-0.5">
            Double-entry Vouchers, Cash & Bank Books, General Ledger, Trading/P&L/Balance Sheet, Member Deposit/Loan & Party Ledgers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-borderLine rounded-lg bg-white font-mono"
          />
          <span className="text-xs text-textSecondary">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-borderLine rounded-lg bg-white font-mono"
          />
          <button
            type="button"
            onClick={() => setIsVoucherModalOpen(true)}
            className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-bold shadow-subtle"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Voucher</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-surface p-1.5 rounded-xl border border-borderLine">
        {[
          { key: 'vouchers', label: 'Daily Vouchers & Print', icon: BookOpen },
          { key: 'cash-bank', label: 'Daily Cash Book', icon: Banknote },
          { key: 'general-ledger', label: 'General & Bank Ledgers', icon: Landmark },
          { key: 'statements', label: 'Trading, P&L, Balance Sheet & R&P', icon: FileSpreadsheet },
          { key: 'member-schemes', label: 'Member Share / Thrift / FD / Loans', icon: Users },
          { key: 'party-ledgers', label: 'Sundry Debtors / Creditors / Jobs', icon: Briefcase },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key as TabKey)}
              className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                active ? 'bg-primary text-white shadow-2xs' : 'text-textSecondary hover:bg-slate-100 hover:text-navy-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: DAILY VOUCHERS */}
      {activeTab === 'vouchers' && (
        <div className="bg-surface rounded-xl border border-borderLine shadow-card overflow-hidden">
          <div className="p-4 border-b border-borderLine flex items-center justify-between bg-slate-50/70">
            <h3 className="text-xs font-bold uppercase tracking-wider text-navy-800">
              Accounting Vouchers Register (Receipt, Payment, Contra, Journal)
            </h3>
            <button type="button" onClick={fetchVouchers} className="text-xs text-primary font-semibold flex items-center space-x-1">
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-[11px] uppercase text-slate-600 font-bold border-b border-borderLine">
                <tr>
                  <th className="py-2.5 px-4">Voucher #</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Party / Payee</th>
                  <th className="py-2.5 px-4">Narration</th>
                  <th className="py-2.5 px-4">Mode</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-center">Print</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderLine">
                {loading ? (
                  <tr><td colSpan={8} className="py-8 text-center text-textSecondary">Loading vouchers...</td></tr>
                ) : vouchers.length === 0 ? (
                  <tr><td colSpan={8} className="py-8 text-center text-textSecondary">No vouchers posted in this period. Click "+ New Voucher" to post Receipt/Payment/Contra/Journal entries.</td></tr>
                ) : (
                  vouchers.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono font-bold text-primary">{v.voucher_number}</td>
                      <td className="py-2.5 px-4 font-mono">{String(v.voucher_date).slice(0, 10)}</td>
                      <td className="py-2.5 px-4"><span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-bold text-[10px]">{v.voucher_type}</span></td>
                      <td className="py-2.5 px-4 font-semibold">{v.party_name || '—'}</td>
                      <td className="py-2.5 px-4 text-textSecondary">{v.narration || '—'}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px]">{v.payment_mode}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold">{fmt(v.total_amount)}</td>
                      <td className="py-2.5 px-4 text-center">
                        <button type="button" onClick={() => handleViewVoucher(v.id)} className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-navy-800 font-semibold inline-flex items-center space-x-1">
                          <Printer className="w-3 h-3" />
                          <span>View / Print</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DAILY CASH BOOK */}
      {activeTab === 'cash-bank' && cashBook && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-surface p-3.5 rounded-xl border border-borderLine">
              <div className="text-[10px] font-bold uppercase text-textSecondary">Opening Cash</div>
              <div className="text-lg font-extrabold font-mono text-navy-800">{fmt(cashBook.openingBalance)}</div>
            </div>
            <div className="bg-surface p-3.5 rounded-xl border border-borderLine">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Total Cash Receipts</div>
              <div className="text-lg font-extrabold font-mono text-emerald-700">+{fmt(cashBook.totalReceipts)}</div>
            </div>
            <div className="bg-surface p-3.5 rounded-xl border border-borderLine">
              <div className="text-[10px] font-bold uppercase text-rose-700">Total Cash Payments</div>
              <div className="text-lg font-extrabold font-mono text-rose-700">-{fmt(cashBook.totalPayments)}</div>
            </div>
            <div className="bg-surface p-3.5 rounded-xl border border-borderLine">
              <div className="text-[10px] font-bold uppercase text-primary">Closing Cash Balance</div>
              <div className="text-lg font-extrabold font-mono text-primary">{fmt(cashBook.closingBalance)}</div>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-borderLine overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-[11px] uppercase text-slate-600 font-bold border-b border-borderLine">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Ref #</th>
                  <th className="py-2.5 px-4">Particulars</th>
                  <th className="py-2.5 px-4 text-right">Receipt (Dr)</th>
                  <th className="py-2.5 px-4 text-right">Payment (Cr)</th>
                  <th className="py-2.5 px-4 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderLine">
                {(cashBook.entries || []).map((e: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="py-2 px-4 font-mono">{e.txDate}</td>
                    <td className="py-2 px-4 font-mono font-bold text-primary">{e.refNo}</td>
                    <td className="py-2 px-4">{e.partyName ? `${e.partyName} — ` : ''}{e.narration}</td>
                    <td className="py-2 px-4 text-right font-mono text-emerald-700 font-bold">{e.receiptAmount > 0 ? fmt(e.receiptAmount) : '—'}</td>
                    <td className="py-2 px-4 text-right font-mono text-rose-700 font-bold">{e.paymentAmount > 0 ? fmt(e.paymentAmount) : '—'}</td>
                    <td className="py-2 px-4 text-right font-mono font-bold">{fmt(e.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: GENERAL & BANK LEDGERS */}
      {activeTab === 'general-ledger' && (
        <div className="space-y-4">
          <div className="bg-surface p-4 rounded-xl border border-borderLine flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold text-navy-800">Select Account / Bank Head:</span>
              <select
                value={selectedHeadId}
                onChange={(e) => {
                  setSelectedHeadId(e.target.value);
                  fetchGeneralLedger(e.target.value);
                }}
                className="px-3 py-1.5 text-xs border border-borderLine rounded-lg bg-slate-50 font-semibold"
              >
                {heads.map((h) => (
                  <option key={h.id} value={h.id}>
                    [{h.code}] {h.name} ({h.account_group})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center space-x-2">
              {glData?.head && (
                <button
                  type="button"
                  onClick={() => {
                    setEditOpeningForm({
                      openingBalance: String(glData.head.opening_balance || '0'),
                      openingType: glData.head.opening_type || 'DR',
                    });
                    setIsEditOpeningOpen(true);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100"
                >
                  Edit Opening Balance
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsHeadModalOpen(true)}
                className="px-3 py-1.5 rounded-lg border border-primary text-primary text-xs font-bold hover:bg-blue-50 flex items-center space-x-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Account Head</span>
              </button>
            </div>
          </div>

          {glData && (
            <div className="bg-surface rounded-xl border border-borderLine overflow-hidden">
              <div className="p-3.5 bg-slate-50 border-b border-borderLine flex justify-between text-xs font-bold">
                <span>{glData.head.code} — {glData.head.name}</span>
                <span>Opening: {fmt(glData.openingBalance)} &bull; Closing: {fmt(glData.closingBalance)}</span>
              </div>
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-[11px] uppercase text-slate-600 font-bold border-b border-borderLine">
                  <tr>
                    <th className="py-2 px-4">Date</th>
                    <th className="py-2 px-4">Voucher #</th>
                    <th className="py-2 px-4">Narration</th>
                    <th className="py-2 px-4 text-right">Debit (₹)</th>
                    <th className="py-2 px-4 text-right">Credit (₹)</th>
                    <th className="py-2 px-4 text-right">Balance (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderLine">
                  {(glData.rows || []).length === 0 ? (
                    <tr><td colSpan={6} className="py-6 text-center text-textSecondary">No voucher entries for this head in the selected date range.</td></tr>
                  ) : (
                    glData.rows.map((r: any, i: number) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="py-2 px-4 font-mono">{r.tx_date}</td>
                        <td className="py-2 px-4 font-mono font-bold text-primary">{r.voucher_number}</td>
                        <td className="py-2 px-4">{r.narration || '—'}</td>
                        <td className="py-2 px-4 text-right font-mono">{r.debit_amount > 0 ? fmt(r.debit_amount) : '—'}</td>
                        <td className="py-2 px-4 text-right font-mono">{r.credit_amount > 0 ? fmt(r.credit_amount) : '—'}</td>
                        <td className="py-2 px-4 text-right font-mono font-bold">{fmt(r.balance_after)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: FINANCIAL STATEMENTS */}
      {activeTab === 'statements' && statements && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          {/* Trading & P&L */}
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3">
            <div className="flex items-center justify-between border-b border-borderLine pb-2">
              <h4 className="font-bold text-navy-800 uppercase">Trading & Profit & Loss Account</h4>
              <button type="button" onClick={() => window.print()} className="text-primary font-semibold flex items-center space-x-1 no-print">
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between"><span>Store Sales (POS & Credit):</span><strong className="font-mono">{fmt(statements.tradingAccount.totalSales)}</strong></div>
              <div className="flex justify-between"><span>Closing Stock Valuation:</span><strong className="font-mono">{fmt(statements.tradingAccount.closingStock)}</strong></div>
              <div className="flex justify-between"><span>Less: Store Purchases:</span><strong className="font-mono text-rose-700">-{fmt(statements.tradingAccount.totalPurchases)}</strong></div>
              <div className="flex justify-between pt-1.5 border-t border-borderLine font-bold text-navy-800">
                <span>Gross Profit / Surplus:</span><span className="font-mono">{fmt(statements.tradingAccount.grossProfit)}</span>
              </div>
              <div className="flex justify-between"><span>Add: Other Income:</span><span className="font-mono">{fmt(statements.profitAndLoss.otherIncome)}</span></div>
              <div className="flex justify-between"><span>Less: Establishment Charges:</span><span className="font-mono text-rose-700">-{fmt(statements.profitAndLoss.totalEstablishment)}</span></div>
              <div className="flex justify-between pt-1.5 border-t border-borderLine font-black text-sm text-emerald-700">
                <span>Net Surplus / Profit:</span><span className="font-mono">{fmt(statements.profitAndLoss.netProfit)}</span>
              </div>
            </div>
          </div>

          {/* Receipts & Payments */}
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3">
            <h4 className="font-bold text-navy-800 uppercase border-b border-borderLine pb-2">Receipts & Payments Statement</h4>
            <div className="space-y-1.5">
              <div className="flex justify-between"><span>POS Cash Sales Receipts:</span><strong className="font-mono text-emerald-700">{fmt(statements.receiptsAndPayments.cashSales)}</strong></div>
              <div className="flex justify-between"><span>POS UPI / Card Bank Receipts:</span><strong className="font-mono text-emerald-700">{fmt(statements.receiptsAndPayments.bankSales)}</strong></div>
              <div className="flex justify-between"><span>Cash/Bank Voucher Receipts:</span><strong className="font-mono text-emerald-700">{fmt(statements.receiptsAndPayments.voucherReceipts)}</strong></div>
              <div className="flex justify-between"><span>Cash/Bank Voucher Payments:</span><strong className="font-mono text-rose-700">-{fmt(statements.receiptsAndPayments.voucherPayments)}</strong></div>
              <div className="flex justify-between pt-1.5 border-t border-borderLine font-bold text-navy-800">
                <span>Total Inflow:</span><span className="font-mono">{fmt(statements.receiptsAndPayments.totalReceipts)}</span>
              </div>
            </div>
          </div>

          {/* Balance Sheet */}
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3 lg:col-span-2">
            <h4 className="font-bold text-navy-800 uppercase border-b border-borderLine pb-2">Cooperative Stores Balance Sheet</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <div className="font-bold text-navy-800 mb-2">LIABILITIES & MEMBER FUNDS</div>
                <div className="space-y-1.5">
                  {statements.balanceSheet.liabilities.map((l: any, idx: number) => (
                    <div key={idx} className="flex justify-between"><span>{l.name}</span><span className="font-mono font-semibold">{fmt(l.amount)}</span></div>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-bold text-navy-800 mb-2">ASSETS & RECEIVABLES</div>
                <div className="space-y-1.5">
                  {statements.balanceSheet.assets.map((a: any, idx: number) => (
                    <div key={idx} className="flex justify-between"><span>{a.name}</span><span className="font-mono font-semibold">{fmt(a.amount)}</span></div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Establishment Charges Statement */}
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3">
            <h4 className="font-bold text-navy-800 uppercase border-b border-borderLine pb-2">
              Establishment Charges Statement
            </h4>
            <div className="space-y-1.5">
              {(statements.profitAndLoss.establishmentHeads || []).map((eh: any) => (
                <div key={eh.id} className="flex justify-between">
                  <span>[{eh.code}] {eh.name}</span>
                  <span className="font-mono font-semibold">{fmt(eh.periodDebit)}</span>
                </div>
              ))}
              <div className="flex justify-between pt-1.5 border-t border-borderLine font-bold text-rose-700">
                <span>Total Establishment Charges:</span>
                <span className="font-mono">{fmt(statements.profitAndLoss.totalEstablishment)}</span>
              </div>
            </div>
          </div>

          {/* Head-wise Statements (Trial Balance) */}
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3">
            <h4 className="font-bold text-navy-800 uppercase border-b border-borderLine pb-2">
              Head-wise Statement (Trial Balance)
            </h4>
            <div className="overflow-x-auto max-h-64 overflow-y-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead className="bg-slate-100 sticky top-0 font-bold text-slate-600 uppercase">
                  <tr>
                    <th className="py-1.5 px-2">Head</th>
                    <th className="py-1.5 px-2 text-right">Period Dr</th>
                    <th className="py-1.5 px-2 text-right">Period Cr</th>
                    <th className="py-1.5 px-2 text-right">Closing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderLine">
                  {(statements.headWise || []).map((h: any) => (
                    <tr key={h.id}>
                      <td className="py-1.5 px-2">[{h.code}] {h.name}</td>
                      <td className="py-1.5 px-2 text-right font-mono">{fmt(h.periodDebit)}</td>
                      <td className="py-1.5 px-2 text-right font-mono">{fmt(h.periodCredit)}</td>
                      <td className="py-1.5 px-2 text-right font-mono font-bold">
                        {fmt(h.closingBalance)} {h.closingType}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: MEMBER SCHEME SUB-LEDGERS */}
      {activeTab === 'member-schemes' && (
        <div className="space-y-4">
          <div className="bg-surface p-4 rounded-xl border border-borderLine space-y-3">
            <label className="block text-xs font-bold text-navy-800 uppercase">Search Member (Emp No, CS #, or Name)</label>
            <input
              type="text"
              value={empSearch}
              onChange={(e) => handleSearchMembers(e.target.value)}
              placeholder="Type Emp No (e.g. 10001613) or Name..."
              className="w-full max-w-md px-3 py-2 text-xs border border-borderLine rounded-lg bg-slate-50"
            />
            {empResults.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {empResults.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      fetchMemberScheme(e.id);
                      setEmpResults([]);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-navy-800 hover:bg-blue-100"
                  >
                    {e.name} ({e.employeeCode})
                  </button>
                ))}
              </div>
            )}
          </div>

          {memberSchemeData && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {Object.entries(memberSchemeData.balances).map(([k, v]: [string, any]) => (
                  <div key={k} className="bg-surface p-3 rounded-xl border border-borderLine">
                    <div className="text-[10px] font-bold uppercase text-textSecondary">{SCHEME_LABELS[k] || k}</div>
                    <div className="text-base font-extrabold font-mono text-navy-800 mt-0.5">{fmt(v)}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handlePostSchemeTx} className="bg-surface p-4 rounded-xl border border-borderLine grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end text-xs">
                <div>
                  <label className="block font-bold text-textSecondary mb-1">Scheme</label>
                  <select value={schemeTxForm.schemeType} onChange={(e) => setSchemeTxForm({ ...schemeTxForm, schemeType: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                    {Object.entries(SCHEME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-textSecondary mb-1">Transaction</label>
                  <select value={schemeTxForm.txType} onChange={(e) => setSchemeTxForm({ ...schemeTxForm, txType: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                    <option value="DEPOSIT">Deposit / Credit</option>
                    <option value="WITHDRAWAL">Withdrawal</option>
                    <option value="LOAN_DISBURSE">Loan Disbursement</option>
                    <option value="RECOVERY">Loan Recovery</option>
                    <option value="INTEREST">Interest Posting</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-textSecondary mb-1">Amount (₹)</label>
                  <input type="number" step="0.01" required value={schemeTxForm.amount} onChange={(e) => setSchemeTxForm({ ...schemeTxForm, amount: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-textSecondary mb-1">Ref #</label>
                  <input type="text" value={schemeTxForm.referenceNo} onChange={(e) => setSchemeTxForm({ ...schemeTxForm, referenceNo: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg" />
                </div>
                <div>
                  <label className="block font-bold text-textSecondary mb-1">Remarks</label>
                  <input type="text" value={schemeTxForm.remarks} onChange={(e) => setSchemeTxForm({ ...schemeTxForm, remarks: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg" />
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-primary text-white font-bold">Post Entry</button>
              </form>

              {/* Individual Member Scheme Ledger Table */}
              <div className="bg-surface rounded-xl border border-borderLine overflow-hidden">
                <div className="p-3.5 bg-slate-50 border-b border-borderLine flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-navy-800 uppercase">
                    Individual Scheme Ledger — {memberSchemeData.member?.first_name} ({memberSchemeData.member?.employee_code})
                  </span>
                  <div className="flex items-center space-x-2">
                    <select
                      value={schemeFilter}
                      onChange={(e) => setSchemeFilter(e.target.value)}
                      className="px-2.5 py-1 border border-borderLine rounded-lg bg-white font-semibold"
                    >
                      <option value="ALL">All Schemes</option>
                      {Object.entries(SCHEME_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                    <button type="button" onClick={() => window.print()} className="px-2.5 py-1 rounded-lg bg-white border border-borderLine font-semibold text-primary flex items-center space-x-1 no-print">
                      <Printer className="w-3.5 h-3.5" /><span>Print</span>
                    </button>
                  </div>
                </div>
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-[11px] uppercase text-slate-600 font-bold border-b border-borderLine">
                    <tr>
                      <th className="py-2 px-4">Date</th>
                      <th className="py-2 px-4">Scheme</th>
                      <th className="py-2 px-4">Type</th>
                      <th className="py-2 px-4">Ref # / Remarks</th>
                      <th className="py-2 px-4 text-right">Debit (₹)</th>
                      <th className="py-2 px-4 text-right">Credit (₹)</th>
                      <th className="py-2 px-4 text-right">Balance (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderLine">
                    {(memberSchemeData.transactions || []).filter((tx: any) => schemeFilter === 'ALL' || tx.scheme_type === schemeFilter).length === 0 ? (
                      <tr><td colSpan={7} className="py-6 text-center text-textSecondary">No scheme transactions recorded yet. Opening balance from EMPMAST is shown in the cards above.</td></tr>
                    ) : (
                      (memberSchemeData.transactions || [])
                        .filter((tx: any) => schemeFilter === 'ALL' || tx.scheme_type === schemeFilter)
                        .map((tx: any) => (
                          <tr key={tx.id} className="hover:bg-slate-50">
                            <td className="py-2 px-4 font-mono">{String(tx.tx_date).slice(0, 10)}</td>
                            <td className="py-2 px-4 font-semibold">{SCHEME_LABELS[tx.scheme_type] || tx.scheme_type}</td>
                            <td className="py-2 px-4">{tx.tx_type}</td>
                            <td className="py-2 px-4 text-textSecondary">{tx.reference_no ? `${tx.reference_no} — ` : ''}{tx.remarks || '—'}</td>
                            <td className="py-2 px-4 text-right font-mono text-rose-700">{parseFloat(tx.debit_amount) > 0 ? fmt(tx.debit_amount) : '—'}</td>
                            <td className="py-2 px-4 text-right font-mono text-emerald-700">{parseFloat(tx.credit_amount) > 0 ? fmt(tx.credit_amount) : '—'}</td>
                            <td className="py-2 px-4 text-right font-mono font-bold">{fmt(tx.balance_after)}</td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: SUNDRY DEBTORS, CREDITORS & CONTRACT JOBS */}
      {activeTab === 'party-ledgers' && (
        <div className="space-y-4">
          <div className="bg-surface p-3.5 rounded-xl border border-borderLine flex flex-wrap items-center gap-3 text-xs">
            <select
              value={partyType}
              onChange={(e) => {
                const t = e.target.value as any;
                setPartyType(t);
                setSelectedPartyId('');
                fetchPartyLedger(t, '');
              }}
              className="px-3 py-1.5 border border-borderLine rounded-lg font-bold"
            >
              <option value="CREDITOR">Sundry Creditors (Vendors)</option>
              <option value="DEBTOR">Sundry Debtors (Corp / Club)</option>
              <option value="CONTRACT_JOB">Contract Jobs Ledgers</option>
            </select>
            <select
              value={selectedPartyId}
              onChange={(e) => {
                setSelectedPartyId(e.target.value);
                fetchPartyLedger(partyType, e.target.value);
              }}
              className="px-3 py-1.5 border border-borderLine rounded-lg"
            >
              <option value="">All Parties Summary</option>
              {(partyData.parties || []).map((p: any) => (
                <option key={p.id} value={p.id}>[{p.code}] {p.name}</option>
              ))}
            </select>
          </div>

          <div className="bg-surface rounded-xl border border-borderLine overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 text-[11px] uppercase text-slate-600 font-bold border-b border-borderLine">
                <tr>
                  {selectedPartyId ? (
                    <>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Ref #</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4 text-right">Debit (₹)</th>
                      <th className="py-2.5 px-4 text-right">Credit (₹)</th>
                      <th className="py-2.5 px-4">Status</th>
                    </>
                  ) : (
                    <>
                      <th className="py-2.5 px-4">Code</th>
                      <th className="py-2.5 px-4">Party / Job Name</th>
                      <th className="py-2.5 px-4 text-right">{partyType === 'CREDITOR' ? 'Total Billed' : 'Credit Limit'}</th>
                      <th className="py-2.5 px-4 text-right">{partyType === 'CREDITOR' ? 'Balance Due' : 'Outstanding'}</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-borderLine">
                {(partyData.rows || []).map((r: any, idx: number) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {selectedPartyId ? (
                      <>
                        <td className="py-2 px-4 font-mono">{r.tx_date}</td>
                        <td className="py-2 px-4 font-mono font-bold text-primary">{r.ref_no}</td>
                        <td className="py-2 px-4">{r.tx_type}</td>
                        <td className="py-2 px-4 text-right font-mono">{fmt(r.debit_amount)}</td>
                        <td className="py-2 px-4 text-right font-mono">{fmt(r.credit_amount)}</td>
                        <td className="py-2 px-4">{r.status}</td>
                      </>
                    ) : (
                      <>
                        <td className="py-2 px-4 font-mono font-bold text-primary">{r.code}</td>
                        <td className="py-2 px-4 font-semibold">{r.name}</td>
                        <td className="py-2 px-4 text-right font-mono">{fmt(partyType === 'CREDITOR' ? r.total_billed : r.credit_limit)}</td>
                        <td className="py-2 px-4 text-right font-mono font-bold">{fmt(partyType === 'CREDITOR' ? r.balance_due : r.current_outstanding)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New Voucher Modal */}
      <Modal isOpen={isVoucherModalOpen} onClose={() => setIsVoucherModalOpen(false)} title="Post Accounting Voucher" maxWidth="md">
        <form onSubmit={handleCreateVoucher} className="space-y-3 text-xs">
          {voucherError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-center space-x-1.5">
              <AlertCircle className="w-4 h-4" /><span>{voucherError}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold mb-1">Voucher Type</label>
              <select value={voucherForm.voucherType} onChange={(e) => setVoucherForm({ ...voucherForm, voucherType: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                <option value="PAYMENT">Payment Voucher (PV)</option>
                <option value="RECEIPT">Receipt Voucher (RV)</option>
                <option value="CONTRA">Contra Voucher (CV)</option>
                <option value="JOURNAL">Journal Voucher (JV)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Date</label>
              <input type="date" value={voucherForm.voucherDate} onChange={(e) => setVoucherForm({ ...voucherForm, voucherDate: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Debit Head (Dr)</label>
              <select required value={voucherForm.debitHeadId} onChange={(e) => setVoucherForm({ ...voucherForm, debitHeadId: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                <option value="">Select Debit Head...</option>
                {heads.map((h) => <option key={h.id} value={h.id}>[{h.code}] {h.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Credit Head (Cr)</label>
              <select required value={voucherForm.creditHeadId} onChange={(e) => setVoucherForm({ ...voucherForm, creditHeadId: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                <option value="">Select Credit Head...</option>
                {heads.map((h) => <option key={h.id} value={h.id}>[{h.code}] {h.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Amount (₹)</label>
              <input type="number" step="0.01" min="0.01" required value={voucherForm.amount} onChange={(e) => setVoucherForm({ ...voucherForm, amount: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg font-mono font-bold" />
            </div>
            <div>
              <label className="block font-bold mb-1">Mode</label>
              <select value={voucherForm.paymentMode} onChange={(e) => setVoucherForm({ ...voucherForm, paymentMode: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg">
                <option value="CASH">Cash</option>
                <option value="BANK">Bank / Cheque</option>
                <option value="NEFT">NEFT / RTGS</option>
                <option value="UPI">UPI</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block font-bold mb-1">Party / Payee Name</label>
            <input type="text" value={voucherForm.partyName} onChange={(e) => setVoucherForm({ ...voucherForm, partyName: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg" />
          </div>
          <div>
            <label className="block font-bold mb-1">Narration</label>
            <input type="text" value={voucherForm.narration} onChange={(e) => setVoucherForm({ ...voucherForm, narration: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg" />
          </div>
          <div className="flex justify-end space-x-2 pt-2 border-t border-borderLine">
            <button type="button" onClick={() => setIsVoucherModalOpen(false)} className="px-4 py-2 rounded-lg border border-borderLine">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-primary text-white font-bold flex items-center space-x-1"><CheckCircle className="w-3.5 h-3.5" /><span>Post Voucher</span></button>
          </div>
        </form>
      </Modal>

      {/* View / Print Voucher Modal */}
      <Modal isOpen={!!selectedVoucher} onClose={() => setSelectedVoucher(null)} title={selectedVoucher?.voucher_number || 'Voucher'} maxWidth="md">
        {selectedVoucher && (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between">
              <span><strong>Type:</strong> {selectedVoucher.voucher_type}</span>
              <span><strong>Date:</strong> {String(selectedVoucher.voucher_date).slice(0, 10)}</span>
            </div>
            <div className="border border-borderLine rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-borderLine">
                  <tr><th className="p-2">Account Head</th><th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th></tr>
                </thead>
                <tbody>
                  {(selectedVoucher.lines || []).map((l: any) => (
                    <tr key={l.id} className="border-b border-borderLine last:border-0">
                      <td className="p-2">{l.account_code} — {l.account_name}</td>
                      <td className="p-2 text-right font-mono">{parseFloat(l.debit_amount) > 0 ? fmt(l.debit_amount) : ''}</td>
                      <td className="p-2 text-right font-mono">{parseFloat(l.credit_amount) > 0 ? fmt(l.credit_amount) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end space-x-2 pt-2">
              <button type="button" onClick={() => handlePrintVoucher(selectedVoucher)} className="px-4 py-2 rounded-lg bg-primary text-white font-bold flex items-center space-x-1.5">
                <Printer className="w-3.5 h-3.5" /><span>Print Voucher</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Account Head Modal */}
      <Modal isOpen={isHeadModalOpen} onClose={() => setIsHeadModalOpen(false)} title="Add Account Head" maxWidth="sm">
        <form onSubmit={handleCreateHead} className="space-y-3 text-xs">
          <div><label className="block font-bold mb-1">Account Code *</label><input required value={headForm.code} onChange={(e) => setHeadForm({ ...headForm, code: e.target.value })} placeholder="e.g. 5010" className="w-full p-2 border border-borderLine rounded-lg font-mono" /></div>
          <div><label className="block font-bold mb-1">Account Name *</label><input required value={headForm.name} onChange={(e) => setHeadForm({ ...headForm, name: e.target.value })} placeholder="e.g. Audit Fee" className="w-full p-2 border border-borderLine rounded-lg" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className="block font-bold mb-1">Group</label><select value={headForm.accountGroup} onChange={(e) => setHeadForm({ ...headForm, accountGroup: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg"><option value="ASSET">Asset</option><option value="LIABILITY">Liability</option><option value="INCOME">Income</option><option value="EXPENSE">Expense</option></select></div>
            <div><label className="block font-bold mb-1">Sub-Group</label><select value={headForm.subGroup} onChange={(e) => setHeadForm({ ...headForm, subGroup: e.target.value })} className="w-full p-2 border border-borderLine rounded-lg"><option value="ESTABLISHMENT">Establishment</option><option value="BANK">Bank</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></div>
          </div>
          <div className="flex justify-end space-x-2 pt-2"><button type="submit" className="px-4 py-2 rounded-lg bg-primary text-white font-bold">Create Head</button></div>
        </form>
      </Modal>

      {/* Edit Opening Balance Modal */}
      <Modal isOpen={isEditOpeningOpen} onClose={() => setIsEditOpeningOpen(false)} title="Edit Opening Balance" maxWidth="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!selectedHeadId) return;
            try {
              await api.put(`/accounting/heads/${selectedHeadId}`, editOpeningForm);
              setIsEditOpeningOpen(false);
              fetchHeads();
              fetchGeneralLedger(selectedHeadId);
            } catch (err: any) {
              alert(err.response?.data?.message || 'Failed to update opening balance');
            }
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="block font-bold mb-1">Opening Balance (₹)</label>
            <input
              type="number"
              step="0.01"
              required
              value={editOpeningForm.openingBalance}
              onChange={(e) => setEditOpeningForm({ ...editOpeningForm, openingBalance: e.target.value })}
              className="w-full p-2 border border-borderLine rounded-lg font-mono font-bold"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">Balance Type</label>
            <select
              value={editOpeningForm.openingType}
              onChange={(e) => setEditOpeningForm({ ...editOpeningForm, openingType: e.target.value })}
              className="w-full p-2 border border-borderLine rounded-lg"
            >
              <option value="DR">Debit (Dr)</option>
              <option value="CR">Credit (Cr)</option>
            </select>
          </div>
          <div className="flex justify-end space-x-2 pt-2">
            <button type="submit" className="px-4 py-2 rounded-lg bg-primary text-white font-bold">Save Opening Balance</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
