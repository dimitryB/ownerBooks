import {
  sourceAccountIdFor,
  transferAccountId,
} from './accounts';
import type { CategorizationSource, Transaction } from './types';

export interface ImportedTransferMatchResult {
  importedTransactions: Transaction[];
  existingTransactionUpdates: Transaction[];
}

export interface TransferMatchPrompt {
  transactionId: string;
  candidateIds: string[];
  selectedCandidateId: string;
}

export interface CategorizedTransferMatchResult {
  updates: Transaction[];
  matchedCount: number;
  prompts: TransferMatchPrompt[];
}

export interface TransferMatchCandidateOptions {
  requireTransferAccount?: boolean;
  sameDayOnly?: boolean;
  maxDays?: number;
}

interface TransferMatchPairOptions {
  defaultCategorizationSource: CategorizationSource;
  defaultCategorizationConfidence?: number;
  defaultCategorizationReason: string;
}

const cents = (value: number) => Math.round(value * 100);

export const transferMatchIdFor = (firstId: string, secondId: string) =>
  `transfer-${[firstId, secondId].sort().join('-')}`;

const utcDay = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};

const daysBetween = (first: string, second: string) =>
  Math.abs(utcDay(first) - utcDay(second));

const isUnmatchedTransfer = (transaction: Transaction) =>
  transaction.accountId === transferAccountId && !transaction.transferMatchId;

const canAutoMatchImportedTransaction = (transaction: Transaction) =>
  !transaction.transferMatchId &&
  (!transaction.accountId || transaction.accountId === transferAccountId);

const isTransferCounterpart = (
  importedTransaction: Transaction,
  existingTransaction: Transaction,
  options: TransferMatchCandidateOptions,
) => {
  const sameDayOnly = options.sameDayOnly ?? true;

  return (
    existingTransaction.id !== importedTransaction.id &&
    !existingTransaction.transferMatchId &&
    (!options.requireTransferAccount ||
      existingTransaction.accountId === transferAccountId) &&
    sourceAccountIdFor(existingTransaction) !==
      sourceAccountIdFor(importedTransaction) &&
    cents(existingTransaction.amount + importedTransaction.amount) === 0 &&
    (sameDayOnly
      ? existingTransaction.date === importedTransaction.date
      : daysBetween(
          existingTransaction.date,
          importedTransaction.date,
        ) <= (options.maxDays ?? 14))
  );
};

export const transferMatchCandidatesFor = (
  transaction: Transaction,
  transactions: Transaction[],
  options: TransferMatchCandidateOptions = { sameDayOnly: true },
) =>
  transactions
    .filter((candidate) => isTransferCounterpart(transaction, candidate, options))
    .sort((first, second) => first.date.localeCompare(second.date));

const withTransferMatch = (
  transaction: Transaction,
  transferMatchId: string,
  now: string,
  options: TransferMatchPairOptions,
): Transaction => {
  const alreadyTransfer = transaction.accountId === transferAccountId;

  return {
    ...transaction,
    accountId: transferAccountId,
    transferMatchId,
    categorizationSource: alreadyTransfer
      ? transaction.categorizationSource ?? options.defaultCategorizationSource
      : options.defaultCategorizationSource,
    categorizationConfidence: alreadyTransfer
      ? transaction.categorizationConfidence ??
        options.defaultCategorizationConfidence
      : options.defaultCategorizationConfidence,
    categorizationReason: alreadyTransfer
      ? transaction.categorizationReason ?? options.defaultCategorizationReason
      : options.defaultCategorizationReason,
    updatedAt: now,
  };
};

export const matchTransferPair = (
  transaction: Transaction,
  counterpart: Transaction,
  now: string,
  options: TransferMatchPairOptions,
): [Transaction, Transaction] => {
  const transferMatchId = transferMatchIdFor(transaction.id, counterpart.id);

  return [
    withTransferMatch(transaction, transferMatchId, now, options),
    withTransferMatch(counterpart, transferMatchId, now, options),
  ];
};

const categorizationTransferCandidatesFor = (
  transaction: Transaction,
  transactions: Transaction[],
) => {
  const sameDayCandidates = transferMatchCandidatesFor(
    transaction,
    transactions,
    {
      sameDayOnly: true,
    },
  ).filter(
    (candidate) =>
      !candidate.accountId || candidate.accountId === transferAccountId,
  );

  return sameDayCandidates.length > 0
    ? sameDayCandidates
    : transferMatchCandidatesFor(transaction, transactions, {
        requireTransferAccount: true,
        sameDayOnly: false,
        maxDays: 3,
      });
};

