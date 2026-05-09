import { describe, expect, it } from 'vitest';
import { accounts } from './accounts';
import {
  amountSignFor,
  categoryRuleMatches,
  learnCategoryRule,
  shouldAutoApplySuggestion,
  suggestCategoryFromRules,
  suggestedRulePatternFor,
} from './categorization';
import type {
  CategorizationSettings,
  CategorizationSuggestion,
  CategoryRule,
  Transaction,
} from './types';

const transaction = (
  description: string,
  amount: number,
  sourceAccountId = 'checking-cash',
): Transaction => ({
  id: description.toLowerCase().replace(/\W+/g, '-'),
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date: '2026-01-01',
  description,
  amount,
  sourceAccountId,
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const rule: CategoryRule = {
  id: 'rule-github',
  pattern: 'github',
  accountId: 'software-expense',
  amountSign: 'negative',
  sourceAccountId: 'checking-cash',
  enabled: true,
  confidence: 0.95,
  useCount: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const settings: CategorizationSettings = {
  mode: 'auto-learned-rules',
  learnFromManualSelections: true,
  ollamaEnabled: false,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: '',
  ollamaBatchSize: 25,
  ruleAutoApplyConfidence: 0.9,
  llmAutoApplyConfidence: 0.92,
};

describe('categorization rules', () => {
  it('matches normalized descriptions by source account and amount sign', () => {
    expect(categoryRuleMatches(rule, transaction('POS PURCHASE GITHUB', -12))).toBe(
      true,
    );
    expect(categoryRuleMatches(rule, transaction('POS PURCHASE GITHUB', 12))).toBe(
      false,
    );
    expect(
      categoryRuleMatches(
        rule,
        transaction('POS PURCHASE GITHUB', -12, 'credit-card-payable'),
      ),
    ).toBe(false);
  });

  it('suggests the best matching rule with account confidence', () => {
    expect(
      suggestCategoryFromRules(transaction('GITHUB MONTHLY PLAN', -12), accounts, [
        rule,
      ]),
    ).toMatchObject({
      accountId: 'software-expense',
      confidence: 0.95,
      source: 'learned-rule',
      ruleId: 'rule-github',
    });
  });

  it('learns a reusable rule from a selected transaction', () => {
    const learned = learnCategoryRule(
      [],
      transaction('DEBIT CARD GITHUB INC 1234', -12),
      'software-expense',
      accounts,
      '2026-01-01T00:00:00.000Z',
    );

    expect(learned).toHaveLength(1);
    expect(learned[0]).toMatchObject({
      pattern: 'github inc',
      accountId: 'software-expense',
      amountSign: 'negative',
      sourceAccountId: 'checking-cash',
    });
  });

  it('increments an existing learned rule instead of duplicating it', () => {
    const learned = learnCategoryRule(
      [rule],
      transaction('Github subscription', -12),
      'software-expense',
      accounts,
      '2026-01-02T00:00:00.000Z',
      'github',
    );

    expect(learned).toHaveLength(1);
    expect(learned[0].useCount).toBe(3);
  });

  it('honors auto-apply modes and thresholds', () => {
    const learnedSuggestion: CategorizationSuggestion = {
      transactionId: 't1',
      accountId: 'software-expense',
      confidence: 0.91,
      source: 'learned-rule',
      reason: 'Matched learned rule.',
    };
    const llmSuggestion: CategorizationSuggestion = {
      ...learnedSuggestion,
      source: 'llm',
      confidence: 0.93,
    };

    expect(shouldAutoApplySuggestion(learnedSuggestion, settings)).toBe(true);
    expect(shouldAutoApplySuggestion(llmSuggestion, settings)).toBe(false);
    expect(
      shouldAutoApplySuggestion(llmSuggestion, {
        ...settings,
        mode: 'auto-high-confidence',
      }),
    ).toBe(true);
    expect(
      shouldAutoApplySuggestion(learnedSuggestion, {
        ...settings,
        mode: 'suggest-only',
      }),
    ).toBe(false);
  });

  it('extracts stable merchant-like patterns and amount signs', () => {
    expect(suggestedRulePatternFor(transaction('ACH PAYMENT OPENAI API 0426', -5))).toBe(
      'openai api',
    );
    expect(amountSignFor(10)).toBe('positive');
    expect(amountSignFor(-10)).toBe('negative');
    expect(amountSignFor(0)).toBe('any');
  });
});
