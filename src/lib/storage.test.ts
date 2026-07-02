import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CategoryRule,
  CompanySettings,
  ImportBatch,
  Transaction,
} from '../domain/types';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  backupFilenameFor,
  backupSummary,
  createBackup,
  defaultSettings,
  deleteTransaction,
  flushLedgerForSourceAccount,
  importBatchWithCounts,
  loadDeletedTransactionIds,
  loadTransactions,
  newTransactionsForImport,
  parseBackupJson,
  restoreBackup,
  saveImport,
  saveTransactions,
} from './storage';
import { stableTransactionId } from './csv';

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

  it('also skips transactions that have deletion tombstones', () => {
    expect(
      newTransactionsForImport(
        [transaction('txn-deleted'), transaction('txn-new')],
        [],
        ['txn-deleted'],
      ),
    ).toEqual([transaction('txn-new')]);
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

describe('backup helpers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const categoryRule: CategoryRule = {
    id: 'rule-software',
    pattern: 'github',
    accountId: 'software-expense',
    amountSign: 'negative',
    sourceAccountId: 'checking-cash',
    enabled: true,
    confidence: 0.95,
    useCount: 3,
    overrideCount: 0,
    createdFromTransactionId: 'txn-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
  const settings: CompanySettings = {
    ...defaultSettings,
    companyName: 'Acme Books',
    customAccounts: [
      {
        id: 'custom-loan-payable',
        name: 'Loan Payable',
        type: 'liability',
      },
    ],
    categoryRules: [categoryRule],
  };
  const batch: ImportBatch = {
    id: 'batch-1',
    filename: 'bank.csv',
    importedAt: '2026-01-01T00:00:00.000Z',
    rowCount: 1,
    importedCount: 1,
    skippedCount: 0,
  };
  const backup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-05-10T12:00:00.000Z',
    settings,
    transactions: [transaction('txn-1', 'software-expense')],
    importBatches: [batch],
    deletedTransactions: [],
  };

  it('parses a complete backup and summarizes its contents', () => {
    const parsed = parseBackupJson(JSON.stringify(backup));

    expect(parsed).toEqual(backup);
    expect(backupSummary(parsed)).toEqual({
      companyName: 'Acme Books',
      exportedAt: '2026-05-10T12:00:00.000Z',
      transactionCount: 1,
      importBatchCount: 1,
      categoryRuleCount: 1,
      customAccountCount: 1,
    });
  });

  it('accepts backups exported before the Owner Books rename', () => {
    const parsed = parseBackupJson(
      JSON.stringify({
        ...backup,
        format: 'local-scorp-books.backup',
      }),
    );

    expect(parsed.format).toBe(BACKUP_FORMAT);
    expect(parsed.transactions).toEqual(backup.transactions);
  });

  it('rejects files that are not supported backup JSON', () => {
    expect(() => parseBackupJson('not json')).toThrow('not valid JSON');
    expect(() =>
      parseBackupJson(
        JSON.stringify({
          ...backup,
          format: 'other-app.backup',
        }),
      ),
    ).toThrow('not an Owner Books backup');
    expect(() =>
      parseBackupJson(
        JSON.stringify({
          ...backup,
          version: 99,
        }),
      ),
    ).toThrow('not supported');
    expect(() =>
      parseBackupJson(
        JSON.stringify({
          ...backup,
          transactions: [{ id: 'txn-broken' }],
        }),
      ),
    ).toThrow('transactions entry 1 is malformed');
  });

  it('allows backups to restore ledger rows with empty descriptions', () => {
    const parsed = parseBackupJson(
      JSON.stringify({
        ...backup,
        transactions: [
          { ...transaction('txn-empty-description'), description: '' },
        ],
      }),
    );

    expect(parsed.transactions[0].description).toBe('');
  });

  it('normalizes missing category-rule override counts from legacy backups', () => {
    const { overrideCount, ...legacyRule } = categoryRule;
    const parsed = parseBackupJson(
      JSON.stringify({
        ...backup,
        settings: {
          ...settings,
          categoryRules: [legacyRule],
        },
      }),
    );

    expect(parsed.settings.categoryRules[0].overrideCount).toBe(0);
    expect(overrideCount).toBe(0);
  });

  it('accepts legacy backups without deletion tombstones', () => {
    const { deletedTransactions, ...legacyBackup } = backup;
    const parsed = parseBackupJson(JSON.stringify(legacyBackup));

    expect(parsed.deletedTransactions).toEqual([]);
    expect(deletedTransactions).toEqual([]);
  });

  it('floors and rounds restored category-rule override counts', () => {
    const parsed = parseBackupJson(
      JSON.stringify({
        ...backup,
        settings: {
          ...settings,
          categoryRules: [
            { ...categoryRule, id: 'rule-negative-overrides', overrideCount: -2 },
            { ...categoryRule, id: 'rule-rounded-overrides', overrideCount: '2.6' },
          ],
        },
      }),
    );

    expect(parsed.settings.categoryRules.map((rule) => rule.overrideCount)).toEqual([
      0,
      3,
    ]);
  });

  it('builds readable dated backup filenames', () => {
    expect(
      backupFilenameFor(
        { ...defaultSettings, companyName: 'Acme & Sons LLC' },
        '2026-05-10T12:00:00.000Z',
      ),
    ).toBe('acme-sons-llc-backup-2026-05-10.json');
  });

  it('falls back to today when a backup timestamp has no ISO date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

    expect(
      backupFilenameFor(
        { ...defaultSettings, companyName: 'Acme Books' },
        'not-a-date',
      ),
    ).toBe('acme-books-backup-2026-06-15.json');
  });
});

