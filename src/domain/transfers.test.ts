import { describe, expect, it } from 'vitest';
import { transferAccountId } from './accounts';
import {
  matchCategorizedTransfers,
  matchImportedTransfers,
  matchTransferPair,
  transferMatchCandidatesFor,
} from './transfers';
import type { Transaction } from './types';

const now = '2026-01-02T00:00:00.000Z';

const transaction = (
  id: string,
  amount: number,
  sourceAccountId: string,
  accountId?: string,
  date = '2026-01-02',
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
  raw: {},
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
});

describe('matchImportedTransfers', () => {
  it('categorizes and matches an imported row to one existing same-day transfer', () => {
    const imported = transaction('imported-card-payment', 500, 'credit-card-payable');
    const existing = transaction(
      'existing-checking-payment',
      -500,
      'checking-cash',
      transferAccountId,
    );

    const result = matchImportedTransfers([imported], [existing], now);
    const matchedImported = result.importedTransactions[0];
    const matchedExisting = result.existingTransactionUpdates[0];

    expect(matchedImported.accountId).toBe(transferAccountId);
    expect(matchedImported.transferMatchId).toBe(
      'transfer-existing-checking-payment-imported-card-payment',
    );
    expect(matchedImported.categorizationSource).toBe('transfer-match');
    expect(matchedExisting).toMatchObject({
      id: existing.id,
      transferMatchId: matchedImported.transferMatchId,
      updatedAt: now,
    });
  });

  it('does not match when more than one existing transfer fits', () => {
    const imported = transaction('imported-card-payment', 500, 'credit-card-payable');
    const existingTransfers = [
      transaction('existing-checking-payment-1', -500, 'checking-cash', transferAccountId),
      transaction('existing-checking-payment-2', -500, 'checking-cash', transferAccountId),
    ];

    const result = matchImportedTransfers([imported], existingTransfers, now);

    expect(result.importedTransactions).toEqual([imported]);
    expect(result.existingTransactionUpdates).toEqual([]);
  });

  it('does not override a non-transfer import category', () => {
    const imported = transaction(
      'imported-card-payment',
      500,
      'credit-card-payable',
      'software-expense',
    );
    const existing = transaction(
      'existing-checking-payment',
      -500,
      'checking-cash',
      transferAccountId,
    );

    const result = matchImportedTransfers([imported], [existing], now);

    expect(result.importedTransactions).toEqual([imported]);
    expect(result.existingTransactionUpdates).toEqual([]);
  });

  it('does not reuse one existing transfer for multiple imported rows', () => {
    const importedTransfers = [
      transaction('imported-card-payment-1', 500, 'credit-card-payable'),
      transaction('imported-card-payment-2', 500, 'savings-cash'),
    ];
    const existing = transaction(
      'existing-checking-payment',
      -500,
      'checking-cash',
      transferAccountId,
    );

    const result = matchImportedTransfers(importedTransfers, [existing], now);

    expect(result.importedTransactions).toEqual(importedTransfers);
    expect(result.existingTransactionUpdates).toEqual([]);
  });
});

describe('transferMatchCandidatesFor', () => {
  it('finds same-day equal-and-opposite candidates from other source accounts', () => {
    const source = transaction('checking-out', -500, 'checking-cash', transferAccountId);
    const candidates = [
      transaction('same-day-savings-in', 500, 'savings-cash'),
      transaction('same-source-in', 500, 'checking-cash'),
      transaction('wrong-day-savings-in', 500, 'savings-cash', undefined, '2026-01-03'),
      transaction('wrong-amount-savings-in', 501, 'savings-cash'),
    ];

    expect(transferMatchCandidatesFor(source, candidates)).toEqual([
      candidates[0],
    ]);
  });

  it('can restrict candidates to transactions already categorized as transfers', () => {
    const source = transaction('checking-out', -500, 'checking-cash', transferAccountId);
    const uncategorized = transaction('uncategorized-savings-in', 500, 'savings-cash');
    const transfer = transaction(
      'transfer-savings-in',
      500,
      'savings-cash',
      transferAccountId,
    );

    expect(
      transferMatchCandidatesFor(source, [uncategorized, transfer], {
        requireTransferAccount: true,
        sameDayOnly: true,
      }),
    ).toEqual([transfer]);
  });
});

