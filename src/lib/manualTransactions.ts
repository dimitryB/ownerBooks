import { defaultSourceAccountId } from '../domain/accounts';
import { roundToCents } from '../domain/money';
import type { Transaction } from '../domain/types';
import { normalizeDate, parseMoney } from './csv';

export interface ManualTransactionInput {
  date: string;
  description: string;
  amount: string;
  sourceAccountId?: string;
}

export interface ManualTransactionResult {
  transaction?: Transaction;
  error?: string;
}

export interface ManualEditResult {
  updates?: Transaction[];
  error?: string;
}

export const manualTransactionId = () => `manual-${crypto.randomUUID()}`;

const normalizedContent = (input: ManualTransactionInput) => {
  const date = normalizeDate(input.date);
  if (!date) {
    return { error: 'Enter a valid transaction date.' } as const;
  }

  const description = input.description.trim();
  if (!description) {
    return { error: 'Enter a transaction description.' } as const;
  }

  const parsedAmount = parseMoney(input.amount);
  if (parsedAmount === undefined || roundToCents(parsedAmount) === 0) {
    return { error: 'Enter a valid non-zero transaction amount.' } as const;
  }

  return {
    date,
    description,
    amount: roundToCents(parsedAmount),
  } as const;
};

export const buildManualTransaction = (
  input: ManualTransactionInput,
  now: string,
  id = manualTransactionId(),
): ManualTransactionResult => {
  const normalized = normalizedContent(input);
  if ('error' in normalized) {
    return normalized;
  }

  return {
    transaction: {
      id,
      importBatchId: 'manual',
      sourceFile: 'Manual entry',
      sourceRow: 0,
      ...normalized,
      sourceAccountId: input.sourceAccountId || defaultSourceAccountId,
      origin: 'manual',
      raw: {},
      createdAt: now,
      updatedAt: now,
    },
  };
};

export const applyManualEdit = (
  transaction: Transaction,
  changes: ManualTransactionInput,
  ledgerTransactions: Transaction[],
  now: string,
): ManualEditResult => {
  const normalized = normalizedContent(changes);
  if ('error' in normalized) {
    return normalized;
  }

  const transferContentChanged =
    transaction.date !== normalized.date ||
    roundToCents(transaction.amount) !== normalized.amount;
  const mainUpdate: Transaction = {
    ...transaction,
    ...normalized,
    contentEditedAt: now,
    updatedAt: now,
    ...(transferContentChanged && transaction.transferMatchId
      ? { transferMatchId: undefined }
      : {}),
  };
  const counterpart =
    transferContentChanged && transaction.transferMatchId
      ? ledgerTransactions.find(
          (candidate) =>
            candidate.id !== transaction.id &&
            candidate.transferMatchId === transaction.transferMatchId,
        )
      : undefined;

  return {
    updates: [
      mainUpdate,
      ...(counterpart
        ? [{ ...counterpart, transferMatchId: undefined, updatedAt: now }]
        : []),
    ],
  };
};
