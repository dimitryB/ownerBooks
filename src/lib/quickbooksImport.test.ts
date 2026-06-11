import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import {
  detectQuickBooksColumns,
  normalizeQuickBooksRows,
} from './quickbooksImport';

describe('normalizeQuickBooksRows', () => {
  it('normalizes QuickBooks transaction detail exports with Amount', () => {
    const parsed = parseCsv(
      [
        'Date,Transaction Type,Num,Name,Memo/Description,Account,Split,Amount',
        '01/03/2026,Expense,42,Adobe,Creative Cloud,Software & Subscriptions,Bank,-59.99',
        '01/04/2026,Deposit,,Client A,Consulting,Consulting Income,Bank,2500.00',
      ].join('\n'),
    );
    const preview = normalizeQuickBooksRows(
      parsed,
      detectQuickBooksColumns(parsed.headers),
    );

    expect(preview.issues).toEqual([]);
    expect(preview.rows).toMatchObject([
      {
        date: '2026-01-03',
        description: 'Expense - Adobe - Creative Cloud - #42',
        amount: -59.99,
        externalAccountName: 'Software & Subscriptions',
        externalType: 'Expense',
      },
      {
        date: '2026-01-04',
        description: 'Deposit - Client A - Consulting',
        amount: 2500,
        externalAccountName: 'Consulting Income',
        externalType: 'Deposit',
      },
    ]);
  });

  it('normalizes QuickBooks debit and credit exports and skips total rows', () => {
    const parsed = parseCsv(
      [
        'Date,Transaction Type,Name,Memo/Description,Account,Debit,Credit',
        '01/03/2026,Expense,Adobe,Creative Cloud,Software & Subscriptions,59.99,',
        '01/04/2026,Deposit,Client A,Consulting,Consulting Income,,2500.00',
        'Total,,,,,59.99,2500.00',
      ].join('\n'),
    );
    const preview = normalizeQuickBooksRows(
      parsed,
      detectQuickBooksColumns(parsed.headers),
    );

    expect(preview.issues).toEqual([]);
    expect(preview.rows.map((row) => row.amount)).toEqual([-59.99, 2500]);
  });

  it('keeps physical source rows after blank lines and skipped totals', () => {
    const parsed = parseCsv(
      [
        'Date,Transaction Type,Name,Memo/Description,Account,Amount',
        '',
        '01/03/2026,Expense,Adobe,Creative Cloud,Software & Subscriptions,-59.99',
        'Total,,,,,-59.99',
        '01/04/2026,Deposit,Client A,Consulting,Consulting Income,2500.00',
      ].join('\n'),
    );
    const preview = normalizeQuickBooksRows(
      parsed,
      detectQuickBooksColumns(parsed.headers),
    );

    expect(preview.issues).toEqual([]);
    expect(preview.rows.map((row) => row.sourceRow)).toEqual([3, 5]);
  });

  it('reports invalid QuickBooks rows', () => {
    const parsed = parseCsv(
      'Date,Transaction Type,Name,Account,Amount\n01/99/2026,Expense,,Office Expense,0',
    );
    const preview = normalizeQuickBooksRows(
      parsed,
      detectQuickBooksColumns(parsed.headers),
    );

    expect(preview.rows).toHaveLength(0);
    expect(preview.issues).toEqual([
      { sourceRow: 2, message: 'Invalid or missing QuickBooks date' },
      { sourceRow: 2, message: 'Missing QuickBooks description/name/memo' },
      { sourceRow: 2, message: 'Invalid, missing, or zero QuickBooks amount' },
    ]);
  });
});
