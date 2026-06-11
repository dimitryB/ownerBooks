import { categorizationAccountsFor, transferAccountId } from './accounts';
import type {
  Account,
  CategorizationSettings,
  CategorizationSource,
  CategorizationSuggestion,
  CategoryRule,
  CategoryRuleAmountSign,
  Transaction,
} from './types';

const ignoredDescriptionTokens = new Set([
  'ach',
  'card',
  'debit',
  'online',
  'payment',
  'pos',
  'purchase',
  'recurring',
  'the',
  'visa',
  'withdrawal',
]);

export const normalizeCategoryPattern = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const transactionSearchText = (transaction: Transaction) =>
  normalizeCategoryPattern(
    [
      transaction.description,
      transaction.externalAccountName,
      transaction.externalType,
    ]
      .filter(Boolean)
      .join(' '),
  );

export const amountSignFor = (amount: number): CategoryRuleAmountSign => {
  if (amount > 0) {
    return 'positive';
  }
  if (amount < 0) {
    return 'negative';
  }
  return 'any';
};

export const suggestedRulePatternFor = (transaction: Transaction) => {
  const normalized = transactionSearchText(transaction);
  const tokens = normalized
    .split(' ')
    .filter((token) => {
      if (token.length < 3 || ignoredDescriptionTokens.has(token)) {
        return false;
      }
      return !/^\d+$/.test(token);
    });

  return (tokens.slice(0, 3).join(' ') || normalized).slice(0, 60);
};

const categoryAccountIds = (accounts: Account[]) =>
  new Set(
    categorizationAccountsFor(accounts)
      .filter((account) => account.id !== transferAccountId)
      .map((account) => account.id),
  );

export const categoryRuleMatches = (
  rule: CategoryRule,
  transaction: Transaction,
) => {
  if (!rule.enabled || rule.pattern.trim() === '') {
    return false;
  }

  if (rule.sourceAccountId && rule.sourceAccountId !== transaction.sourceAccountId) {
    return false;
  }

  const transactionAmountSign = amountSignFor(transaction.amount);
  if (rule.amountSign !== 'any' && rule.amountSign !== transactionAmountSign) {
    return false;
  }

  return transactionSearchText(transaction).includes(
    normalizeCategoryPattern(rule.pattern),
  );
};

export const suggestCategoryFromRules = (
  transaction: Transaction,
  accounts: Account[],
  rules: CategoryRule[],
): CategorizationSuggestion | undefined => {
  const accountIds = categoryAccountIds(accounts);
  const matches = rules
    .filter((rule) => accountIds.has(rule.accountId))
    .filter((rule) => categoryRuleMatches(rule, transaction))
    .sort((first, second) => {
      const firstPatternLength = normalizeCategoryPattern(first.pattern).length;
      const secondPatternLength = normalizeCategoryPattern(second.pattern).length;
      return (
        second.confidence - first.confidence ||
        second.useCount - first.useCount ||
        secondPatternLength - firstPatternLength
      );
    });

  const match = matches[0];
  if (!match) {
    return undefined;
  }

  return {
    transactionId: transaction.id,
    accountId: match.accountId,
    confidence: match.confidence,
    source: 'learned-rule',
    reason: `Matched learned rule "${match.pattern}".`,
    ruleId: match.id,
    suggestedRulePattern: match.pattern,
  };
};

export const suggestCategoriesFromRules = (
  transactions: Transaction[],
  accounts: Account[],
  rules: CategoryRule[],
) =>
  transactions
    .map((transaction) => suggestCategoryFromRules(transaction, accounts, rules))
    .filter(
      (suggestion): suggestion is CategorizationSuggestion =>
        suggestion !== undefined,
    );

export const shouldAutoApplySuggestion = (
  suggestion: CategorizationSuggestion,
  settings: CategorizationSettings,
) => {
  if (settings.mode === 'suggest-only') {
    return false;
  }

  if (suggestion.source === 'learned-rule') {
    return suggestion.confidence >= settings.ruleAutoApplyConfidence;
  }

  return (
    settings.mode === 'auto-high-confidence' &&
    suggestion.confidence >= settings.llmAutoApplyConfidence
  );
};

const learnedRuleId = (
  pattern: string,
  accountId: string,
  amountSign: CategoryRuleAmountSign,
  sourceAccountId: string | undefined,
) =>
  [
    'rule',
    normalizeCategoryPattern(pattern).replace(/\s+/g, '-'),
    accountId,
    amountSign,
    sourceAccountId ?? 'all-sources',
  ]
    .join('-')
    .replace(/[^a-z0-9-]+/g, '-')
    .slice(0, 140);

export const learnCategoryRule = (
  rules: CategoryRule[],
  transaction: Transaction,
  accountId: string,
  accounts: Account[],
  now: string,
  pattern = suggestedRulePatternFor(transaction),
): CategoryRule[] => {
  if (accountId === transferAccountId || !categoryAccountIds(accounts).has(accountId)) {
    return rules;
  }

  const normalizedPattern = normalizeCategoryPattern(pattern);
  if (normalizedPattern.length < 3) {
    return rules;
  }

  const amountSign = amountSignFor(transaction.amount);
  const sourceAccountId = transaction.sourceAccountId;
  const existingIndex = rules.findIndex(
    (rule) =>
      normalizeCategoryPattern(rule.pattern) === normalizedPattern &&
      rule.accountId === accountId &&
      rule.amountSign === amountSign &&
      rule.sourceAccountId === sourceAccountId,
  );

  if (existingIndex >= 0) {
    return rules.map((rule, index) =>
      index === existingIndex
        ? {
            ...rule,
            enabled: true,
            useCount: rule.useCount + 1,
            updatedAt: now,
          }
        : rule,
    );
  }

  return [
    ...rules,
    {
      id: learnedRuleId(normalizedPattern, accountId, amountSign, sourceAccountId),
      pattern: normalizedPattern,
      accountId,
      amountSign,
      sourceAccountId,
      enabled: true,
      confidence: 0.95,
      useCount: 1,
      createdFromTransactionId: transaction.id,
      createdAt: now,
      updatedAt: now,
    },
  ];
};

export const categorizeTransaction = (
  transaction: Transaction,
  accountId: string | undefined,
  source: CategorizationSource,
  now: string,
  suggestion?: CategorizationSuggestion,
): Transaction => ({
  ...transaction,
  accountId,
  categorizationSource: accountId ? source : undefined,
  categorizationConfidence: accountId ? suggestion?.confidence : undefined,
  categorizationReason: accountId ? suggestion?.reason : undefined,
  categoryRuleId: accountId ? suggestion?.ruleId : undefined,
  updatedAt: now,
});
