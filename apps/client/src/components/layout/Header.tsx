import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../lib/api.js';
import { Search, ShoppingCart, LogOut, User as UserIcon, Bell, Package, Receipt, Users, X } from 'lucide-react';

interface HeaderProps {
  collapsed: boolean;
}

export const Header: React.FC<HeaderProps> = ({ collapsed }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ employees: any[]; items: any[]; bills: any[] }>({
    employees: [],
    items: [],
    bills: [],
  });
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults({ employees: [], items: [], bills: [] });
      setIsOpen(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await api.get(`/dashboard/global-search?q=${encodeURIComponent(trimmed)}`);
        if (res.data.success) {
          setResults({
            employees: res.data.employees || [],
            items: res.data.items || [],
            bills: res.data.bills || [],
          });
          setIsOpen(true);
        }
      } catch (err) {
        console.error('Global search error:', err);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query]);

  const hasResults =
    results.employees.length > 0 || results.items.length > 0 || results.bills.length > 0;

  return (
    <header
      className={`fixed top-0 right-0 z-30 h-16 bg-surface border-b border-borderLine transition-all duration-300 flex items-center justify-between px-6 print:hidden ${
        collapsed ? 'left-20' : 'left-64'
      }`}
    >
      {/* Global Search Bar */}
      <div ref={searchBoxRef} className="relative flex items-center w-72 sm:w-80 lg:w-96">
        <div className="relative w-full">
          <Search className="w-4 h-4 text-textSecondary absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => {
              if (query.trim().length >= 2) setIsOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setIsOpen(false);
            }}
            placeholder="Search items, employee ID, bill no..."
            className="w-full pl-9 pr-8 py-1.5 text-xs bg-slate-50 border border-borderLine rounded-lg focus:outline-none focus:ring-1 focus:ring-primary focus:bg-white transition-all"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setIsOpen(false);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Live Global Search Dropdown */}
        {isOpen && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-borderLine rounded-xl shadow-xl z-50 max-h-96 overflow-y-auto divide-y divide-borderLine text-xs">
            {isSearching ? (
              <div className="p-4 text-center text-textSecondary">Searching...</div>
            ) : !hasResults ? (
              <div className="p-4 text-center text-textSecondary">
                No items, employees, or bills matching &ldquo;{query}&rdquo;
              </div>
            ) : (
              <>
                {results.employees.length > 0 && (
                  <div className="p-1.5">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase text-textSecondary flex items-center gap-1">
                      <Users className="w-3 h-3 text-primary" />
                      <span>Employees / Members</span>
                    </div>
                    {results.employees.map((e) => (
                      <button
                        key={`emp-${e.id}`}
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          navigate(`/employees/${e.id}`);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <div>
                          <span className="font-bold text-navy-800">
                            {e.first_name} {e.last_name !== '.' ? e.last_name : ''}
                          </span>
                          <span className="ml-1.5 font-mono text-[10px] text-primary">
                            ({e.employee_code}{e.cs_no ? ` · CS#${e.cs_no}` : ''})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-slate-600">
                          ₹{parseFloat(e.current_outstanding || 0).toFixed(2)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {results.items.length > 0 && (
                  <div className="p-1.5">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase text-textSecondary flex items-center gap-1">
                      <Package className="w-3 h-3 text-emerald-600" />
                      <span>Store Items</span>
                    </div>
                    {results.items.map((it) => (
                      <button
                        key={`itm-${it.id}`}
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          navigate('/items');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <div>
                          <span className="font-mono font-bold text-primary mr-1.5">[{it.item_code}]</span>
                          <span className="font-semibold text-navy-800">{it.name}</span>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-700 font-bold">
                          ₹{parseFloat(it.selling_price || 0).toFixed(2)} (Stk: {parseFloat(it.current_stock || 0).toFixed(0)})
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {results.bills.length > 0 && (
                  <div className="p-1.5">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase text-textSecondary flex items-center gap-1">
                      <Receipt className="w-3 h-3 text-amber-600" />
                      <span>Sales Bills / Invoices</span>
                    </div>
                    {results.bills.map((b) => (
                      <button
                        key={`bill-${b.id}`}
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          navigate('/sales');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <div>
                          <span className="font-mono font-bold text-navy-800 mr-1.5">{b.invoice_number}</span>
                          <span className="text-slate-600">{b.customer_name || 'Walk-in'}</span>
                        </div>
                        <span className="font-mono text-[11px] font-bold text-navy-800">
                          ₹{parseFloat(b.total_amount || 0).toFixed(2)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Right Actions */}
      <div className="flex items-center space-x-3">
        {/* Quick POS Button */}
        <button
          onClick={() => navigate('/pos')}
          className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold hover:bg-primary-hover shadow-subtle transition-all"
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          <span>New Sale</span>
        </button>

        {/* Notifications */}
        <button className="p-2 rounded-lg text-textSecondary hover:bg-slate-100 hover:text-textPrimary transition-colors relative">
          <Bell className="w-4 h-4" />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-amber-500 rounded-full" />
        </button>

        <div className="h-6 w-px bg-borderLine" />

        {/* User Profile */}
        <div className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded-full bg-navy-800 text-white flex items-center justify-center font-bold text-xs uppercase shadow-sm">
            {user?.fullName?.charAt(0) || <UserIcon className="w-4 h-4" />}
          </div>
          <div className="hidden sm:block text-left">
            <div className="text-xs font-bold text-navy-800 leading-tight truncate max-w-[140px] flex items-center space-x-1.5">
              <span>{user?.fullName || 'User'}</span>
            </div>
            <div className="text-[10px] leading-tight font-medium mt-0.5">
              {user?.roleCode === 'SUPER_ADMIN' ? (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-purple-50 text-purple-700 border border-purple-200 font-mono">
                  SUPER ADMIN
                </span>
              ) : user?.roleCode === 'STORE_MANAGER' ? (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-blue-50 text-primary border border-blue-200 font-mono">
                  STORE MANAGER
                </span>
              ) : user?.roleCode === 'CASHIER' ? (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200 font-mono">
                  POS CASHIER
                </span>
              ) : (
                <span className="text-textSecondary font-mono">{user?.roleName || user?.roleCode}</span>
              )}
            </div>
          </div>
        </div>

        {/* Logout */}
        <button
          onClick={logout}
          title="Sign Out"
          className="p-1.5 text-textSecondary hover:text-status-danger hover:bg-rose-50 rounded-lg transition-colors"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};

