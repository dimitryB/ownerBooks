import { describe, expect, it } from 'vitest';
import { accounts } from './accounts';
import { buildBulkCategorization } from './bulkCategorization';
import type { CompanySettings, Transaction } from './types';
import { defaultSettings } from '../lib/storage';

const transaction = (
  id: string,
  description: string,
  overrides: Partial<Transaction> = {},
): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date: '2026-01-01',
  description,
  amount: -20,
  sourceAccountId: 'checking-cash',
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('buildBulkCategorization', () => {
  it('accumulates learned rules and auto-applies them to similar rows', () => {
    const settings: CompanySettings = {
      ...defaultSettings,
      categoryRules: [],
    };
    const result = buildBulkCategorization(
      [
        transaction('first', 'GITHUB monthly'),
        transaction('second', 'github annual'),
        transaction('similar', 'GITHUB monthly'),
      ],
      ['first', 'second'],
      'software-expense',
      settings,
      accounts,
      '2026-02-01T00:00:00.000Z',
    );

    expect(result.updates.map((update) => update.id)).toContain('similar');
    expect(result.updates.every((update) => update.accountId === 'software-expense'))
      .toBe(true);
    expect(result.nextSettings.categoryRules.length).toBeGreaterThan(0);
  });

  it('records an override of a learned categorization', () => {
    const existing = transaction('first', 'GITHUB', {
      accountId: 'software-expense',
      categorizationSource: 'learned-rule',
      categoryRuleId: 'rule-github',
    });
    const settings: CompanySettings = {
      ...defaultSettings,
      categoryRules: [
        {
          id: 'rule-github',
          pattern: 'github',
          accountId: 'software-expense',
          amountSign: 'negative',
          sourceAccountId: 'checking-cash',
          enabled: true,
          confidence: 0.95,
          useCount: 1,
          overrideCount: 0,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };

    const result = buildBulkCategorization(
      [existing],
      ['first'],
      'meals-expense',
      settings,
      accounts,
      '2026-02-01T00:00:00.000Z',
    );

    expect(result.nextSettings.categoryRules[0].overrideCount).toBe(1);
    expect(result.updates[0].accountId).toBe('meals-expense');
  });

  it('unlinks both sides when recategorizing a matched transfer', () => {
    const first = transaction('first', 'Transfer', {
      accountId: 'transfer-between-accounts',
      transferMatchId: 'transfer-pair',
    });
    const second = transaction('second', 'Transfer', {
      amount: 20,
      sourceAccountId: 'savings-cash',
      accountId: 'transfer-between-accounts',
      transferMatchId: 'transfer-pair',
    });

    const result = buildBulkCategorization(
      [first, second],
      ['first'],
      'software-expense',
      defaultSettings,
      accounts,
      '2026-02-01T00:00:00.000Z',
    );

    expect(result.updates).toHaveLength(2);
    expect(result.updates.every((update) => !update.transferMatchId)).toBe(true);
  });
});
