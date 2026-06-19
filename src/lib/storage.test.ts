import { afterEach, describe, expect, it, vi } from 'vitest';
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
  defaultSettings,
  importBatchWithCounts,
  newTransactionsForImport,
  parseBackupJson,
} from './storage';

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
