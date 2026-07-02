import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  categorizationAccountsFor,
  defaultSourceAccountId,
  sourceAccountsFor,
  transferAccountId,
} from '../domain/accounts';
import { fiscalYearOf } from '../domain/reporting';
import type { Account, CompanySettings, Transaction } from '../domain/types';
import { transferMatchCandidatesFor } from '../domain/transfers';
import type { ManualTransactionInput } from '../lib/manualTransactions';

interface TransactionsTableProps {
  accounts: Account[];
  settings: CompanySettings;
  transactions: Transaction[];
  busy: boolean;
  onAccountChange: (id: string, accountId: string | undefined) => Promise<unknown>;
  onTransferMatch: (id: string, matchId: string | undefined) => Promise<unknown>;
  onAddTransaction: (
    input: ManualTransactionInput,
    accountId: string | undefined,
  ) => Promise<boolean>;
  onEditTransaction: (
    id: string,
    changes: ManualTransactionInput,
  ) => Promise<boolean>;
  onDeleteTransaction: (id: string) => Promise<boolean>;
  onBulkAccountChange: (
    ids: string[],
    accountId: string | undefined,
  ) => Promise<boolean>;
}

type StatusFilter = 'all' | 'categorized' | 'uncategorized' | 'unmatched-transfer';

const ledgerColumnCount = 7;

