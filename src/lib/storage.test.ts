import { describe, expect, it } from 'vitest';
import type { ImportBatch, Transaction } from '../domain/types';
import { importBatchWithCounts, newTransactionsForImport } from './storage';

const transaction = (id: string, accountId?: string): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date: '2026-01-01',
  description: 'Software',
  amount: -20,
  sourceAccountId: 'checking-cash',
  accountId,
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('newTransactionsForImport', () => {
  it('skips transactions that are already in the ledger', () => {
    const duplicate = transaction('txn-existing');
    const newTransaction = transaction('txn-new');

    expect(
      newTransactionsForImport(
        [duplicate, newTransaction],
        ['txn-existing'],
      ),
    ).toEqual([newTransaction]);
  });

  it('keeps only the first copy of a transaction within an import batch', () => {
    const first = transaction('txn-repeat', 'software-expense');
    const second = transaction('txn-repeat');
    const newTransaction = transaction('txn-new');

    expect(newTransactionsForImport([first, second, newTransaction], [])).toEqual([
      first,
      newTransaction,
    ]);
  });
});

describe('importBatchWithCounts', () => {
  it('preserves the source row count and records import result counts', () => {
    const batch: ImportBatch = {
      id: 'batch-1',
      filename: 'bank.csv',
      importedAt: '2026-01-01T00:00:00.000Z',
      rowCount: 3,
    };

    expect(
      importBatchWithCounts(batch, {
        importedCount: 1,
        skippedCount: 2,
      }),
    ).toEqual({
      ...batch,
      importedCount: 1,
      skippedCount: 2,
    });
  });
});
