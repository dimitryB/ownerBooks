import { categorizationAccountsFor } from '../domain/accounts';
import type {
  Account,
  CategorizationSettings,
  CategorizationSuggestion,
  Transaction,
} from '../domain/types';
import {
  merchantKeyFor,
  normalizeCategoryPattern,
  suggestedRulePatternFor,
  transactionSearchText,
} from '../domain/categorization';

interface OllamaChatResponse {
  message?: {
    content?: string;
  };
  response?: string;
}

interface RawSuggestion {
  transactionId?: unknown;
  accountId?: unknown;
  confidence?: unknown;
  reason?: unknown;
  suggestedRulePattern?: unknown;
}

export interface OllamaSuggestionResult {
  suggestions: CategorizationSuggestion[];
  batchErrors: string[];
  unansweredCount: number;
  cancelled: boolean;
}

export interface OllamaSuggestionOptions {
  onProgress?: (completedBatches: number, totalBatches: number) => void;
  signal?: AbortSignal;
}

// Generous per-batch ceiling: local models can be slow, but a hung server must
// not leave the UI in a busy state forever.
const OLLAMA_REQUEST_TIMEOUT_MS = 120_000;

// How many already-categorized transactions to show the model as worked
// examples. The model leans on the user's own merchant->account conventions
// far more than on general knowledge, so a handful of relevant examples is the
// single biggest accuracy lever for a small local model.
const MAX_EXAMPLES = 15;

const cleanOllamaUrl = (url: string) => url.replace(/\/+$/, '');

const ollamaErrorMessage = (caught: unknown): string => {
  if (caught instanceof DOMException && caught.name === 'TimeoutError') {
    return `Ollama request timed out after ${OLLAMA_REQUEST_TIMEOUT_MS / 1000}s.`;
  }
  if (caught instanceof TypeError) {
    return 'Could not reach the Ollama server. Check the URL and that Ollama allows browser requests.';
  }
  return caught instanceof Error ? caught.message : 'Ollama request failed.';
};

const extractJson = (content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/```(?:json)?\s*([\s\S]*?)```/) ?? content.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (!match) {
      throw new Error('Ollama returned a response without valid JSON.');
    }
    try {
      return JSON.parse(match[1]);
    } catch {
      throw new Error('Ollama returned a response without valid JSON.');
    }
  }
};

const rawSuggestionsFrom = (parsed: unknown): RawSuggestion[] => {
  if (Array.isArray(parsed)) {
    return parsed as RawSuggestion[];
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    'suggestions' in parsed &&
    Array.isArray(parsed.suggestions)
  ) {
    return parsed.suggestions as RawSuggestion[];
  }

  return [];
};

const chunk = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

export const groupByMerchant = (
  transactions: Transaction[],
): Map<string, Transaction[]> => {
  const groups = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    const key = merchantKeyFor(transaction);
    const group = groups.get(key);
    if (group) {
      group.push(transaction);
    } else {
      groups.set(key, [transaction]);
    }
  }
  return groups;
};

const tokensOf = (transaction: Transaction): Set<string> =>
  new Set(transactionSearchText(transaction).split(' ').filter(Boolean));

// Pick the categorized transactions most similar to the batch (by shared
// description tokens), then top up with the most recent ones so the model
// always sees the expected output shape and the user's conventions even when
// nothing overlaps.
export const selectExamples = (
  batch: Transaction[],
  categorized: Transaction[],
  limit = MAX_EXAMPLES,
): Transaction[] => {
  if (categorized.length === 0 || limit <= 0) {
    return [];
  }

  // Categorized history repeats merchants just as much as the import does, so
  // collapse to one example per merchant first; otherwise the budget fills
  // with copies of one frequent merchant instead of showing breadth. Later
  // entries win, keeping the most recent label for each merchant.
  const byMerchant = new Map<string, Transaction>();
  for (const transaction of categorized) {
    byMerchant.set(merchantKeyFor(transaction), transaction);
  }
  const uniqueExamples = [...byMerchant.values()];

  const batchTokens = new Set<string>();
  for (const transaction of batch) {
    for (const token of tokensOf(transaction)) {
      batchTokens.add(token);
    }
  }

  const scored = uniqueExamples.map((transaction, index) => {
    let overlap = 0;
    for (const token of tokensOf(transaction)) {
      if (batchTokens.has(token)) {
        overlap += 1;
      }
    }
    return { transaction, overlap, index };
  });

  scored.sort(
    (first, second) =>
      second.overlap - first.overlap ||
      // Stable tie-break toward later (more recent) entries.
      second.index - first.index,
  );

  return scored.slice(0, limit).map((entry) => entry.transaction);
};

