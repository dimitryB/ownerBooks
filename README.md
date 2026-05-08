# Local S-Corp Books

A local browser-based bookkeeping MVP for small S-corp year-end summaries. The app imports bank CSV transactions, stores data in browser IndexedDB, supports manual categorization to a fixed chart of accounts, and exports P&L and balance sheet CSVs for accountant handoff.

## Setup

```bash
npm install
npm run dev
```

Useful commands:

```bash
npm test
npm run build
npm run preview
```

## Local Data Warning

All data is stored locally in the browser on this machine using IndexedDB. There is no backend, login, sync, or cloud backup. Export reports and keep copies of source CSVs before clearing browser data, resetting the site, changing browsers, or switching computers.

## CSV Expectations

The importer supports a preview and column-mapping step instead of assuming one bank format. Bank CSVs should include:

- A date column, such as `Date`, `Posted Date`, or `Transaction Date`.
- A description column, such as `Description`, `Memo`, `Name`, or `Payee`.
- Either a signed amount column where deposits are positive and withdrawals are negative, or separate debit and credit columns where debits become negative and credits become positive.

Rows with invalid dates, blank descriptions, zero amounts, or missing amount fields are shown as validation issues before import.

## QuickBooks Online Exports

Use the `QuickBooks export` option in Import for CSV files exported from QuickBooks Online reports such as Transaction Detail by Account or General Ledger. The importer detects common QBO columns including `Date`, `Transaction Type`, `Num`, `Name`, `Memo/Description`, `Account`, `Split`, `Amount`, `Debit`, and `Credit`.

QuickBooks rows import with the QBO transaction type and account name preserved. During import you can optionally map each QuickBooks account name to this app's fixed chart of accounts. Unmapped rows import as uncategorized and can be assigned later in Transactions. Summary rows beginning with `Total` are skipped.

## Accounting Assumptions

This MVP uses a fixed S-corp-friendly chart of accounts and derives reports from categorized bank transactions. Money received is positive and money spent is negative. P&L includes income and expense accounts for the selected calendar year. The balance sheet includes opening balances, categorized cash activity through year-end, liabilities and equity activity, shareholder contributions, shareholder distributions, and current-year net income.

Opening balances are important. Enter beginning-of-year balances for bank/cash, liabilities, and equity in Settings so the balance sheet can reconcile.

## Year-End Workflow

1. Import bank CSVs for the tax year.
2. Optionally import QuickBooks Online Transaction Detail or General Ledger CSV exports and map QBO account names.
3. Review validation messages and import only valid rows.
4. Categorize every transaction in the Transactions view.
5. Enter opening balance sheet balances in Settings.
6. Verify the reports show zero uncategorized transactions.
7. Check that the balance sheet balance check is acceptable.
8. Export P&L and balance sheet CSVs for your accountant.

## MVP Limits

This app supports bookkeeping summaries only. It does not prepare or file taxes, does not replace accountant review, does not run payroll or create W-2s, and does not generate Form 1120-S or shareholder K-1s.
