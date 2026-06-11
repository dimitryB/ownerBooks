import type {
  CsvImportPreview,
  CsvValidationIssue,
  NormalizedCsvRow,
  ParsedCsv,
} from '../domain/types';
import { amountFromMappedColumns, normalizeDate } from './csv';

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

const isSummaryRow = (raw: Record<string, string>) =>
  Object.values(raw).some((value) => /^total\b/i.test(value.trim()));

export const normalizeQuickBooksRows = (
  parsed: ParsedCsv,
  mapping: QuickBooksMapping,
): CsvImportPreview => {
  const rows: NormalizedCsvRow[] = [];
  const issues: CsvValidationIssue[] = [];

  parsed.rows.forEach((parsedRow) => {
    const sourceRow = parsedRow.sourceRow;
    const raw = parsedRow.values;
    if (isSummaryRow(raw)) {
      return;
    }

    const date = mapping.date ? normalizeDate(raw[mapping.date] ?? '') : undefined;
    const amount = amountFromMappedColumns(raw, mapping);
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