const accountNameById = (accounts: Account[]) =>
  new Map(accounts.map((account) => [account.id, account.name]));

const transactionPayload = (
  transaction: Transaction,
  accountNames: Map<string, string>,
) => ({
  transactionId: transaction.id,
  date: transaction.date,
  description: transaction.description,
  amount: transaction.amount,
  // Resolve the opaque source-account id to a human label so the model knows
  // whether money moved through checking, savings, or a credit card.
  sourceAccount: transaction.sourceAccountId
    ? accountNames.get(transaction.sourceAccountId) ?? transaction.sourceAccountId
    : undefined,
  externalAccountName: transaction.externalAccountName,
  externalType: transaction.externalType,
});

const examplePayload = (
  transaction: Transaction,
  accountNames: Map<string, string>,
) => ({
  description: transaction.description,
  amount: transaction.amount,
  sourceAccount: transaction.sourceAccountId
    ? accountNames.get(transaction.sourceAccountId) ?? transaction.sourceAccountId
    : undefined,
  accountId: transaction.accountId,
});

export const promptMessagesFor = (
  transactions: Transaction[],
  accounts: Account[],
  examples: Transaction[],
) => {
  const categoryAccounts = categorizationAccountsFor(accounts).map((account) => ({
    id: account.id,
    name: account.name,
    type: account.type,
  }));
  const accountNames = accountNameById(accounts);

  const system = [
    'You categorize bookkeeping transactions for a solo-owner bookkeeping summary.',
    'Choose exactly one accountId from the provided chart of accounts for each transaction.',
    'Use confidence from 0 to 1. If unsure, still choose the closest account with low confidence.',
    'Amount sign convention: negative amounts are money leaving the source account (expenses, payments); positive amounts are money coming in (income, refunds).',
    'Use the "transfer-between-accounts" account only when the transaction moves money between the owner\'s own accounts (for example a credit-card payment or a checking-to-savings move), not for ordinary income or expenses.',
    'Do not invent account IDs. Do not include tax filing, payroll, W-2, 1120-S, or K-1 advice.',
    'Set suggestedRulePattern to the merchant name or the smallest recurring substring of the description that identifies this kind of transaction.',
    'Return strict JSON only: {"suggestions":[{"transactionId":"...","accountId":"...","confidence":0.0,"reason":"short reason","suggestedRulePattern":"merchant or pattern"}]}.',
  ].join('\n');

  const userParts = [`Chart of accounts: ${JSON.stringify(categoryAccounts)}`];
  if (examples.length > 0) {
    userParts.push(
      `Examples of how this owner has already categorized similar transactions: ${JSON.stringify(
        examples.map((transaction) => examplePayload(transaction, accountNames)),
      )}`,
    );
  }
  userParts.push(
    `Transactions to categorize: ${JSON.stringify(
      transactions.map((transaction) =>
        transactionPayload(transaction, accountNames),
      ),
    )}`,
  );

  return [
    { role: 'system', content: system },
    { role: 'user', content: userParts.join('\n') },
  ];
};

export const numCtxFor = (
  messages: Array<{ content: string }>,
  transactionCount: number,
) => {
  const promptChars = messages.reduce(
    (total, message) => total + message.content.length,
    0,
  );
  const estimatedTokens =
    Math.ceil(promptChars / 3) + transactionCount * 80 + 512;
  const rounded = Math.ceil(estimatedTokens / 1024) * 1024;

  // 16384 keeps KV-cache memory bounded; lower batch size if a model still truncates.
  return Math.min(16384, Math.max(4096, rounded));
};

// JSON-schema structured output. Constraining transactionId/accountId to the
// exact ids in this batch stops the model from inventing accounts or echoing a
// transaction that isn't here, at generation time rather than after the fact.
const responseFormatFor = (transactions: Transaction[], accounts: Account[]) => {
  const transactionIds = transactions.map((transaction) => transaction.id);
  const accountIds = categorizationAccountsFor(accounts).map(
    (account) => account.id,
  );

  return {
    type: 'object',
    properties: {
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            transactionId: { type: 'string', enum: transactionIds },
            accountId: { type: 'string', enum: accountIds },
            confidence: { type: 'number' },
            reason: { type: 'string' },
            suggestedRulePattern: { type: 'string' },
          },
          required: ['transactionId', 'accountId', 'confidence'],
        },
      },
    },
    required: ['suggestions'],
  };
};

