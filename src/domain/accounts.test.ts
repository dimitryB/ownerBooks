import { describe, expect, it } from 'vitest';
import {
  accountTypeLabels,
  accounts,
  buildAccounts,
  categorizationAccountsFor,
  defaultSourceAccountId,
  sourceAccountIdFor,
  sourceAccountsFor,
} from './accounts';
import type { CompanySettings } from './types';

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

describe('buildAccounts', () => {
  it('renames predefined accounts without changing their type', () => {
    const chartAccounts = buildAccounts({
      ...settings,
      accountNameOverrides: {
        'consulting-income': 'Product Sales',
      },
    });
    const renamed = chartAccounts.find((account) => account.id === 'consulting-income');

    expect(renamed?.name).toBe('Product Sales');
    expect(renamed?.type).toBe('income');
    expect(renamed?.reportSection).toBe('revenue');
  });

  it('adds custom accounts with type-derived reporting fields', () => {
    const chartAccounts = buildAccounts({
      ...settings,
      customAccounts: [
        {
          id: 'custom-advertising',
          name: 'Advertising',
          type: 'expense',
        },
      ],
    });
    const customAccount = chartAccounts.find(
      (account) => account.id === 'custom-advertising',
    );

    expect(customAccount).toEqual({
      id: 'custom-advertising',
      name: 'Advertising',
      type: 'expense',
      normalBalance: 'debit',
      reportSection: 'expenses',
    });
    expect(categorizationAccountsFor(chartAccounts).map((account) => account.id)).toContain(
      'custom-advertising',
    );
  });

  it('keeps source accounts predefined-only', () => {
    const chartAccounts = buildAccounts({
      ...settings,
      customAccounts: [
        {
          id: 'custom-loan',
          name: 'Loan Payable',
          type: 'liability',
        },
      ],
    });

    expect(sourceAccountsFor(chartAccounts)).toEqual(
      accounts.filter((account) => account.sourceAccountType),
    );
  });

  it('labels every custom account type', () => {
    expect(accountTypeLabels).toEqual({
      income: 'Income',
      expense: 'Expense',
      liability: 'Liability',
      equity: 'Equity',
    });
  });

  it('includes bank interest as a revenue category', () => {
    const bankInterest = accounts.find(
      (account) => account.id === 'bank-interest-income',
    );

    expect(bankInterest).toEqual({
      id: 'bank-interest-income',
      name: 'Bank Interest',
      type: 'income',
      normalBalance: 'credit',
      reportSection: 'revenue',
    });
    expect(categorizationAccountsFor(accounts)).toContainEqual(bankInterest);
  });
});

describe('sourceAccountIdFor', () => {
  it('defaults legacy transactions to checking source account', () => {
    expect(sourceAccountIdFor({})).toBe(defaultSourceAccountId);
    expect(sourceAccountIdFor({ sourceAccountId: 'savings-cash' })).toBe(
      'savings-cash',
    );
  });
});
