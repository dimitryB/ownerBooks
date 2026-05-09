import type {
  ColumnMapping,
  CsvImportPreview,
  CsvValidationIssue,
  NormalizedCsvRow,
  ParsedCsv,
} from '../domain/types';

const normalizeHeader = (header: string) => header.trim().toLowerCase();

const columnHints: Record<keyof ColumnMapping, string[]> = {
  date: ['date', 'posted date', 'posting date', 'transaction date', 'post date'],
  description: ['description', 'memo', 'name', 'payee', 'details', 'transaction'],
  amount: ['amount', 'transaction amount', 'net amount'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'spent', 'payment'],
  credit: ['credit', 'deposit', 'deposits', 'received'],
  balance: ['balance', 'running balance'],
};

export const parseCsv = (text: string): ParsedCsv => {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"' && inQuotes && next === '"') {
      field += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      row.push(field);
      field = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') {
        index += 1;
      }
      row.push(field);
      if (row.some((value) => value.trim() !== '')) {
        rows.push(row);
      }
      field = '';
      row = [];
    } else {
      field += char;
    }
  }

  row.push(field);
  if (row.some((value) => value.trim() !== '')) {
    rows.push(row);
  }

  const headers = rows[0]?.map((header) => header.trim()) ?? [];
  const dataRows = rows.slice(1).map((values) =>
    headers.reduce<Record<string, string>>((record, header, index) => {
      record[header] = values[index]?.trim() ?? '';
      return record;
    }, {}),
  );

  return { headers, rows: dataRows };
};

export const detectColumns = (headers: string[]): ColumnMapping => {
  const normalized = new Map(headers.map((header) => [normalizeHeader(header), header]));
  const mapping: ColumnMapping = {};

  Object.entries(columnHints).forEach(([key, hints]) => {
    const match = hints.find((hint) => normalized.has(hint));
    if (match) {
      mapping[key as keyof ColumnMapping] = normalized.get(match);
    }
  });

  if (!mapping.description) {
    mapping.description = headers.find((header) =>
      normalizeHeader(header).includes('desc'),
    );
  }

  return mapping;
};

export const parseMoney = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  const negative = trimmed.startsWith('(') && trimmed.endsWith(')');
  const cleaned = trimmed.replace(/[$,\s()]/g, '');
  const parsed = Number(cleaned);

  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  return negative ? -parsed : parsed;
};

const normalizeDate = (value: string): string | undefined => {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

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

const amountFromRow = (
  row: Record<string, string>,
  mapping: ColumnMapping,
): number | undefined => {
  if (mapping.amount) {
    return parseMoney(row[mapping.amount] ?? '');
  }

  const debit = mapping.debit ? parseMoney(row[mapping.debit] ?? '') : undefined;
  const credit = mapping.credit ? parseMoney(row[mapping.credit] ?? '') : undefined;

  if (debit === undefined && credit === undefined) {
    return undefined;
  }

  return (credit ?? 0) - (debit ?? 0);
};

export const normalizeCsvRows = (
  parsed: ParsedCsv,
  mapping: ColumnMapping,
): CsvImportPreview => {
  const issues: CsvValidationIssue[] = [];
  const rows: NormalizedCsvRow[] = [];

  parsed.rows.forEach((raw, index) => {
    const sourceRow = index + 2;
    if (Object.values(raw).every((value) => value.trim() === '')) {
      return;
    }

    const date = mapping.date ? normalizeDate(raw[mapping.date] ?? '') : undefined;
    const description = mapping.description
      ? (raw[mapping.description] ?? '').trim()
      : '';
    const amount = amountFromRow(raw, mapping);
    const rowIssues: string[] = [];

    if (!date) {
      rowIssues.push('Invalid or missing date');
    }

    if (!description) {
      rowIssues.push('Missing description');
    }

    if (amount === undefined || amount === 0) {
      rowIssues.push('Invalid, missing, or zero amount');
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
      raw,
    });
  });

  return { rows, issues };
};

// 53-bit non-cryptographic hash (cyrb53). Collisions become astronomically
// unlikely for the volume of transactions a small business produces — the prior
// 32-bit hash collided in practice on recurring monthly entries.
const cyrb53 = (input: string): string => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let index = 0; index < input.length; index += 1) {
    const char = input.charCodeAt(index);
    h1 = Math.imul(h1 ^ char, 2654435761);
    h2 = Math.imul(h2 ^ char, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const high = (2097151 & h2).toString(16).padStart(6, '0');
  const low = (h1 >>> 0).toString(16).padStart(8, '0');
  return high + low;
};

export const stableTransactionId = (
  filename: string,
  row: NormalizedCsvRow,
): string => {
  const text = `${filename}|${row.sourceRow}|${row.date}|${row.description}|${row.amount}`;
  return `txn-${cyrb53(text)}`;
};
