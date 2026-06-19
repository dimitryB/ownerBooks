import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import CategorizationReview from './components/CategorizationReview';
import CsvImport from './components/CsvImport';
import Reports from './components/Reports';
import Settings from './components/Settings';
import TransactionsTable from './components/TransactionsTable';
import {
  buildAccounts,
  defaultSourceAccountId,
  transferAccountId,
} from './domain/accounts';
import {
  categorizeTransaction,
  learnCategoryRule,
  llmCorroborationByMerchant,
  merchantKeyFor,
  recordRuleOverride,
  shouldAutoApplySuggestion,
  suggestCategoriesFromRules,
  suggestCategoryFromRules,
} from './domain/categorization';
import type {
  CategorizationSuggestion,
  CompanySettings,
  ImportBatch,
  Transaction,
} from './domain/types';
import {
  matchCategorizedTransfers,
  transferMatchIdFor,
} from './domain/transfers';
import type { TransferMatchPrompt } from './domain/transfers';
import { suggestCategoriesWithOllama } from './lib/ollama';
import {
  backupFilenameFor,
  backupSummary,
  createBackup,
  defaultSettings,
  flushLedgerForSourceAccount,
  loadSettings,
  loadTransactions,
  parseBackupJson,
  restoreBackup,
  saveImport,
  saveSettings,
  saveTransactions,
} from './lib/storage';
import type { BackupSummary } from './lib/storage';
import { downloadJson } from './lib/download';

type Tab = 'import' | 'transactions' | 'reports' | 'settings';

type PendingTransferMatch = TransferMatchPrompt;

const rowCountLabel = (count: number) => `${count} row${count === 1 ? '' : 's'}`;
const transferCountLabel = (count: number) =>
  `${count} imported transfer transaction${count === 1 ? '' : 's'}`;

const prunePendingTransferMatches = (
  prompts: PendingTransferMatch[],
  availableTransactions: Transaction[],
) => {
  const availableTransactionById = new Map(
    availableTransactions.map((transaction) => [transaction.id, transaction]),
  );

  return prompts
    .map((prompt) => {
      const promptTransaction = availableTransactionById.get(prompt.transactionId);
      if (!promptTransaction || promptTransaction.transferMatchId) {
        return undefined;
      }

      const candidateIds = prompt.candidateIds.filter((candidateId) => {
        const candidate = availableTransactionById.get(candidateId);
        return Boolean(candidate && !candidate.transferMatchId);
      });
      if (candidateIds.length === 0) {
        return undefined;
      }

      return {
        ...prompt,
        candidateIds,
        selectedCandidateId: candidateIds.includes(prompt.selectedCandidateId)
          ? prompt.selectedCandidateId
          : candidateIds[0],
      };
    })
    .filter((prompt): prompt is PendingTransferMatch => Boolean(prompt));
};

