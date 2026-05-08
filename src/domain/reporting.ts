import type {
  Account,
  BalanceSheetReport,
  CompanySettings,
  ProfitAndLossReport,
  ReportRow,
  Transaction,
} from './types';

const cents = (value: number) => Math.round(value * 100) / 100;

const yearFromDate = (date: string) => new Date(`${date}T00:00:00`).getFullYear();

const inSelectedYear = (transaction: Transaction, year: number) =>
  yearFromDate(transaction.date) === year;

const throughYearEnd = (transaction: Transaction, year: number) =>
  new Date(`${transaction.date}T00:00:00`) <= new Date(`${year}-12-31T23:59:59`);

const amountForAccount = (transaction: Transaction, account: Account) => {
  if (account.type === 'income') {
    return transaction.amount;
  }

  if (account.type === 'expense') {
    return -transaction.amount;
  }

  if (account.type === 'asset') {
    return transaction.amount;
  }

  return transaction.amount;
};

const rowsFor = (
  accounts: Account[],
  transactions: Transaction[],
  type: Account['type'],
  predicate: (transaction: Transaction) => boolean,
): ReportRow[] =>
  accounts
    .filter((account) => account.type === type)
    .map((account) => ({
      accountId: account.id,
      accountName: account.name,
      amount: cents(
        transactions
          .filter(
            (transaction) =>
              transaction.accountId === account.id && predicate(transaction),
          )
          .reduce((sum, transaction) => sum + amountForAccount(transaction, account), 0),
      ),
    }))
    .filter((row) => row.amount !== 0);

export const buildProfitAndLossReport = (
  transactions: Transaction[],
  accounts: Account[],
  year: number,
): ProfitAndLossReport => {
  const selectedYearTransactions = transactions.filter((transaction) =>
    inSelectedYear(transaction, year),
  );
  const revenue = rowsFor(accounts, selectedYearTransactions, 'income', () => true);
  const expenses = rowsFor(accounts, selectedYearTransactions, 'expense', () => true);
  const uncategorizedTransactions = selectedYearTransactions.filter(
    (transaction) => !transaction.accountId,
  );
  const totalRevenue = cents(revenue.reduce((sum, row) => sum + row.amount, 0));
  const totalExpenses = cents(expenses.reduce((sum, row) => sum + row.amount, 0));
  const uncategorizedTotal = cents(
    uncategorizedTransactions.reduce((sum, transaction) => sum + transaction.amount, 0),
  );

  return {
    year,
    revenue,
    expenses,
    totalRevenue,
    totalExpenses,
    netIncome: cents(totalRevenue - totalExpenses),
    uncategorizedTotal,
    uncategorizedCount: uncategorizedTransactions.length,
  };
};

const addOpeningBalances = (
  rows: ReportRow[],
  accounts: Account[],
  settings: CompanySettings,
  type: Account['type'],
): ReportRow[] => {
  const rowByAccount = new Map(rows.map((row) => [row.accountId, row]));

  accounts
    .filter((account) => account.type === type)
    .forEach((account) => {
      const openingBalance = settings.openingBalances[account.id] ?? 0;
      if (openingBalance === 0) {
        return;
      }

      const existing = rowByAccount.get(account.id);
      if (existing) {
        existing.amount = cents(existing.amount + openingBalance);
      } else {
        rows.push({
          accountId: account.id,
          accountName: account.name,
          amount: cents(openingBalance),
        });
      }
    });

  return rows.filter((row) => row.amount !== 0);
};

export const buildBalanceSheetReport = (
  transactions: Transaction[],
  accounts: Account[],
  settings: CompanySettings,
  year: number,
): BalanceSheetReport => {
  const datedTransactions = transactions.filter((transaction) =>
    throughYearEnd(transaction, year),
  );
  const selectedYearTransactions = transactions.filter((transaction) =>
    inSelectedYear(transaction, year),
  );
  const bankAccount = accounts.find((account) => account.id === 'bank-cash');
  const categorizedCashActivity = cents(
    datedTransactions
      .filter((transaction) => transaction.accountId)
      .reduce((sum, transaction) => sum + transaction.amount, 0),
  );
  const assets = addOpeningBalances(
    bankAccount && categorizedCashActivity !== 0
      ? [
          {
            accountId: bankAccount.id,
            accountName: bankAccount.name,
            amount: categorizedCashActivity,
          },
        ]
      : [],
    accounts,
    settings,
    'asset',
  );
  const liabilities = addOpeningBalances(
    rowsFor(accounts, datedTransactions, 'liability', () => true),
    accounts,
    settings,
    'liability',
  );
  const equity = addOpeningBalances(
    rowsFor(accounts, datedTransactions, 'equity', () => true),
    accounts,
    settings,
    'equity',
  );
  const profitAndLoss = buildProfitAndLossReport(transactions, accounts, year);
  const uncategorizedTransactions = selectedYearTransactions.filter(
    (transaction) => !transaction.accountId,
  );

  if (profitAndLoss.netIncome !== 0) {
    equity.push({
      accountId: 'current-year-net-income',
      accountName: 'Current-Year Net Income',
      amount: profitAndLoss.netIncome,
    });
  }

  const totalAssets = cents(assets.reduce((sum, row) => sum + row.amount, 0));
  const totalLiabilities = cents(liabilities.reduce((sum, row) => sum + row.amount, 0));
  const totalEquity = cents(equity.reduce((sum, row) => sum + row.amount, 0));

  return {
    year,
    assets,
    liabilities,
    equity,
    currentYearNetIncome: profitAndLoss.netIncome,
    uncategorizedTotal: cents(
      uncategorizedTransactions.reduce((sum, transaction) => sum + transaction.amount, 0),
    ),
    uncategorizedCount: uncategorizedTransactions.length,
    totalAssets,
    totalLiabilities,
    totalEquity,
    balanceCheck: cents(totalAssets - totalLiabilities - totalEquity),
  };
};
