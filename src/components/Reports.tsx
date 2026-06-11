import { useEffect, useMemo, useState } from 'react';
import {
  buildBalanceSheetReport,
  buildProfitAndLossReport,
  fiscalYearOf,
} from '../domain/reporting';
import type {
  Account,
  BalanceSheetReport,
  CompanySettings,
  ProfitAndLossReport,
  ReportRow,
  Transaction,
} from '../domain/types';
import { downloadText } from '../lib/download';

interface ReportsProps {
  accounts: Account[];
  transactions: Transaction[];
  settings: CompanySettings;
}

const currentYear = new Date().getFullYear();
const todayIso = () => new Date().toISOString().slice(0, 10);

const monthShort = (month: number) =>
  new Date(Date.UTC(2000, month - 1, 1)).toLocaleString(undefined, { month: 'short' });

const fiscalYearLabel = (year: number, startMonth: number) => {
  if (startMonth === 1) {
    return `${year}`;
  }
  const endMonth = startMonth - 1;
  return `FY${year} (${monthShort(startMonth)} ${year} – ${monthShort(endMonth)} ${year + 1})`;
};

const formatMoney = (amount: number) =>
  amount.toLocaleString(undefined, {
    style: 'currency',
    currency: 'USD',
  });

const neutralizeSpreadsheetFormula = (value: string) =>
  /^[=+\-@]/.test(value) ? `'${value}` : value;

export const reportRowsToCsv = (
  title: string,
  rows: { label: string; amount: number }[],
) => {
  const escape = (value: string) =>
    `"${neutralizeSpreadsheetFormula(value).replace(/"/g, '""')}"`;
  return [
    escape(title),
    'Line,Amount',
    ...rows.map((row) => `${escape(row.label)},${row.amount.toFixed(2)}`),
  ].join('\n');
};

const downloadCsv = (filename: string, csv: string) => {
  downloadText(filename, csv, 'text/csv');
};

