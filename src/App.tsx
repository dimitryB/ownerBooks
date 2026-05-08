import { useEffect, useState } from 'react';
import CsvImport from './components/CsvImport';
import Reports from './components/Reports';
import Settings from './components/Settings';
import TransactionsTable from './components/TransactionsTable';
import type { CompanySettings, ImportBatch, Transaction } from './domain/types';
import {
  defaultSettings,
  loadSettings,
  loadTransactions,
  saveImport,
  saveSettings,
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
          {activeTab === 'import' && <CsvImport onImport={handleImport} />}
          {activeTab === 'transactions' && (
            <TransactionsTable
              transactions={transactions}
              onAccountChange={handleAccountChange}
            />
          )}
          {activeTab === 'reports' && (
            <Reports transactions={transactions} settings={settings} />
          )}
          {activeTab === 'settings' && (
            <Settings settings={settings} onSave={handleSettingsSave} />
          )}
        </>
      )}
    </main>
  );
}
