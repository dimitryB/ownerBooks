import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  accountTypeLabels,
  accounts as predefinedAccounts,
  balanceSheetAccountsFor,
  categorizationAccountsFor,
  customAccountTypes,
  defaultSourceAccountId,
  sourceAccountIdFor,
  sourceAccountsFor,
  transferAccountId,
} from '../domain/accounts';
import type {
  Account,
  CategorizationSettings,
  CategoryRule,
  CompanySettings,
  CustomAccount,
  CustomAccountType,
  Transaction,
} from '../domain/types';
import type { BackupSummary } from '../lib/storage';

interface SettingsProps {
  accounts: Account[];
  settings: CompanySettings;
  transactions: Transaction[];
  onSave: (settings: CompanySettings) => Promise<void>;
  onFlushLedgerAccount: (sourceAccountId: string) => Promise<number>;
  onExportBackup: () => Promise<BackupSummary>;
  onImportBackup: (file: File) => Promise<BackupSummary>;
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

const transactionCountLabel = (count: number) =>
  `${count} transaction${count === 1 ? '' : 's'}`;

const itemCountLabel = (count: number, singular: string) =>
  `${count} ${singular}${count === 1 ? '' : 's'}`;

const backupSummaryLabel = (summary: BackupSummary) =>
  [
    transactionCountLabel(summary.transactionCount),
    itemCountLabel(summary.importBatchCount, 'import batch'),
    itemCountLabel(summary.categoryRuleCount, 'learned rule'),
    itemCountLabel(summary.customAccountCount, 'custom account'),
  ].join(', ');

interface CommittedNumberInputProps {
  value: number;
  min?: number;
  max?: number;
  step?: number | string;
  round?: boolean;
  onCommit: (value: number) => void;
}

// Number input that keeps a local draft while the user types and only commits
// a valid, clamped value on blur. Prevents a cleared or half-typed field from
// saving as 0 (which would, e.g., auto-apply every suggestion when used for a
// confidence threshold).
function CommittedNumberInput({
  value,
  min,
  max,
  step,
  round,
  onCommit,
}: CommittedNumberInputProps) {
  const [draft, setDraft] = useState<string>();

  const commitDraft = () => {
    if (draft === undefined) {
      return;
    }

    setDraft(undefined);
    const parsed = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(parsed)) {
      return;
    }

    const rounded = round ? Math.round(parsed) : parsed;
    const clamped = Math.min(
      max ?? Number.POSITIVE_INFINITY,
      Math.max(min ?? Number.NEGATIVE_INFINITY, rounded),
    );
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commitDraft}
    />
  );
}

interface CommittedTextInputProps {
  value: string;
  ariaLabel?: string;
  placeholder?: string;
  onCommit: (value: string) => void;
}

