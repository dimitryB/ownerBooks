import { describe, expect, it } from 'vitest';
import type { Transaction } from '../domain/types';
import {
  applyManualEdit,
  buildManualTransaction,
  manualTransactionId,
} from './manualTransactions';

const transaction = (
  id: string,
  overrides: Partial<Transaction> = {},
): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date: '2026-01-01',
  description: 'Transfer',
  amount: -20,
  sourceAccountId: 'checking-cash',
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('manual transactions', () => {
  it('uses a distinct manual id namespace', () => {
    expect(manualTransactionId()).toMatch(/^manual-/);
  });

  it('builds a normalized manual transaction', () => {
    const result = buildManualTransaction(
      {
        date: '1/2/2026',
        description: '  Client payment ',
        amount: '$1,234.567',
        sourceAccountId: 'savings-cash',
      },
      '2026-01-03T00:00:00.000Z',
      'manual-test',
    );

    expect(result.transaction).toMatchObject({
      id: 'manual-test',
      date: '2026-01-02',
      description: 'Client payment',
      amount: 1234.57,
      sourceAccountId: 'savings-cash',
      origin: 'manual',
    });
  });

  it('returns validation errors instead of building invalid rows', () => {
    expect(
      buildManualTransaction(
        { date: 'bad', description: '', amount: '0' },
        '2026-01-03T00:00:00.000Z',
      ).error,
    ).toContain('date');
  });

  it('keeps the id and unlinks both sides when transfer content changes', () => {
    const first = transaction('first', { transferMatchId: 'transfer-pair' });
    const second = transaction('second', {
      amount: 20,
      sourceAccountId: 'savings-cash',
      transferMatchId: 'transfer-pair',
    });
    const result = applyManualEdit(
      first,
      {
        date: '2026-01-02',
        description: 'Updated transfer',
        amount: '-21',
      },
      [first, second],
      '2026-02-01T00:00:00.000Z',
    );

    expect(result.updates).toHaveLength(2);
    expect(result.updates?.map((update) => update.id)).toEqual([
      'first',
      'second',
    ]);
    expect(result.updates?.every((update) => !update.transferMatchId)).toBe(true);
    expect(result.updates?.[0].contentEditedAt).toBe(
      '2026-02-01T00:00:00.000Z',
    );
  });
});