const tabs: { id: Tab; label: string }[] = [
  { id: 'import', label: 'Import' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Settings' },
];

const placeholderCompanyNames = new Set(['My Business', 'My S-Corp']);

const isMissingCompanyName = (companyName: string) => {
  const trimmed = companyName.trim();
  return trimmed === '' || placeholderCompanyNames.has(trimmed);
};

const promptDraftForCompanyName = (companyName: string) =>
  placeholderCompanyNames.has(companyName.trim()) ? '' : companyName.trim();

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('import');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [settings, setSettings] = useState<CompanySettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categorizationSuggestions, setCategorizationSuggestions] = useState<
    Record<string, CategorizationSuggestion>
  >({});
  const [categorizationBusy, setCategorizationBusy] = useState(false);
  const [categorizationStatus, setCategorizationStatus] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [transferMatchStatus, setTransferMatchStatus] = useState('');
  const [transactionActionError, setTransactionActionError] = useState('');
  const [pendingTransferMatches, setPendingTransferMatches] = useState<
    PendingTransferMatch[]
  >([]);
  const [companyNameDraft, setCompanyNameDraft] = useState('');
  const [companyNamePromptError, setCompanyNamePromptError] = useState('');
  const [companyNamePromptBusy, setCompanyNamePromptBusy] = useState(false);
  const categorizationAbortRef = useRef<AbortController | null>(null);
  const chartAccounts = useMemo(() => buildAccounts(settings), [settings]);
  const accountById = useMemo(
    () => new Map(chartAccounts.map((account) => [account.id, account])),
    [chartAccounts],
  );
  const reviewSuggestions = useMemo(
    () =>
      Object.values(categorizationSuggestions).filter((suggestion) =>
        transactions.some(
          (transaction) =>
            transaction.id === suggestion.transactionId && !transaction.accountId,
        ),
      ),
    [categorizationSuggestions, transactions],
  );

  const sourceAccountName = (transaction: Transaction) =>
    accountById.get(transaction.sourceAccountId ?? defaultSourceAccountId)?.name ??
    'Checking';

  const transactionLabel = (transaction: Transaction) =>
    `${transaction.date} · ${sourceAccountName(transaction)} · ${
      transaction.description
    } · ${transaction.amount.toFixed(2)}`;

  useEffect(() => {
    const load = async () => {
      try {
        const [savedTransactions, savedSettings] = await Promise.all([
          loadTransactions(),
          loadSettings(),
        ]);
        setTransactions(savedTransactions);
        setSettings(savedSettings);
        setCompanyNameDraft(promptDraftForCompanyName(savedSettings.companyName));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Unable to load local data.');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  useEffect(() => {
    setPendingTransferMatches((current) =>
      prunePendingTransferMatches(current, transactions),
    );
  }, [transactions]);

  useEffect(() => {
    if (isMissingCompanyName(settings.companyName)) {
      setCompanyNameDraft(promptDraftForCompanyName(settings.companyName));
    }
  }, [settings.companyName]);

  const handleImport = async (
    batch: ImportBatch,
    importedTransactions: Transaction[],
  ) => {
    const importResult = await saveImport(batch, importedTransactions);
    const { importedCount, skippedCount, matchedTransferCount = 0 } = importResult;
    const importedStatus =
      importedCount > 0
        ? `Imported ${rowCountLabel(importedCount)} from ${batch.filename}`
        : `No new rows imported from ${batch.filename}`;
    const skippedStatus =
      skippedCount > 0
        ? `; skipped ${rowCountLabel(skippedCount)} already in the ledger`
        : '';
    const matchedStatus =
      matchedTransferCount > 0
        ? ` Matched ${transferCountLabel(matchedTransferCount)}.`
        : '';

    setImportStatus(`${importedStatus}${skippedStatus}.${matchedStatus}`);
    setTransferMatchStatus('');
    setPendingTransferMatches([]);
    setTransactions(await loadTransactions());
    setActiveTab('transactions');
    return importResult;
  };

  const mergeTransactionUpdates = (updates: Transaction[]) => {
    const updatesById = new Map(updates.map((transaction) => [transaction.id, transaction]));
    setTransactions((current) =>
      current.map((transaction) => updatesById.get(transaction.id) ?? transaction),
    );
    setCategorizationSuggestions((current) => {
      const next = { ...current };
      updates.forEach((transaction) => {
        delete next[transaction.id];
      });
      return next;
    });
  };

  const queueTransferMatchPrompts = (prompts: PendingTransferMatch[]) => {
    if (prompts.length === 0) {
      return;
    }

    setPendingTransferMatches((current) => {
      const promptedTransactionIds = new Set(
        current.map((prompt) => prompt.transactionId),
      );
      return [
        ...current,
        ...prompts.filter(
          (prompt) => !promptedTransactionIds.has(prompt.transactionId),
        ),
      ];
    });
  };

  const setTransferMatchFeedback = (
    matchedCount: number,
    prompts: PendingTransferMatch[],
  ) => {
    const messages: string[] = [];

    if (matchedCount > 0) {
      messages.push(
        `Matched ${matchedCount} transfer${matchedCount === 1 ? '' : 's'}.`,
      );
    }

    if (prompts.length > 0) {
      messages.push('Multiple transfer matches found.');
    }

    if (messages.length > 0) {
      setTransferMatchStatus(messages.join(' '));
      return;
    }

    setTransferMatchStatus('');
  };

  const settingsWithLearnedRule = (
    baseSettings: CompanySettings,
    transaction: Transaction,
    accountId: string | undefined,
    now: string,
    suggestion?: CategorizationSuggestion,
  ): CompanySettings => {
    if (
      !accountId ||
      !baseSettings.categorization.learnFromManualSelections ||
      accountId === transferAccountId
    ) {
      return baseSettings;
    }

    return {
      ...baseSettings,
      categoryRules: learnCategoryRule(
        baseSettings.categoryRules,
        transaction,
        accountId,
        chartAccounts,
        now,
        suggestion?.suggestedRulePattern,
      ),
    };
  };

  const similarRuleUpdates = (
    accountId: string | undefined,
    updatedTransactionId: string,
    nextSettings: CompanySettings,
    now: string,
  ) => {
    if (!accountId || nextSettings.categorization.mode === 'suggest-only') {
      return [];
    }

    return transactions
      .filter(
        (transaction) =>
          transaction.id !== updatedTransactionId && !transaction.accountId,
      )
      .map((transaction) => ({
        transaction,
        suggestion: suggestCategoryFromRules(
          transaction,
          chartAccounts,
          nextSettings.categoryRules,
        ),
      }))
      .filter(
        (
          item,
        ): item is {
          transaction: Transaction;
          suggestion: CategorizationSuggestion;
        } =>
          item.suggestion !== undefined &&
          item.suggestion.accountId === accountId &&
          shouldAutoApplySuggestion(item.suggestion, nextSettings.categorization),
      )
      .map(({ transaction, suggestion }) =>
        categorizeTransaction(
          transaction,
          suggestion.accountId,
          suggestion.source,
          now,
          suggestion,
        ),
      );
  };

  // Wraps ledger writes triggered from row-level controls so a failed
  // IndexedDB save surfaces in the status strip instead of vanishing as an
  // unhandled rejection while the UI looks saved.
  const runTransactionAction = async (
    failureMessage: string,
    action: () => Promise<void>,
  ) => {
    setTransactionActionError('');
    try {
      await action();
    } catch (caught) {
      setTransactionActionError(
        caught instanceof Error ? `${failureMessage} ${caught.message}` : failureMessage,
      );
    }
  };

  const applyAccountChange = async (
    id: string,
    accountId: string | undefined,
  ) => {
    const now = new Date().toISOString();
    const existing = transactions.find((transaction) => transaction.id === id);
    if (!existing) {
      return;
    }

    let nextSettings = settingsWithLearnedRule(
      settings,
      existing,
      accountId,
      now,
      categorizationSuggestions[id],
    );
    if (
      existing.accountId &&
      existing.accountId !== accountId &&
      (existing.categorizationSource === 'learned-rule' ||
        existing.categorizationSource === 'llm')
    ) {
      const nextRules = recordRuleOverride(
        nextSettings.categoryRules,
        existing,
        existing.accountId,
        now,
        existing.categoryRuleId,
      );
      if (nextRules !== nextSettings.categoryRules) {
        nextSettings = {
          ...nextSettings,
          categoryRules: nextRules,
        };
      }
    }
    const mainUpdate = categorizeTransaction(
      existing,
      accountId,
      'manual',
      now,
      categorizationSuggestions[id],
    );

    if (accountId !== transferAccountId) {
      const matched = existing?.transferMatchId
        ? transactions.find(
            (transaction) =>
              transaction.id !== id &&
              transaction.transferMatchId === existing.transferMatchId,
          )
        : undefined;

      if (existing?.transferMatchId) {
        const updates = [
          {
            ...mainUpdate,
            transferMatchId: undefined,
          },
          ...(matched
            ? [{ ...matched, transferMatchId: undefined, updatedAt: now }]
            : []),
          ...similarRuleUpdates(accountId, id, nextSettings, now),
        ];
        await saveTransactions(updates);
        if (nextSettings !== settings) {
          setSettings(nextSettings);
          await saveSettings(nextSettings);
        }
        mergeTransactionUpdates(updates);
        setTransferMatchStatus('');
        return;
      }
    }

    const baseUpdates = [
      mainUpdate,
      ...similarRuleUpdates(accountId, id, nextSettings, now),
    ];
    const transferMatchResult =
      accountId === transferAccountId
        ? matchCategorizedTransfers(baseUpdates, transactions, now)
        : { updates: baseUpdates, matchedCount: 0, prompts: [] };

    await saveTransactions(transferMatchResult.updates);
    if (nextSettings !== settings) {
      setSettings(nextSettings);
      await saveSettings(nextSettings);
    }
    mergeTransactionUpdates(transferMatchResult.updates);
    queueTransferMatchPrompts(transferMatchResult.prompts);
    setTransferMatchFeedback(
      transferMatchResult.matchedCount,
      transferMatchResult.prompts,
    );
  };

  const handleAccountChange = (id: string, accountId: string | undefined) =>
    runTransactionAction('Unable to save the category change.', () =>
      applyAccountChange(id, accountId),
    );

  const applyCategorizationSuggestions = async (
    suggestions: CategorizationSuggestion[],
    learnAcceptedSuggestions: boolean,
  ) => {
    if (suggestions.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    const transactionById = new Map(
      transactions.map((transaction) => [transaction.id, transaction]),
    );
    let nextSettings = settings;
    const updates = suggestions
      .map((suggestion) => {
        const transaction = transactionById.get(suggestion.transactionId);
        if (!transaction || transaction.accountId) {
          return undefined;
        }

        if (learnAcceptedSuggestions) {
          nextSettings = settingsWithLearnedRule(
            nextSettings,
            transaction,
            suggestion.accountId,
            now,
            suggestion,
          );
        }

        return categorizeTransaction(
          transaction,
          suggestion.accountId,
          suggestion.source,
          now,
          suggestion,
        );
      })
      .filter((transaction): transaction is Transaction => transaction !== undefined);
    const updatedIds = new Set(updates.map((transaction) => transaction.id));
    const learnedRuleUpdates =
      learnAcceptedSuggestions && nextSettings.categorization.mode !== 'suggest-only'
        ? transactions
            .filter(
              (transaction) =>
                !transaction.accountId && !updatedIds.has(transaction.id),
            )
            .map((transaction) => ({
              transaction,
              suggestion: suggestCategoryFromRules(
                transaction,
                chartAccounts,
                nextSettings.categoryRules,
              ),
            }))
            .filter(
              (
                item,
              ): item is {
                transaction: Transaction;
                suggestion: CategorizationSuggestion;
              } =>
                item.suggestion !== undefined &&
                shouldAutoApplySuggestion(
                  item.suggestion,
                  nextSettings.categorization,
                ),
            )
            .map(({ transaction, suggestion }) =>
              categorizeTransaction(
                transaction,
                suggestion.accountId,
                suggestion.source,
                now,
                suggestion,
              ),
            )
        : [];
    const allUpdates = [...updates, ...learnedRuleUpdates];

    if (allUpdates.length === 0) {
      return;
    }

    const transferMatchResult = matchCategorizedTransfers(
      allUpdates,
      transactions,
      now,
    );

    await saveTransactions(transferMatchResult.updates);
    if (nextSettings !== settings) {
      setSettings(nextSettings);
      await saveSettings(nextSettings);
    }
    mergeTransactionUpdates(transferMatchResult.updates);
    queueTransferMatchPrompts(transferMatchResult.prompts);
    setTransferMatchFeedback(
      transferMatchResult.matchedCount,
      transferMatchResult.prompts,
    );
  };

  const handleSuggestCategories = async () => {
    const abortController = new AbortController();
    categorizationAbortRef.current = abortController;
    setCategorizationBusy(true);
    setCategorizationStatus('');

    try {
      const uncategorized = transactions.filter((transaction) => !transaction.accountId);
      const ruleSuggestions = suggestCategoriesFromRules(
        uncategorized,
        chartAccounts,
        settings.categoryRules,
      );
      const ruleSuggestionIds = new Set(
        ruleSuggestions.map((suggestion) => suggestion.transactionId),
      );
      const ollamaCandidates = uncategorized.filter(
        (transaction) => !ruleSuggestionIds.has(transaction.id),
      );
      // The user's own already-categorized transactions are the strongest
      // signal for a small local model; pass them as few-shot examples.
      const categorizedExamples = transactions.filter(
        (transaction) => transaction.accountId,
      );
      const llmCorroboration =
        llmCorroborationByMerchant(categorizedExamples);
      const transactionById = new Map(
        uncategorized.map((transaction) => [transaction.id, transaction]),
      );
      const llmResult = await suggestCategoriesWithOllama(
        ollamaCandidates,
        chartAccounts,
        settings.categorization,
        categorizedExamples,
        {
          signal: abortController.signal,
          onProgress: (completedBatches, totalBatches) =>
            setCategorizationStatus(
              `Asking Ollama: batch ${completedBatches} of ${totalBatches}…`,
            ),
        },
      );
      const allSuggestions = [...ruleSuggestions, ...llmResult.suggestions];
      const autoApply = allSuggestions.filter((suggestion) => {
        const suggestedTransaction = transactionById.get(suggestion.transactionId);
        const llmCorroborated =
          suggestion.source === 'llm' && suggestedTransaction
            ? llmCorroboration
                .get(merchantKeyFor(suggestedTransaction))
                ?.has(suggestion.accountId) === true
            : undefined;

        return shouldAutoApplySuggestion(
          suggestion,
          settings.categorization,
          { llmCorroborated },
        );
      });
      const review = allSuggestions.filter(
        (suggestion) =>
          !autoApply.some(
            (applied) => applied.transactionId === suggestion.transactionId,
          ),
      );

      await applyCategorizationSuggestions(autoApply, false);
      setCategorizationSuggestions((current) => {
        const next = { ...current };
        review.forEach((suggestion) => {
          next[suggestion.transactionId] = suggestion;
        });
        return next;
      });
      const uniqueBatchErrors = Array.from(new Set(llmResult.batchErrors));
      setCategorizationStatus(
        [
          autoApply.length
            ? `Applied ${autoApply.length} high-confidence suggestion(s).`
            : '',
          review.length ? `Review ${review.length} suggestion(s).` : '',
          llmResult.unansweredCount > 0
            ? `${llmResult.unansweredCount} transaction(s) got no answer from Ollama after a retry.`
            : '',
          llmResult.cancelled
            ? 'Cancelled; kept the suggestions collected so far.'
            : '',
          allSuggestions.length === 0 &&
          uniqueBatchErrors.length === 0 &&
          llmResult.unansweredCount === 0 &&
          !llmResult.cancelled
            ? 'No suggestions found. Check learned rules or Ollama settings.'
            : '',
          uniqueBatchErrors.length > 0
            ? `${llmResult.batchErrors.length} Ollama batch(es) failed: ${uniqueBatchErrors.join(' ')}`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (caught) {
      setCategorizationStatus(
        caught instanceof Error
          ? caught.message
          : 'Unable to generate categorization suggestions.',
      );
    } finally {
      if (categorizationAbortRef.current === abortController) {
        categorizationAbortRef.current = null;
      }
      setCategorizationBusy(false);
    }
  };

  const handleCancelSuggest = () => {
    categorizationAbortRef.current?.abort();
    setCategorizationStatus('Cancelling categorization…');
  };

  const handleApplySuggestion = (suggestion: CategorizationSuggestion) =>
    runTransactionAction('Unable to apply the suggestion.', () =>
      applyCategorizationSuggestions([suggestion], true),
    );

  const handleApplyAllSuggestions = () =>
    runTransactionAction('Unable to apply the suggestions.', () =>
      applyCategorizationSuggestions(reviewSuggestions, true),
    );

  const persistRuleOverride = async (
    transactionId: string,
    suggestion: CategorizationSuggestion,
  ) => {
    const transaction = transactions.find(
      (candidate) => candidate.id === transactionId,
    );
    if (!transaction) {
      return;
    }

    const now = new Date().toISOString();
    const nextRules = recordRuleOverride(
      settings.categoryRules,
      transaction,
      suggestion.accountId,
      now,
      suggestion.ruleId,
    );
    if (nextRules === settings.categoryRules) {
      return;
    }

    const nextSettings = {
      ...settings,
      categoryRules: nextRules,
    };
    setSettings(nextSettings);
    await saveSettings(nextSettings);
  };

  const handleRejectSuggestion = (transactionId: string) => {
    const suggestion = categorizationSuggestions[transactionId];
    setCategorizationSuggestions((current) => {
      const next = { ...current };
      delete next[transactionId];
      return next;
    });
    if (suggestion) {
      void runTransactionAction('Unable to update the learned rule.', () =>
        persistRuleOverride(transactionId, suggestion),
      );
    }
  };

  const applyTransferMatch = async (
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
      mergeTransactionUpdates(updates);
      setPendingTransferMatches((current) =>
        current.filter((prompt) => prompt.transactionId !== id),
      );
      setTransferMatchStatus('Transfer match removed.');
      return;
    }

    const match = transactions.find((candidate) => candidate.id === matchId);
    if (!match) {
      return;
    }

    const transferMatchId = transferMatchIdFor(id, matchId);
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
        ...categorizeTransaction(transaction, transferAccountId, 'manual', now),
        transferMatchId,
      },
      {
        ...categorizeTransaction(match, transferAccountId, 'manual', now),
        transferMatchId,
      },
    ].forEach((update) => {
      if (update) {
        updatesById.set(update.id, update);
      }
    });
    const updates = Array.from(updatesById.values());
    await saveTransactions(updates);
    mergeTransactionUpdates(updates);
    setPendingTransferMatches((current) =>
      current.filter((prompt) => prompt.transactionId !== id),
    );
    setTransferMatchStatus('Matched transfer.');
  };

  const handleTransferMatch = (id: string, matchId: string | undefined) =>
    runTransactionAction('Unable to save the transfer match.', () =>
      applyTransferMatch(id, matchId),
    );

  const handlePendingTransferMatchSelection = (candidateId: string) => {
    setPendingTransferMatches((current) => {
      const [activePrompt, ...rest] = current;
      if (!activePrompt) {
        return current;
      }

      return [
        {
          ...activePrompt,
          selectedCandidateId: candidateId,
        },
        ...rest,
      ];
    });
  };

  const handleApplyPendingTransferMatch = async () => {
    const activePrompt = pendingTransferMatches[0];
    if (!activePrompt) {
      return;
    }

    await handleTransferMatch(
      activePrompt.transactionId,
      activePrompt.selectedCandidateId,
    );
  };

  const handleDismissPendingTransferMatch = () => {
    const remainingPromptCount = Math.max(pendingTransferMatches.length - 1, 0);

    setPendingTransferMatches((current) => current.slice(1));
    setTransferMatchStatus(
      remainingPromptCount > 0
        ? 'Multiple transfer matches found.'
        : 'Transfer left unmatched.',
    );
  };

  const clearTransactionStatus = () => {
    setImportStatus('');
    setTransferMatchStatus('');
    setTransactionActionError('');
  };

  const handleSettingsSave = async (nextSettings: CompanySettings) => {
    setSettings(nextSettings);
    await saveSettings(nextSettings);
  };

  const handleCompanyNameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const companyName = companyNameDraft.trim();
    if (!companyName) {
      setCompanyNamePromptError('Enter a company name to continue.');
      return;
    }

    const nextSettings = {
      ...settings,
      companyName,
    };

    setCompanyNamePromptBusy(true);
    setCompanyNamePromptError('');
    try {
      await saveSettings(nextSettings);
      setSettings(nextSettings);
    } catch (caught) {
      setCompanyNamePromptError(
        caught instanceof Error ? caught.message : 'Unable to save company name.',
      );
    } finally {
      setCompanyNamePromptBusy(false);
    }
  };

  const handleFlushLedgerAccount = async (sourceAccountId: string) => {
    const deletedCount = await flushLedgerForSourceAccount(sourceAccountId);
    let remainingTransactions: Transaction[];
    try {
      remainingTransactions = await loadTransactions();
    } catch (caught) {
      const countLabel = `${deletedCount} transaction${deletedCount === 1 ? '' : 's'}`;
      const detail = caught instanceof Error ? ` ${caught.message}` : '';
      throw new Error(
        `Ledger flush deleted ${countLabel}, but the app could not refresh the transaction list. Reload the app before continuing.${detail}`,
      );
    }
    const remainingTransactionIds = new Set(
      remainingTransactions.map((transaction) => transaction.id),
    );
    setTransactions(remainingTransactions);
    setCategorizationSuggestions((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([transactionId]) =>
          remainingTransactionIds.has(transactionId),
        ),
      ),
    );
    return deletedCount;
  };

  const handleExportBackup = async (): Promise<BackupSummary> => {
    const backup = await createBackup();
    downloadJson(backupFilenameFor(backup.settings, backup.exportedAt), backup);
    return backupSummary(backup);
  };

  const handleImportBackup = async (file: File): Promise<BackupSummary> => {
    const backup = parseBackupJson(await file.text());
    const summary = await restoreBackup(backup);
    const [restoredTransactions, restoredSettings] = await Promise.all([
      loadTransactions(),
      loadSettings(),
    ]);

    setTransactions(restoredTransactions);
    setSettings(restoredSettings);
    setCategorizationSuggestions({});
    setCategorizationStatus('');
    setImportStatus('');
    setTransferMatchStatus('');
    setPendingTransferMatches([]);
    return summary;
  };

  const activeTransferMatchPrompt = pendingTransferMatches[0];
  const activeTransferMatchTransaction = activeTransferMatchPrompt
    ? transactions.find(
        (transaction) =>
          transaction.id === activeTransferMatchPrompt.transactionId,
      )
    : undefined;
  const activeTransferMatchCandidates = activeTransferMatchPrompt
    ? activeTransferMatchPrompt.candidateIds
        .map((candidateId) =>
          transactions.find((transaction) => transaction.id === candidateId),
        )
        .filter((transaction): transaction is Transaction => Boolean(transaction))
    : [];
  const needsCompanyName =
    !loading && !error && isMissingCompanyName(settings.companyName);
  const companyName = settings.companyName.trim();

  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Owner Books</p>
          <h1>{companyName || 'Owner Books'}</h1>
          <p>Year-end books and accountant handoff summaries.</p>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="Primary">
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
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
            <CsvImport
              accounts={chartAccounts}
              settings={settings}
              onImport={handleImport}
            />
          )}
          {activeTab === 'transactions' && (
            <>
              <CategorizationReview
                accounts={chartAccounts}
                transactions={transactions}
                suggestions={reviewSuggestions}
                busy={categorizationBusy}
                status={categorizationStatus}
                onSuggest={handleSuggestCategories}
                onCancel={handleCancelSuggest}
                onApplySuggestion={handleApplySuggestion}
                onApplyAllSuggestions={handleApplyAllSuggestions}
                onRejectSuggestion={handleRejectSuggestion}
              />
              {(importStatus || transferMatchStatus || transactionActionError) && (
                <div className="status-strip" role="status">
                  <div>
                    {transactionActionError && (
                      <p className="warning">{transactionActionError}</p>
                    )}
                    {importStatus && <p className="success">{importStatus}</p>}
                    {transferMatchStatus && (
                      <p className="success">{transferMatchStatus}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={clearTransactionStatus}
                  >
                    Clear
                  </button>
                </div>
              )}
              {activeTransferMatchPrompt && activeTransferMatchTransaction && (
                <section className="card">
                  <div className="section-heading">
                    <div>
                      <h2>Choose Transfer Match</h2>
                      <p>
                        Multiple matches were found for{' '}
                        {transactionLabel(activeTransferMatchTransaction)}.
                      </p>
                    </div>
                  </div>
                  <label className="field">
                    Potential match
                    <select
                      value={activeTransferMatchPrompt.selectedCandidateId}
                      onChange={(event) =>
                        handlePendingTransferMatchSelection(event.target.value)
                      }
                    >
                      {activeTransferMatchCandidates.map((candidate) => (
                        <option value={candidate.id} key={candidate.id}>
                          {transactionLabel(candidate)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="actions-row">
                    <button
                      type="button"
                      onClick={() => void handleApplyPendingTransferMatch()}
                      disabled={activeTransferMatchCandidates.length === 0}
                    >
                      Match selected
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={handleDismissPendingTransferMatch}
                    >
                      Leave unmatched
                    </button>
                  </div>
                </section>
              )}
              <TransactionsTable
                accounts={chartAccounts}
                settings={settings}
                transactions={transactions}
                onAccountChange={handleAccountChange}
                onTransferMatch={handleTransferMatch}
              />
            </>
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
              transactions={transactions}
              onSave={handleSettingsSave}
              onFlushLedgerAccount={handleFlushLedgerAccount}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          )}
        </>
      )}
      {needsCompanyName && (
        <div className="modal-backdrop">
          <section
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="company-name-title"
          >
            <form onSubmit={(event) => void handleCompanyNameSubmit(event)}>
              <h2 id="company-name-title">Name Your Business</h2>
              <p>
                Owner Books uses this name in reports, backups, and accountant
                handoff summaries.
              </p>
              <label className="field">
                Company name
                <input
                  autoFocus
                  value={companyNameDraft}
                  onChange={(event) => {
                    setCompanyNameDraft(event.target.value);
                    setCompanyNamePromptError('');
                  }}
                  placeholder="Acme Studio LLC"
                />
              </label>
              {companyNamePromptError && (
                <p className="warning">{companyNamePromptError}</p>
              )}
              <div className="actions-row">
                <button type="submit" disabled={companyNamePromptBusy}>
                  {companyNamePromptBusy ? 'Saving…' : 'Continue'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