const today = () => {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

export default function TransactionsTable({
  accounts,
  settings,
  transactions,
  busy,
  onAccountChange,
  onTransferMatch,
  onAddTransaction,
  onEditTransaction,
  onDeleteTransaction,
  onBulkAccountChange,
}: TransactionsTableProps) {
  const [year, setYear] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedTransactionId, setExpandedTransactionId] = useState<
    string | undefined
  >();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAccountId, setBulkAccountId] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [addDraft, setAddDraft] = useState<ManualTransactionInput>({
    date: today(),
    description: '',
    amount: '',
    sourceAccountId: defaultSourceAccountId,
  });
  const [addAccountId, setAddAccountId] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const [editDraft, setEditDraft] = useState<ManualTransactionInput>();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );
  const categorizationAccounts = useMemo(
    () => categorizationAccountsFor(accounts),
    [accounts],
  );
  const sourceAccounts = useMemo(() => sourceAccountsFor(accounts), [accounts]);

  const years = useMemo(
    () =>
      Array.from(
        new Set(
          transactions.map((transaction) =>
            fiscalYearOf(transaction.date, settings.taxYearStartMonth),
          ),
        ),
      ).sort((a, b) => b - a),
    [transactions, settings.taxYearStartMonth],
  );

  // Counterpart lookup is O(1) per row; a per-row scan over the full ledger
  // made renders quadratic once the ledger grew past a few hundred rows.
  const transferCounterpartById = useMemo(() => {
    const groups = new Map<string, Transaction[]>();
    transactions.forEach((transaction) => {
      if (!transaction.transferMatchId) {
        return;
      }
      groups.set(transaction.transferMatchId, [
        ...(groups.get(transaction.transferMatchId) ?? []),
        transaction,
      ]);
    });

    const counterparts = new Map<string, Transaction>();
    groups.forEach((group) => {
      group.forEach((transaction) => {
        const counterpart = group.find((candidate) => candidate.id !== transaction.id);
        if (counterpart) {
          counterparts.set(transaction.id, counterpart);
        }
      });
    });
    return counterparts;
  }, [transactions]);

  const filtered = useMemo(() => {
    const loweredSearch = search.toLowerCase();
    return transactions.filter((transaction) => {
      const matchesYear =
        year === 'all' ||
        fiscalYearOf(transaction.date, settings.taxYearStartMonth) === Number(year);
      const matchesStatus =
        status === 'all' ||
        (status === 'categorized' && transaction.accountId) ||
        (status === 'uncategorized' && !transaction.accountId) ||
        (status === 'unmatched-transfer' &&
          transaction.accountId === transferAccountId &&
          !transaction.transferMatchId);
      const matchesSearch = transaction.description
        .toLowerCase()
        .includes(loweredSearch);

      return matchesYear && matchesStatus && matchesSearch;
    });
  }, [transactions, year, status, search, settings.taxYearStartMonth]);

  const filteredIds = useMemo(
    () => filtered.map((transaction) => transaction.id),
    [filtered],
  );
  const selectedFilteredCount = filteredIds.filter((id) =>
    selectedIds.has(id),
  ).length;
  const allFilteredSelected =
    filteredIds.length > 0 && selectedFilteredCount === filteredIds.length;

  useEffect(() => {
    const availableIds = new Set(
      transactions.map((transaction) => transaction.id),
    );
    setSelectedIds((current) => {
      const next = new Set(
        [...current].filter((id) => availableIds.has(id)),
      );
      return next.size === current.size &&
        [...next].every((id) => current.has(id))
        ? current
        : next;
    });
  }, [transactions]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedFilteredCount > 0 && !allFilteredSelected;
    }
  }, [allFilteredSelected, selectedFilteredCount]);

  const sourceAccountName = (sourceAccountId: string | undefined) =>
    accountById.get(sourceAccountId ?? defaultSourceAccountId)?.name ?? 'Checking';

  const categorizationLabel = (transaction: Transaction) => {
    if (!transaction.accountId || !transaction.categorizationSource) {
      return '—';
    }

    const confidence =
      transaction.categorizationConfidence !== undefined
        ? ` · ${Math.round(transaction.categorizationConfidence * 100)}%`
        : '';

    return `${transaction.categorizationSource}${confidence}`;
  };

  const transferCandidates = (transaction: Transaction) => {
    const existingCounterpartId = transferCounterpartById.get(transaction.id)?.id;
    const automaticCandidates = transferMatchCandidatesFor(
      transaction,
      transactions,
      {
        sameDayOnly: false,
        maxDays: 14,
      },
    );
    const automaticCandidateIds = new Set(
      automaticCandidates.map((candidate) => candidate.id),
    );

    return transactions
      .filter((candidate) => {
        if (candidate.id === transaction.id) {
          return false;
        }
        if (candidate.id === existingCounterpartId) {
          return true;
        }
        return automaticCandidateIds.has(candidate.id);
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  };

  const isUnmatchedTransfer = (transaction: Transaction) =>
    transaction.accountId === transferAccountId && !transaction.transferMatchId;

  const transactionRowClassName = (transaction: Transaction) =>
    [
      !transaction.accountId ? 'uncategorized' : '',
      isUnmatchedTransfer(transaction) ? 'unmatched-transfer' : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;

  const toggleExpanded = (id: string) => {
    setExpandedTransactionId((current) => (current === id ? undefined : id));
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleAllFiltered = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allFilteredSelected) {
        filteredIds.forEach((id) => next.delete(id));
      } else {
        filteredIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const submitAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await onAddTransaction(addDraft, addAccountId || undefined)) {
      setAddDraft({
        date: today(),
        description: '',
        amount: '',
        sourceAccountId: sourceAccounts[0]?.id ?? defaultSourceAccountId,
      });
      setAddAccountId('');
      setAddOpen(false);
    }
  };

  const beginEdit = (transaction: Transaction) => {
    setEditingId(transaction.id);
    setEditDraft({
      date: transaction.date,
      description: transaction.description,
      amount: transaction.amount.toFixed(2),
    });
  };

  const submitEdit = async (
    event: FormEvent<HTMLFormElement>,
    transaction: Transaction,
  ) => {
    event.preventDefault();
    if (
      editDraft &&
      (await onEditTransaction(transaction.id, editDraft))
    ) {
      setEditingId(undefined);
      setEditDraft(undefined);
    }
  };

  const confirmDelete = async (transaction: Transaction) => {
    if (
      !window.confirm(
        `Delete "${transaction.description}" for ${transaction.amount.toFixed(2)}?`,
      )
    ) {
      return;
    }
    if (await onDeleteTransaction(transaction.id)) {
      setExpandedTransactionId(undefined);
      setEditingId(undefined);
    }
  };

  const applyBulkCategory = async () => {
    if (
      await onBulkAccountChange(
        Array.from(selectedIds),
        bulkAccountId || undefined,
      )
    ) {
      setSelectedIds(new Set());
    }
  };

  return (
    <section className="card">
      <div className="section-heading">
        <h2>Transactions</h2>
        <button
          type="button"
          className="secondary"
          onClick={() => setAddOpen((current) => !current)}
          disabled={busy}
        >
          {addOpen ? 'Cancel add' : 'Add transaction'}
        </button>
      </div>
      {addOpen && (
        <form className="transaction-form" onSubmit={(event) => void submitAdd(event)}>
          <label className="field">
            Date
            <input
              type="date"
              required
              value={addDraft.date}
              onChange={(event) =>
                setAddDraft((current) => ({
                  ...current,
                  date: event.target.value,
                }))
              }
            />
          </label>
          <label className="field grow">
            Description
            <input
              required
              value={addDraft.description}
              onChange={(event) =>
                setAddDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
          </label>
          <label className="field">
            Amount
            <input
              required
              inputMode="decimal"
              placeholder="-25.00"
              value={addDraft.amount}
              onChange={(event) =>
                setAddDraft((current) => ({
                  ...current,
                  amount: event.target.value,
                }))
              }
            />
          </label>
          <label className="field">
            Source account
            <select
              value={addDraft.sourceAccountId}
              onChange={(event) =>
                setAddDraft((current) => ({
                  ...current,
                  sourceAccountId: event.target.value,
                }))
              }
            >
              {sourceAccounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Category
            <select
              value={addAccountId}
              onChange={(event) => setAddAccountId(event.target.value)}
            >
              <option value="">Uncategorized</option>
              {categorizationAccounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy}>
            Add
          </button>
        </form>
      )}
      <div className="filters">
        <label className="field">
          Tax year
          <select value={year} onChange={(event) => setYear(event.target.value)}>
            <option value="all">All years</option>
            {years.map((availableYear) => (
              <option value={availableYear} key={availableYear}>
                {availableYear}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
          >
            <option value="all">All</option>
            <option value="uncategorized">Uncategorized</option>
            <option value="categorized">Categorized</option>
            <option value="unmatched-transfer">Unmatched transfers</option>
          </select>
        </label>
        <label className="field grow">
          Search description
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Vendor, memo, or payee"
          />
        </label>
      </div>
      {selectedIds.size > 0 && (
        <div className="bulk-actions">
          <span>{selectedIds.size} selected</span>
          <label className="field grow">
            Apply category
            <select
              value={bulkAccountId}
              onChange={(event) => setBulkAccountId(event.target.value)}
            >
              <option value="">Uncategorized</option>
              {categorizationAccounts.map((account) => (
                <option value={account.id} key={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void applyBulkCategory()}
            disabled={busy}
          >
            Apply
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setSelectedIds(new Set())}
            disabled={busy}
          >
            Clear
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="selection-column">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  aria-label="Select all filtered transactions"
                  checked={allFilteredSelected}
                  onChange={toggleAllFiltered}
                  disabled={busy || filteredIds.length === 0}
                />
              </th>
              <th>Date</th>
              <th>Source account</th>
              <th>Description</th>
              <th className="amount">Amount</th>
              <th>Account</th>
              <th>Categorized by</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((transaction) => {
              const isExpanded = expandedTransactionId === transaction.id;
              const counterpart = transferCounterpartById.get(transaction.id);
              const counterpartId = counterpart?.id;
              const rawEntries = Object.entries(transaction.raw).filter(
                ([, value]) => value.trim() !== '',
              );

              return (
                <Fragment key={transaction.id}>
                  <tr className={transactionRowClassName(transaction)}>
                    <td className="selection-column">
                      <input
                        type="checkbox"
                        aria-label={`Select ${transaction.description}`}
                        checked={selectedIds.has(transaction.id)}
                        onChange={() => toggleSelected(transaction.id)}
                        disabled={busy}
                      />
                    </td>
                    <td>{transaction.date}</td>
                    <td>{sourceAccountName(transaction.sourceAccountId)}</td>
                    <td>
                      <div className="transaction-description">
                        <span>{transaction.description}</span>
                        <button
                          type="button"
                          className="secondary detail-toggle"
                          aria-label={
                            isExpanded
                              ? 'Hide transaction details'
                              : 'Show transaction details'
                          }
                          aria-expanded={isExpanded}
                          aria-controls={`transaction-details-${transaction.id}`}
                          title={
                            isExpanded
                              ? 'Hide transaction details'
                              : 'Show transaction details'
                          }
                          onClick={() => toggleExpanded(transaction.id)}
                        >
                          {isExpanded ? '-' : '+'}
                        </button>
                      </div>
                    </td>
                    <td className="amount">{transaction.amount.toFixed(2)}</td>
                    <td>
                      <select
                        value={transaction.accountId ?? ''}
                        disabled={busy}
                        onChange={(event) =>
                          void onAccountChange(
                            transaction.id,
                            event.target.value || undefined,
                          )
                        }
                      >
                        <option value="">Uncategorized</option>
                        {categorizationAccounts.map((account) => (
                          <option value={account.id} key={account.id}>
                            {account.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td title={transaction.categorizationReason}>
                      {categorizationLabel(transaction)}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="transaction-detail-row">
                      <td
                        colSpan={ledgerColumnCount}
                        id={`transaction-details-${transaction.id}`}
                      >
                        <div className="transaction-details">
                          {editingId === transaction.id && editDraft ? (
                            <form
                              className="transaction-form"
                              onSubmit={(event) =>
                                void submitEdit(event, transaction)
                              }
                            >
                              <label className="field">
                                Date
                                <input
                                  type="date"
                                  required
                                  value={editDraft.date}
                                  onChange={(event) =>
                                    setEditDraft((current) =>
                                      current
                                        ? {
                                            ...current,
                                            date: event.target.value,
                                          }
                                        : current,
                                    )
                                  }
                                />
                              </label>
                              <label className="field grow">
                                Description
                                <input
                                  required
                                  value={editDraft.description}
                                  onChange={(event) =>
                                    setEditDraft((current) =>
                                      current
                                        ? {
                                            ...current,
                                            description: event.target.value,
                                          }
                                        : current,
                                    )
                                  }
                                />
                              </label>
                              <label className="field">
                                Amount
                                <input
                                  required
                                  inputMode="decimal"
                                  value={editDraft.amount}
                                  onChange={(event) =>
                                    setEditDraft((current) =>
                                      current
                                        ? {
                                            ...current,
                                            amount: event.target.value,
                                          }
                                        : current,
                                    )
                                  }
                                />
                              </label>
                              <button type="submit" disabled={busy}>
                                Save changes
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => {
                                  setEditingId(undefined);
                                  setEditDraft(undefined);
                                }}
                                disabled={busy}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <div className="inline-actions transaction-edit-actions">
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => beginEdit(transaction)}
                                disabled={busy}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() => void confirmDelete(transaction)}
                                disabled={busy}
                              >
                                Delete
                              </button>
                            </div>
                          )}
                          <div>
                            <h3>Import Details</h3>
                            <dl className="detail-grid">
                              <div>
                                <dt>Source file</dt>
                                <dd>{transaction.sourceFile}</dd>
                              </div>
                              <div>
                                <dt>Source row</dt>
                                <dd>{transaction.sourceRow}</dd>
                              </div>
                              <div>
                                <dt>Import batch</dt>
                                <dd>{transaction.importBatchId}</dd>
                              </div>
                              <div>
                                <dt>Source account ID</dt>
                                <dd>
                                  {transaction.sourceAccountId ??
                                    defaultSourceAccountId}
                                </dd>
                              </div>
                              <div>
                                <dt>Transaction ID</dt>
                                <dd>{transaction.id}</dd>
                              </div>
                              <div>
                                <dt>Created</dt>
                                <dd>{transaction.createdAt}</dd>
                              </div>
                              <div>
                                <dt>Updated</dt>
                                <dd>{transaction.updatedAt}</dd>
                              </div>
                              <div>
                                <dt>Entry origin</dt>
                                <dd>{transaction.origin ?? 'CSV import'}</dd>
                              </div>
                              <div>
                                <dt>Content edited</dt>
                                <dd>{transaction.contentEditedAt || '—'}</dd>
                              </div>
                            </dl>
                          </div>

                          <div>
                            <h3>Categorization Details</h3>
                            <dl className="detail-grid">
                              <div>
                                <dt>Account ID</dt>
                                <dd>{transaction.accountId || '—'}</dd>
                              </div>
                              <div>
                                <dt>Categorization source</dt>
                                <dd>{transaction.categorizationSource || '—'}</dd>
                              </div>
                              <div>
                                <dt>Confidence</dt>
                                <dd>
                                  {transaction.categorizationConfidence !== undefined
                                    ? `${Math.round(
                                        transaction.categorizationConfidence * 100,
                                      )}%`
                                    : '—'}
                                </dd>
                              </div>
                              <div>
                                <dt>Reason</dt>
                                <dd>{transaction.categorizationReason || '—'}</dd>
                              </div>
                              <div>
                                <dt>Rule ID</dt>
                                <dd>{transaction.categoryRuleId || '—'}</dd>
                              </div>
                              <div>
                                <dt>External type</dt>
                                <dd>{transaction.externalType || '—'}</dd>
                              </div>
                              <div>
                                <dt>External account</dt>
                                <dd>{transaction.externalAccountName || '—'}</dd>
                              </div>
                              <div>
                                <dt>Transfer match ID</dt>
                                <dd>{transaction.transferMatchId || '—'}</dd>
                              </div>
                              <div>
                                <dt>Matched transaction</dt>
                                <dd>
                                  {counterpart
                                    ? `${counterpart.date} · ${sourceAccountName(
                                        counterpart.sourceAccountId,
                                      )} · ${
                                        counterpart.description
                                      } · ${counterpart.amount.toFixed(2)}`
                                    : '—'}
                                </dd>
                              </div>
                            </dl>
                          </div>

                          {transaction.accountId === transferAccountId && (
                            <label className="field transfer-match-field">
                              Transfer match
                              <select
                                value={counterpartId ?? ''}
                                disabled={busy}
                                onChange={(event) =>
                                  void onTransferMatch(
                                    transaction.id,
                                    event.target.value || undefined,
                                  )
                                }
                              >
                                <option value="">Unmatched transfer</option>
                                {transferCandidates(transaction).map((candidate) => (
                                  <option value={candidate.id} key={candidate.id}>
                                    {candidate.date} ·{' '}
                                    {sourceAccountName(candidate.sourceAccountId)} ·{' '}
                                    {candidate.description} ·{' '}
                                    {candidate.amount.toFixed(2)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}

                          {rawEntries.length > 0 && (
                            <div>
                              <h3>Raw CSV Fields</h3>
                              <dl className="detail-grid raw-fields">
                                {rawEntries.map(([field, value]) => (
                                  <div key={field}>
                                    <dt>{field}</dt>
                                    <dd>{value}</dd>
                                  </div>
                                ))}
                              </dl>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={ledgerColumnCount}>
                  No transactions match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
