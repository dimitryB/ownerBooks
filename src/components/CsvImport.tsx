import { useCallback, useMemo, useState } from 'react';
import {
  categorizationAccountsFor,
  defaultSourceAccountId,
  sourceAccountsFor,
} from '../domain/accounts';
import type {
  Account,
  CategorizationSuggestion,
  ColumnMapping,
  CompanySettings,
  ImportBatch,
  NormalizedCsvRow,
  Transaction,
} from '../domain/types';
import {
  detectColumns,
  normalizeCsvRows,
  parseCsv,
  stableTransactionId,
} from '../lib/csv';
import type { SaveImportResult } from '../lib/storage';
import {
  detectQuickBooksColumns,
  normalizeQuickBooksRows,
  type QuickBooksMapping,
} from '../lib/quickbooksImport';
import {
  categorizeTransaction,
  shouldAutoApplySuggestion,
  suggestCategoryFromRules,
} from '../domain/categorization';

interface CsvImportProps {
  accounts: Account[];
  settings: CompanySettings;
  onImport: (
    batch: ImportBatch,
    transactions: Transaction[],
  ) => Promise<SaveImportResult>;
}

type ImportMode = 'bank' | 'quickbooks';
const skipQuickBooksRows = '__skip__';

const batchId = (filename: string) => `batch-${Date.now()}-${filename.replace(/\W+/g, '-')}`;

