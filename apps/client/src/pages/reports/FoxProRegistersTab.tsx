import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { Download, RefreshCw, Printer } from 'lucide-react';

const formatCurrency = (val: number | string | undefined | null) => {
  const num = parseFloat((val ?? 0).toString());
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

type SubTab = 'daily-sales' | 'item-sales' | 'emp-sales' | 'sales-vs-pur' | 'dual-batch' | 'member-list';

export const FoxProRegistersTab: React.FC = () => {
  const [subTab, setSubTab] = useState<SubTab>('daily-sales');
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [stkHistory, setStkHistory] = useState<any[]>([]);

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [singleDate, setSingleDate] = useState(today);
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);
  const [itemCodeFilter, setItemCodeFilter] = useState('');
  const [memberCategory, setMemberCategory] = useState<'ALL' | 'M_STAFF' | 'NM_STAFF' | 'CORP'>('ALL');
  const [memberSortBy, setMemberSortBy] = useState<'EMP' | 'CS'>('EMP');

  const fetchReport = async () => {
    setLoading(true);
    try {
      let url = '';
      if (subTab === 'daily-sales') {
        url = `/reports/foxpro/daily-sales?date=${singleDate}`;
      } else if (subTab === 'item-sales') {
        url = `/reports/foxpro/item-wise-sales?fromDate=${fromDate}&toDate=${toDate}&itemCode=${encodeURIComponent(itemCodeFilter)}`;
      } else if (subTab === 'emp-sales') {
        url = `/reports/foxpro/employee-wise-sales?fromDate=${fromDate}&toDate=${toDate}`;
      } else if (subTab === 'sales-vs-pur') {
        url = `/reports/foxpro/sales-vs-purchases?fromDate=${fromDate}&toDate=${toDate}`;
      } else if (subTab === 'dual-batch') {
        url = `/reports/foxpro/dual-batch-valuation`;
      } else if (subTab === 'member-list') {
        url = `/reports/foxpro/member-list?category=${memberCategory}&sortBy=${memberSortBy}`;
      }

      const res = await api.get(url);
      if (res.data.success) {
        setRows(res.data.data || []);
        setSummary(res.data.summary || null);
        if (res.data.history) setStkHistory(res.data.history);
      }
    } catch (err) {
      console.error('FoxPro report error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [subTab]);

  const exportCsv = () => {
    if (rows.length === 0) return;
    const keys = Object.keys(rows[0]);
    const csv = [
      keys.join(','),
      ...rows.map((r) => keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CFECC_${subTab}_${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: { id: SubTab; label: string }[] = [
    { id: 'daily-sales', label: '1. Daily Sales (dlysale)' },
    { id: 'item-sales', label: '2. Item Sales & Profit (itsale)' },
    { id: 'emp-sales', label: '3. Employee-wise Sales (empsale1)' },
    { id: 'sales-vs-pur', label: '4. Sales vs Purchases (salerep)' },
    { id: 'dual-batch', label: '5. Dual-Batch Valuation (invlist)' },
    { id: 'member-list', label: '6. Member Directory (memblist)' },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-borderLine pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              subTab === t.id
                ? 'bg-navy-800 text-white shadow-xs'
                : 'bg-surface text-textSecondary border border-borderLine hover:text-navy-800 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="bg-surface p-3.5 rounded-cfecc border border-borderLine shadow-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {subTab === 'daily-sales' && (
            <div className="flex items-center space-x-2">
              <span className="font-semibold text-textSecondary">Date:</span>
              <input
                type="date"
                value={singleDate}
                onChange={(e) => setSingleDate(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs font-mono"
              />
            </div>
          )}

          {(subTab === 'item-sales' || subTab === 'emp-sales' || subTab === 'sales-vs-pur') && (
            <>
              <div className="flex items-center space-x-1.5">
                <span className="font-semibold text-textSecondary">From:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="px-2 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs font-mono"
                />
              </div>
              <div className="flex items-center space-x-1.5">
                <span className="font-semibold text-textSecondary">To:</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="px-2 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs font-mono"
                />
              </div>
            </>
          )}

          {subTab === 'item-sales' && (
            <input
              type="text"
              placeholder="Optional Item Code (e.g. 0760)"
              value={itemCodeFilter}
              onChange={(e) => setItemCodeFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs w-44"
            />
          )}

          {subTab === 'member-list' && (
            <>
              <select
                value={memberCategory}
                onChange={(e) => setMemberCategory(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs font-semibold"
              >
                <option value="ALL">All Members</option>
                <option value="M_STAFF">M Staff Only</option>
                <option value="NM_STAFF">NM Staff Only</option>
                <option value="CORP">Corp / Club Only</option>
              </select>
              <select
                value={memberSortBy}
                onChange={(e) => setMemberSortBy(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-50 border border-borderLine rounded-lg text-xs font-semibold"
              >
                <option value="EMP">Sort: Emp Code wise</option>
                <option value="CS">Sort: CS No wise (Excl. 0)</option>
              </select>
            </>
          )}

          <button
            type="button"
            onClick={fetchReport}
            disabled={loading}
            className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-primary text-white font-semibold hover:bg-primary/90 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Generate</span>
          </button>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center space-x-1 px-3 py-1.5 rounded-lg border border-borderLine bg-white hover:bg-slate-50 text-navy-800 font-semibold"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={rows.length === 0}
            className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Summary Banner */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {subTab === 'daily-sales' && (
            <>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Bills</div>
                <div className="text-lg font-black text-navy-800">{summary.totalBills}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Active Bills</div>
                <div className="text-lg font-black text-emerald-700">{summary.activeBills}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Cancelled Bills</div>
                <div className="text-lg font-black text-rose-700">{summary.cancelledBills}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Sales Amount</div>
                <div className="text-lg font-black text-navy-800">{formatCurrency(summary.totalAmount)}</div>
              </div>
            </>
          )}
          {subTab === 'item-sales' && (
            <>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Items Sold</div>
                <div className="text-lg font-black text-navy-800">{summary.itemCount}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Sale Value</div>
                <div className="text-lg font-black text-navy-800">{formatCurrency(summary.totalSaleValue)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Purchase Value</div>
                <div className="text-lg font-black text-slate-700">{formatCurrency(summary.totalPurchaseValue)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Net Profit</div>
                <div className="text-lg font-black text-emerald-700">{formatCurrency(summary.totalProfit)}</div>
              </div>
            </>
          )}
          {subTab === 'emp-sales' && (
            <>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Members Billed</div>
                <div className="text-lg font-black text-navy-800">{summary.employeeCount}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Grand Total Sales</div>
                <div className="text-lg font-black text-emerald-700">{formatCurrency(summary.grandTotal)}</div>
              </div>
            </>
          )}
          {subTab === 'sales-vs-pur' && (
            <>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Gross Sales ({summary.totalSalesBills} bills)</div>
                <div className="text-lg font-black text-navy-800">{formatCurrency(summary.totalSales)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Non-Member Sales ({summary.totalNonMemberBills})</div>
                <div className="text-lg font-black text-amber-700">{formatCurrency(summary.totalNonMember)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Net Member Sales</div>
                <div className="text-lg font-black text-emerald-700">{formatCurrency(summary.netMemberSales)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Purchases ({summary.totalPurchaseBills})</div>
                <div className="text-lg font-black text-blue-700">{formatCurrency(summary.totalPurchases)}</div>
              </div>
            </>
          )}
          {subTab === 'dual-batch' && (
            <>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Active Stock SKUs</div>
                <div className="text-lg font-black text-navy-800">{summary.itemCount}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Batch 1 + Batch 2 Sale Value</div>
                <div className="text-lg font-black text-emerald-700">{formatCurrency(summary.totalSaleValue)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Total Purchase Valuation</div>
                <div className="text-lg font-black text-navy-800">{formatCurrency(summary.totalPurchaseValue)}</div>
              </div>
              <div className="bg-surface p-3 rounded-lg border border-borderLine">
                <div className="text-textSecondary">Latest Daily Closing (STKVALUE)</div>
                <div className="text-lg font-black text-blue-700">
                  {stkHistory[0] ? formatCurrency(stkHistory[0].stock_value) : '—'}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Data Table */}
      <div className="bg-surface rounded-cfecc border border-borderLine shadow-subtle overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-100 text-slate-700 font-bold border-b border-borderLine">
            {subTab === 'daily-sales' && (
              <tr>
                <th className="p-2.5">Bill #</th>
                <th className="p-2.5">Emp No</th>
                <th className="p-2.5">CS No</th>
                <th className="p-2.5">Member / Customer</th>
                <th className="p-2.5">Mode</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5 text-right">Amount (₹)</th>
              </tr>
            )}
            {subTab === 'item-sales' && (
              <tr>
                <th className="p-2.5">Code</th>
                <th className="p-2.5">Item Name</th>
                <th className="p-2.5 text-right">Bills</th>
                <th className="p-2.5 text-right">Qty Sold</th>
                <th className="p-2.5 text-right">Sale Value (₹)</th>
                <th className="p-2.5 text-right">Pur Value (₹)</th>
                <th className="p-2.5 text-right">Profit (₹)</th>
              </tr>
            )}
            {subTab === 'emp-sales' && (
              <tr>
                <th className="p-2.5">Emp No</th>
                <th className="p-2.5">CS No</th>
                <th className="p-2.5">Employee Name</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5 text-right">Bills</th>
                <th className="p-2.5 text-right">Total Sales (₹)</th>
              </tr>
            )}
            {subTab === 'sales-vs-pur' && (
              <tr>
                <th className="p-2.5">Date</th>
                <th className="p-2.5 text-right">Sales Bills</th>
                <th className="p-2.5 text-right">Gross Sales (₹)</th>
                <th className="p-2.5 text-right">Non-Member (₹)</th>
                <th className="p-2.5 text-right">Pur Bills</th>
                <th className="p-2.5 text-right">Purchases (₹)</th>
              </tr>
            )}
            {subTab === 'dual-batch' && (
              <tr>
                <th className="p-2.5">Code</th>
                <th className="p-2.5">Item Name</th>
                <th className="p-2.5 text-right">Qty 1</th>
                <th className="p-2.5 text-right">S.Rate 1</th>
                <th className="p-2.5 text-right">S.Val 1</th>
                <th className="p-2.5 text-right">Qty 2</th>
                <th className="p-2.5 text-right">S.Rate 2</th>
                <th className="p-2.5 text-right">S.Val 2</th>
                <th className="p-2.5 text-right">Pur Val</th>
              </tr>
            )}
            {subTab === 'member-list' && (
              <tr>
                <th className="p-2.5">Emp No</th>
                <th className="p-2.5">CS No</th>
                <th className="p-2.5">Member Name</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5 text-right">Credit Limit</th>
                <th className="p-2.5 text-right">Outstanding</th>
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-borderLine">
            {loading ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-textSecondary">Loading report...</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-textSecondary">No records found for selected filters.</td>
              </tr>
            ) : (
              rows.map((r, idx) => {
                if (subTab === 'daily-sales') {
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold text-navy-800">{r.invoice_number}</td>
                      <td className="p-2.5 font-mono">{r.employee_code || '—'}</td>
                      <td className="p-2.5 font-mono">{r.cs_no || '—'}</td>
                      <td className="p-2.5 font-semibold">{r.member_name}</td>
                      <td className="p-2.5">{r.payment_mode}</td>
                      <td className="p-2.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          r.payment_status === 'CANCELLED' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {r.payment_status}
                        </span>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold">{formatCurrency(r.total_amount)}</td>
                    </tr>
                  );
                }
                if (subTab === 'item-sales') {
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold">{r.item_code}</td>
                      <td className="p-2.5 font-semibold">{r.item_name}</td>
                      <td className="p-2.5 text-right font-mono">{r.bill_count}</td>
                      <td className="p-2.5 text-right font-mono">{parseFloat(r.total_qty).toFixed(3)}</td>
                      <td className="p-2.5 text-right font-mono font-bold">{formatCurrency(r.sale_value)}</td>
                      <td className="p-2.5 text-right font-mono">{formatCurrency(r.purchase_value)}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-emerald-700">{formatCurrency(r.net_profit)}</td>
                    </tr>
                  );
                }
                if (subTab === 'emp-sales') {
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold">{r.employee_code}</td>
                      <td className="p-2.5 font-mono">{r.cs_no || '—'}</td>
                      <td className="p-2.5 font-semibold">{r.employee_name}</td>
                      <td className="p-2.5">{r.category === 'STAFF' ? 'M Staff' : r.category === 'WORKER' ? 'NM Staff' : 'Corp / Club'}</td>
                      <td className="p-2.5 text-right font-mono">{r.bill_count}</td>
                      <td className="p-2.5 text-right font-mono font-bold">{formatCurrency(r.total_sales)}</td>
                    </tr>
                  );
                }
                if (subTab === 'sales-vs-pur') {
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold">{r.date}</td>
                      <td className="p-2.5 text-right font-mono">{r.salesBills}</td>
                      <td className="p-2.5 text-right font-mono font-bold">{formatCurrency(r.salesAmount)}</td>
                      <td className="p-2.5 text-right font-mono text-amber-700">{formatCurrency(r.nonMemberAmount)}</td>
                      <td className="p-2.5 text-right font-mono">{r.purchaseBills}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-blue-700">{formatCurrency(r.purchaseAmount)}</td>
                    </tr>
                  );
                }
                if (subTab === 'dual-batch') {
                  return (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold">{r.item_code}</td>
                      <td className="p-2.5 font-semibold">{r.name}</td>
                      <td className="p-2.5 text-right font-mono">{parseFloat(r.batch1_qty).toFixed(3)}</td>
                      <td className="p-2.5 text-right font-mono">{formatCurrency(r.batch1_rate)}</td>
                      <td className="p-2.5 text-right font-mono font-semibold">{formatCurrency(r.batch1_sale_val)}</td>
                      <td className="p-2.5 text-right font-mono">{parseFloat(r.batch2_qty).toFixed(3)}</td>
                      <td className="p-2.5 text-right font-mono">{formatCurrency(r.batch2_rate)}</td>
                      <td className="p-2.5 text-right font-mono font-semibold">{formatCurrency(r.batch2_sale_val)}</td>
                      <td className="p-2.5 text-right font-mono text-slate-600">
                        {formatCurrency(parseFloat(r.batch1_pur_val || 0) + parseFloat(r.batch2_pur_val || 0))}
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="p-2.5 font-mono font-bold">{r.employee_code}</td>
                    <td className="p-2.5 font-mono">{r.cs_no || '—'}</td>
                    <td className="p-2.5 font-semibold">{r.full_name}</td>
                    <td className="p-2.5">{r.category === 'STAFF' ? 'M Staff' : r.category === 'WORKER' ? 'NM Staff' : 'Corp / Club'}</td>
                    <td className="p-2.5 text-right font-mono">{formatCurrency(r.credit_limit)}</td>
                    <td className="p-2.5 text-right font-mono font-bold">{formatCurrency(r.current_outstanding)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
