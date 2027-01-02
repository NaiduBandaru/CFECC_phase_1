import { pgTable, text, serial, timestamp, boolean, integer, numeric, date } from 'drizzle-orm/pg-core';
import { employees } from './employees.js';

export const accountHeads = pgTable('account_heads', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  accountGroup: text('account_group').notNull(), // 'ASSET', 'LIABILITY', 'INCOME', 'EXPENSE'
  subGroup: text('sub_group').default('OTHER').notNull(), // 'CASH', 'BANK', 'ESTABLISHMENT', 'STOCK', 'DEBTORS', 'CREDITORS', 'CAPITAL', 'LOAN', 'DEPOSIT', 'SALES', 'PURCHASE', 'OTHER'
  openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).default('0.00').notNull(),
  openingType: text('opening_type').default('DR').notNull(), // 'DR', 'CR'
  isSystem: boolean('is_system').default(false).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const accountVouchers = pgTable('account_vouchers', {
  id: serial('id').primaryKey(),
  voucherNumber: text('voucher_number').notNull().unique(), // 'RV-2026-0001', 'PV-2026-0001', 'CV-2026-0001', 'JV-2026-0001'
  voucherDate: date('voucher_date').notNull(),
  voucherType: text('voucher_type').notNull(), // 'RECEIPT', 'PAYMENT', 'CONTRA', 'JOURNAL'
  narration: text('narration'),
  partyType: text('party_type'), // 'EMPLOYEE', 'VENDOR', 'CONTRACT_JOB', 'OTHER'
  partyId: integer('party_id'),
  partyName: text('party_name'),
  paymentMode: text('payment_mode').default('CASH').notNull(), // 'CASH', 'BANK', 'CHEQUE', 'NEFT', 'UPI'
  referenceNo: text('reference_no'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).default('0.00').notNull(),
  createdBy: integer('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const accountVoucherLines = pgTable('account_voucher_lines', {
  id: serial('id').primaryKey(),
  voucherId: integer('voucher_id').notNull().references(() => accountVouchers.id, { onDelete: 'cascade' }),
  accountHeadId: integer('account_head_id').notNull().references(() => accountHeads.id),
  debitAmount: numeric('debit_amount', { precision: 14, scale: 2 }).default('0.00').notNull(),
  creditAmount: numeric('credit_amount', { precision: 14, scale: 2 }).default('0.00').notNull(),
  lineNarration: text('line_narration'),
});

export const memberSchemeAccounts = pgTable('member_scheme_accounts', {
  id: serial('id').primaryKey(),
  employeeId: integer('employee_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
  schemeType: text('scheme_type').notNull(), // 'SHARE_CAPITAL', 'THRIFT', 'ADD_THRIFT', 'FIXED_DEPOSIT', 'HOMENEEDS_LOAN', 'HOMENEEDS_DEPOSIT_10', 'VEHICLE_LOAN', 'VEHICLE_DEPOSIT_10'
  accountNo: text('account_no'),
  principalAmount: numeric('principal_amount', { precision: 12, scale: 2 }).default('0.00').notNull(),
  interestRate: numeric('interest_rate', { precision: 5, scale: 2 }).default('0.00').notNull(),
  monthlyInstallment: numeric('monthly_installment', { precision: 12, scale: 2 }).default('0.00').notNull(),
  currentBalance: numeric('current_balance', { precision: 12, scale: 2 }).default('0.00').notNull(),
  startDate: date('start_date'),
  maturityDate: date('maturity_date'),
  status: text('status').default('ACTIVE').notNull(),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const memberSchemeTransactions = pgTable('member_scheme_transactions', {
  id: serial('id').primaryKey(),
  employeeId: integer('employee_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
  schemeType: text('scheme_type').notNull(),
  txDate: date('tx_date').notNull(),
  txType: text('tx_type').notNull(), // 'OPENING', 'DEPOSIT', 'WITHDRAWAL', 'LOAN_DISBURSE', 'RECOVERY', 'INTEREST'
  debitAmount: numeric('debit_amount', { precision: 12, scale: 2 }).default('0.00').notNull(),
  creditAmount: numeric('credit_amount', { precision: 12, scale: 2 }).default('0.00').notNull(),
  balanceAfter: numeric('balance_after', { precision: 12, scale: 2 }).default('0.00').notNull(),
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  createdBy: integer('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
