import { categorizationAccountsFor } from '../domain/accounts';
import type {
  Account,
  CategorizationSettings,
  CategorizationSuggestion,
  Transaction,
} from '../domain/types';
import { suggestedRulePatternFor } from '../domain/categorization';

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
}

// Generous per-batch ceiling: local models can be slow, but a hung server must
// not leave the UI in a busy state forever.
const OLLAMA_REQUEST_TIMEOUT_MS = 120_000;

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
    return JSON.parse(match[1]);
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

const promptFor = (transactions: Transaction[], accounts: Account[]) => {
  const categoryAccounts = categorizationAccountsFor(accounts).map((account) => ({
    id: account.id,
    name: account.name,
    type: account.type,
  }));

  return [
    'You categorize bookkeeping transactions for a solo-owner bookkeeping summary.',
    'Choose exactly one accountId from the provided chart of accounts for each transaction.',
    'Return strict JSON only: {"suggestions":[{"transactionId":"...","accountId":"...","confidence":0.0,"reason":"short reason","suggestedRulePattern":"merchant or pattern"}]}',
    'Use confidence from 0 to 1. If unsure, still choose the closest account with low confidence.',
    'Do not invent account IDs. Do not include tax filing, payroll, W-2, 1120-S, or K-1 advice.',
    `Chart of accounts: ${JSON.stringify(categoryAccounts)}`,
    `Transactions: ${JSON.stringify(
      transactions.map((transaction) => ({
        transactionId: transaction.id,
        date: transaction.date,
        description: transaction.description,
        amount: transaction.amount,
        sourceAccountId: transaction.sourceAccountId,
        externalAccountName: transaction.externalAccountName,
        externalType: transaction.externalType,
      })),
    )}`,
  ].join('\n');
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

  return rawSuggestions
    .map((raw): CategorizationSuggestion | undefined => {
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
        return undefined;
      }

      return {
        transactionId,
        accountId,
        confidence: Math.min(1, Math.max(0, confidence)),
        source: 'llm',
        reason:
          typeof raw.reason === 'string' && raw.reason.trim()
            ? raw.reason.trim().slice(0, 180)
            : 'Suggested by Ollama.',
        suggestedRulePattern:
          typeof raw.suggestedRulePattern === 'string' &&
          raw.suggestedRulePattern.trim()
            ? raw.suggestedRulePattern.trim().slice(0, 60)
            : suggestedRulePatternFor(transaction),
      };
    })
    .filter(
      (suggestion): suggestion is CategorizationSuggestion =>
        suggestion !== undefined,
    );
};

const fetchOllamaSuggestions = async (
  transactions: Transaction[],
  accounts: Account[],
  settings: CategorizationSettings,
): Promise<CategorizationSuggestion[]> => {
  const response = await fetch(`${cleanOllamaUrl(settings.ollamaUrl)}/api/chat`, {
    method: 'POST',
    signal: AbortSignal.timeout(OLLAMA_REQUEST_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: settings.ollamaModel,
      stream: false,
      format: 'json',
      options: {
        temperature: 0,
      },
      messages: [
        {
          role: 'user',
          content: promptFor(transactions, accounts),
        },
      ],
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

export const suggestCategoriesWithOllama = async (
  transactions: Transaction[],
  accounts: Account[],
  settings: CategorizationSettings,
): Promise<OllamaSuggestionResult> => {
  if (
    !settings.ollamaEnabled ||
    !settings.ollamaUrl.trim() ||
    !settings.ollamaModel.trim() ||
    transactions.length === 0
  ) {
    return { suggestions: [], batchErrors: [] };
  }

  // A failed batch must not throw away suggestions already collected from
  // earlier batches; record the error and keep going.
  const suggestions: CategorizationSuggestion[] = [];
  const batchErrors: string[] = [];
  for (const batch of chunk(transactions, settings.ollamaBatchSize)) {
    try {
      suggestions.push(...(await fetchOllamaSuggestions(batch, accounts, settings)));
    } catch (caught) {
      batchErrors.push(ollamaErrorMessage(caught));
    }
  }

  return { suggestions, batchErrors };
};