function CommittedTextInput({
  value,
  ariaLabel,
  placeholder,
  onCommit,
}: CommittedTextInputProps) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commitDraft = () => {
    if (draft !== value) {
      onCommit(draft);
    }
  };

  return (
    <input
      aria-label={ariaLabel}
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export default function Settings({
  accounts,
  settings,
  transactions,
  onSave,
  onFlushLedgerAccount,
  onExportBackup,
  onImportBackup,
}: SettingsProps) {
  const balanceSheetAccounts = useMemo(
    () => balanceSheetAccountsFor(accounts),
    [accounts],
  );
  const categorizationAccounts = useMemo(
    () => categorizationAccountsFor(accounts),
    [accounts],
  );
  const ruleTargetAccounts = useMemo(
    () =>
      categorizationAccounts.filter((account) => account.id !== transferAccountId),
    [categorizationAccounts],
  );
  const sourceAccounts = useMemo(() => sourceAccountsFor(accounts), [accounts]);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] =
    useState<CustomAccountType>('expense');
  const [ledgerFlushSourceAccountId, setLedgerFlushSourceAccountId] =
    useState(() => sourceAccounts[0]?.id ?? defaultSourceAccountId);
  const [ledgerFlushBusy, setLedgerFlushBusy] = useState(false);
  const [ledgerFlushStatus, setLedgerFlushStatus] = useState('');
  const [ledgerFlushError, setLedgerFlushError] = useState('');
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [backupBusy, setBackupBusy] = useState<'export' | 'import'>();
  const [backupStatus, setBackupStatus] = useState('');
  const [backupError, setBackupError] = useState('');
  const [settingsSaveError, setSettingsSaveError] = useState('');
  const ledgerCountsBySourceAccountId = useMemo(
    () =>
      transactions.reduce((counts, transaction) => {
        const sourceAccountId = sourceAccountIdFor(transaction);
        counts.set(sourceAccountId, (counts.get(sourceAccountId) ?? 0) + 1);
        return counts;
      }, new Map<string, number>()),
    [transactions],
  );
  const selectedLedgerSourceAccountId = sourceAccounts.some(
    (account) => account.id === ledgerFlushSourceAccountId,
  )
    ? ledgerFlushSourceAccountId
    : sourceAccounts[0]?.id ?? defaultSourceAccountId;
  const selectedLedgerAccount = sourceAccounts.find(
    (account) => account.id === selectedLedgerSourceAccountId,
  );
  const selectedLedgerTransactionCount =
    ledgerCountsBySourceAccountId.get(selectedLedgerSourceAccountId) ?? 0;

  const update = (next: CompanySettings) => {
    setSettingsSaveError('');
    void onSave(next).catch((caught) => {
      setSettingsSaveError(
        caught instanceof Error ? caught.message : 'Unable to save settings.',
      );
    });
  };

  const updateOpeningBalance = (accountId: string, value: number) => {
    update({
      ...settings,
      openingBalances: {
        ...settings.openingBalances,
        [accountId]: value,
      },
    });
  };

  const updatePredefinedAccountName = (account: Account, name: string) => {
    const trimmed = name.trim();
    const accountNameOverrides = { ...settings.accountNameOverrides };
    if (trimmed === '' || trimmed === account.name) {
      delete accountNameOverrides[account.id];
    } else {
      accountNameOverrides[account.id] = trimmed;
    }

    update({
      ...settings,
      accountNameOverrides,
    });
  };

  const updateCustomAccountName = (accountId: string, name: string) => {
    const trimmed = name.trim() || 'Untitled Account';
    update({
      ...settings,
      customAccounts: settings.customAccounts.map((account) =>
        account.id === accountId ? { ...account, name: trimmed } : account,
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

  const updateCategorization = (next: Partial<CategorizationSettings>) => {
    update({
      ...settings,
      categorization: {
        ...settings.categorization,
        ...next,
      },
    });
  };

  const updateRule = (ruleId: string, next: Partial<CategoryRule>) => {
    update({
      ...settings,
      categoryRules: settings.categoryRules.map((rule) =>
        rule.id === ruleId
          ? { ...rule, ...next, updatedAt: new Date().toISOString() }
          : rule,
      ),
    });
  };

  const deleteRule = (ruleId: string) => {
    update({
      ...settings,
      categoryRules: settings.categoryRules.filter((rule) => rule.id !== ruleId),
    });
  };

  const flushLedgerAccount = async () => {
    if (!selectedLedgerAccount || selectedLedgerTransactionCount === 0) {
      return;
    }

    const legacySourceAccountNote =
      selectedLedgerSourceAccountId === defaultSourceAccountId
        ? ' Older imports without source-account labels are treated as this ledger and will also be deleted.'
        : '';
    const confirmed = window.confirm(
      `Delete ${transactionCountLabel(selectedLedgerTransactionCount)} from ${selectedLedgerAccount.name}? Learned rules, settings, and opening balances will be kept. Import-batch records with no remaining transactions will be removed.${legacySourceAccountNote}`,
    );
    if (!confirmed) {
      return;
    }

    setLedgerFlushBusy(true);
    setLedgerFlushStatus('');
    setLedgerFlushError('');
    try {
      const deletedCount = await onFlushLedgerAccount(selectedLedgerSourceAccountId);
      setLedgerFlushStatus(
        `Flushed ${transactionCountLabel(deletedCount)} from ${selectedLedgerAccount.name}. Learned rules were kept.`,
      );
    } catch (caught) {
      setLedgerFlushError(
        caught instanceof Error ? caught.message : 'Unable to flush this ledger.',
      );
    } finally {
      setLedgerFlushBusy(false);
    }
  };

  const exportBackup = async () => {
    setBackupBusy('export');
    setBackupStatus('');
    setBackupError('');
    try {
      const summary = await onExportBackup();
      setBackupStatus(`Exported backup: ${backupSummaryLabel(summary)}.`);
    } catch (caught) {
      setBackupError(
        caught instanceof Error ? caught.message : 'Unable to export backup.',
      );
    } finally {
      setBackupBusy(undefined);
    }
  };

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) {
      return;
    }

    const confirmed = window.confirm(
      `Restore data from ${file.name}? This replaces the ledger, import history, learned rules, settings, custom accounts, and opening balances in this browser.`,
    );
    if (!confirmed) {
      return;
    }

    setBackupBusy('import');
    setBackupStatus('');
    setBackupError('');
    try {
      const summary = await onImportBackup(file);
      setBackupStatus(
        `Restored ${summary.companyName} backup from ${summary.exportedAt}: ${backupSummaryLabel(summary)}.`,
      );
    } catch (caught) {
      setBackupError(
        caught instanceof Error ? caught.message : 'Unable to restore backup.',
      );
    } finally {
      setBackupBusy(undefined);
    }
  };

  return (
    <section className="card">
      <h2>Settings</h2>
      <p className="hint">
        Export a full backup before clearing site data or switching devices.
      </p>
      {settingsSaveError && <p className="warning">{settingsSaveError}</p>}
      <div className="settings-grid">
        <label className="field">
          Company name
          <CommittedTextInput
            value={settings.companyName}
            onCommit={(value) =>
              update({ ...settings, companyName: value.trim() })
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
      <h3>Full Backup</h3>
      <p>
        Export or restore the complete browser-local data set: ledger, import
        history, learned rules, settings, custom accounts, and opening balances.
      </p>
      <div className="inline-actions">
        <button
          type="button"
          onClick={() => void exportBackup()}
          disabled={backupBusy !== undefined}
        >
          {backupBusy === 'export' ? 'Exporting…' : 'Export full backup'}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => backupInputRef.current?.click()}
          disabled={backupBusy !== undefined}
        >
          {backupBusy === 'import' ? 'Restoring…' : 'Restore from backup'}
        </button>
        <input
          ref={backupInputRef}
          type="file"
          accept="application/json,.json"
          onChange={(event) => void importBackup(event)}
          className="file-input-hidden"
        />
      </div>
      {backupStatus && <p className="success">{backupStatus}</p>}
      {backupError && <p className="warning">{backupError}</p>}
      <h3>Ledger Maintenance</h3>
      <p>
        Flush imported transactions for one source account before reimporting.
        Learned rules, settings, and opening balances are kept. Import-batch
        metadata is removed only when no transactions remain in that batch.
      </p>
      <div className="settings-grid">
        <label className="field">
          Source account
          <select
            value={selectedLedgerSourceAccountId}
            onChange={(event) => {
              setLedgerFlushSourceAccountId(event.target.value);
              setLedgerFlushStatus('');
              setLedgerFlushError('');
            }}
          >
            {sourceAccounts.map((account) => {
              const count = ledgerCountsBySourceAccountId.get(account.id) ?? 0;
              return (
                <option value={account.id} key={account.id}>
                  {account.name} ({transactionCountLabel(count)})
                </option>
              );
            })}
          </select>
        </label>
        <label className="field">
          Transactions in selected ledger
          <input readOnly value={selectedLedgerTransactionCount} />
        </label>
      </div>
      <div className="inline-actions">
        <button
          type="button"
          className="danger"
          onClick={() => void flushLedgerAccount()}
          disabled={ledgerFlushBusy || selectedLedgerTransactionCount === 0}
        >
          {ledgerFlushBusy ? 'Flushing…' : 'Flush selected ledger'}
        </button>
      </div>
      {ledgerFlushStatus && <p className="success">{ledgerFlushStatus}</p>}
      {ledgerFlushError && <p className="warning">{ledgerFlushError}</p>}
      <h3>Automatic Categorization</h3>
      <p>
        Learned rules stay in this browser. When Ollama is enabled, this app
        calls your configured Ollama server directly from the browser.
      </p>
      <div className="settings-grid">
        <label className="field">
          Automation mode
          <select
            value={settings.categorization.mode}
            onChange={(event) =>
              updateCategorization({
                mode: event.target.value as CategorizationSettings['mode'],
              })
            }
          >
            <option value="suggest-only">Suggest only</option>
            <option value="auto-learned-rules">Auto-apply learned rules</option>
            <option value="auto-high-confidence">
              Auto-apply high confidence rules and LLM
            </option>
          </select>
        </label>
        <label className="field">
          Rule auto-apply confidence
          <CommittedNumberInput
            min={0}
            max={1}
            step={0.01}
            value={settings.categorization.ruleAutoApplyConfidence}
            onCommit={(value) =>
              updateCategorization({ ruleAutoApplyConfidence: value })
            }
          />
        </label>
        <label className="field">
          LLM auto-apply confidence
          <CommittedNumberInput
            min={0}
            max={1}
            step={0.01}
            value={settings.categorization.llmAutoApplyConfidence}
            onCommit={(value) =>
              updateCategorization({ llmAutoApplyConfidence: value })
            }
          />
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={settings.categorization.learnFromManualSelections}
            onChange={(event) =>
              updateCategorization({
                learnFromManualSelections: event.target.checked,
              })
            }
          />
          Learn rules from manual selections
        </label>
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={settings.categorization.ollamaEnabled}
            onChange={(event) =>
              updateCategorization({ ollamaEnabled: event.target.checked })
            }
          />
          Enable Ollama suggestions
        </label>
        <label className="field">
          Ollama URL
          <CommittedTextInput
            value={settings.categorization.ollamaUrl}
            onCommit={(value) =>
              updateCategorization({ ollamaUrl: value.trim() })
            }
            placeholder="http://ollama-host:11434"
          />
        </label>
        <label className="field">
          Ollama model
          <CommittedTextInput
            value={settings.categorization.ollamaModel}
            onCommit={(value) =>
              updateCategorization({ ollamaModel: value.trim() })
            }
            placeholder="llama3.1"
          />
        </label>
        <label className="field">
          Ollama batch size
          <CommittedNumberInput
            min={1}
            max={100}
            step={1}
            round
            value={settings.categorization.ollamaBatchSize}
            onCommit={(value) => updateCategorization({ ollamaBatchSize: value })}
          />
        </label>
      </div>
      <h4>Learned Rules</h4>
      {settings.categoryRules.length === 0 ? (
        <p className="hint">
          No learned rules yet. Categorize a transaction manually or accept an
          Ollama suggestion to create one.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Enabled</th>
                <th>Pattern</th>
                <th>Account</th>
                <th>Amount sign</th>
                <th>Source account</th>
                <th>Uses</th>
                <th>Overrides</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {settings.categoryRules.map((rule) => (
                <tr key={rule.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(event) =>
                        updateRule(rule.id, { enabled: event.target.checked })
                      }
                    />
                  </td>
                  <td>
                    <CommittedTextInput
                      value={rule.pattern}
                      onCommit={(value) =>
                        updateRule(rule.id, { pattern: value.trim() })
                      }
                    />
                  </td>
                  <td>
                    <select
                      value={rule.accountId}
                      onChange={(event) =>
                        updateRule(rule.id, { accountId: event.target.value })
                      }
                    >
                      {!ruleTargetAccounts.some(
                        (account) => account.id === rule.accountId,
                      ) && (
                        <option value={rule.accountId}>
                          Unavailable rule account
                        </option>
                      )}
                      {ruleTargetAccounts.map((account) => (
                        <option value={account.id} key={account.id}>
                          {account.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      value={rule.amountSign}
                      onChange={(event) =>
                        updateRule(rule.id, {
                          amountSign: event.target.value as CategoryRule['amountSign'],
                        })
                      }
                    >
                      <option value="any">Any</option>
                      <option value="positive">Positive</option>
                      <option value="negative">Negative</option>
                    </select>
                  </td>
                  <td>
                    <select
                      value={rule.sourceAccountId ?? ''}
                      onChange={(event) =>
                        updateRule(rule.id, {
                          sourceAccountId: event.target.value || undefined,
                        })
                      }
                    >
                      <option value="">Any source</option>
                      {sourceAccounts.map((account) => (
                        <option value={account.id} key={account.id}>
                          {account.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>{rule.useCount}</td>
                  <td>{rule.overrideCount}</td>
                  <td>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => deleteRule(rule.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
                  <CommittedTextInput
                    aria-label={`${account.name} account name`}
                    value={settings.accountNameOverrides[account.id] ?? account.name}
                    onCommit={(value) => updatePredefinedAccountName(account, value)}
                  />
                </td>
                <td>{accountTypeLabel(account)}</td>
                <td>Predefined</td>
              </tr>
            ))}
            {settings.customAccounts.map((account) => (
              <tr key={account.id}>
                <td>
                  <CommittedTextInput
                    aria-label={`${account.name} account name`}
                    value={account.name}
                    onCommit={(value) => updateCustomAccountName(account.id, value)}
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
            <CommittedNumberInput
              step={0.01}
              value={settings.openingBalances[account.id] ?? 0}
              onCommit={(value) => updateOpeningBalance(account.id, value)}
            />
          </label>
        ))}
      </div>
    </section>
  );
}