const deleteTestDatabase = () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('local-scorp-books');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Test database deletion was blocked.'));
  });

const importedTransaction = (): Transaction => {
  const row = {
    sourceRow: 2,
    date: '2026-01-01',
    description: 'Software',
    amount: -20,
    raw: {},
  };
  return {
    ...transaction(
      stableTransactionId('checking-cash-bank.csv', row),
      'software-expense',
    ),
    ...row,
  };
};

describe('IndexedDB transaction identity and tombstones', () => {
  beforeEach(async () => {
    await deleteTestDatabase();
  });

  afterEach(async () => {
    await deleteTestDatabase();
  });

  it('opens and upgrades a version 1 database without disturbing its ledger', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('local-scorp-books', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('transactions', { keyPath: 'id' });
        request.result.createObjectStore('importBatches', { keyPath: 'id' });
        request.result.createObjectStore('settings', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('transactions', 'readwrite');
        tx.objectStore('transactions').put(importedTransaction());
        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });

    expect(await loadTransactions()).toHaveLength(1);
    expect(await loadDeletedTransactionIds()).toEqual([]);
  });

  it('prevents a deleted imported row from returning on re-import', async () => {
    const saved = importedTransaction();
    await saveTransactions([saved]);
    await deleteTransaction(saved.id);

    const result = await saveImport(
      {
        id: 'batch-2',
        filename: 'bank.csv',
        importedAt: '2026-02-01T00:00:00.000Z',
        rowCount: 1,
      },
      [saved],
    );

    expect(result).toMatchObject({ importedCount: 0, skippedCount: 1 });
    expect(await loadTransactions()).toEqual([]);
    expect(await loadDeletedTransactionIds()).toEqual([saved.id]);
  });

  it('keeps an edited imported transaction id stable on load', async () => {
    const original = importedTransaction();
    const edited = {
      ...original,
      description: 'Edited software',
      amount: -25,
      contentEditedAt: '2026-02-01T00:00:00.000Z',
    };
    await saveTransactions([edited]);

    expect((await loadTransactions())[0]).toMatchObject({
      id: original.id,
      description: 'Edited software',
      amount: -25,
    });
  });

  it('does not duplicate an edited row when its original CSV is re-imported', async () => {
    const original = importedTransaction();
    await saveTransactions([
      {
        ...original,
        description: 'Edited software',
        contentEditedAt: '2026-02-01T00:00:00.000Z',
      },
    ]);

    const result = await saveImport(
      {
        id: 'batch-2',
        filename: 'bank.csv',
        importedAt: '2026-02-02T00:00:00.000Z',
        rowCount: 1,
      },
      [original],
    );
    const saved = await loadTransactions();

    expect(result).toMatchObject({ importedCount: 0, skippedCount: 1 });
    expect(saved).toHaveLength(1);
    expect(saved[0].description).toBe('Edited software');
  });

  it('round-trips tombstones in backups and clears them on account flush', async () => {
    const saved = importedTransaction();
    await saveTransactions([saved]);
    await deleteTransaction(saved.id);
    const backup = await createBackup('2026-03-01T00:00:00.000Z');

    expect(backup.deletedTransactions).toHaveLength(1);
    await restoreBackup(backup);
    expect(await loadDeletedTransactionIds()).toEqual([saved.id]);

    await flushLedgerForSourceAccount('checking-cash');
    expect(await loadDeletedTransactionIds()).toEqual([]);
  });
});
