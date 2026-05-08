import { describe, expect, it } from 'vitest';
import { accounts } from './accounts';
import {
  buildBalanceSheetReport,
  buildProfitAndLossReport,
} from './reporting';
import type { CompanySettings, Transaction } from './types';

const transaction = (
  id: string,
  date: string,
  amount: number,
  accountId?: string,
): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date,
  description: id,
  amount,
  accountId,
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const settings: CompanySettings = {
  companyName: 'Test Co',
  taxYearStartMonth: 1,
  openingBalances: {},
};

describe('buildProfitAndLossReport', () => {
  it('totals income, expenses, net income, and uncategorized rows', () => {
    const report = buildProfitAndLossReport(
      [
        transaction('income', '2026-03-01', 1000, 'consulting-income'),
        transaction('software', '2026-03-02', -125.5, 'software-expense'),
        transaction('uncategorized', '2026-03-03', -25),
        transaction('prior-year', '2025-03-01', 500, 'consulting-income'),
      ],
      accounts,
      2026,
    );

    expect(report.totalRevenue).toBe(1000);
    expect(report.totalExpenses).toBe(125.5);
    expect(report.netIncome).toBe(874.5);
    expect(report.uncategorizedCount).toBe(1);
    expect(report.uncategorizedTotal).toBe(-25);
  });
});

describe('buildBalanceSheetReport', () => {
  it('includes current-year net income, contributions, and distributions in equity', () => {
    const report = buildBalanceSheetReport(
      [
        transaction('income', '2026-03-01', 1000, 'consulting-income'),
        transaction('software', '2026-03-02', -200, 'software-expense'),
        transaction('contribution', '2026-03-03', 500, 'shareholder-contribution'),
        transaction('distribution', '2026-03-04', -100, 'shareholder-distribution'),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.totalAssets).toBe(1200);
    expect(report.currentYearNetIncome).toBe(800);
    expect(report.totalEquity).toBe(1200);
    expect(report.balanceCheck).toBe(0);
  });

  it('adds opening balances to balance sheet accounts', () => {
    const report = buildBalanceSheetReport(
      [transaction('income', '2026-03-01', 100, 'consulting-income')],
      accounts,
      {
        ...settings,
        openingBalances: {
          'bank-cash': 1000,
          'retained-earnings': 1000,
        },
      },
      2026,
    );

    expect(report.totalAssets).toBe(1100);
    expect(report.totalEquity).toBe(1100);
    expect(report.balanceCheck).toBe(0);
  });

  it('reports selected-year uncategorized totals without adding them to cash', () => {
    const report = buildBalanceSheetReport(
      [
        transaction('income', '2026-03-01', 100, 'consulting-income'),
        transaction('unknown', '2026-03-02', -50),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.totalAssets).toBe(100);
    expect(report.uncategorizedCount).toBe(1);
    expect(report.uncategorizedTotal).toBe(-50);
  });
});
