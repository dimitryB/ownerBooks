import { balanceSheetAccounts } from '../domain/accounts';
import type { CompanySettings } from '../domain/types';

interface SettingsProps {
  settings: CompanySettings;
  onSave: (settings: CompanySettings) => Promise<void>;
}

export default function Settings({ settings, onSave }: SettingsProps) {
  const update = (next: CompanySettings) => {
    void onSave(next);
  };

  const updateOpeningBalance = (accountId: string, value: string) => {
    update({
      ...settings,
      openingBalances: {
        ...settings.openingBalances,
        [accountId]: Number(value) || 0,
      },
    });
  };

  return (
    <section className="card">
      <h2>Settings</h2>
      <p className="warning">
        Data is stored only in this browser using IndexedDB. Export reports and
        keep backups before clearing browser data or switching devices.
      </p>
      <div className="settings-grid">
        <label className="field">
          Company name
          <input
            value={settings.companyName}
            onChange={(event) =>
              update({ ...settings, companyName: event.target.value })
            }
          />
        </label>
        <label className="field">
          Tax year start month
          <select
            value={settings.taxYearStartMonth}
            onChange={(event) =>
              update({
                ...settings,
                taxYearStartMonth: Number(event.target.value),
              })
            }
          >
            {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
              <option value={month} key={month}>
                {month}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h3>Opening Balances</h3>
      <p>
        Enter beginning-of-year balances for balance sheet accounts. Positive
        values increase the displayed account balance.
      </p>
      <div className="opening-balances">
        {balanceSheetAccounts.map((account) => (
          <label className="field" key={account.id}>
            {account.name}
            <input
              type="number"
              step="0.01"
              value={settings.openingBalances[account.id] ?? 0}
              onChange={(event) =>
                updateOpeningBalance(account.id, event.target.value)
              }
            />
          </label>
        ))}
      </div>
    </section>
  );
}
