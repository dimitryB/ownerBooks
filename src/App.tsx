import { useEffect, useMemo, useState } from 'react';
import CsvImport from './components/CsvImport';
import Reports from './components/Reports';
import Settings from './components/Settings';
import TransactionsTable from './components/TransactionsTable';
import { buildAccounts, transferAccountId } from './domain/accounts';
import type { CompanySettings, ImportBatch, Transaction } from './domain/types';
import {
  defaultSettings,
  loadSettings,
  loadTransactions,
  saveImport,
  saveSettings,
  saveTransactions,
  updateTransactionAccount,
} from './lib/storage';

type Tab = 'import' | 'transactions' | 'reports' | 'settings';

const tabs: { id: Tab; label: string }[] = [
  { id: 'import', label: 'Import' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Settings' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('import');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [settings, setSettings] = useState<CompanySettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const chartAccounts = useMemo(() => buildAccounts(settings), [settings]);

  useEffect(() => {
    const load = async () => {
      try {
        const [savedTransactions, savedSettings] = await Promise.all([
          loadTransactions(),
          loadSettings(),
        ]);
        setTransactions(savedTransactions);
        setSettings(savedSettings);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Unable to load local data.');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const handleImport = async (
    batch: ImportBatch,
    importedTransactions: Transaction[],
  ) => {
    await saveImport(batch, importedTransactions);
    setTransactions(await loadTransactions());
    setActiveTab('transactions');
  };

  const handleAccountChange = async (
    id: string,
    accountId: string | undefined,
  ) => {
    if (accountId !== transferAccountId) {
      const existing = transactions.find((transaction) => transaction.id === id);
      const matched = existing?.transferMatchId
        ? transactions.find(
            (transaction) =>
              transaction.id !== id &&
              transaction.transferMatchId === existing.transferMatchId,
          )
        : undefined;

      if (existing?.transferMatchId) {
        const now = new Date().toISOString();
        const updates = [
          {
            ...existing,
            accountId,
            transferMatchId: undefined,
            updatedAt: now,
          },
          ...(matched
            ? [{ ...matched, transferMatchId: undefined, updatedAt: now }]
            : []),
        ];
        await saveTransactions(updates);
        setTransactions((current) =>
          current.map((transaction) => {
            const update = updates.find((candidate) => candidate.id === transaction.id);
            return update ?? transaction;
          }),
        );
        return;
      }
    }

    const updated = await updateTransactionAccount(id, accountId);
    if (!updated) {
      return;
    }

    setTransactions((current) =>
      current.map((transaction) =>
        transaction.id === id ? updated : transaction,
      ),
    );
  };

  const handleTransferMatch = async (
    id: string,
    matchId: string | undefined,
  ) => {
    const transaction = transactions.find((candidate) => candidate.id === id);
    if (!transaction) {
      return;
    }

    const now = new Date().toISOString();
    const existingMatch = transaction.transferMatchId
      ? transactions.find(
          (candidate) =>
            candidate.id !== id &&
            candidate.transferMatchId === transaction.transferMatchId,
        )
      : undefined;

    if (!matchId) {
      const updates = [
        {
          ...transaction,
          transferMatchId: undefined,
          updatedAt: now,
        },
        ...(existingMatch
          ? [{ ...existingMatch, transferMatchId: undefined, updatedAt: now }]
          : []),
      ];
      await saveTransactions(updates);
      setTransactions((current) =>
        current.map((candidate) => {
          const update = updates.find((item) => item.id === candidate.id);
          return update ?? candidate;
        }),
      );
      return;
    }

    const match = transactions.find((candidate) => candidate.id === matchId);
    if (!match) {
      return;
    }

    const transferMatchId = `transfer-${[id, matchId].sort().join('-')}`;
    const matchExistingMatch = match.transferMatchId
      ? transactions.find(
          (candidate) =>
            candidate.id !== match.id &&
            candidate.id !== transaction.id &&
            candidate.transferMatchId === match.transferMatchId,
        )
      : undefined;
    const updatesById = new Map<string, Transaction>();
    [
      existingMatch && existingMatch.id !== match.id
        ? {
            ...existingMatch,
            transferMatchId: undefined,
            updatedAt: now,
          }
        : undefined,
      matchExistingMatch
        ? {
            ...matchExistingMatch,
            transferMatchId: undefined,
            updatedAt: now,
          }
        : undefined,
      {
        ...transaction,
        accountId: transferAccountId,
        transferMatchId,
        updatedAt: now,
      },
      {
        ...match,
        accountId: transferAccountId,
        transferMatchId,
        updatedAt: now,
      },
    ].forEach((update) => {
      if (update) {
        updatesById.set(update.id, update);
      }
    });
    const updates = Array.from(updatesById.values());
    await saveTransactions(updates);
    setTransactions((current) =>
      current.map((candidate) => {
        const update = updates.find((item) => item.id === candidate.id);
        return update ?? candidate;
      }),
    );
  };

  const handleSettingsSave = async (nextSettings: CompanySettings) => {
    setSettings(nextSettings);
    await saveSettings(nextSettings);
  };

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Local browser bookkeeping MVP</p>
          <h1>Local S-Corp Books</h1>
          <p>
            Import bank CSVs, categorize S-corp transactions, and export
            accountant-ready P&L and balance sheet summaries.
          </p>
        </div>
      </header>

      <aside className="local-warning">
        Data stays on this machine in browser storage. Export reports and keep
        backups before clearing site data.
      </aside>

      <nav className="tabs" aria-label="Primary">
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={activeTab === tab.id ? 'active' : undefined}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {loading && <section className="card">Loading local data…</section>}
      {error && <section className="card warning">{error}</section>}
      {!loading && !error && (
        <>
          {activeTab === 'import' && (
            <CsvImport accounts={chartAccounts} onImport={handleImport} />
          )}
          {activeTab === 'transactions' && (
            <TransactionsTable
              accounts={chartAccounts}
              transactions={transactions}
              onAccountChange={handleAccountChange}
              onTransferMatch={handleTransferMatch}
            />
          )}
          {activeTab === 'reports' && (
            <Reports
              accounts={chartAccounts}
              transactions={transactions}
              settings={settings}
            />
          )}
          {activeTab === 'settings' && (
            <Settings
              accounts={chartAccounts}
              settings={settings}
              onSave={handleSettingsSave}
            />
          )}
        </>
      )}
    </main>
  );
}
