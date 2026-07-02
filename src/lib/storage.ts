import type {
  CategorizationMode,
  CategorizationSettings,
  CategorizationSource,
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
const DB_VERSION = 2;
const SETTINGS_KEY = 'company-settings';
export const BACKUP_FORMAT = 'owner-books.backup' as const;
const LEGACY_BACKUP_FORMAT = 'local-scorp-books.backup';
export const BACKUP_VERSION = 1 as const;

export const defaultSettings: CompanySettings = {
  companyName: '',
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

type StoreName =
  | 'transactions'
  | 'importBatches'
  | 'settings'
  | 'deletedTransactions';

export interface DeletedTransaction {
  id: string;
  sourceAccountId: string;
  deletedAt: string;
}

export interface SaveImportResult {
  importedCount: number;
  skippedCount: number;
  matchedTransferCount?: number;
}

export interface LocalBooksBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: CompanySettings;
  transactions: Transaction[];
  importBatches: ImportBatch[];
  deletedTransactions: DeletedTransaction[];
}

export interface BackupSummary {
  companyName: string;
  exportedAt: string;
  transactionCount: number;
  importBatchCount: number;
  categoryRuleCount: number;
  customAccountCount: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const requiredString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = optionalString(record[key])?.trim();
  return value ? value : undefined;
};

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const optionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const normalizeStringRecord = (value: unknown): Record<string, string> => {
  if (!isRecord(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
};

const normalizeNumberRecord = (value: unknown): Record<string, number> => {
  if (!isRecord(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]),
    ),
  );
};

const isCustomAccountType = (type: string): type is CustomAccountType =>
  customAccountTypes.includes(type as CustomAccountType);

const normalizeCustomAccounts = (
  customAccounts: unknown,
): CustomAccount[] =>
  (Array.isArray(customAccounts) ? customAccounts : [])
    .filter(
      (account): account is Record<string, unknown> =>
        isRecord(account) &&
        requiredString(account, 'id') !== undefined &&
        isCustomAccountType(String(account.type)),
    )
    .map((account) => ({
      id: String(account.id).trim(),
      name: optionalString(account.name)?.trim() || 'Untitled Account',
      type: account.type as CustomAccountType,
    }));

const categorizationModes: CategorizationMode[] = [
  'suggest-only',
  'auto-learned-rules',
  'auto-high-confidence',
];

const amountSigns: CategoryRuleAmountSign[] = ['any', 'positive', 'negative'];
const categorizationSources: CategorizationSource[] = [
  'manual',
  'import-mapping',
  'learned-rule',
  'llm',
  'transfer-match',
];

const normalizeConfidence = (value: unknown, fallback: number) => {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.min(1, Math.max(0, number));
};

const normalizeCategorizationSettings = (
  settings: unknown,
): CategorizationSettings => {
  const candidate = isRecord(settings) ? settings : {};
  return {
    mode: categorizationModes.includes(candidate.mode as CategorizationMode)
      ? (candidate.mode as CategorizationMode)
      : defaultSettings.categorization.mode,
    learnFromManualSelections:
      optionalBoolean(candidate.learnFromManualSelections) ??
      defaultSettings.categorization.learnFromManualSelections,
    ollamaEnabled:
      optionalBoolean(candidate.ollamaEnabled) ??
      defaultSettings.categorization.ollamaEnabled,
    ollamaUrl:
      optionalString(candidate.ollamaUrl)?.trim() ||
      defaultSettings.categorization.ollamaUrl,
    ollamaModel:
      optionalString(candidate.ollamaModel)?.trim() ||
      defaultSettings.categorization.ollamaModel,
    ollamaBatchSize: Math.min(
      100,
      Math.max(
        1,
        Math.round(
          Number(candidate.ollamaBatchSize) ||
            defaultSettings.categorization.ollamaBatchSize,
        ),
      ),
    ),
    ruleAutoApplyConfidence: normalizeConfidence(
      candidate.ruleAutoApplyConfidence,
      defaultSettings.categorization.ruleAutoApplyConfidence,
    ),
    llmAutoApplyConfidence: normalizeConfidence(
      candidate.llmAutoApplyConfidence,
      defaultSettings.categorization.llmAutoApplyConfidence,
    ),
  };
};

const normalizeCategoryRules = (
  categoryRules: unknown,
): CategoryRule[] =>
  (Array.isArray(categoryRules) ? categoryRules : [])
    .filter(
      (rule): rule is Record<string, unknown> =>
        isRecord(rule) &&
        requiredString(rule, 'id') !== undefined &&
        requiredString(rule, 'pattern') !== undefined &&
        requiredString(rule, 'accountId') !== undefined &&
        amountSigns.includes(rule.amountSign as CategoryRuleAmountSign),
    )
    .map((rule) => ({
      id: String(rule.id).trim(),
      pattern: String(rule.pattern).trim(),
      accountId: String(rule.accountId).trim(),
      amountSign: rule.amountSign as CategoryRuleAmountSign,
      sourceAccountId: optionalString(rule.sourceAccountId)?.trim() || undefined,
      enabled: optionalBoolean(rule.enabled) ?? true,
      confidence: normalizeConfidence(rule.confidence, 0.95),
      useCount: Math.max(0, Math.round(Number(rule.useCount) || 0)),
      overrideCount: Math.max(0, Math.round(Number(rule.overrideCount) || 0)),
      createdFromTransactionId:
        optionalString(rule.createdFromTransactionId)?.trim() || undefined,
      createdAt: optionalString(rule.createdAt) || new Date().toISOString(),
      updatedAt: optionalString(rule.updatedAt) || new Date().toISOString(),
    }));

const normalizeSettings = (
  settings: unknown,
): CompanySettings => {
  const candidate = isRecord(settings) ? settings : {};
  const taxYearStartMonth = finiteNumber(candidate.taxYearStartMonth);

  return {
    companyName:
      optionalString(candidate.companyName)?.trim() ?? defaultSettings.companyName,
    taxYearStartMonth:
      taxYearStartMonth !== undefined &&
      Number.isInteger(taxYearStartMonth) &&
      taxYearStartMonth >= 1 &&
      taxYearStartMonth <= 12
        ? taxYearStartMonth
        : defaultSettings.taxYearStartMonth,
    openingBalances: normalizeNumberRecord(candidate.openingBalances),
    accountNameOverrides: normalizeStringRecord(candidate.accountNameOverrides),
    customAccounts: normalizeCustomAccounts(candidate.customAccounts),
    categorization: normalizeCategorizationSettings(candidate.categorization),
    categoryRules: normalizeCategoryRules(candidate.categoryRules),
  };
};

const normalizeTransactionForBackup = (
  value: unknown,
): Transaction | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const id = requiredString(value, 'id');
  const importBatchId = requiredString(value, 'importBatchId');
  const sourceFile = requiredString(value, 'sourceFile');
  const sourceRow = finiteNumber(value.sourceRow);
  const date = requiredString(value, 'date');
  const description = optionalString(value.description);
  const amount = finiteNumber(value.amount);

  if (
    !id ||
    !importBatchId ||
    !sourceFile ||
    sourceRow === undefined ||
    !date ||
    description === undefined ||
    amount === undefined
  ) {
    return undefined;
  }

  const now = new Date().toISOString();
  const categorizationSource = optionalString(value.categorizationSource);

  return {
    id,
    importBatchId,
    sourceFile,
    sourceRow,
    date,
    description,
    amount,
    sourceAccountId: optionalString(value.sourceAccountId)?.trim() || undefined,
    accountId: optionalString(value.accountId)?.trim() || undefined,
    transferMatchId: optionalString(value.transferMatchId)?.trim() || undefined,
    externalAccountName:
      optionalString(value.externalAccountName)?.trim() || undefined,
    externalType: optionalString(value.externalType)?.trim() || undefined,
    categorizationSource: categorizationSources.includes(
      categorizationSource as CategorizationSource,
    )
      ? (categorizationSource as CategorizationSource)
      : undefined,
    categorizationConfidence: finiteNumber(value.categorizationConfidence),
    categorizationReason:
      optionalString(value.categorizationReason)?.trim() || undefined,
    categoryRuleId: optionalString(value.categoryRuleId)?.trim() || undefined,
    origin: value.origin === 'manual' ? 'manual' : undefined,
    contentEditedAt:
      optionalString(value.contentEditedAt)?.trim() || undefined,
    raw: normalizeStringRecord(value.raw),
    createdAt: optionalString(value.createdAt) || now,
    updatedAt: optionalString(value.updatedAt) || now,
  };
};