describe('matchTransferPair', () => {
  it('sets both sides to the transfer account and preserves existing source metadata', () => {
    const llmTransfer = {
      ...transaction('llm-transfer', -500, 'checking-cash', transferAccountId),
      categorizationSource: 'llm' as const,
      categorizationConfidence: 0.93,
      categorizationReason: 'Suggested by Ollama.',
    };
    const counterpart = transaction('counterpart', 500, 'savings-cash');

    const [matchedTransfer, matchedCounterpart] = matchTransferPair(
      llmTransfer,
      counterpart,
      now,
      {
        defaultCategorizationSource: 'transfer-match',
        defaultCategorizationConfidence: 0.95,
        defaultCategorizationReason: 'Matched same-day transfer during categorization.',
      },
    );

    expect(matchedTransfer).toMatchObject({
      accountId: transferAccountId,
      categorizationSource: 'llm',
      categorizationConfidence: 0.93,
      categorizationReason: 'Suggested by Ollama.',
    });
    expect(matchedCounterpart).toMatchObject({
      accountId: transferAccountId,
      categorizationSource: 'transfer-match',
      categorizationConfidence: 0.95,
      categorizationReason: 'Matched same-day transfer during categorization.',
      transferMatchId: matchedTransfer.transferMatchId,
    });
  });
});

describe('matchCategorizedTransfers', () => {
  it('matches one categorized transfer to one candidate', () => {
    const categorized = transaction(
      'checking-out',
      -500,
      'checking-cash',
      transferAccountId,
    );
    const candidate = transaction('savings-in', 500, 'savings-cash');

    const result = matchCategorizedTransfers([categorized], [categorized, candidate], now);

    expect(result.matchedCount).toBe(1);
    expect(result.prompts).toEqual([]);
    expect(result.updates).toHaveLength(2);
    expect(result.updates.map((update) => update.transferMatchId)).toEqual([
      'transfer-checking-out-savings-in',
      'transfer-checking-out-savings-in',
    ]);
  });

  it('prompts instead of silently skipping when two updates claim one candidate', () => {
    const candidate = transaction(
      'checking-out',
      -500,
      'checking-cash',
      transferAccountId,
    );
    const first = transaction(
      'savings-in',
      500,
      'savings-cash',
      transferAccountId,
    );
    const second = transaction(
      'card-in',
      500,
      'credit-card-payable',
      transferAccountId,
    );

    const result = matchCategorizedTransfers(
      [first, second],
      [candidate, first, second],
      now,
    );

    expect(result.matchedCount).toBe(0);
    expect(result.prompts).toEqual([
      {
        transactionId: candidate.id,
        candidateIds: [first.id, second.id],
        selectedCandidateId: first.id,
      },
    ]);
    expect(result.updates).toEqual([first, second]);
  });

  it('falls back to nearby transactions only when the candidate is already a transfer', () => {
    const categorized = transaction(
      'checking-out',
      -500,
      'checking-cash',
      transferAccountId,
      '2026-01-02',
    );
    const nearbyTransfer = transaction(
      'savings-in',
      500,
      'savings-cash',
      transferAccountId,
      '2026-01-04',
    );
    const nearbyUncategorized = transaction(
      'card-in',
      500,
      'credit-card-payable',
      undefined,
      '2026-01-04',
    );

    const result = matchCategorizedTransfers(
      [categorized],
      [categorized, nearbyTransfer, nearbyUncategorized],
      now,
    );

    expect(result.matchedCount).toBe(1);
    expect(result.prompts).toEqual([]);
    expect(result.updates.find((update) => update.id === nearbyTransfer.id)).toMatchObject({
      accountId: transferAccountId,
      transferMatchId: 'transfer-checking-out-savings-in',
    });
    expect(result.updates.some((update) => update.id === nearbyUncategorized.id)).toBe(
      false,
    );
  });

  it('does not automatically overwrite a non-transfer category on the counterpart', () => {
    const categorized = transaction(
      'checking-out',
      -500,
      'checking-cash',
      transferAccountId,
    );
    const softwareExpense = transaction(
      'savings-in',
      500,
      'savings-cash',
      'software-expense',
    );

    const result = matchCategorizedTransfers(
      [categorized],
      [categorized, softwareExpense],
      now,
    );

    expect(result).toEqual({
      updates: [categorized],
      matchedCount: 0,
      prompts: [],
    });
  });
});