const normalizeOllamaSuggestions = (
  rawSuggestions: RawSuggestion[],
  transactions: Transaction[],
  accounts: Account[],
): CategorizationSuggestion[] => {
  const transactionById = new Map(
    transactions.map((transaction) => [transaction.id, transaction]),
  );
  const accountIds = new Set(
    categorizationAccountsFor(accounts).map((account) => account.id),
  );

  // Keep only the highest-confidence entry per transaction; a model can emit
  // the same id twice and we don't want the later (possibly worse) one to win.
  const byTransaction = new Map<string, CategorizationSuggestion>();

  for (const raw of rawSuggestions) {
    const transactionId =
      typeof raw.transactionId === 'string' ? raw.transactionId : '';
    const accountId = typeof raw.accountId === 'string' ? raw.accountId : '';
    const confidence = Number(raw.confidence);
    const transaction = transactionById.get(transactionId);

    if (
      !transaction ||
      !accountIds.has(accountId) ||
      !Number.isFinite(confidence)
    ) {
      continue;
    }

    const fallbackRulePattern = suggestedRulePatternFor(transaction);
    const emittedRulePattern =
      typeof raw.suggestedRulePattern === 'string'
        ? normalizeCategoryPattern(raw.suggestedRulePattern)
        : '';
    const suggestedRulePattern =
      emittedRulePattern.length >= 3 &&
      emittedRulePattern.length <= 60 &&
      transactionSearchText(transaction).includes(emittedRulePattern)
        ? emittedRulePattern
        : fallbackRulePattern;

    const suggestion: CategorizationSuggestion = {
      transactionId,
      accountId,
      confidence: Math.min(1, Math.max(0, confidence)),
      source: 'llm',
      reason:
        typeof raw.reason === 'string' && raw.reason.trim()
          ? raw.reason.trim().slice(0, 180)
          : 'Suggested by Ollama.',
      suggestedRulePattern,
    };

    const existing = byTransaction.get(transactionId);
    if (!existing || suggestion.confidence > existing.confidence) {
      byTransaction.set(transactionId, suggestion);
    }
  }

  return [...byTransaction.values()];
};

