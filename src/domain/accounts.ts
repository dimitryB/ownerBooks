import type { Account } from './types';

export const accounts: Account[] = [
  {
    id: 'checking-cash',
    name: 'Checking',
    type: 'asset',
    normalBalance: 'debit',
    reportSection: 'assets',
    sourceAccountType: 'checking',
  },
  {
    id: 'savings-cash',
    name: 'Savings',
    type: 'asset',
    normalBalance: 'debit',
    reportSection: 'assets',
    sourceAccountType: 'savings',
  },
  {
    id: 'credit-card-payable',
    name: 'Credit Card Payable',
    type: 'liability',
    normalBalance: 'credit',
    reportSection: 'liabilities',
    sourceAccountType: 'credit-card',
  },
  {
    id: 'transfer-between-accounts',
    name: 'Transfer Between Accounts',
    type: 'transfer',
    normalBalance: 'debit',
    reportSection: 'none',
  },
  {
    id: 'consulting-income',
    name: 'Consulting / Service Income',
    type: 'income',
    normalBalance: 'credit',
    reportSection: 'revenue',
    taxCategory: 'Gross receipts',
  },
  {
    id: 'other-income',
    name: 'Other Income',
    type: 'income',
    normalBalance: 'credit',
    reportSection: 'revenue',
  },
  {
    id: 'software-expense',
    name: 'Software & Subscriptions',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'office-expense',
    name: 'Office Expense',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'meals-expense',
    name: 'Meals',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'travel-expense',
    name: 'Travel',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'professional-fees',
    name: 'Professional Fees',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'payroll-tax-expense',
    name: 'Payroll Tax Expense',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'taxes-payable',
    name: 'Taxes Payable',
    type: 'liability',
    normalBalance: 'credit',
    reportSection: 'liabilities',
  },
  {
    id: 'shareholder-contribution',
    name: 'Shareholder Contribution',
    type: 'equity',
    normalBalance: 'credit',
    reportSection: 'equity',
  },
  {
    id: 'shareholder-distribution',
    name: 'Shareholder Distribution',
    type: 'equity',
    normalBalance: 'debit',
    reportSection: 'equity',
  },
  {
    id: 'retained-earnings',
    name: 'Retained Earnings',
    type: 'equity',
    normalBalance: 'credit',
    reportSection: 'equity',
  },
];

export const accountById = new Map(accounts.map((account) => [account.id, account]));

export const balanceSheetAccounts = accounts.filter((account) =>
  ['asset', 'liability', 'equity'].includes(account.type),
);

export const categorizationAccounts = accounts.filter(
  (account) => account.id !== 'retained-earnings' && !account.sourceAccountType,
);

export const sourceAccounts = accounts.filter((account) => account.sourceAccountType);

export const defaultSourceAccountId = 'checking-cash';

export const transferAccountId = 'transfer-between-accounts';