const normalizeImportBatchForBackup = (
  value: unknown,
): ImportBatch | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const id = requiredString(value, 'id');
  const filename = requiredString(value, 'filename');
  const importedAt = requiredString(value, 'importedAt');
  const rowCount = finiteNumber(value.rowCount);

  if (!id || !filename || !importedAt || rowCount === undefined) {
    return undefined;
  }

  return {
    id,
    filename,
    importedAt,
    rowCount,
    importedCount: finiteNumber(value.importedCount),
    skippedCount: finiteNumber(value.skippedCount),
  };
};

const normalizeDeletedTransactionForBackup = (
  value: unknown,
): DeletedTransaction | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const id = requiredString(value, 'id');
  const sourceAccountId = requiredString(value, 'sourceAccountId');
  const deletedAt = requiredString(value, 'deletedAt');
  return id && sourceAccountId && deletedAt
    ? { id, sourceAccountId, deletedAt }
    : undefined;
};

const normalizeBackupArray = <T>(
  value: unknown,
  label: string,
  normalize: (item: unknown) => T | undefined,
): T[] => {
  if (!Array.isArray(value)) {
    throw new Error(`Backup ${label} must be an array.`);
  }

  return value.map((item, index) => {
    const normalized = normalize(item);
    if (!normalized) {
      throw new Error(`Backup ${label} entry ${index + 1} is malformed.`);
    }
    return normalized;
  });
};