export default function CsvImport({ accounts, settings, onImport }: CsvImportProps) {
  const [mode, setMode] = useState<ImportMode>('bank');
  const [filename, setFilename] = useState('');
  const [csvText, setCsvText] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [quickBooksMapping, setQuickBooksMapping] = useState<QuickBooksMapping>({});
  const [accountMappings, setAccountMappings] = useState<Record<string, string>>({});
  const [sourceAccountMappings, setSourceAccountMappings] = useState<
    Record<string, string>
  >({});
  const [sourceAccountId, setSourceAccountId] = useState(defaultSourceAccountId);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const categorizationAccounts = useMemo(
    () => categorizationAccountsFor(accounts),
    [accounts],
  );
  const sourceAccounts = useMemo(() => sourceAccountsFor(accounts), [accounts]);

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
  const quickBooksRowsMissingAccount = useMemo(
    () =>
      mode === 'quickbooks'
        ? preview.rows.filter((row) => !row.externalAccountName).length
        : 0,
    [mode, preview.rows],
  );
  const unmappedQuickBooksSourceAccounts = useMemo(
    () =>
      mode === 'quickbooks'
        ? externalAccountNames.filter(
            (accountName) => !sourceAccountMappings[accountName],
          )
        : [],
    [externalAccountNames, mode, sourceAccountMappings],
  );
  const rowsReadyToImport = useMemo(
    () =>
      mode === 'quickbooks'
        ? preview.rows.filter(
            (row) =>
              row.externalAccountName &&
              sourceAccountMappings[row.externalAccountName] &&
              sourceAccountMappings[row.externalAccountName] !== skipQuickBooksRows,
          )
        : preview.rows,
    [mode, preview.rows, sourceAccountMappings],
  );

  const accountName = (accountId: string | undefined) =>
    categorizationAccounts.find((account) => account.id === accountId)?.name;

  const transactionFromRow = useCallback((
    row: NormalizedCsvRow,
    importBatchId: string,
    now: string,
  ): Transaction => {
    const rowSourceAccountId =
      mode === 'quickbooks' && row.externalAccountName
        ? sourceAccountMappings[row.externalAccountName]
        : sourceAccountId;
    const mappedAccountId = row.externalAccountName
      ? accountMappings[row.externalAccountName] || undefined
      : undefined;

    return {
      id: stableTransactionId(`${rowSourceAccountId}-${filename}`, row),
      importBatchId,
      sourceFile: filename,
      sourceRow: row.sourceRow,
      date: row.date,
      description: row.description,
      amount: row.amount,
      sourceAccountId: rowSourceAccountId,
      accountId: mappedAccountId,
      categorizationSource: mappedAccountId ? 'import-mapping' : undefined,
      categorizationConfidence: mappedAccountId ? 1 : undefined,
      categorizationReason: mappedAccountId
        ? `Mapped from ${row.externalAccountName}.`
        : undefined,
      externalAccountName: row.externalAccountName,
      externalType: row.externalType,
      raw: row.raw,
      createdAt: now,
      updatedAt: now,
    };
  }, [
    accountMappings,
    filename,
    mode,
    sourceAccountId,
    sourceAccountMappings,
  ]);

  const previewTransactions = useMemo(
    () => rowsReadyToImport.map((row) => transactionFromRow(row, 'preview', '')),
    [rowsReadyToImport, transactionFromRow],
  );
  const previewTransactionByRow = useMemo(
    () =>
      new Map(
        previewTransactions.map((transaction) => [
          transaction.sourceRow,
          transaction,
        ]),
      ),
    [previewTransactions],
  );
  const ruleSuggestionByTransactionId = useMemo(() => {
    const entries = previewTransactions.flatMap((transaction) => {
      if (transaction.accountId) {
        return [];
      }

      const suggestion = suggestCategoryFromRules(
        transaction,
        accounts,
        settings.categoryRules,
      );
      return suggestion
        ? ([[transaction.id, suggestion]] as [string, CategorizationSuggestion][])
        : [];
    });
    return new Map(entries);
  }, [accounts, previewTransactions, settings.categoryRules]);

  const previewCategoryLabel = (sourceRow: number) => {
    const transaction = previewTransactionByRow.get(sourceRow);
    if (!transaction) {
      return 'Uncategorized';
    }

    if (transaction.accountId) {
      return `${accountName(transaction.accountId) ?? transaction.accountId} (mapped)`;
    }

    const suggestion = ruleSuggestionByTransactionId.get(transaction.id);
    if (!suggestion) {
      return 'Uncategorized';
    }

    const name = accountName(suggestion.accountId) ?? suggestion.accountId;
    return shouldAutoApplySuggestion(suggestion, settings.categorization)
      ? `${name} (auto rule)`
      : `Suggested: ${name}`;
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }

    setImportError('');
    try {
      const text = await file.text();
      if (text.includes('\0')) {
        throw new Error('The selected file does not appear to be a text CSV.');
      }
      const parsedFile = parseCsv(text);
      setFilename(file.name);
      setCsvText(text);
      setMapping(detectColumns(parsedFile.headers));
      setQuickBooksMapping(detectQuickBooksColumns(parsedFile.headers));
      setAccountMappings({});
      setSourceAccountMappings({});
    } catch (caught) {
      setFilename('');
      setCsvText('');
      setMapping({});
      setQuickBooksMapping({});
      setAccountMappings({});
      setSourceAccountMappings({});
      const detail = caught instanceof Error ? ` ${caught.message}` : '';
      setImportError(`Unable to read ${file.name}.${detail}`);
    }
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
    if (
      !filename ||
      importBusy ||
      rowsReadyToImport.length === 0 ||
      preview.issues.length > 0 ||
      quickBooksRowsMissingAccount > 0 ||
      unmappedQuickBooksSourceAccounts.length > 0
    ) {
      return;
    }

    const now = new Date().toISOString();
    const id = batchId(filename);
    const transactions = rowsReadyToImport.map<Transaction>((row) => {
      const transaction = transactionFromRow(row, id, now);
      if (transaction.accountId) {
        return transaction;
      }

      const suggestion = suggestCategoryFromRules(
        transaction,
        accounts,
        settings.categoryRules,
      );
      if (!suggestion || !shouldAutoApplySuggestion(suggestion, settings.categorization)) {
        return transaction;
      }

      return categorizeTransaction(
        transaction,
        suggestion.accountId,
        suggestion.source,
        now,
        suggestion,
      );
    });

    setImportBusy(true);
    setImportError('');
    try {
      await onImport(
        {
          id,
          filename,
          importedAt: now,
          rowCount: transactions.length,
        },
        transactions,
      );
    } catch (caught) {
      setImportError(
        caught instanceof Error
          ? `Import failed; no rows were saved beyond this point. ${caught.message}`
          : 'Import failed. Try again or reload the app.',
      );
    } finally {
      setImportBusy(false);
    }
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
      <label className="field">
        {mode === 'quickbooks' ? 'Default bank CSV source account' : 'Source account'}
        <select
          value={sourceAccountId}
          onChange={(event) => setSourceAccountId(event.target.value)}
          disabled={mode === 'quickbooks'}
        >
          {sourceAccounts.map((account) => (
            <option value={account.id} key={account.id}>
              {account.name}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        {mode === 'quickbooks'
          ? 'QuickBooks exports can contain multiple accounts. Map each QBO account below so only checking, savings, and credit-card source rows are imported.'
          : 'Pick the account this CSV came from. Checking and savings increase assets when amounts are positive. Credit card charges should import as negative amounts; payments should import as positive amounts.'}
      </p>
      <p className="hint">
        Learned category rules are shown in the preview and auto-applied during
        import when automatic rule mode is enabled. Ollama suggestions can be run
        from the Transactions tab after import.
      </p>
      {importError && <p className="warning">{importError}</p>}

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
              <h3>Map QuickBooks source accounts</h3>
              <p>
                Required: choose which QBO accounts represent imported source
                accounts. Skip income, expense, equity, and other non-source
                accounts from full ledger exports.
              </p>
              <div className="mapping-grid">
                {externalAccountNames.map((accountName) => (
                  <label className="field" key={accountName}>
                    {accountName}
                    <select
                      value={sourceAccountMappings[accountName] ?? ''}
                      onChange={(event) =>
                        setSourceAccountMappings((current) => ({
                          ...current,
                          [accountName]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Choose source or skip</option>
                      <option value={skipQuickBooksRows}>Skip rows from this account</option>
                      {sourceAccounts.map((account) => (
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

          {mode === 'quickbooks' && externalAccountNames.length > 0 && (
            <div className="card nested">
              <h3>Map QuickBooks categories</h3>
              <p>
                Optional: map QBO account names to this app's chart now. Unmapped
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

          {(quickBooksRowsMissingAccount > 0 ||
            unmappedQuickBooksSourceAccounts.length > 0) && (
            <div className="warning">
              <strong>QuickBooks source mapping required:</strong>
              <ul>
                {quickBooksRowsMissingAccount > 0 && (
                  <li>
                    {quickBooksRowsMissingAccount} row(s) are missing a mapped
                    QuickBooks account/source column.
                  </li>
                )}
                {unmappedQuickBooksSourceAccounts.map((accountName) => (
                  <li key={accountName}>
                    Choose a source account or skip rows for {accountName}.
                  </li>
                ))}
              </ul>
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
                      {previewCategoryLabel(row.sourceRow)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button
            type="button"
            onClick={() => void importRows()}
            disabled={
              importBusy ||
              rowsReadyToImport.length === 0 ||
              preview.issues.length > 0 ||
              quickBooksRowsMissingAccount > 0 ||
              unmappedQuickBooksSourceAccounts.length > 0
            }
          >
            {importBusy
              ? 'Importing…'
              : `Import ${rowsReadyToImport.length} valid rows`}
          </button>
        </>
      )}
    </section>
  );
}
