import { describe, expect, it } from 'vitest';
import { transferAccountId } from './accounts';
import { matchImportedTransfers } from './transfers';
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
