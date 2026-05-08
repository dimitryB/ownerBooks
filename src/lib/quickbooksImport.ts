import type {
  CsvImportPreview,
  CsvValidationIssue,
  NormalizedCsvRow,
  ParsedCsv,
} from '../domain/types';
import { parseMoney } from './csv';

type QuickBooksColumn =
  | 'date'
  | 'transactionType'
  | 'number'
  | 'name'
  | 'memoDescription'
  | 'account'
  | 'split'
  | 'amount'
  | 'debit'
  | 'credit';

export type QuickBooksMapping = Partial<Record<QuickBooksColumn, string>>;

const normalize = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');

const hints: Record<QuickBooksColumn, string[]> = {
  date: ['date'],
  transactionType: ['transaction type', 'type'],
  number: ['num', 'no', 'number'],
  name: ['name', 'customer', 'vendor', 'payee'],
  memoDescription: ['memo description', 'memo', 'description'],
  account: ['account'],
  split: ['split'],
  amount: ['amount'],
  debit: ['debit'],
  credit: ['credit'],
};

const normalizeDate = (value: string): string | undefined => {
  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);

  let year: number;
  let month: number;
  let day: number;

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (slashMatch) {
    month = Number(slashMatch[1]);
    day = Number(slashMatch[2]);
    year = Number(slashMatch[3]);
    if (year < 100) {
      year += 2000;
    }
  } else {
    return undefined;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }

  return `${year.toString().padStart(4, '0')}-${month
    .toString()
    .padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
};

export const detectQuickBooksColumns = (headers: string[]): QuickBooksMapping => {
  const normalized = new Map(headers.map((header) => [normalize(header), header]));
  const mapping: QuickBooksMapping = {};

  Object.entries(hints).forEach(([key, candidates]) => {
    const match = candidates.find((candidate) => normalized.has(candidate));
    if (match) {
      mapping[key as QuickBooksColumn] = normalized.get(match);
    }
  });

  return mapping;
};

const buildDescription = (
  raw: Record<string, string>,
  mapping: QuickBooksMapping,
): string => {
  const number = mapping.number ? raw[mapping.number]?.trim() : '';
  const parts = [
    mapping.transactionType ? raw[mapping.transactionType] : '',
    mapping.name ? raw[mapping.name] : '',
    mapping.memoDescription ? raw[mapping.memoDescription] : '',
    number ? `#${number}` : '',
  ]
    .map((part) => part?.trim())
    .filter(Boolean);

  return Array.from(new Set(parts)).join(' - ');
};

const hasMeaningfulDescription = (
  raw: Record<string, string>,
  mapping: QuickBooksMapping,
) =>
  Boolean(
    (mapping.name && raw[mapping.name]?.trim()) ||
      (mapping.memoDescription && raw[mapping.memoDescription]?.trim()) ||
      (mapping.number && raw[mapping.number]?.trim()),
  );

const amountFromQuickBooksRow = (
  raw: Record<string, string>,
  mapping: QuickBooksMapping,
): number | undefined => {
  if (mapping.amount) {
    return parseMoney(raw[mapping.amount] ?? '');
  }

  const debit = mapping.debit ? parseMoney(raw[mapping.debit] ?? '') : undefined;
  const credit = mapping.credit ? parseMoney(raw[mapping.credit] ?? '') : undefined;

  if (debit === undefined && credit === undefined) {
    return undefined;
  }

  return (credit ?? 0) - (debit ?? 0);
};

const isSummaryRow = (raw: Record<string, string>) =>
  Object.values(raw).some((value) => /^total\b/i.test(value.trim()));

export const normalizeQuickBooksRows = (
  parsed: ParsedCsv,
  mapping: QuickBooksMapping,
): CsvImportPreview => {
  const rows: NormalizedCsvRow[] = [];
  const issues: CsvValidationIssue[] = [];

  parsed.rows.forEach((raw, index) => {
    const sourceRow = index + 2;
    if (
      Object.values(raw).every((value) => value.trim() === '') ||
      isSummaryRow(raw)
    ) {
      return;
    }

    const date = mapping.date ? normalizeDate(raw[mapping.date] ?? '') : undefined;
    const amount = amountFromQuickBooksRow(raw, mapping);
    const description = buildDescription(raw, mapping);
    const accountName =
      mapping.account && raw[mapping.account]?.trim()
        ? raw[mapping.account].trim()
        : mapping.split
          ? raw[mapping.split]?.trim()
          : undefined;
    const rowIssues: string[] = [];

    if (!date) {
      rowIssues.push('Invalid or missing QuickBooks date');
    }
    if (!description || !hasMeaningfulDescription(raw, mapping)) {
      rowIssues.push('Missing QuickBooks description/name/memo');
    }
    if (amount === undefined || amount === 0) {
      rowIssues.push('Invalid, missing, or zero QuickBooks amount');
    }

    if (rowIssues.length > 0 || !date || amount === undefined) {
      rowIssues.forEach((message) => issues.push({ sourceRow, message }));
      return;
    }

    rows.push({
      sourceRow,
      date,
      description,
      amount: Math.round(amount * 100) / 100,
      externalAccountName: accountName,
      externalType: mapping.transactionType
        ? raw[mapping.transactionType]?.trim()
        : undefined,
      raw,
    });
  });

  return { rows, issues };
};
