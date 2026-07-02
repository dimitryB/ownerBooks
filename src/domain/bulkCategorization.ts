import { transferAccountId } from './accounts';
import {
  categorizeTransaction,
  learnCategoryRule,
  recordRuleOverride,
  shouldAutoApplySuggestion,
  suggestCategoryFromRules,
} from './categorization';
import type { Account, CompanySettings, Transaction } from './types';

export interface BulkCategorizationResult {
  updates: Transaction[];
  nextSettings: CompanySettings;
}

export const buildBulkCategorization = (
  transactions: Transaction[],
  selectedIds: Iterable<string>,
  accountId: string | undefined,
  settings: CompanySettings,
  chartAccounts: Account[],
  now: string,
): BulkCategorizationResult => {
  const selectedIdSet = new Set(selectedIds);
  const updatesById = new Map<string, Transaction>();
  let nextSettings = settings;

  transactions.forEach((transaction) => {
    if (!selectedIdSet.has(transaction.id)) {
      return;
    }

    if (
      transaction.accountId &&
      transaction.accountId !== accountId &&
      (transaction.categorizationSource === 'learned-rule' ||
        transaction.categorizationSource === 'llm')
    ) {
      const categoryRules = recordRuleOverride(
        nextSettings.categoryRules,
        transaction,
        transaction.accountId,
        now,
        transaction.categoryRuleId,
      );
      if (categoryRules !== nextSettings.categoryRules) {
        nextSettings = { ...nextSettings, categoryRules };
      }
    }

    if (
      accountId &&
      accountId !== transferAccountId &&
      nextSettings.categorization.learnFromManualSelections
    ) {
      nextSettings = {
        ...nextSettings,
        categoryRules: learnCategoryRule(
          nextSettings.categoryRules,
          transaction,
          accountId,
          chartAccounts,
          now,
        ),
      };
    }

    const categorized = categorizeTransaction(
      transaction,
      accountId,
      'manual',
      now,
    );
    updatesById.set(
      transaction.id,
      accountId !== transferAccountId && transaction.transferMatchId
        ? { ...categorized, transferMatchId: undefined }
        : categorized,
    );

    if (accountId !== transferAccountId && transaction.transferMatchId) {
      const counterpart = transactions.find(
        (candidate) =>
          candidate.id !== transaction.id &&
          candidate.transferMatchId === transaction.transferMatchId,
      );
      if (counterpart && !selectedIdSet.has(counterpart.id)) {
        updatesById.set(counterpart.id, {
          ...counterpart,
          transferMatchId: undefined,
          updatedAt: now,
        });
      }
    }
  });

  if (
    accountId &&
    accountId !== transferAccountId &&
    nextSettings.categorization.mode !== 'suggest-only'
  ) {
    transactions
      .filter(
        (transaction) =>
          !selectedIdSet.has(transaction.id) && !transaction.accountId,
      )
      .forEach((transaction) => {
        const suggestion = suggestCategoryFromRules(
          transaction,
          chartAccounts,
          nextSettings.categoryRules,
        );
        if (
          suggestion?.accountId === accountId &&
          shouldAutoApplySuggestion(
            suggestion,
            nextSettings.categorization,
          )
        ) {
          updatesById.set(
            transaction.id,
            categorizeTransaction(
              transaction,
              suggestion.accountId,
              suggestion.source,
              now,
              suggestion,
            ),
          );
        }
      });
  }

  return {
    updates: Array.from(updatesById.values()),
    nextSettings,
  };
};
