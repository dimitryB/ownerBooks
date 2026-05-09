import { describe, expect, it } from 'vitest';
import { accounts, transferAccountId } from './accounts';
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
  sourceAccountId = 'checking-cash',
  transferMatchId?: string,
): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date,
  description: id,
  amount,
  sourceAccountId,
  accountId,
  transferMatchId,
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const settings: CompanySettings = {
  companyName: 'Test Co',
  taxYearStartMonth: 1,
  openingBalances: {},
  accountNameOverrides: {},
  customAccounts: [],
  categorization: {
    mode: 'auto-learned-rules',
    learnFromManualSelections: true,
    ollamaEnabled: false,
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: '',
    ollamaBatchSize: 25,
    ruleAutoApplyConfidence: 0.9,
    llmAutoApplyConfidence: 0.92,
  },
  categoryRules: [],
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
          'checking-cash': 1000,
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

  it('separates checking, savings, and credit card balances', () => {
    const report = buildBalanceSheetReport(
      [
        transaction('checking-income', '2026-03-01', 1000, 'consulting-income', 'checking-cash'),
        transaction('savings-interest', '2026-03-02', 25, 'other-income', 'savings-cash'),
        transaction('card-charge', '2026-03-03', -75, 'software-expense', 'credit-card-payable'),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.assets).toEqual([
      { accountId: 'checking-cash', accountName: 'Checking', amount: 1000 },
      { accountId: 'savings-cash', accountName: 'Savings', amount: 25 },
    ]);
    expect(report.liabilities).toEqual([
      {
        accountId: 'credit-card-payable',
        accountName: 'Credit Card Payable',
        amount: 75,
      },
    ]);
    expect(report.balanceCheck).toBe(0);
  });

  it('keeps matched transfers off the P&L and across source accounts', () => {
    const transferMatchId = 'transfer-1';
    const transactions = [
      transaction(
        'checking-out',
        '2026-03-01',
        -500,
        transferAccountId,
        'checking-cash',
        transferMatchId,
      ),
      transaction(
        'savings-in',
        '2026-03-02',
        500,
        transferAccountId,
        'savings-cash',
        transferMatchId,
      ),
    ];
    const profitAndLoss = buildProfitAndLossReport(
      transactions,
      accounts,
      settings,
      2026,
    );
    const balanceSheet = buildBalanceSheetReport(
      transactions,
      accounts,
      settings,
      2026,
    );

    expect(profitAndLoss.totalRevenue).toBe(0);
    expect(profitAndLoss.totalExpenses).toBe(0);
    expect(balanceSheet.assets).toEqual([
      { accountId: 'checking-cash', accountName: 'Checking', amount: -500 },
      { accountId: 'savings-cash', accountName: 'Savings', amount: 500 },
    ]);
    expect(balanceSheet.unmatchedTransferCount).toBe(0);
    expect(balanceSheet.totalAssets).toBe(0);
  });

  it('reports transfer rows that have not been matched', () => {
    const report = buildBalanceSheetReport(
      [
        transaction(
          'checking-out',
          '2026-03-01',
          -500,
          transferAccountId,
          'checking-cash',
        ),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.unmatchedTransferCount).toBe(1);
    expect(report.unmatchedTransferTotal).toBe(-500);
  });

  it('reports stale one-sided transfer match IDs as unmatched', () => {
    const report = buildBalanceSheetReport(
      [
        transaction(
          'stale-checking-out',
          '2026-03-01',
          -500,
          transferAccountId,
          'checking-cash',
          'stale-transfer-match',
        ),
      ],
      accounts,
      settings,
      2026,
    );

    expect(report.unmatchedTransferCount).toBe(1);
    expect(report.unmatchedTransferTotal).toBe(-500);
  });
});