const normalizeBackup = (value: unknown): LocalBooksBackup => {
  if (!isRecord(value)) {
    throw new Error('Backup file must contain a JSON object.');
  }

  if (value.format !== BACKUP_FORMAT && value.format !== LEGACY_BACKUP_FORMAT) {
    throw new Error('Backup file is not an Owner Books backup.');
  }

  if (value.version !== BACKUP_VERSION) {
    throw new Error(
      `Backup version ${String(value.version)} is not supported by this app.`,
    );
  }

  const exportedAt = requiredString(value, 'exportedAt');
  if (!exportedAt) {
    throw new Error('Backup file is missing an export timestamp.');
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    settings: normalizeSettings(value.settings),
    transactions: normalizeBackupArray(
      value.transactions,
      'transactions',
      normalizeTransactionForBackup,
    ),
    importBatches: normalizeBackupArray(
      value.importBatches,
      'import batches',
      normalizeImportBatchForBackup,
    ),
    deletedTransactions:
      value.deletedTransactions === undefined
        ? []
        : normalizeBackupArray(
            value.deletedTransactions,
            'deleted transactions',
            normalizeDeletedTransactionForBackup,
          ),
  };
};

export const parseBackupJson = (text: string): LocalBooksBackup => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }

  return normalizeBackup(parsed);
};

export const backupSummary = (backup: LocalBooksBackup): BackupSummary => ({
  companyName: backup.settings.companyName,
  exportedAt: backup.exportedAt,
  transactionCount: backup.transactions.length,
  importBatchCount: backup.importBatches.length,
  categoryRuleCount: backup.settings.categoryRules.length,
  customAccountCount: backup.settings.customAccounts.length,
});

