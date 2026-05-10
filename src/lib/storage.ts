import type {
  CategorizationMode,
  CategorizationSettings,
  CategoryRule,
  CategoryRuleAmountSign,
  CompanySettings,
  CustomAccount,
  CustomAccountType,
  ImportBatch,
  Transaction,
} from '../domain/types';
import {
  customAccountTypes,
  defaultSourceAccountId,
  sourceAccountIdFor,
} from '../domain/accounts';
import { matchImportedTransfers } from '../domain/transfers';
import { stableTransactionId } from './csv';

const DB_NAME = 'local-scorp-books';
const DB_VERSION = 1;
const SETTINGS_KEY = 'company-settings';

export const defaultSettings: CompanySettings = {
  companyName: 'My S-Corp',
  taxYearStartMonth: 1,
  openingBalances: {},
  accountNameOverrides: {},
  customAccounts: [],
  categorization: {
    mode: 'auto-learned-rules',
    learnFromManualSelections: true,
    ollamaEnabled: false,
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: '',
    ollamaBatchSize: 25,
    ruleAutoApplyConfidence: 0.9,
    llmAutoApplyConfidence: 0.92,
  },
  categoryRules: [],
};

type StoreName = 'transactions' | 'importBatches' | 'settings';

export interface SaveImportResult {
  importedCount: number;
  skippedCount: number;
  matchedTransferCount?: number;
}

const isCustomAccountType = (type: string): type is CustomAccountType =>
  customAccountTypes.includes(type as CustomAccountType);

const normalizeCustomAccounts = (
  customAccounts: CustomAccount[] | undefined,
): CustomAccount[] =>
  (customAccounts ?? [])
    .filter(
      (account) =>
        account.id.trim() !== '' &&
        isCustomAccountType(account.type),
    )
    .map((account) => ({
      ...account,
      id: account.id.trim(),
      name: account.name.trim() || 'Untitled Account',
    }));

const categorizationModes: CategorizationMode[] = [
  'suggest-only',
  'auto-learned-rules',
  'auto-high-confidence',
];

const amountSigns: CategoryRuleAmountSign[] = ['any', 'positive', 'negative'];

const normalizeConfidence = (value: unknown, fallback: number) => {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.min(1, Math.max(0, number));
};

const normalizeCategorizationSettings = (
  settings: Partial<CategorizationSettings> | undefined,
): CategorizationSettings => ({
  mode: categorizationModes.includes(settings?.mode as CategorizationMode)
    ? (settings?.mode as CategorizationMode)
    : defaultSettings.categorization.mode,
  learnFromManualSelections:
    settings?.learnFromManualSelections ??
    defaultSettings.categorization.learnFromManualSelections,
  ollamaEnabled:
    settings?.ollamaEnabled ?? defaultSettings.categorization.ollamaEnabled,
  ollamaUrl:
    settings?.ollamaUrl?.trim() || defaultSettings.categorization.ollamaUrl,
  ollamaModel:
    settings?.ollamaModel?.trim() || defaultSettings.categorization.ollamaModel,
  ollamaBatchSize: Math.min(
    100,
    Math.max(
      1,
      Math.round(
        Number(settings?.ollamaBatchSize) ||
          defaultSettings.categorization.ollamaBatchSize,
      ),
    ),
  ),
  ruleAutoApplyConfidence: normalizeConfidence(
    settings?.ruleAutoApplyConfidence,
    defaultSettings.categorization.ruleAutoApplyConfidence,
  ),
  llmAutoApplyConfidence: normalizeConfidence(
    settings?.llmAutoApplyConfidence,
    defaultSettings.categorization.llmAutoApplyConfidence,
  ),
});

const normalizeCategoryRules = (
  categoryRules: CategoryRule[] | undefined,
): CategoryRule[] =>
  (categoryRules ?? [])
    .filter(
      (rule) =>
        rule.id.trim() !== '' &&
        rule.pattern.trim() !== '' &&
        rule.accountId.trim() !== '' &&
        amountSigns.includes(rule.amountSign),
    )
    .map((rule) => ({
      ...rule,
      id: rule.id.trim(),
      pattern: rule.pattern.trim(),
      accountId: rule.accountId.trim(),
      amountSign: rule.amountSign,
      sourceAccountId: rule.sourceAccountId?.trim() || undefined,
      enabled: rule.enabled ?? true,
      confidence: normalizeConfidence(rule.confidence, 0.95),
      useCount: Math.max(0, Math.round(Number(rule.useCount) || 0)),
      createdAt: rule.createdAt || new Date().toISOString(),
      updatedAt: rule.updatedAt || new Date().toISOString(),
    }));