const fetchOllamaSuggestions = async (
  transactions: Transaction[],
  accounts: Account[],
  settings: CategorizationSettings,
  examples: Transaction[],
  signal: AbortSignal,
): Promise<CategorizationSuggestion[]> => {
  const messages = promptMessagesFor(
    transactions,
    accounts,
    selectExamples(transactions, examples),
  );
  const response = await fetch(`${cleanOllamaUrl(settings.ollamaUrl)}/api/chat`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: settings.ollamaModel,
      stream: false,
      format: responseFormatFor(transactions, accounts),
      options: {
        temperature: 0,
        num_ctx: numCtxFor(messages, transactions.length),
      },
      messages,
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama request failed with HTTP ${response.status}.`);
  }

  const data = (await response.json()) as OllamaChatResponse;
  const content = data.message?.content ?? data.response ?? '';
  return normalizeOllamaSuggestions(
    rawSuggestionsFrom(extractJson(content)),
    transactions,
    accounts,
  );
};

const requestSignalFor = (signal?: AbortSignal) =>
  signal
    ? (
        AbortSignal as typeof AbortSignal & {
          any: (signals: AbortSignal[]) => AbortSignal;
        }
      ).any([AbortSignal.timeout(OLLAMA_REQUEST_TIMEOUT_MS), signal])
    : AbortSignal.timeout(OLLAMA_REQUEST_TIMEOUT_MS);

// Copy a representative's suggestion onto every transaction that shares its
// merchant key, so a single model answer covers all the duplicates we folded
// away before the request.
const fanOutToGroups = (
  representativeSuggestions: CategorizationSuggestion[],
  groups: Map<string, Transaction[]>,
  representativeKeyById: Map<string, string>,
): CategorizationSuggestion[] => {
  const suggestions: CategorizationSuggestion[] = [];
  for (const suggestion of representativeSuggestions) {
    const key = representativeKeyById.get(suggestion.transactionId);
    const members = key ? groups.get(key) : undefined;
    if (!members) {
      suggestions.push(suggestion);
      continue;
    }
    for (const member of members) {
      suggestions.push({ ...suggestion, transactionId: member.id });
    }
  }
  return suggestions;
};

export const suggestCategoriesWithOllama = async (
  transactions: Transaction[],
  accounts: Account[],
  settings: CategorizationSettings,
  examples: Transaction[] = [],
  options: OllamaSuggestionOptions = {},
): Promise<OllamaSuggestionResult> => {
  if (
    !settings.ollamaEnabled ||
    !settings.ollamaUrl.trim() ||
    !settings.ollamaModel.trim() ||
    transactions.length === 0
  ) {
    return {
      suggestions: [],
      batchErrors: [],
      unansweredCount: 0,
      cancelled: false,
    };
  }

  // Drop examples whose account no longer exists in the chart (e.g. a deleted
  // custom account lingering on an old transaction). Such an id would teach
  // the model a value the response schema forbids it from emitting.
  const validExampleAccountIds = new Set(
    categorizationAccountsFor(accounts).map((account) => account.id),
  );
  const validExamples = examples.filter(
    (example) =>
      example.accountId !== undefined &&
      validExampleAccountIds.has(example.accountId),
  );

  // Collapse duplicate merchants to one representative per group before
  // spending tokens on them; the answer is fanned back out afterward.
  const groups = groupByMerchant(transactions);
  const representatives: Transaction[] = [];
  const representativeKeyById = new Map<string, string>();
  for (const [key, members] of groups) {
    representatives.push(members[0]);
    representativeKeyById.set(members[0].id, key);
  }

  // A failed batch must not throw away suggestions already collected from
  // earlier batches; record the error and keep going.
  const suggestions: CategorizationSuggestion[] = [];
  const batchErrors: string[] = [];
  const answeredRepresentativeIds = new Set<string>();
  const omittedRepresentatives: Transaction[] = [];
  let cancelled = false;
  let completedBatches = 0;
  let totalBatches = chunk(
    representatives,
    Math.max(1, settings.ollamaBatchSize),
  ).length;

  const runBatch = async (batch: Transaction[], trackOmissions: boolean) => {
    if (options.signal?.aborted) {
      cancelled = true;
      return;
    }

    try {
      const batchSuggestions = await fetchOllamaSuggestions(
        batch,
        accounts,
        settings,
        validExamples,
        requestSignalFor(options.signal),
      );
      const answeredInBatch = new Set(
        batchSuggestions.map((suggestion) => suggestion.transactionId),
      );
      for (const suggestion of batchSuggestions) {
        answeredRepresentativeIds.add(suggestion.transactionId);
      }
      if (trackOmissions) {
        for (const transaction of batch) {
          if (!answeredInBatch.has(transaction.id)) {
            omittedRepresentatives.push(transaction);
          }
        }
      }
      suggestions.push(
        ...fanOutToGroups(batchSuggestions, groups, representativeKeyById),
      );
    } catch (caught) {
      if (options.signal?.aborted) {
        cancelled = true;
      } else {
        batchErrors.push(ollamaErrorMessage(caught));
      }
    } finally {
      completedBatches += 1;
      options.onProgress?.(completedBatches, totalBatches);
    }
  };

  const primaryBatches = chunk(
    representatives,
    Math.max(1, settings.ollamaBatchSize),
  );
  for (const batch of primaryBatches) {
    await runBatch(batch, true);
    if (cancelled) {
      break;
    }
  }

  if (!cancelled && omittedRepresentatives.length > 0) {
    const retryBatches = chunk(
      omittedRepresentatives,
      Math.max(1, Math.floor(settings.ollamaBatchSize / 2)),
    );
    totalBatches += retryBatches.length;

    for (const batch of retryBatches) {
      await runBatch(batch, false);
      if (cancelled) {
        break;
      }
    }
  }

  const unansweredCount = omittedRepresentatives
    .filter((transaction) => !answeredRepresentativeIds.has(transaction.id))
    .reduce((total, transaction) => {
      const key = representativeKeyById.get(transaction.id);
      return total + (key ? groups.get(key)?.length ?? 1 : 1);
    }, 0);

  return { suggestions, batchErrors, unansweredCount, cancelled };
};
