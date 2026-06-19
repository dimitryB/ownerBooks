import { describe, expect, it } from 'vitest';
import { accounts } from './accounts';
import {
  amountSignFor,
  categoryRuleMatches,
  learnCategoryRule,
  llmCorroborationByMerchant,
  merchantKeyFor,
  recordRuleOverride,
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
  overrideCount: 0,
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
      overrideCount: 0,
    });
  });

  it('increments and recovers an existing learned rule instead of duplicating it', () => {
    const learned = learnCategoryRule(
      [{ ...rule, confidence: 0.7, overrideCount: 2 }],
      transaction('Github subscription', -12),
      'software-expense',
      accounts,
      '2026-01-02T00:00:00.000Z',
      'github',
    );

    expect(learned).toHaveLength(1);
    expect(learned[0].useCount).toBe(3);
    expect(learned[0].confidence).toBeCloseTo(0.75);
    expect(learned[0].overrideCount).toBe(2);
  });

  it('caps learned-rule confidence recovery at 0.95', () => {
    const learned = learnCategoryRule(
      [{ ...rule, confidence: 0.94 }],
      transaction('Github subscription', -12),
      'software-expense',
      accounts,
      '2026-01-02T00:00:00.000Z',
      'github',
    );

    expect(learned[0].confidence).toBe(0.95);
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
    ).toBe(false);
    expect(
      shouldAutoApplySuggestion(
        llmSuggestion,
        {
          ...settings,
          mode: 'auto-high-confidence',
        },
        { llmCorroborated: true },
      ),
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
    expect(suggestedRulePatternFor(transaction('PAYPAL *GRUBHUB FOODDELIV', -21))).toBe(
      'grubhub fooddeliv',
    );
    expect(suggestedRulePatternFor(transaction('PAYPAL', -21))).toBe('paypal');
    expect(amountSignFor(10)).toBe('positive');
    expect(amountSignFor(-10)).toBe('negative');
    expect(amountSignFor(0)).toBe('any');
  });

  it('builds merchant corroboration by normalized text and amount sign', () => {
    const githubExpense = transaction('GITHUB', -10);
    const githubRefund = transaction('GITHUB', 10);
    const corroboration = llmCorroborationByMerchant([
      { ...githubExpense, accountId: 'software-expense' },
      { ...transaction('github', -25), accountId: 'meals-expense' },
      { ...githubRefund, accountId: 'sales-income' },
      transaction('uncategorized', -1),
    ]);

    expect(merchantKeyFor(githubExpense)).toBe('github|negative');
    expect(merchantKeyFor(transaction('!!!', -1))).toBe('empty:-');
    expect(corroboration.get(merchantKeyFor(githubExpense))).toEqual(
      new Set(['software-expense', 'meals-expense']),
    );
    expect(corroboration.get(merchantKeyFor(githubRefund))).toEqual(
      new Set(['sales-income']),
    );
  });

  it('records rule overrides by explicit rule id', () => {
    const rules = [rule];
    const overridden = recordRuleOverride(
      rules,
      transaction('GITHUB MONTHLY PLAN', -12),
      'software-expense',
      '2026-01-03T00:00:00.000Z',
      'rule-github',
    );

    expect(overridden).not.toBe(rules);
    expect(overridden[0].confidence).toBeCloseTo(0.8);
    expect(overridden[0]).toMatchObject({
      overrideCount: 1,
      enabled: true,
      updatedAt: '2026-01-03T00:00:00.000Z',
    });
  });

  it('records rule overrides by matching same-account rules when no id is available', () => {
    const otherRule: CategoryRule = {
      ...rule,
      id: 'rule-starbucks',
      pattern: 'starbucks',
      accountId: 'meals-expense',
    };
    const overridden = recordRuleOverride(
      [rule, otherRule],
      transaction('GITHUB MONTHLY PLAN', -12),
      'software-expense',
      '2026-01-03T00:00:00.000Z',
    );

    expect(overridden[0].overrideCount).toBe(1);
    expect(overridden[1]).toBe(otherRule);
  });

  it('disables repeatedly overridden rules and floors confidence at zero', () => {
    const overridden = recordRuleOverride(
      [{ ...rule, confidence: 0.1, overrideCount: 2 }],
      transaction('GITHUB MONTHLY PLAN', -12),
      'software-expense',
      '2026-01-03T00:00:00.000Z',
      'rule-github',
    );

    expect(overridden[0]).toMatchObject({
      confidence: 0,
      overrideCount: 3,
      enabled: false,
    });
  });

  it('returns the same rules reference when no override target matches', () => {
    const rules = [rule];
    expect(
      recordRuleOverride(
        rules,
        transaction('STARBUCKS', -6),
        'software-expense',
        '2026-01-03T00:00:00.000Z',
      ),
    ).toBe(rules);
  });
});
