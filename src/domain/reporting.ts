import type {
  Account,
  BalanceSheetReport,
  CompanySettings,
  ProfitAndLossReport,
  ReportRow,
  Transaction,
} from './types';
import { defaultSourceAccountId, transferAccountId } from './accounts';
import { roundToCents } from './money';

// A fiscal year named `Y` runs from Y/startMonth/1 up to (Y+1)/startMonth/1.
// When startMonth is 1 (the default), this matches the calendar year.
export const fiscalYearOf = (date: string, startMonth: number): number => {
  const parsed = new Date(`${date}T00:00:00`);
  const month = parsed.getMonth() + 1;
  const year = parsed.getFullYear();
  return month >= startMonth ? year : year - 1;
};

const inSelectedYear = (
  transaction: Transaction,
  year: number,
  startMonth: number,
) => fiscalYearOf(transaction.date, startMonth) === year;

const throughYearEnd = (
  transaction: Transaction,
  year: number,
  startMonth: number,
) => fiscalYearOf(transaction.date, startMonth) <= year;

const amountForAccount = (transaction: Transaction, account: Account) => {
  // Expenses are recorded from the bank's perspective (negative amounts hitting
  // cash) but reported as positive figures on the P&L; every other account type
  // takes the raw signed amount.
  if (account.type === 'expense') {
    return -transaction.amount;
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
    .filter((account) => account.type === type && !account.sourceAccountType)
    .map((account) => ({
      accountId: account.id,
      accountName: account.name,
      amount: roundToCents(
        transactions
          .filter(
            (transaction) =>
              transaction.accountId === account.id && predicate(transaction),
          )
          .reduce((sum, transaction) => sum + amountForAccount(transaction, account), 0),
      ),
    }))
    .filter((row) => row.amount !== 0);

const sourceAccountAmount = (transaction: Transaction, sourceAccount: Account) => {
  if (sourceAccount.sourceAccountType === 'credit-card') {
    return -transaction.amount;
  }

  return transaction.amount;
};

const sourceAccountRowsFor = (
  accounts: Account[],
  transactions: Transaction[],
  type: Account['type'],
): ReportRow[] =>
  accounts
    .filter((account) => account.type === type && account.sourceAccountType)
    .map((account) => ({
      accountId: account.id,
      accountName: account.name,
      amount: roundToCents(
        transactions
          .filter(
            (transaction) =>
              (transaction.sourceAccountId ?? defaultSourceAccountId) === account.id,
          )
          .reduce(
            (sum, transaction) => sum + sourceAccountAmount(transaction, account),
            0,
          ),
      ),
    }))
    .filter((row) => row.amount !== 0);

const isValidTransferMatch = (
  transaction: Transaction,
  transferGroups: Map<string, Transaction[]>,
) => {
  if (!transaction.transferMatchId) {
    return false;
  }

  const group = transferGroups.get(transaction.transferMatchId) ?? [];
  if (group.length !== 2) {
    return false;
  }

  const [first, second] = group;
  return (
    roundToCents(first.amount + second.amount) === 0 &&
    (first.sourceAccountId ?? defaultSourceAccountId) !==
      (second.sourceAccountId ?? defaultSourceAccountId)
  );
};

export const buildProfitAndLossReport = (
  transactions: Transaction[],
  accounts: Account[],
  settings: CompanySettings,
  year: number,
): ProfitAndLossReport => {
  const selectedYearTransactions = transactions.filter((transaction) =>
    inSelectedYear(transaction, year, settings.taxYearStartMonth),
  );
  const reportableTransactions = selectedYearTransactions.filter(
    (transaction) => transaction.accountId !== transferAccountId,
  );
  const revenue = rowsFor(accounts, reportableTransactions, 'income', () => true);
  const expenses = rowsFor(accounts, reportableTransactions, 'expense', () => true);
  const uncategorizedTransactions = selectedYearTransactions.filter(
    (transaction) => !transaction.accountId,
  );
  const totalRevenue = roundToCents(revenue.reduce((sum, row) => sum + row.amount, 0));
  const totalExpenses = roundToCents(expenses.reduce((sum, row) => sum + row.amount, 0));
  const uncategorizedTotal = roundToCents(
    uncategorizedTransactions.reduce((sum, transaction) => sum + transaction.amount, 0),
  );

  return {
    year,
    revenue,
    expenses,
    totalRevenue,
    totalExpenses,
    netIncome: roundToCents(totalRevenue - totalExpenses),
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
      rowByAccount.set(account.id, {
        accountId: account.id,
        accountName: existing?.accountName ?? account.name,
        amount: roundToCents((existing?.amount ?? 0) + openingBalance),
      });
    });

  return Array.from(rowByAccount.values()).filter((row) => row.amount !== 0);
};

export const buildBalanceSheetReport = (
  transactions: Transaction[],
  accounts: Account[],
  settings: CompanySettings,
  year: number,
): BalanceSheetReport => {
  const datedTransactions = transactions.filter((transaction) =>
    throughYearEnd(transaction, year, settings.taxYearStartMonth),
  );
  const selectedYearTransactions = transactions.filter((transaction) =>
    inSelectedYear(transaction, year, settings.taxYearStartMonth),
  );
  const assets = addOpeningBalances(
    sourceAccountRowsFor(accounts, datedTransactions, 'asset'),
    accounts,
    settings,
    'asset',
  );
  const liabilities = addOpeningBalances(
    [
      ...sourceAccountRowsFor(accounts, datedTransactions, 'liability'),
      ...rowsFor(accounts, datedTransactions, 'liability', () => true),
    ],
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
  const profitAndLoss = buildProfitAndLossReport(transactions, accounts, settings, year);
  // Count uncategorized rows across the full dated range, not just the selected
  // fiscal year. A prior-year uncategorized row still hits cashActivity, so it
  // would otherwise produce a non-zero balanceCheck without any in-app warning.
  const uncategorizedTransactions = datedTransactions.filter(
    (transaction) => !transaction.accountId,
  );
  const transferGroups = datedTransactions
    .filter(
      (transaction) =>
        transaction.accountId === transferAccountId && transaction.transferMatchId,
    )
    .reduce((groups, transaction) => {
      const transferMatchId = transaction.transferMatchId as string;
      groups.set(transferMatchId, [...(groups.get(transferMatchId) ?? []), transaction]);
      return groups;
    }, new Map<string, Transaction[]>());
  const unmatchedTransfers = datedTransactions.filter(
    (transaction) =>
      transaction.accountId === transferAccountId &&
      !isValidTransferMatch(transaction, transferGroups),
  );

  if (profitAndLoss.netIncome !== 0) {
    equity.push({
      accountId: 'current-year-net-income',
      accountName: 'Current-Year Net Income',
      amount: profitAndLoss.netIncome,
    });
  }

  const totalAssets = roundToCents(assets.reduce((sum, row) => sum + row.amount, 0));
  const totalLiabilities = roundToCents(
    liabilities.reduce((sum, row) => sum + row.amount, 0),
  );
  const totalEquity = roundToCents(equity.reduce((sum, row) => sum + row.amount, 0));

  return {
    year,
    assets,
    liabilities,
    equity,
    currentYearNetIncome: profitAndLoss.netIncome,
    uncategorizedTotal: roundToCents(
      uncategorizedTransactions.reduce((sum, transaction) => sum + transaction.amount, 0),
    ),
    uncategorizedCount: uncategorizedTransactions.length,
    unmatchedTransferTotal: roundToCents(
      unmatchedTransfers.reduce((sum, transaction) => sum + transaction.amount, 0),
    ),
    unmatchedTransferCount: unmatchedTransfers.length,
    totalAssets,
    totalLiabilities,
    totalEquity,
    balanceCheck: roundToCents(totalAssets - totalLiabilities - totalEquity),
  };
};
