import type {
  Account,
  CustomAccount,
  CustomAccountType,
  NormalBalance,
  ReportSection,
  Transaction,
} from './types';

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
    id: 'bank-interest-income',
    name: 'Bank Interest',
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
    id: 'bank-fees-expense',
    name: 'Bank Fees',
    type: 'expense',
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
  {
    id: 'contractor-pay-expense',
    name: 'Contractor Pay',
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

const accountTypeDefaults: Record<
  CustomAccountType,
  { normalBalance: NormalBalance; reportSection: ReportSection }
> = {
  liability: {
    normalBalance: 'credit',
    reportSection: 'liabilities',
  },
  equity: {
    normalBalance: 'credit',
    reportSection: 'equity',
  },
  income: {
    normalBalance: 'credit',
    reportSection: 'revenue',
  },
  expense: {
    normalBalance: 'debit',
    reportSection: 'expenses',
  },
};

export const customAccountTypes: CustomAccountType[] = [
  'income',
  'expense',
  'liability',
  'equity',
];

export const accountTypeLabels: Record<CustomAccountType, string> = {
  income: 'Income',
  expense: 'Expense',
  liability: 'Liability',
  equity: 'Equity',
};

interface AccountSettings {
  accountNameOverrides?: Record<string, string>;
  customAccounts?: CustomAccount[];
}

const customAccountToAccount = (customAccount: CustomAccount): Account => {
  const defaults = accountTypeDefaults[customAccount.type];

  return {
    id: customAccount.id,
    name: customAccount.name.trim() || 'Untitled Account',
    type: customAccount.type,
    normalBalance: defaults.normalBalance,
    reportSection: defaults.reportSection,
  };
};

export const buildAccounts = (settings: AccountSettings): Account[] => {
  const usedIds = new Set(accounts.map((account) => account.id));
  const customizedAccounts = accounts.map((account) => ({
    ...account,
    name: settings.accountNameOverrides?.[account.id]?.trim() || account.name,
  }));
  const customAccounts = (settings.customAccounts ?? [])
    .filter((customAccount) => {
      if (usedIds.has(customAccount.id)) {
        return false;
      }
      usedIds.add(customAccount.id);
      return true;
    })
    .map(customAccountToAccount);

  return [...customizedAccounts, ...customAccounts];
};

export const accountById = new Map(accounts.map((account) => [account.id, account]));

export const balanceSheetAccountsFor = (chartAccounts: Account[]) =>
  chartAccounts.filter((account) =>
    ['asset', 'liability', 'equity'].includes(account.type),
  );

export const categorizationAccountsFor = (chartAccounts: Account[]) =>
  chartAccounts.filter(
    (account) => account.id !== 'retained-earnings' && !account.sourceAccountType,
  );

export const sourceAccountsFor = (chartAccounts: Account[]) =>
  chartAccounts.filter((account) => account.sourceAccountType);

export const balanceSheetAccounts = balanceSheetAccountsFor(accounts);

export const categorizationAccounts = categorizationAccountsFor(accounts);

export const sourceAccounts = sourceAccountsFor(accounts);

export const defaultSourceAccountId = 'checking-cash';

export const transferAccountId = 'transfer-between-accounts';

export const sourceAccountIdFor = (
  transaction: Pick<Transaction, 'sourceAccountId'>,
) => transaction.sourceAccountId ?? defaultSourceAccountId;