export const matchCategorizedTransfers = (
  categorizedUpdates: Transaction[],
  ledgerTransactions: Transaction[],
  now: string,
): CategorizedTransferMatchResult => {
  const nextTransactionsById = new Map(
    ledgerTransactions.map((transaction) => [transaction.id, transaction]),
  );
  const updatesById = new Map(
    categorizedUpdates.map((transaction) => [transaction.id, transaction]),
  );
  const prompts: TransferMatchPrompt[] = [];
  let matchedCount = 0;

  categorizedUpdates.forEach((transaction) => {
    nextTransactionsById.set(transaction.id, transaction);
  });

  const nextTransactions = Array.from(nextTransactionsById.values());
  const transferUpdates = categorizedUpdates
    .map((transaction) => updatesById.get(transaction.id) ?? transaction)
    .filter(
      (transaction) =>
        transaction.accountId === transferAccountId && !transaction.transferMatchId,
    );
  const candidatesByTransactionId = new Map(
    transferUpdates.map((transaction) => [
      transaction.id,
      categorizationTransferCandidatesFor(transaction, nextTransactions),
    ]),
  );
  const ambiguousTransactionIds = new Set<string>();
  const promptedTransactionIds = new Set<string>();
  const candidateClaimantIds = new Map<string, string[]>();
  const queuePrompt = (transactionId: string, candidateIds: string[]) => {
    if (promptedTransactionIds.has(transactionId) || candidateIds.length === 0) {
      return;
    }

    promptedTransactionIds.add(transactionId);
    prompts.push({
      transactionId,
      candidateIds,
      selectedCandidateId: candidateIds[0],
    });
  };

  candidatesByTransactionId.forEach((candidates, transactionId) => {
    candidates.forEach((candidate) => {
      candidateClaimantIds.set(candidate.id, [
        ...(candidateClaimantIds.get(candidate.id) ?? []),
        transactionId,
      ]);
    });

    if (candidates.length <= 1) {
      return;
    }

    ambiguousTransactionIds.add(transactionId);
    candidates.forEach((candidate) => ambiguousTransactionIds.add(candidate.id));
    queuePrompt(
      transactionId,
      candidates.map((candidate) => candidate.id),
    );
  });

  candidateClaimantIds.forEach((claimantIds, candidateId) => {
    if (claimantIds.length <= 1) {
      return;
    }

    ambiguousTransactionIds.add(candidateId);
    claimantIds.forEach((claimantId) => ambiguousTransactionIds.add(claimantId));
    queuePrompt(candidateId, claimantIds);
  });

  transferUpdates.forEach((transaction) => {
    const latestTransaction = updatesById.get(transaction.id) ?? transaction;
    if (
      latestTransaction.transferMatchId ||
      ambiguousTransactionIds.has(latestTransaction.id)
    ) {
      return;
    }

    const candidates = candidatesByTransactionId.get(latestTransaction.id) ?? [];
    if (candidates.length !== 1) {
      return;
    }

    const latestCandidate =
      nextTransactionsById.get(candidates[0].id) ?? candidates[0];
    if (
      latestCandidate.transferMatchId ||
      ambiguousTransactionIds.has(latestCandidate.id)
    ) {
      return;
    }

    const [matchedTransaction, matchedCandidate] = matchTransferPair(
      latestTransaction,
      latestCandidate,
      now,
      {
        defaultCategorizationSource: 'transfer-match',
        defaultCategorizationConfidence: 0.95,
        defaultCategorizationReason: 'Matched transfer during categorization.',
      },
    );

    updatesById.set(matchedTransaction.id, matchedTransaction);
    updatesById.set(matchedCandidate.id, matchedCandidate);
    nextTransactionsById.set(matchedTransaction.id, matchedTransaction);
    nextTransactionsById.set(matchedCandidate.id, matchedCandidate);
    matchedCount += 1;
  });

  return {
    updates: Array.from(updatesById.values()),
    matchedCount,
    prompts,
  };
};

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

    const candidates = transferMatchCandidatesFor(
      importedTransaction,
      existingTransactions,
      {
        requireTransferAccount: true,
        sameDayOnly: true,
      },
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

    const [matchedImportedTransaction, matchedExistingTransaction] =
      matchTransferPair(importedTransaction, existingTransaction, now, {
        defaultCategorizationSource: 'transfer-match',
        defaultCategorizationConfidence: 0.95,
        defaultCategorizationReason: 'Matched same-day transfer during import.',
      });
    existingTransactionUpdates.set(
      existingTransaction.id,
      matchedExistingTransaction,
    );
    importedTransactionUpdates.set(
      importedTransaction.id,
      matchedImportedTransaction,
    );
  });

  return {
    importedTransactions: importedTransactions.map(
      (transaction) => importedTransactionUpdates.get(transaction.id) ?? transaction,
    ),
    existingTransactionUpdates: Array.from(existingTransactionUpdates.values()),
  };
};
