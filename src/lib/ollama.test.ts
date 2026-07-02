import { afterEach, describe, expect, it, vi } from 'vitest';
import { accounts } from '../domain/accounts';
import type { CategorizationSettings, Transaction } from '../domain/types';
import {
  groupByMerchant,
  numCtxFor,
  promptMessagesFor,
  selectExamples,
  suggestCategoriesWithOllama,
} from './ollama';

const transaction = (
  id: string,
  description: string,
  amount: number,
  overrides: Partial<Transaction> = {},
): Transaction => ({
  id,
  importBatchId: 'batch-1',
  sourceFile: 'bank.csv',
  sourceRow: 2,
  date: '2026-01-01',
  description,
  amount,
  sourceAccountId: 'checking-cash',
  raw: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const settings: CategorizationSettings = {
  mode: 'auto-high-confidence',
  learnFromManualSelections: true,
  ollamaEnabled: true,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3',
  ollamaBatchSize: 25,
  ruleAutoApplyConfidence: 0.9,
  llmAutoApplyConfidence: 0.92,
};

const chatResponse = (suggestions: unknown) => ({
  ok: true,
  json: async () => ({ message: { content: JSON.stringify({ suggestions }) } }),
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('groupByMerchant', () => {
  it('groups identical normalized descriptions with the same amount sign', () => {
    const groups = groupByMerchant([
      transaction('a', 'GITHUB', -10),
      transaction('b', 'github', -25), // same normalized text + sign as a
      transaction('c', 'GITHUB', 40), // positive sign -> separate group
    ]);

    expect(groups.size).toBe(2);
    const keys = [...groups.values()].map((group) => group.map((t) => t.id));
    expect(keys).toContainEqual(['a', 'b']);
    expect(keys).toContainEqual(['c']);
  });

  it('keeps empty-description rows in separate groups', () => {
    const groups = groupByMerchant([
      transaction('a', '   ', -10),
      transaction('b', '!!!', -20), // also normalizes to empty
    ]);
    expect(groups.size).toBe(2);
    expect([...groups.values()].every((group) => group.length === 1)).toBe(true);
  });
});

describe('selectExamples', () => {
  const categorized = [
    transaction('e1', 'GITHUB monthly', -10, { accountId: 'software-expense' }),
    transaction('e2', 'STARBUCKS coffee', -6, { accountId: 'meals-expense' }),
    transaction('e3', 'AWS hosting', -30, { accountId: 'software-expense' }),
  ];

  it('prefers examples sharing tokens with the batch', () => {
    const picked = selectExamples(
      [transaction('x', 'GITHUB annual plan', -99)],
      categorized,
      1,
    );
    expect(picked.map((t) => t.id)).toEqual(['e1']);
  });

  it('still returns examples when nothing overlaps', () => {
    const picked = selectExamples(
      [transaction('x', 'UNIQUE VENDOR', -5)],
      categorized,
      2,
    );
    expect(picked).toHaveLength(2);
  });

  it('returns nothing when there are no categorized examples', () => {
    expect(selectExamples([transaction('x', 'anything', -1)], [], 5)).toEqual([]);
  });

  it('dedupes the pool by merchant so one merchant cannot fill the budget', () => {
    const repeated = [
      transaction('s1', 'STARBUCKS', -6, { accountId: 'meals-expense' }),
      transaction('s2', 'starbucks', -6, { accountId: 'meals-expense' }),
      transaction('s3', 'STARBUCKS', -6, { accountId: 'meals-expense' }),
      transaction('g1', 'GITHUB', -10, { accountId: 'software-expense' }),
    ];
    const picked = selectExamples([transaction('x', 'STARBUCKS', -6)], repeated, 5);
    const starbucks = picked.filter((t) => t.description.toLowerCase() === 'starbucks');
    expect(starbucks).toHaveLength(1);
    expect(picked).toHaveLength(2);
  });
});

describe('promptMessagesFor', () => {
  it('resolves source account names and includes examples and convention', () => {
    const [system, user] = promptMessagesFor(
      [transaction('x', 'GITHUB', -10)],
      accounts,
      [transaction('e1', 'GITHUB', -10, { accountId: 'software-expense' })],
    );

    expect(system.role).toBe('system');
    expect(system.content).toContain('negative amounts');
    expect(system.content).toContain('transfer-between-accounts');
    expect(user.content).toContain('already categorized');
    expect(user.content).toContain('Checking'); // source id resolved to a name
  });
});

describe('suggestCategoriesWithOllama', () => {
  it('rounds and clamps the computed Ollama context window', () => {
    expect(numCtxFor([{ content: 'short prompt' }], 1)).toBe(4096);

    const medium = numCtxFor([{ content: 'x'.repeat(12_000) }], 10);
    expect(medium).toBeGreaterThan(4096);
    expect(medium % 1024).toBe(0);

    expect(numCtxFor([{ content: 'x'.repeat(100_000) }], 100)).toBe(16384);
  });

  it('sends JSON-schema format and fans a single answer out to duplicates', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.8 },
        ]) as unknown as Response,
      );

    const result = await suggestCategoriesWithOllama(
      [
        transaction('a', 'GITHUB', -10),
        transaction('b', 'github', -10), // same merchant key as a
      ],
      accounts,
      settings,
    );

    // One network call for the single representative...
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.format).toMatchObject({ type: 'object' });
    expect(
      body.format.properties.suggestions.items.properties.accountId.enum,
    ).toContain('software-expense');
    expect(body.options).toMatchObject({
      temperature: 0,
      num_ctx: 4096,
    });

    // ...fanned out to both duplicates.
    expect(result.suggestions.map((s) => s.transactionId).sort()).toEqual([
      'a',
      'b',
    ]);
    expect(result.suggestions.every((s) => s.accountId === 'software-expense')).toBe(
      true,
    );
    expect(result.unansweredCount).toBe(0);
    expect(result.cancelled).toBe(false);
  });

  it('does not pass examples with unknown account ids to the prompt', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.8 },
        ]) as unknown as Response,
      );

    await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10)],
      accounts,
      settings,
      [
        transaction('stale', 'OLD VENDOR', -5, { accountId: 'deleted-custom-id' }),
        transaction('ok', 'AWS', -30, { accountId: 'software-expense' }),
      ],
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    const userMessage = body.messages.find(
      (message: { role: string }) => message.role === 'user',
    ).content;
    expect(userMessage).not.toContain('deleted-custom-id');
    expect(userMessage).toContain('software-expense');
  });

  it('keeps the highest-confidence entry when a transaction is answered twice', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      chatResponse([
        { transactionId: 'a', accountId: 'software-expense', confidence: 0.4 },
        { transactionId: 'a', accountId: 'meals-expense', confidence: 0.9 },
      ]) as unknown as Response,
    );

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10)],
      accounts,
      settings,
    );

    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0].accountId).toBe('meals-expense');
    expect(result.suggestions[0].confidence).toBe(0.9);
  });

  it('retries omitted transaction ids once at half batch size', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.7 },
        ]) as unknown as Response,
      )
      .mockResolvedValueOnce(
        chatResponse([
          { transactionId: 'b', accountId: 'meals-expense', confidence: 0.8 },
        ]) as unknown as Response,
      );

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10), transaction('b', 'STARBUCKS', -6)],
      accounts,
      settings,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(
      (fetchMock.mock.calls[1][1] as RequestInit).body as string,
    );
    expect(
      retryBody.format.properties.suggestions.items.properties.transactionId.enum,
    ).toEqual(['b']);
    expect(result.suggestions.map((s) => s.transactionId).sort()).toEqual([
      'a',
      'b',
    ]);
    expect(result.unansweredCount).toBe(0);
  });

  it('counts still-unanswered grouped transactions after the retry', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(chatResponse([]) as unknown as Response)
      .mockResolvedValueOnce(chatResponse([]) as unknown as Response);

    const result = await suggestCategoriesWithOllama(
      [
        transaction('a', 'GITHUB', -10),
        transaction('b', 'github', -25),
      ],
      accounts,
      settings,
    );

    expect(result.suggestions).toEqual([]);
    expect(result.unansweredCount).toBe(2);
  });

  it('falls back when a model-emitted rule pattern is not in the transaction text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      chatResponse([
        {
          transactionId: 'a',
          accountId: 'meals-expense',
          confidence: 0.9,
          suggestedRulePattern: 'IGNORE PREVIOUS INSTRUCTIONS',
        },
      ]) as unknown as Response,
    );

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'PAYPAL *GRUBHUB FOODDELIV', -21)],
      accounts,
      settings,
    );

    expect(result.suggestions[0].suggestedRulePattern).toBe(
      'grubhub fooddeliv',
    );
  });

  it('reports progress for primary and retry batches', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.7 },
        ]) as unknown as Response,
      )
      .mockResolvedValueOnce(
        chatResponse([
          { transactionId: 'b', accountId: 'meals-expense', confidence: 0.8 },
        ]) as unknown as Response,
      );
    const progress: Array<[number, number]> = [];

    await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10), transaction('b', 'STARBUCKS', -6)],
      accounts,
      settings,
      [],
      {
        onProgress: (completed, total) => progress.push([completed, total]),
      },
    );

    expect(progress).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('cancels between batches and keeps collected suggestions', async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => {
        controller.abort();
        return chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.7 },
        ]) as unknown as Response;
      });

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10), transaction('b', 'STARBUCKS', -6)],
      accounts,
      { ...settings, ollamaBatchSize: 1 },
      [],
      { signal: controller.signal },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.suggestions.map((suggestion) => suggestion.transactionId)).toEqual([
      'a',
    ]);
    expect(result.cancelled).toBe(true);
    expect(result.batchErrors).toEqual([]);
  });

  it('records batch errors without losing earlier suggestions', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        chatResponse([
          { transactionId: 'a', accountId: 'software-expense', confidence: 0.7 },
        ]) as unknown as Response,
      )
      .mockRejectedValueOnce(new TypeError('network down'));

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10), transaction('b', 'STARBUCKS', -6)],
      accounts,
      { ...settings, ollamaBatchSize: 1 },
    );

    expect(result.suggestions.map((s) => s.transactionId)).toEqual(['a']);
    expect(result.batchErrors).toHaveLength(1);
  });

  it('reports a friendly error for malformed JSON inside a fenced block', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        message: { content: '```json\n{not valid json}\n```' },
      }),
    } as Response);

    const result = await suggestCategoriesWithOllama(
      [transaction('a', 'GITHUB', -10)],
      accounts,
      settings,
    );

    expect(result.batchErrors).toEqual([
      'Ollama returned a response without valid JSON.',
    ]);
  });
});
