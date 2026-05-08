import { useMemo, useState } from 'react';
import { categorizationAccounts } from '../domain/accounts';
import type { ColumnMapping, ImportBatch, Transaction } from '../domain/types';
import {
  detectColumns,
  normalizeCsvRows,
  parseCsv,
  stableTransactionId,
} from '../lib/csv';
import {
  detectQuickBooksColumns,
  normalizeQuickBooksRows,
  type QuickBooksMapping,
} from '../lib/quickbooksImport';

interface CsvImportProps {
  onImport: (batch: ImportBatch, transactions: Transaction[]) => Promise<void>;
}

type ImportMode = 'bank' | 'quickbooks';

const batchId = (filename: string) => `batch-${Date.now()}-${filename.replace(/\W+/g, '-')}`;

export default function CsvImport({ onImport }: CsvImportProps) {
  const [mode, setMode] = useState<ImportMode>('bank');
  const [filename, setFilename] = useState('');
  const [csvText, setCsvText] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [quickBooksMapping, setQuickBooksMapping] = useState<QuickBooksMapping>({});
  const [accountMappings, setAccountMappings] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');

  const parsed = useMemo(() => parseCsv(csvText), [csvText]);
  const preview = useMemo(
    () =>
      mode === 'quickbooks'
        ? normalizeQuickBooksRows(parsed, quickBooksMapping)
        : normalizeCsvRows(parsed, mapping),
    [mapping, mode, parsed, quickBooksMapping],
  );
  const externalAccountNames = useMemo(
    () =>
      Array.from(
        new Set(
          preview.rows
            .map((row) => row.externalAccountName)
            .filter((accountName): accountName is string => Boolean(accountName)),
        ),
      ).sort((a, b) => a.localeCompare(b)),
    [preview.rows],
  );

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    const text = await file.text();
    const parsedFile = parseCsv(text);
    setFilename(file.name);
    setCsvText(text);
    setMapping(detectColumns(parsedFile.headers));
    setQuickBooksMapping(detectQuickBooksColumns(parsedFile.headers));
    setAccountMappings({});
    setStatus('');
  };

  const updateMapping = (key: keyof ColumnMapping, value: string) => {
    setMapping((current) => ({
      ...current,
      [key]: value || undefined,
    }));
  };

  const updateQuickBooksMapping = (key: keyof QuickBooksMapping, value: string) => {
    setQuickBooksMapping((current) => ({
      ...current,
      [key]: value || undefined,
    }));
  };

  const importRows = async () => {
    if (!filename || preview.rows.length === 0 || preview.issues.length > 0) {
      return;
    }

    const now = new Date().toISOString();
    const id = batchId(filename);
    const transactions = preview.rows.map<Transaction>((row) => ({
      id: stableTransactionId(filename, row),
      importBatchId: id,
      sourceFile: filename,
      sourceRow: row.sourceRow,
      date: row.date,
      description: row.description,
      amount: row.amount,
      accountId: row.externalAccountName
        ? accountMappings[row.externalAccountName] || undefined
        : undefined,
      externalAccountName: row.externalAccountName,
      externalType: row.externalType,
      raw: row.raw,
      createdAt: now,
      updatedAt: now,
    }));

    await onImport(
      {
        id,
        filename,
        importedAt: now,
        rowCount: transactions.length,
      },
      transactions,
    );
    setStatus(`Imported ${transactions.length} rows from ${filename}.`);
  };

  return (
    <section className="card">
      <h2>Import CSV</h2>
      <p>
        Upload a bank CSV or a QuickBooks Online report export, confirm the
        detected columns, review validation messages, then import transactions.
      </p>
      <div className="mode-switch" role="group" aria-label="Import type">
        <button
          type="button"
          className={mode === 'bank' ? 'active' : undefined}
          onClick={() => setMode('bank')}
        >
          Bank CSV
        </button>
        <button
          type="button"
          className={mode === 'quickbooks' ? 'active' : undefined}
          onClick={() => setMode('quickbooks')}
        >
          QuickBooks export
        </button>
      </div>
      <label className="field">
        CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => void handleFile(event.target.files?.[0])}
        />
      </label>

      {parsed.headers.length > 0 && (
        <>
          <div className="mapping-grid">
            {(mode === 'quickbooks'
              ? ([
                  'date',
                  'transactionType',
                  'number',
                  'name',
                  'memoDescription',
                  'account',
                  'split',
                  'amount',
                  'debit',
                  'credit',
                ] as const)
              : ([
                  'date',
                  'description',
                  'amount',
                  'debit',
                  'credit',
                  'balance',
                ] as const)
            ).map((key) =>
              mode === 'quickbooks' ? (
                <label className="field" key={key}>
                  {key}
                  <select
                    value={quickBooksMapping[key as keyof QuickBooksMapping] ?? ''}
                    onChange={(event) =>
                      updateQuickBooksMapping(
                        key as keyof QuickBooksMapping,
                        event.target.value,
                      )
                    }
                  >
                    <option value="">Not mapped</option>
                    {parsed.headers.map((header) => (
                      <option value={header} key={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="field" key={key}>
                  {key}
                  <select
                    value={mapping[key as keyof ColumnMapping] ?? ''}
                    onChange={(event) =>
                      updateMapping(key as keyof ColumnMapping, event.target.value)
                    }
                  >
                    <option value="">Not mapped</option>
                    {parsed.headers.map((header) => (
                      <option value={header} key={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              ),
            )}
          </div>

          {mode === 'quickbooks' && externalAccountNames.length > 0 && (
            <div className="card nested">
              <h3>Map QuickBooks accounts</h3>
              <p>
                Optional: map QBO account names to this MVP chart now. Unmapped
                rows import as uncategorized and can be assigned later.
              </p>
              <div className="mapping-grid">
                {externalAccountNames.map((accountName) => (
                  <label className="field" key={accountName}>
                    {accountName}
                    <select
                      value={accountMappings[accountName] ?? ''}
                      onChange={(event) =>
                        setAccountMappings((current) => ({
                          ...current,
                          [accountName]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Import uncategorized</option>
                      {categorizationAccounts.map((account) => (
                        <option value={account.id} key={account.id}>
                          {account.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          {preview.issues.length > 0 && (
            <div className="warning">
              <strong>Fix these rows before importing:</strong>
              <ul>
                {preview.issues.map((issue) => (
                  <li key={`${issue.sourceRow}-${issue.message}`}>
                    Row {issue.sourceRow}: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="amount">Amount</th>
                  {mode === 'quickbooks' && <th>QuickBooks account</th>}
                  <th>Import category</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, 10).map((row) => (
                  <tr key={row.sourceRow}>
                    <td>{row.sourceRow}</td>
                    <td>{row.date}</td>
                    <td>{row.description}</td>
                    <td className="amount">{row.amount.toFixed(2)}</td>
                    {mode === 'quickbooks' && (
                      <td>{row.externalAccountName ?? 'Not provided'}</td>
                    )}
                    <td>
                      {row.externalAccountName && accountMappings[row.externalAccountName]
                        ? categorizationAccounts.find(
                            (account) =>
                              account.id === accountMappings[row.externalAccountName ?? ''],
                          )?.name
                        : 'Uncategorized'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={() => void importRows()}
            disabled={preview.rows.length === 0 || preview.issues.length > 0}
          >
            Import {preview.rows.length} valid rows
          </button>
          {status && <p className="success">{status}</p>}
        </>
      )}
    </section>
  );
}
