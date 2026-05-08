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
      settings,
      2026,
    );

    expect(report.totalRevenue).toBe(1000);
    expect(report.totalExpenses).toBe(125.5);
    expect(report.netIncome).toBe(874.5);
    expect(report.uncategorizedCount).toBe(1);
    expect(report.uncategorizedTotal).toBe(-25);
  });

  it('uses the configured fiscal year start month', () => {
    const julyFiscalYear: CompanySettings = {
      ...settings,
      taxYearStartMonth: 7,
    };
    const report = buildProfitAndLossReport(
      [
        // FY2026 runs July 2026 through June 2027
        transaction('july-2026', '2026-07-15', 1000, 'consulting-income'),
        transaction('may-2027', '2027-05-15', 500, 'consulting-income'),
        // June 2026 belongs to FY2025
        transaction('june-2026', '2026-06-15', 9999, 'consulting-income'),
      ],
      accounts,
      julyFiscalYear,
      2026,
    );

    expect(report.totalRevenue).toBe(1500);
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

  it('includes uncategorized rows in cash and surfaces the imbalance via balanceCheck', () => {
    const report = buildBalanceSheetReport(
      [
        transaction('income', '2026-03-01', 100, 'consulting-income'),
        transaction('unknown', '2026-03-02', -50),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.totalAssets).toBe(50);
    expect(report.uncategorizedCount).toBe(1);
    expect(report.uncategorizedTotal).toBe(-50);
    expect(report.balanceCheck).toBe(-50);
  });
});
