import { useState, type FormEvent } from 'react';
import {
  accountTypeLabels,
  accounts as predefinedAccounts,
  balanceSheetAccountsFor,
  customAccountTypes,
} from '../domain/accounts';
import type {
  Account,
  CompanySettings,
  CustomAccount,
  CustomAccountType,
} from '../domain/types';

interface SettingsProps {
  accounts: Account[];
  settings: CompanySettings;
  onSave: (settings: CompanySettings) => Promise<void>;
}

const accountTypeLabel = (account: Account | CustomAccount) =>
  account.type === 'asset' || account.type === 'transfer'
    ? account.type[0].toUpperCase() + account.type.slice(1)
    : accountTypeLabels[account.type];

const customAccountId = (name: string, accounts: Account[]) => {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'account';
  const usedIds = new Set(accounts.map((account) => account.id));
  let id = `custom-${base}`;
  let suffix = 2;

  while (usedIds.has(id)) {
    id = `custom-${base}-${suffix}`;
    suffix += 1;
  }

  return id;
};

export default function Settings({ accounts, settings, onSave }: SettingsProps) {
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] =
    useState<CustomAccountType>('expense');
  const balanceSheetAccounts = balanceSheetAccountsFor(accounts);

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

  const updatePredefinedAccountName = (account: Account, name: string) => {
    const accountNameOverrides = { ...settings.accountNameOverrides };
    if (name === account.name) {
      delete accountNameOverrides[account.id];
    } else {
      accountNameOverrides[account.id] = name;
    }

    update({
      ...settings,
      accountNameOverrides,
    });
  };

  const cleanPredefinedAccountName = (account: Account) => {
    const name = settings.accountNameOverrides[account.id];
    if (name === undefined || name.trim() !== '') {
      return;
    }

    const accountNameOverrides = { ...settings.accountNameOverrides };
    delete accountNameOverrides[account.id];
    update({
      ...settings,
      accountNameOverrides,
    });
  };

  const updateCustomAccountName = (accountId: string, name: string) => {
    update({
      ...settings,
      customAccounts: settings.customAccounts.map((account) =>
        account.id === accountId ? { ...account, name } : account,
      ),
    });
  };

  const cleanCustomAccountName = (accountId: string) => {
    update({
      ...settings,
      customAccounts: settings.customAccounts.map((account) =>
        account.id === accountId && account.name.trim() === ''
          ? { ...account, name: 'Untitled Account' }
          : account,
      ),
    });
  };

  const addCustomAccount = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newAccountName.trim();
    if (name === '') {
      return;
    }

    update({
      ...settings,
      customAccounts: [
        ...settings.customAccounts,
        {
          id: customAccountId(name, accounts),
          name,
          type: newAccountType,
        },
      ],
    });
    setNewAccountName('');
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
      <h3>Chart of Accounts</h3>
      <p>
        Rename predefined accounts or add new categorization accounts. Account
        types are fixed after an account is created.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Account name</th>
              <th>Type</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {predefinedAccounts.map((account) => (
              <tr key={account.id}>
                <td>
                  <input
                    aria-label={`${account.name} account name`}
                    value={settings.accountNameOverrides[account.id] ?? account.name}
                    onBlur={() => cleanPredefinedAccountName(account)}
                    onChange={(event) =>
                      updatePredefinedAccountName(account, event.target.value)
                    }
                  />
                </td>
                <td>{accountTypeLabel(account)}</td>
                <td>Predefined</td>
              </tr>
            ))}
            {settings.customAccounts.map((account) => (
              <tr key={account.id}>
                <td>
                  <input
                    aria-label={`${account.name} account name`}
                    value={account.name}
                    onBlur={() => cleanCustomAccountName(account.id)}
                    onChange={(event) =>
                      updateCustomAccountName(account.id, event.target.value)
                    }
                  />
                </td>
                <td>{accountTypeLabel(account)}</td>
                <td>Custom</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="add-account-form" onSubmit={addCustomAccount}>
        <label className="field grow">
          New account name
          <input
            value={newAccountName}
            onChange={(event) => setNewAccountName(event.target.value)}
            placeholder="Advertising, Interest Income, Loan Payable"
          />
        </label>
        <label className="field small">
          Type
          <select
            value={newAccountType}
            onChange={(event) =>
              setNewAccountType(event.target.value as CustomAccountType)
            }
          >
            {customAccountTypes.map((type) => (
              <option value={type} key={type}>
                {accountTypeLabels[type]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={newAccountName.trim() === ''}>
          Add account
        </button>
      </form>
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
