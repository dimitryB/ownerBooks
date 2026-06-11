import { Fragment, useMemo, useState } from 'react';
import {
  categorizationAccountsFor,
  defaultSourceAccountId,
  transferAccountId,
} from '../domain/accounts';
import { fiscalYearOf } from '../domain/reporting';
import type { Account, CompanySettings, Transaction } from '../domain/types';
import { transferMatchCandidatesFor } from '../domain/transfers';

interface TransactionsTableProps {
  accounts: Account[];
  settings: CompanySettings;
  transactions: Transaction[];
  onAccountChange: (id: string, accountId: string | undefined) => Promise<void>;
  onTransferMatch: (id: string, matchId: string | undefined) => Promise<void>;
}

type StatusFilter = 'all' | 'categorized' | 'uncategorized' | 'unmatched-transfer';

const ledgerColumnCount = 6;

export default function TransactionsTable({
  accounts,
  settings,
  transactions,
  onAccountChange,
  onTransferMatch,
}: TransactionsTableProps) {
  const [year, setYear] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedTransactionId, setExpandedTransactionId] = useState<
    string | undefined
  >();
  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );
  const categorizationAccounts = useMemo(
    () => categorizationAccountsFor(accounts),
    [accounts],
  );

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

  return (
    <section className="card">
      <h2>Transactions</h2>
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
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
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
