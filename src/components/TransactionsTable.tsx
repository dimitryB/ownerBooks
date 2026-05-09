import { useMemo, useState } from 'react';
import {
  categorizationAccountsFor,
  defaultSourceAccountId,
  transferAccountId,
} from '../domain/accounts';
import type { Account, Transaction } from '../domain/types';

interface TransactionsTableProps {
  accounts: Account[];
  transactions: Transaction[];
  onAccountChange: (id: string, accountId: string | undefined) => Promise<void>;
  onTransferMatch: (id: string, matchId: string | undefined) => Promise<void>;
}

type StatusFilter = 'all' | 'categorized' | 'uncategorized' | 'unmatched-transfer';

const cents = (value: number) => Math.round(value * 100);

const daysBetween = (first: string, second: string) =>
  Math.abs(
    (new Date(`${first}T00:00:00`).getTime() -
      new Date(`${second}T00:00:00`).getTime()) /
      86_400_000,
  );

export default function TransactionsTable({
  accounts,
  transactions,
  onAccountChange,
  onTransferMatch,
}: TransactionsTableProps) {
  const [year, setYear] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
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
        new Set(transactions.map((transaction) => transaction.date.slice(0, 4))),
      ).sort((a, b) => b.localeCompare(a)),
    [transactions],
  );

  const filtered = transactions.filter((transaction) => {
    const matchesYear = year === 'all' || transaction.date.startsWith(year);
    const matchesStatus =
      status === 'all' ||
      (status === 'categorized' && transaction.accountId) ||
      (status === 'uncategorized' && !transaction.accountId) ||
      (status === 'unmatched-transfer' &&
        transaction.accountId === transferAccountId &&
        !transaction.transferMatchId);
    const matchesSearch = transaction.description
      .toLowerCase()
      .includes(search.toLowerCase());

    return matchesYear && matchesStatus && matchesSearch;
  });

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

  const transferCounterpartId = (transaction: Transaction) =>
    transaction.transferMatchId
      ? transactions.find(
          (candidate) =>
            candidate.id !== transaction.id &&
            candidate.transferMatchId === transaction.transferMatchId,
        )?.id
      : undefined;

  const transferCandidates = (transaction: Transaction) =>
    transactions
      .filter((candidate) => {
        if (candidate.id === transaction.id) {
          return false;
        }
        const existingCounterpartId = transferCounterpartId(transaction);
        if (candidate.id === existingCounterpartId) {
          return true;
        }
        return (
          !candidate.transferMatchId &&
          (candidate.sourceAccountId ?? defaultSourceAccountId) !==
            (transaction.sourceAccountId ?? defaultSourceAccountId) &&
          cents(candidate.amount + transaction.amount) === 0 &&
          daysBetween(candidate.date, transaction.date) <= 14
        );
      })
      .sort((a, b) => a.date.localeCompare(b.date));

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
              <th>Transfer match</th>
              <th>Source</th>
              <th>External</th>
              <th>Batch</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((transaction) => (
              <tr
                key={transaction.id}
                className={!transaction.accountId ? 'uncategorized' : undefined}
              >
                <td>{transaction.date}</td>
                <td>{sourceAccountName(transaction.sourceAccountId)}</td>
                <td>{transaction.description}</td>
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
                <td>
                  {transaction.accountId === transferAccountId ? (
                    <select
                      value={transferCounterpartId(transaction) ?? ''}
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
                          {candidate.date} · {sourceAccountName(candidate.sourceAccountId)} ·{' '}
                          {candidate.description} · {candidate.amount.toFixed(2)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {transaction.sourceFile} row {transaction.sourceRow}
                </td>
                <td>
                  {[transaction.externalType, transaction.externalAccountName]
                    .filter(Boolean)
                    .join(' / ') || '—'}
                </td>
                <td>{transaction.importBatchId}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10}>No transactions match the current filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