export const backupFilenameFor = (
  settings: CompanySettings,
  exportedAt: string,
) => {
  const companySlug =
    settings.companyName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'owner-books';
  const date = /^\d{4}-\d{2}-\d{2}/.test(exportedAt)
    ? exportedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  return `${companySlug}-backup-${date}.json`;
};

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
      if (!database.objectStoreNames.contains('deletedTransactions')) {
        database.createObjectStore('deletedTransactions', { keyPath: 'id' });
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
      if (transaction.origin === 'manual' || transaction.contentEditedAt) {
        return false;
      }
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

export const loadImportBatches = async (): Promise<ImportBatch[]> => {
  const batches = await storeRequest<ImportBatch[]>(
    'importBatches',
    'readonly',
    (store) => store.getAll(),
  );

  return batches.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
};

export const newTransactionsForImport = (
  transactions: Transaction[],
  existingTransactionIds: Iterable<string>,
  deletedTransactionIds: Iterable<string> = [],
): Transaction[] => {
  const seenTransactionIds = new Set([
    ...existingTransactionIds,
    ...deletedTransactionIds,
  ]);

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
      ['importBatches', 'transactions', 'deletedTransactions'],
      'readwrite',
    );
    const transactionStore = transaction.objectStore('transactions');
    const importBatchStore = transaction.objectStore('importBatches');
    const getTransactionsRequest = transactionStore.getAll();
    const getDeletedTransactionIdsRequest = transaction
      .objectStore('deletedTransactions')
      .getAllKeys();
    let existingTransactions: Transaction[] | undefined;
    let deletedTransactionIds: IDBValidKey[] | undefined;
    let importProcessed = false;
    let result: SaveImportResult = {
      importedCount: 0,
      skippedCount: transactions.length,
      matchedTransferCount: 0,
    };

    const processImport = () => {
      if (
        importProcessed ||
        !existingTransactions ||
        !deletedTransactionIds
      ) {
        return;
      }
      importProcessed = true;
      const existingTransactionIds = existingTransactions.map(
        (existingTransaction) => existingTransaction.id,
      );
      const newTransactions = newTransactionsForImport(
        transactions,
        existingTransactionIds,
        deletedTransactionIds.map(String),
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

    getTransactionsRequest.onerror = () => reject(getTransactionsRequest.error);
    getTransactionsRequest.onsuccess = () => {
      existingTransactions = getTransactionsRequest.result as Transaction[];
      processImport();
    };
    getDeletedTransactionIdsRequest.onerror = () =>
      reject(getDeletedTransactionIdsRequest.error);
    getDeletedTransactionIdsRequest.onsuccess = () => {
      deletedTransactionIds = getDeletedTransactionIdsRequest.result;
      processImport();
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

export const saveTransactions = async (
  transactions: Transaction[],
): Promise<void> => {
  await transactionRequest(['transactions'], (stores) => {
    transactions.forEach((transaction) => stores.transactions.put(transaction));
  });
};

export const loadDeletedTransactionIds = async (): Promise<string[]> => {
  const ids = await storeRequest<IDBValidKey[]>(
    'deletedTransactions',
    'readonly',
    (store) => store.getAllKeys(),
  );
  return ids.map(String);
};

export const deleteTransaction = async (
  id: string,
  relatedUpdates: Transaction[] = [],
): Promise<void> => {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      ['transactions', 'deletedTransactions'],
      'readwrite',
    );
    const transactionStore = transaction.objectStore('transactions');
    const deletedTransactionStore = transaction.objectStore('deletedTransactions');
    const getRequest = transactionStore.get(id);

    getRequest.onerror = () => reject(getRequest.error);
    getRequest.onsuccess = () => {
      const savedTransaction = getRequest.result as Transaction | undefined;
      if (!savedTransaction) {
        return;
      }
      deletedTransactionStore.put({
        id,
        sourceAccountId: sourceAccountIdFor(savedTransaction),
        deletedAt: new Date().toISOString(),
      } satisfies DeletedTransaction);
      transactionStore.delete(id);
      relatedUpdates.forEach((update) => transactionStore.put(update));
    };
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

export const flushLedgerForSourceAccount = async (
  sourceAccountId: string,
): Promise<number> => {
  const database = await openDatabase();
  const now = new Date().toISOString();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      ['transactions', 'importBatches', 'deletedTransactions'],
      'readwrite',
    );
    const transactionStore = transaction.objectStore('transactions');
    const importBatchStore = transaction.objectStore('importBatches');
    const getRequest = transactionStore.getAll();
    const deletedTransactionStore = transaction.objectStore('deletedTransactions');
    const getDeletedTransactionsRequest = deletedTransactionStore.getAll();
    const deletedTransferMatchIds = new Set<string>();
    let deletedCount = 0;

    getRequest.onerror = () => reject(getRequest.error);
    getDeletedTransactionsRequest.onerror = () =>
      reject(getDeletedTransactionsRequest.error);
    getDeletedTransactionsRequest.onsuccess = () => {
      (getDeletedTransactionsRequest.result as DeletedTransaction[])
        .filter((deleted) => deleted.sourceAccountId === sourceAccountId)
        .forEach((deleted) => deletedTransactionStore.delete(deleted.id));
    };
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

export const createBackup = async (
  exportedAt = new Date().toISOString(),
): Promise<LocalBooksBackup> => {
  const [settings, transactions, importBatches, deletedTransactions] =
    await Promise.all([
      loadSettings(),
      loadTransactions(),
      loadImportBatches(),
      storeRequest<DeletedTransaction[]>(
        'deletedTransactions',
        'readonly',
        (store) => store.getAll(),
      ),
    ]);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    settings,
    transactions,
    importBatches,
    deletedTransactions,
  };
};

export const restoreBackup = async (
  backup: LocalBooksBackup,
): Promise<BackupSummary> => {
  await transactionRequest(
    ['transactions', 'importBatches', 'settings', 'deletedTransactions'],
    (stores) => {
      stores.transactions.clear();
      stores.importBatches.clear();
      stores.settings.clear();
      stores.deletedTransactions.clear();
      backup.transactions.forEach((transaction) =>
        stores.transactions.put(transaction),
      );
      backup.importBatches.forEach((importBatch) =>
        stores.importBatches.put(importBatch),
      );
      stores.settings.put({
        id: SETTINGS_KEY,
        value: backup.settings,
      });
      backup.deletedTransactions.forEach((deletedTransaction) =>
        stores.deletedTransactions.put(deletedTransaction),
      );
    },
  );

  return backupSummary(backup);
};
