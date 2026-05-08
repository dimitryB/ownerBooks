import type { CompanySettings, ImportBatch, Transaction } from '../domain/types';

const DB_NAME = 'local-scorp-books';
const DB_VERSION = 1;
const SETTINGS_KEY = 'company-settings';

export const defaultSettings: CompanySettings = {
  companyName: 'My S-Corp',
  taxYearStartMonth: 1,
  openingBalances: {},
};

type StoreName = 'transactions' | 'importBatches' | 'settings';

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

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    transaction.oncomplete = () => database.close();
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

export const loadTransactions = async (): Promise<Transaction[]> => {
  const transactions = await storeRequest<Transaction[]>(
    'transactions',
    'readonly',
    (store) => store.getAll(),
  );

  return transactions.sort((a, b) => b.date.localeCompare(a.date));
};

export const saveImport = async (
  batch: ImportBatch,
  transactions: Transaction[],
): Promise<void> => {
  await transactionRequest(['importBatches', 'transactions'], (stores) => {
    stores.importBatches.put(batch);
    transactions.forEach((transaction) => stores.transactions.put(transaction));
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
        resolve(undefined);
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

export const loadSettings = async (): Promise<CompanySettings> => {
  const saved = await storeRequest<{ id: string; value: CompanySettings } | undefined>(
    'settings',
    'readonly',
    (store) => store.get(SETTINGS_KEY),
  );

  return saved?.value ?? defaultSettings;
};

export const saveSettings = async (settings: CompanySettings): Promise<void> => {
  await storeRequest<IDBValidKey>('settings', 'readwrite', (store) =>
    store.put({ id: SETTINGS_KEY, value: settings }),
  );
};
