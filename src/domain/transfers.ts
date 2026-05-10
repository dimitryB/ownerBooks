import {
  sourceAccountIdFor,
  transferAccountId,
} from './accounts';
import type { Transaction } from './types';

export interface ImportedTransferMatchResult {
  importedTransactions: Transaction[];
  existingTransactionUpdates: Transaction[];
}

const cents = (value: number) => Math.round(value * 100);

const transferMatchIdFor = (firstId: string, secondId: string) =>
  `transfer-${[firstId, secondId].sort().join('-')}`;

const isUnmatchedTransfer = (transaction: Transaction) =>
  transaction.accountId === transferAccountId && !transaction.transferMatchId;

const canAutoMatchImportedTransaction = (transaction: Transaction) =>
  !transaction.transferMatchId &&
  (!transaction.accountId || transaction.accountId === transferAccountId);

const isSameDayTransferCounterpart = (
  importedTransaction: Transaction,
  existingTransaction: Transaction,
) =>
  isUnmatchedTransfer(existingTransaction) &&
  existingTransaction.date === importedTransaction.date &&
  sourceAccountIdFor(existingTransaction) !==
    sourceAccountIdFor(importedTransaction) &&
  cents(existingTransaction.amount + importedTransaction.amount) === 0;

export const matchImportedTransfers = (
  importedTransactions: Transaction[],
  existingTransactions: Transaction[],
  now: string,
): ImportedTransferMatchResult => {
  const importedById = new Map(
    importedTransactions.map((transaction) => [transaction.id, transaction]),
  );
  const matchCandidateByImportedId = new Map<string, Transaction>();
  const candidateClaimCounts = new Map<string, number>();

  importedTransactions.forEach((importedTransaction) => {
    if (!canAutoMatchImportedTransaction(importedTransaction)) {
      return;
    }

    const candidates = existingTransactions.filter((existingTransaction) =>
      isSameDayTransferCounterpart(importedTransaction, existingTransaction),
    );
    if (candidates.length !== 1) {
      return;
    }

    const [candidate] = candidates;
    matchCandidateByImportedId.set(importedTransaction.id, candidate);
    candidateClaimCounts.set(
      candidate.id,
      (candidateClaimCounts.get(candidate.id) ?? 0) + 1,
    );
  });

  const importedTransactionUpdates = new Map<string, Transaction>();
  const existingTransactionUpdates = new Map<string, Transaction>();
  matchCandidateByImportedId.forEach((existingTransaction, importedId) => {
    if ((candidateClaimCounts.get(existingTransaction.id) ?? 0) !== 1) {
      return;
    }

    const importedTransaction = importedById.get(importedId);
    if (!importedTransaction) {
      return;
    }

    const transferMatchId = transferMatchIdFor(
      importedTransaction.id,
      existingTransaction.id,
    );
    importedTransactionUpdates.set(importedTransaction.id, {
      ...importedTransaction,
      accountId: transferAccountId,
      transferMatchId,
      categorizationSource:
        importedTransaction.categorizationSource ?? 'transfer-match',
      categorizationConfidence:
        importedTransaction.categorizationConfidence ?? 0.95,
      categorizationReason:
        importedTransaction.categorizationReason ??
        'Matched same-day transfer during import.',
      updatedAt: now,
    });
    existingTransactionUpdates.set(existingTransaction.id, {
      ...existingTransaction,
      transferMatchId,
      updatedAt: now,
    });
  });

  return {
    importedTransactions: importedTransactions.map(
      (transaction) => importedTransactionUpdates.get(transaction.id) ?? transaction,
    ),
    existingTransactionUpdates: Array.from(existingTransactionUpdates.values()),
  };
};