function ReportTable({
  title,
  rows,
  totalLabel,
  total,
}: {
  title: string;
  rows: ReportRow[];
  totalLabel: string;
  total: number;
}) {
  return (
    <div>
      <h3>{title}</h3>
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.accountId}>
              <td>{row.accountName}</td>
              <td className="amount">{formatMoney(row.amount)}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td>No activity</td>
              <td className="amount">{formatMoney(0)}</td>
            </tr>
          )}
          <tr className="total">
            <td>{totalLabel}</td>
            <td className="amount">{formatMoney(total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const profitAndLossCsv = (report: ProfitAndLossReport) =>
  reportRowsToCsv(`Profit and Loss ${report.year}`, [
    ...report.revenue.map((row) => ({ label: `Revenue - ${row.accountName}`, amount: row.amount })),
    { label: 'Total Revenue', amount: report.totalRevenue },
    ...report.expenses.map((row) => ({ label: `Expense - ${row.accountName}`, amount: row.amount })),
    { label: 'Total Expenses', amount: report.totalExpenses },
    { label: 'Net Income', amount: report.netIncome },
    { label: 'Uncategorized Total', amount: report.uncategorizedTotal },
  ]);

const balanceSheetCsv = (report: BalanceSheetReport) =>
  reportRowsToCsv(`Balance Sheet ${report.year}`, [
    ...report.assets.map((row) => ({ label: `Asset - ${row.accountName}`, amount: row.amount })),
    { label: 'Total Assets', amount: report.totalAssets },
    ...report.liabilities.map((row) => ({
      label: `Liability - ${row.accountName}`,
      amount: row.amount,
    })),
    { label: 'Total Liabilities', amount: report.totalLiabilities },
    ...report.equity.map((row) => ({ label: `Equity - ${row.accountName}`, amount: row.amount })),
    { label: 'Total Equity', amount: report.totalEquity },
    { label: 'Balance Check', amount: report.balanceCheck },
    { label: 'Uncategorized Total', amount: report.uncategorizedTotal },
    { label: 'Unmatched Transfer Total', amount: report.unmatchedTransferTotal },
  ]);

export default function Reports({ accounts, transactions, settings }: ReportsProps) {
  const years = useMemo(
    () =>
      Array.from(
        new Set([
          fiscalYearOf(todayIso(), settings.taxYearStartMonth),
          ...transactions.map((transaction) =>
            fiscalYearOf(transaction.date, settings.taxYearStartMonth),
          ),
        ]),
      ).sort((a, b) => b - a),
    [transactions, settings.taxYearStartMonth],
  );
  const [year, setYear] = useState(years[0] ?? currentYear);
  useEffect(() => {
    if (!years.includes(year)) {
      setYear(years[0] ?? currentYear);
    }
  }, [year, years]);
  const profitAndLoss = buildProfitAndLossReport(transactions, accounts, settings, year);
  const balanceSheet = buildBalanceSheetReport(transactions, accounts, settings, year);
  const hasUncategorized =
    profitAndLoss.uncategorizedCount > 0 || balanceSheet.uncategorizedCount > 0;
  const hasUnmatchedTransfers = balanceSheet.unmatchedTransferCount > 0;

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <h2>Reports</h2>
          <p>Accountant handoff summaries.</p>
        </div>
        <label className="field small">
          Tax year
          <select
            value={year}
            onChange={(event) => setYear(Number(event.target.value))}
          >
            {years.map((availableYear) => (
              <option value={availableYear} key={availableYear}>
                {fiscalYearLabel(availableYear, settings.taxYearStartMonth)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {hasUncategorized && (
        <p className="warning">
          {profitAndLoss.uncategorizedCount} selected-year and{' '}
          {balanceSheet.uncategorizedCount - profitAndLoss.uncategorizedCount}{' '}
          prior-year transaction(s) are uncategorized. Categorize all rows
          before accountant handoff.
        </p>
      )}
      {hasUnmatchedTransfers && (
        <p className="warning">
          {balanceSheet.unmatchedTransferCount} transfer transaction(s) are not
          matched to the other side. Match transfers before relying on the
          balance sheet.
        </p>
      )}

      <div className="report-grid">
        <div className="report-card">
          <div className="section-heading">
            <h3>Profit & Loss</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsv(`profit-and-loss-${year}.csv`, profitAndLossCsv(profitAndLoss))
              }
            >
              Export CSV
            </button>
          </div>
          <ReportTable
            title="Revenue"
            rows={profitAndLoss.revenue}
            totalLabel="Total Revenue"
            total={profitAndLoss.totalRevenue}
          />
          <ReportTable
            title="Expenses"
            rows={profitAndLoss.expenses}
            totalLabel="Total Expenses"
            total={profitAndLoss.totalExpenses}
          />
          <table>
            <tbody>
              <tr className="total">
                <td>Net Income</td>
                <td className="amount">{formatMoney(profitAndLoss.netIncome)}</td>
              </tr>
              <tr>
                <td>Uncategorized Total</td>
                <td className="amount">
                  {formatMoney(profitAndLoss.uncategorizedTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="report-card">
          <div className="section-heading">
            <h3>Balance Sheet</h3>
            <button
              type="button"
              onClick={() =>
                downloadCsv(`balance-sheet-${year}.csv`, balanceSheetCsv(balanceSheet))
              }
            >
              Export CSV
            </button>
          </div>
          <ReportTable
            title="Assets"
            rows={balanceSheet.assets}
            totalLabel="Total Assets"
            total={balanceSheet.totalAssets}
          />
          <ReportTable
            title="Liabilities"
            rows={balanceSheet.liabilities}
            totalLabel="Total Liabilities"
            total={balanceSheet.totalLiabilities}
          />
          <ReportTable
            title="Equity"
            rows={balanceSheet.equity}
            totalLabel="Total Equity"
            total={balanceSheet.totalEquity}
          />
          <table>
            <tbody>
              <tr className="total">
                <td>Balance Check</td>
                <td className="amount">{formatMoney(balanceSheet.balanceCheck)}</td>
              </tr>
              <tr>
                <td>Unmatched Transfer Total</td>
                <td className="amount">
                  {formatMoney(balanceSheet.unmatchedTransferTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
