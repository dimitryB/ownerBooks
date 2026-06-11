import { afterEach, describe, expect, it, vi } from 'vitest';
import { accounts } from '../domain/accounts';
import type { CategorizationSettings, Transaction } from '../domain/types';
import {
  groupByMerchant,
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

    // ...fanned out to both duplicates.
    expect(result.suggestions.map((s) => s.transactionId).sort()).toEqual([
      'a',
      'b',
    ]);
    expect(result.suggestions.every((s) => s.accountId === 'software-expense')).toBe(
      true,
    );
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
});
