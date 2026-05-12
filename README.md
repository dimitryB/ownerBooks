# Owner Books

Owner Books is a browser-local bookkeeping app for self-employed people and solo business owners who need year-end summaries. It imports bank and QuickBooks CSVs, stores data in IndexedDB, supports manual and assisted categorization, matches transfers, and exports P&L and balance sheet CSVs for accountant handoff.

This project is an early release. It is not tax preparation, tax filing, payroll, W-2, Form 1120-S, or K-1 software, and it does not replace accountant review.

## Features

- Import generic bank CSVs through a preview and column-mapping flow.
- Import QuickBooks Online Transaction Detail or General Ledger CSV exports.
- Track checking, savings, and credit card source-account activity.
- Categorize transactions against a fixed chart of accounts plus custom accounts.
- Learn categorization rules from manual choices.
- Optionally request categorization suggestions from a user-configured Ollama server.
- Match both sides of transfers so they stay out of P&L totals.
- Enter opening balances for balance sheet reporting.
- Export P&L, balance sheet, and full browser-local backup files.

## Local-First Data Model

All working data is stored in this browser using IndexedDB. There is no hosted backend, login, sync, telemetry, or cloud storage.

Export reports and full backups before clearing browser data, resetting the site, switching browsers, or moving to another device. Full backup JSON files can contain complete ledger data and should be handled like bank exports.

Optional Ollama categorization is disabled by default. When enabled, uncategorized transaction details and the chart of accounts are sent from the browser to the configured Ollama URL.

See [docs/PRIVACY.md](docs/PRIVACY.md) for the project privacy notes.

## Requirements

- Node.js 22.12 or newer
- npm

## Setup

```bash
npm install
npm run dev
```

Useful checks:

```bash
npm test
npm run build
npm run preview
```

## CSV Expectations

The generic bank importer expects:

- A date column, such as `Date`, `Posted Date`, or `Transaction Date`.
- A description column, such as `Description`, `Memo`, `Name`, or `Payee`.
- Either a signed amount column where deposits are positive and withdrawals are negative, or separate debit and credit columns where debits become negative and credits become positive.

Rows with invalid dates, blank descriptions, zero amounts, or missing amount fields are shown as validation issues before import.

Synthetic examples are available in [examples](examples).

## QuickBooks Online Exports

Use the `QuickBooks export` import mode for CSV files exported from QuickBooks Online reports such as Transaction Detail by Account or General Ledger. The importer detects common QBO columns including `Date`, `Transaction Type`, `Num`, `Name`, `Memo/Description`, `Account`, `Split`, `Amount`, `Debit`, and `Credit`.

QuickBooks rows import with the QBO transaction type and account name preserved. During import, you can optionally map each QuickBooks account name to this app's fixed chart of accounts. Unmapped rows import as uncategorized and can be assigned later in Transactions. Summary rows beginning with `Total` are skipped.

## Source Accounts and Transfers

Each import requires a source account: `Checking`, `Savings`, or `Credit Card Payable`. Checking and savings are asset accounts on the balance sheet. Credit card activity is reported as a liability. For credit card CSVs, charges should import as negative amounts and payments should import as positive amounts.

Transfers between accounts should be categorized as `Transfer Between Accounts` in the Transactions view. After both sides are imported, use the transfer match dropdown to pair the outgoing row with the incoming row. Matched transfers stay off the P&L and move balances between source accounts. Unmatched transfers show a report warning because only one side has been identified.

Common examples:

- Checking to savings: checking row `-500`, savings row `500`, both categorized and matched as a transfer.
- Checking payment to credit card: checking row `-100`, credit card row `100`, both categorized and matched as a transfer.
- Credit card purchase: credit card row `-75`, categorized to the related expense account, not matched as a transfer.

## Accounting Assumptions

Money received is positive and money spent is negative. P&L includes income and expense accounts for the selected fiscal year. The balance sheet includes opening balances, checking and savings activity, credit card liability activity, other liabilities and equity activity, shareholder contributions, shareholder distributions, and current-year net income.

Opening balances matter. Enter beginning-of-year balances for checking, savings, credit cards, other liabilities, and equity in Settings so the balance sheet can reconcile.

## Year-End Workflow

1. Import bank and credit card CSVs for the year, selecting the correct source account each time.
2. Optionally import QuickBooks Online Transaction Detail or General Ledger CSV exports and map QBO account names.
3. Review validation messages and import only valid rows.
4. Categorize every transaction in the Transactions view.
5. Match both sides of transfers between checking, savings, and credit card accounts.
6. Enter opening balance sheet balances in Settings.
7. Verify reports show zero uncategorized transactions and no unmatched transfers.
8. Review the balance sheet balance check.
9. Export P&L and balance sheet CSVs for accountant handoff.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening issues or pull requests. Use fake data only in examples, screenshots, fixtures, issues, and tests.

## Security

See [SECURITY.md](SECURITY.md) for vulnerability reporting guidance and sensitive-data handling notes.

## License

Owner Books is released under the [MIT License](LICENSE).