const normalizeSettings = (
  settings: Partial<CompanySettings> | undefined,
): CompanySettings => ({
  companyName: settings?.companyName ?? defaultSettings.companyName,
  taxYearStartMonth:
    settings?.taxYearStartMonth ?? defaultSettings.taxYearStartMonth,
  openingBalances: settings?.openingBalances ?? {},
  accountNameOverrides: settings?.accountNameOverrides ?? {},
  customAccounts: normalizeCustomAccounts(settings?.customAccounts),
  categorization: normalizeCategorizationSettings(settings?.categorization),
  categoryRules: normalizeCategoryRules(settings?.categoryRules),
});

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('transactions')) {
        database.createObjectStore('transactions', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('importBatches')) {
        database.createObjectStore('importBatches', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('settings')) {
        database.createObjectStore('settings', { keyPath: 'id' });
      }
    };

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });

const storeRequest = async <T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const request = operation(store);
    let result: T | undefined;
    let succeeded = false;

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      result = request.result;
      succeeded = true;
    };
    transaction.oncomplete = () => {
      database.close();
      if (!succeeded) {
        reject(new Error('IndexedDB transaction completed without a result.'));
        return;
      }
      resolve(result as T);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

const transactionRequest = async (
  storeNames: StoreName[],
  operation: (stores: Record<StoreName, IDBObjectStore>) => void,
): Promise<void> => {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeNames, 'readwrite');
    const stores = storeNames.reduce(
      (record, storeName) => {
        record[storeName] = transaction.objectStore(storeName);
        return record;
      },
      {} as Record<StoreName, IDBObjectStore>,
    );

    operation(stores);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

// Rewrites transaction IDs that don't match the current `stableTransactionId`
// hash. Lets us change the hash function without losing dedup on re-import for
// data that was saved under a previous hash. No-op when every ID already
// matches the current hash.
const migrateTransactionIds = async (
  database: IDBDatabase,
  transactions: Transaction[],
): Promise<Transaction[]> => {
  const transactionHashInput = (transaction: Transaction) => ({
    sourceRow: transaction.sourceRow,
    date: transaction.date,
    description: transaction.description,
    amount: transaction.amount,
    raw: transaction.raw,
  });
  const currentIdFor = (transaction: Transaction) =>
    stableTransactionId(
      `${transaction.sourceAccountId ?? defaultSourceAccountId}-${transaction.sourceFile}`,
      transactionHashInput(transaction),
    );
  const stale = transactions.filter(
    (transaction) => {
      const withSource = {
        ...transaction,
        sourceAccountId: transaction.sourceAccountId ?? defaultSourceAccountId,
      };
      return currentIdFor(withSource) !== transaction.id;
    },
  );

  if (stale.length === 0) {
    return transactions.map((transaction) => ({
      ...transaction,
      sourceAccountId: transaction.sourceAccountId ?? defaultSourceAccountId,
    }));
  }

  const rewrites = new Map<string, Transaction>();
  stale.forEach((transaction) => {
    const id = currentIdFor(transaction);
    rewrites.set(transaction.id, {
      ...transaction,
      id,
      sourceAccountId: transaction.sourceAccountId ?? defaultSourceAccountId,
    });
  });

  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    rewrites.forEach((updated, oldId) => {
      store.delete(oldId);
      store.put(updated);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return transactions.map(
    (transaction) =>
      rewrites.get(transaction.id) ?? {
        ...transaction,
        sourceAccountId: transaction.sourceAccountId ?? defaultSourceAccountId,
      },
  );
};

export const loadTransactions = async (): Promise<Transaction[]> => {
  const database = await openDatabase();
  try {
    const raw = await new Promise<Transaction[]>((resolve, reject) => {
      const tx = database.transaction('transactions', 'readonly');
      const request = tx.objectStore('transactions').getAll();
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve(request.result as Transaction[]);
      tx.onerror = () => reject(tx.error);
    });
    const migrated = await migrateTransactionIds(database, raw);
    return migrated.sort((a, b) => b.date.localeCompare(a.date));
  } finally {
    database.close();
  }
};

export const newTransactionsForImport = (
  transactions: Transaction[],
  existingTransactionIds: Iterable<string>,
): Transaction[] => {
  const seenTransactionIds = new Set(existingTransactionIds);

  return transactions.filter((transaction) => {
    if (seenTransactionIds.has(transaction.id)) {
      return false;
    }

    seenTransactionIds.add(transaction.id);
    return true;
  });
};

export const importBatchWithCounts = (
  batch: ImportBatch,
  result: SaveImportResult,
): ImportBatch => ({
  ...batch,
  importedCount: result.importedCount,
  skippedCount: result.skippedCount,
});

export const saveImport = async (
  batch: ImportBatch,
  transactions: Transaction[],
): Promise<SaveImportResult> => {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      ['importBatches', 'transactions'],
      'readwrite',
    );
    const transactionStore = transaction.objectStore('transactions');
    const importBatchStore = transaction.objectStore('importBatches');
    const getTransactionsRequest = transactionStore.getAll();
    let result: SaveImportResult = {
      importedCount: 0,
      skippedCount: transactions.length,
      matchedTransferCount: 0,
    };

    getTransactionsRequest.onerror = () => reject(getTransactionsRequest.error);
    getTransactionsRequest.onsuccess = () => {
      const existingTransactions = getTransactionsRequest.result as Transaction[];
      const existingTransactionIds = existingTransactions.map(
        (existingTransaction) => existingTransaction.id,
      );
      const newTransactions = newTransactionsForImport(
        transactions,
        existingTransactionIds,
      );
      const transferMatches = matchImportedTransfers(
        newTransactions,
        existingTransactions,
        batch.importedAt,
      );
      result = {
        importedCount: newTransactions.length,
        skippedCount: transactions.length - newTransactions.length,
        matchedTransferCount: transferMatches.existingTransactionUpdates.length,
      };

      importBatchStore.put(importBatchWithCounts(batch, result));
      transferMatches.existingTransactionUpdates.forEach((existingTransaction) =>
        transactionStore.put(existingTransaction),
      );
      transferMatches.importedTransactions.forEach((newTransaction) =>
        transactionStore.add(newTransaction),
      );
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

export const updateTransactionAccount = async (
  id: string,
  accountId: string | undefined,
): Promise<Transaction | undefined> => {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction('transactions', 'readwrite');
    const store = transaction.objectStore('transactions');
    const getRequest = store.get(id);
    let updated: Transaction | undefined;

    getRequest.onerror = () => reject(getRequest.error);
    getRequest.onsuccess = () => {
      const existing = getRequest.result as Transaction | undefined;
      if (!existing) {
        return;
      }

      updated = {
        ...existing,
        accountId,
        updatedAt: new Date().toISOString(),
      };
      store.put(updated);
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(updated);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

export const saveTransactions = async (
  transactions: Transaction[],
): Promise<void> => {
  await transactionRequest(['transactions'], (stores) => {
    transactions.forEach((transaction) => stores.transactions.put(transaction));
  });
};

export const flushLedgerForSourceAccount = async (
  sourceAccountId: string,
): Promise<number> => {
  const database = await openDatabase();
  const now = new Date().toISOString();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      ['transactions', 'importBatches'],
      'readwrite',
    );
    const transactionStore = transaction.objectStore('transactions');
    const importBatchStore = transaction.objectStore('importBatches');
    const getRequest = transactionStore.getAll();
    const deletedTransferMatchIds = new Set<string>();
    let deletedCount = 0;

    getRequest.onerror = () => reject(getRequest.error);
    getRequest.onsuccess = () => {
      const savedTransactions = getRequest.result as Transaction[];
      const transactionsToDelete: Transaction[] = [];
      const transactionsToKeep: Transaction[] = [];
      const deletedBatchIds = new Set<string>();
      const remainingBatchIds = new Set<string>();

      savedTransactions.forEach((savedTransaction) => {
        if (sourceAccountIdFor(savedTransaction) === sourceAccountId) {
          transactionsToDelete.push(savedTransaction);
          deletedBatchIds.add(savedTransaction.importBatchId);
          if (savedTransaction.transferMatchId) {
            deletedTransferMatchIds.add(savedTransaction.transferMatchId);
          }
        } else {
          transactionsToKeep.push(savedTransaction);
          remainingBatchIds.add(savedTransaction.importBatchId);
        }
      });

      transactionsToDelete.forEach((savedTransaction) => {
        deletedCount += 1;
        transactionStore.delete(savedTransaction.id);
      });

      deletedBatchIds.forEach((batchId) => {
        if (!remainingBatchIds.has(batchId)) {
          importBatchStore.delete(batchId);
        }
      });

      if (deletedTransferMatchIds.size > 0) {
        transactionsToKeep.forEach((savedTransaction) => {
          if (
            !savedTransaction.transferMatchId ||
            !deletedTransferMatchIds.has(savedTransaction.transferMatchId)
          ) {
            return;
          }

          const { transferMatchId: _removed, ...unmatchedTransaction } =
            savedTransaction;
          transactionStore.put({
            ...unmatchedTransaction,
            updatedAt: now,
          });
        });
      }
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(deletedCount);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

export const loadSettings = async (): Promise<CompanySettings> => {
  const saved = await storeRequest<
    { id: string; value: Partial<CompanySettings> } | undefined
  >(
    'settings',
    'readonly',
    (store) => store.get(SETTINGS_KEY),
  );

  return normalizeSettings(saved?.value);
};

export const saveSettings = async (settings: CompanySettings): Promise<void> => {
  await storeRequest<IDBValidKey>('settings', 'readwrite', (store) =>
    store.put({ id: SETTINGS_KEY, value: settings }),
  );
};
