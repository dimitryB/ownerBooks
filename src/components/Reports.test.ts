import { describe, expect, it } from 'vitest';
import { reportRowsToCsv } from './Reports';

describe('reportRowsToCsv', () => {
  it('neutralizes spreadsheet formulas in text cells', () => {
    const csv = reportRowsToCsv('=Report', [
      { label: '=HYPERLINK("https://example.com")', amount: 10 },
      { label: '+SUM(A1:A2)', amount: -5 },
      { label: '-Injected', amount: 3 },
      { label: '@Injected', amount: 2 },
    ]);

    expect(csv.split('\n')).toEqual([
      '"\'=Report"',
      'Line,Amount',
      '"\'=HYPERLINK(""https://example.com"")",10.00',
      '"\'+SUM(A1:A2)",-5.00',
      '"\'-Injected",3.00',
      '"\'@Injected",2.00',
    ]);
  });
});
