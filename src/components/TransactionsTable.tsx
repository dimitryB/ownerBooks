import { useMemo, useState } from 'react';
import { categorizationAccounts } from '../domain/accounts';
import type { Transaction } from '../domain/types';

interface TransactionsTableProps {
  transactions: Transaction[];
  onAccountChange: (id: string, accountId: string | undefined) => Promise<void>;
}

type StatusFilter = 'all' | 'categorized' | 'uncategorized';

export default function TransactionsTable({
  transactions,
  onAccountChange,
}: TransactionsTableProps) {
  const [year, setYear] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');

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
      (status === 'uncategorized' && !transaction.accountId);
    const matchesSearch = transaction.description
      .toLowerCase()
      .includes(search.toLowerCase());

    return matchesYear && matchesStatus && matchesSearch;
  });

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
              <th>Description</th>
              <th className="amount">Amount</th>
              <th>Account</th>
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
                <td colSpan={7}>No transactions match the current filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
