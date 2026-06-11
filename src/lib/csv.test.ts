import { describe, expect, it } from 'vitest';
import { detectColumns, normalizeCsvRows, parseCsv, parseMoney } from './csv';

describe('parseCsv', () => {
  it('parses quoted commas and skips empty rows', () => {
    const parsed = parseCsv('Date,Description,Amount\n\n2026-01-01,"ACME, Inc",100\n');

    expect(parsed.headers).toEqual(['Date', 'Description', 'Amount']);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].values.Description).toBe('ACME, Inc');
  });

  it('keeps physical source rows when blank lines are skipped', () => {
    const parsed = parseCsv(
      'Date,Description,Amount\n\n2026-01-01,Consulting,100\n\n2026-01-02,Software,-20',
    );
    const preview = normalizeCsvRows(parsed, detectColumns(parsed.headers));

    expect(preview.rows.map((row) => row.sourceRow)).toEqual([3, 5]);
  });

  it('deduplicates duplicate and blank headers', () => {
    const parsed = parseCsv('Date,Amount,Amount,\n2026-01-01,1,2,extra');

    expect(parsed.headers).toEqual(['Date', 'Amount', 'Amount (2)', 'Column 4']);
    expect(parsed.rows[0].values).toMatchObject({
      Amount: '1',
      'Amount (2)': '2',
      'Column 4': 'extra',
    });
  });
});

describe('normalizeCsvRows', () => {
  it('normalizes signed amount CSV rows', () => {
    const parsed = parseCsv(
      'Date,Description,Amount\n2026-01-01,Consulting,1200.50\n2026-01-02,Software,-20.25',
    );
    const preview = normalizeCsvRows(parsed, detectColumns(parsed.headers));

    expect(preview.issues).toEqual([]);
    expect(preview.rows.map((row) => row.amount)).toEqual([1200.5, -20.25]);
  });

  it('normalizes separate debit and credit CSV rows', () => {
    const parsed = parseCsv(
      'Posted Date,Payee,Debit,Credit\n01/01/2026,Software,20.25,\n01/02/2026,Client,,1200.50',
    );
    const preview = normalizeCsvRows(parsed, detectColumns(parsed.headers));

    expect(preview.issues).toEqual([]);
    expect(preview.rows.map((row) => row.amount)).toEqual([-20.25, 1200.5]);
  });

  it('normalizes checking CSV rows with posting dates', () => {
    const parsed = parseCsv(
      'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\nDEBIT,05/01/2026,"STANDARD ACH PMNTS INITIAL FEE",-2.50,FEE_TRANSACTION,3409.37,,\nCREDIT,04/16/2026,"ORIG CO NAME:GUIDANT GLOBAL I",7898.80,ACH_CREDIT,9036.87,,',
    );
    const preview = normalizeCsvRows(parsed, detectColumns(parsed.headers));

    expect(preview.issues).toEqual([]);
    expect(preview.rows.map((row) => row.date)).toEqual(['2026-05-01', '2026-04-16']);
    expect(preview.rows.map((row) => row.description)).toEqual([
      'STANDARD ACH PMNTS INITIAL FEE',
      'ORIG CO NAME:GUIDANT GLOBAL I',
    ]);
    expect(preview.rows.map((row) => row.amount)).toEqual([-2.5, 7898.8]);
  });

  it('reports invalid dates and blank descriptions', () => {
    const parsed = parseCsv(
      'Date,Description,Amount\n2026-99-01,Consulting,100\n2026-01-02,,25',
    );
    const preview = normalizeCsvRows(parsed, detectColumns(parsed.headers));

    expect(preview.rows).toHaveLength(0);
    expect(preview.issues).toEqual([
      { sourceRow: 2, message: 'Invalid or missing date' },
      { sourceRow: 3, message: 'Missing description' },
    ]);
  });
});

describe('parseMoney', () => {
  it('parses currency, commas, and accounting negatives', () => {
    expect(parseMoney('$1,234.56')).toBe(1234.56);
    expect(parseMoney('($25.10)')).toBe(-25.1);
    expect(parseMoney('not money')).toBeUndefined();
  });

  it('rejects decimal commas instead of stripping them', () => {
    expect(parseMoney('1,5')).toBeUndefined();
    expect(parseMoney('12,34')).toBeUndefined();
    expect(parseMoney('1.234,56')).toBeUndefined();
    expect(parseMoney('1,234')).toBe(1234);
  });
});
