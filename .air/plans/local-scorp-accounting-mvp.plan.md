## 1. Goal
Build a local browser-based S-corp bookkeeping MVP that imports bank CSV transactions, lets the user categorize them, and generates tax-year P&L and balance sheet reports suitable for accountant handoff.

## 2. Approach
Use a Vite + React + TypeScript single-page app with IndexedDB for local persistence so the app runs entirely on the user’s machine and avoids backend/auth complexity. Keep accounting logic explicit and small: imported transactions map to a fixed chart of accounts, reports are derived from categorized transaction rows, and CSV import uses a preview/mapping step instead of assuming one bank format. This is preferable to a full double-entry ledger for the MVP because the requested scope is minimal year-end tax prep, but the account model will still distinguish income, expense, asset, liability, and equity categories so a balance sheet can be produced consistently.

## 3. File Changes
- **Create** `package.json` — define Vite/React/TypeScript scripts and runtime/dev dependencies.
- **Create** `index.html` — Vite application entry point.
- **Create** `tsconfig.json` — TypeScript compiler configuration for strict app code.
- **Create** `vite.config.ts` — Vite React plugin configuration.
- **Create** `src/main.tsx` — mount the React application.
- **Create** `src/App.tsx` — top-level layout, navigation between import, transactions, reports, and settings views.
- **Create** `src/styles.css` — minimal responsive layout and form/table styling.
- **Create** `src/domain/accounts.ts` — fixed S-corp-friendly chart of accounts with account type, normal balance, and report grouping.
- **Create** `src/domain/types.ts` — shared types for transactions, accounts, imports, report rows, and fiscal year filters.
- **Create** `src/domain/reporting.ts` — pure functions for P&L and balance sheet totals based on categorized transactions.
- **Create** `src/lib/csv.ts` — CSV parsing, column detection, date/amount normalization, and import validation helpers.
- **Create** `src/lib/storage.ts` — IndexedDB wrapper for transactions, import batches, and app settings.
- **Create** `src/components/CsvImport.tsx` — CSV upload, column mapping, preview, validation, and save flow.
- **Create** `src/components/TransactionsTable.tsx` — searchable/categorized transaction list with editable account assignment.
- **Create** `src/components/Reports.tsx` — year selector plus P&L and balance sheet report rendering.
- **Create** `src/components/Settings.tsx` — company/tax-year settings and opening balance inputs.
- **Create** `src/domain/reporting.test.ts` — unit tests for P&L and balance sheet calculations.
- **Create** `src/lib/csv.test.ts` — unit tests for CSV parsing and normalization edge cases.
- **Create** `README.md` — setup instructions, local-data warning, CSV format guidance, and accountant-handoff workflow.

## 4. Implementation Steps

### Task 1: Scaffold the local web app
1. Create `package.json` with scripts: `dev`, `build`, `preview`, `test`, and dependencies for React, Vite, TypeScript, and Vitest.
2. Create `index.html`, `vite.config.ts`, `tsconfig.json`, `src/main.tsx`, `src/App.tsx`, and `src/styles.css` to render a basic app shell with tabs for Import, Transactions, Reports, and Settings.
3. Keep the app functional with in-memory placeholder state first so the scaffold can run before persistence and accounting logic are added.

### Task 2: Define accounting data model
1. Create `src/domain/types.ts` with `AccountType`, `Account`, `Transaction`, `ImportBatch`, `CompanySettings`, `ProfitAndLossReport`, and `BalanceSheetReport` types.
2. Create `src/domain/accounts.ts` with MVP accounts: bank/cash asset, income, common expense accounts, payroll tax expense placeholder, shareholder contribution equity, shareholder distribution equity, taxes payable liability, and retained earnings equity.
3. Include account metadata in `src/domain/accounts.ts` to determine whether an account appears on P&L or balance sheet and whether debit/credit sign handling is needed.

### Task 3: Add CSV import flow
1. Create `src/lib/csv.ts` to parse CSV text into rows, detect common columns such as date, description, amount, debit, credit, and balance, and normalize rows into unsigned/signed transaction amounts.
2. Create `src/components/CsvImport.tsx` with file upload, detected column mapping controls, preview table, validation messages, and an import button.
3. Store each imported row with source filename, import batch ID, raw row data, normalized date, description, amount, and uncategorized account state.
4. Treat money received as positive transaction amount and money spent as negative transaction amount so report logic can remain deterministic.

### Task 4: Add local persistence
1. Create `src/lib/storage.ts` using IndexedDB with object stores for `transactions`, `importBatches`, and `settings`.
2. Wire `src/App.tsx` to load transactions/settings at startup and pass save/update handlers to child components.
3. Ensure imports are idempotent within a batch by assigning stable row IDs from filename, row number, date, description, and amount.
4. Add an in-app warning in `src/App.tsx` or `src/Settings.tsx` that data is stored locally in the browser and should be exported/backed up before clearing browser data.

### Task 5: Add categorization UI
1. Create `src/components/TransactionsTable.tsx` to show imported transactions with date, description, amount, assigned account, source file, and import batch.
2. Add account dropdowns sourced from `src/domain/accounts.ts`, with uncategorized rows highlighted.
3. Add filters for tax year, category status, and free-text description search so year-end review is manageable.
4. Persist category edits immediately through `src/lib/storage.ts` and reflect updated report totals without a page reload.

### Task 6: Add reports
1. Create `src/domain/reporting.ts` with pure functions `buildProfitAndLossReport(transactions, accounts, year)` and `buildBalanceSheetReport(transactions, accounts, settings, year)`.
2. P&L rules in `src/domain/reporting.ts`: include only income and expense accounts in the selected year; show revenue, expenses, net income, and uncategorized total.
3. Balance sheet rules in `src/domain/reporting.ts`: include asset, liability, and equity accounts through year end; include opening balances from settings; include current-year net income in equity.
4. Create `src/components/Reports.tsx` to render P&L and balance sheet tables, year selector, uncategorized warning, and simple CSV export buttons for each report.

### Task 7: Add settings and documentation
1. Create `src/components/Settings.tsx` for company name, tax year start month defaulting to January, and opening balances for balance sheet accounts.
2. Create `README.md` with setup commands, supported CSV expectations, MVP accounting assumptions, local storage caveats, and a year-end workflow: import bank CSVs, categorize all rows, verify uncategorized total is zero, export P&L and balance sheet.
3. Explicitly document that the app does not prepare or file taxes, does not replace payroll/W-2 processing, and does not generate Form 1120-S in the MVP.

### Task 8: Add tests
1. Create `src/domain/reporting.test.ts` covering income/expense totals, uncategorized transactions, current-year net income, shareholder distributions, shareholder contributions, and opening balances.
2. Create `src/lib/csv.test.ts` covering signed amount CSVs, separate debit/credit CSVs, invalid dates, blank descriptions, and skipped empty rows.
3. Configure Vitest in `package.json` and `vite.config.ts` so `npm test` runs pure unit tests without a browser.

## 5. Acceptance Criteria
- The app starts with `npm run dev` and displays Import, Transactions, Reports, and Settings views.
- A user can import a CSV containing date, description, and amount columns and see all valid rows in the Transactions view.
- A user can import a CSV containing date, description, debit, and credit columns and see normalized signed amounts in the Transactions view.
- Invalid CSV rows show validation messages before import and are not silently saved.
- Imported transactions persist after browser refresh via IndexedDB.
- A user can assign any imported transaction to one of the fixed accounts from `src/domain/accounts.ts`.
- Category changes persist after browser refresh and update report totals without re-importing data.
- The P&L report for a selected calendar year shows revenue, expenses, net income, and uncategorized total.
- The balance sheet report for a selected calendar year shows assets, liabilities, equity, opening balances, shareholder contributions, shareholder distributions, retained earnings/current-year income, and total balance check.
- Reports include a visible warning when selected-year transactions remain uncategorized.
- Report CSV exports download files containing the same totals currently displayed in the UI.
- `npm test` passes all reporting and CSV unit tests.
- `npm run build` completes without TypeScript errors.
- `README.md` explains that this MVP supports bookkeeping summaries only and does not prepare/file tax returns or payroll forms.

## 6. Verification Steps
- Run `npm install` once to install dependencies.
- Run `npm run dev` and manually verify the app shell loads in the browser.
- Import a sample signed-amount CSV with rows for consulting income, software expense, shareholder distribution, and shareholder contribution; verify rows appear in Transactions.
- Import a sample debit/credit CSV with equivalent rows; verify debit rows become negative and credit rows become positive.
- Categorize all sample rows and verify the P&L reports income, expense, and net income for the selected year.
- Enter opening bank/equity balances in Settings and verify the balance sheet includes opening balances plus year-to-date categorized activity.
- Leave one imported transaction uncategorized and verify both reports display an uncategorized warning and uncategorized total.
- Refresh the browser and verify imported rows, categories, and settings remain available.
- Run `npm test` to verify `src/domain/reporting.test.ts` and `src/lib/csv.test.ts`.
- Run `npm run build` to verify production compilation.

## 7. Risks & Mitigations
- **CSV formats vary by bank:** Add a column-mapping preview in `src/components/CsvImport.tsx` instead of hardcoding one CSV layout; cover signed amount and debit/credit variants in `src/lib/csv.test.ts`.
- **Balance sheet accuracy can be misleading without opening balances:** Require opening balances in `src/components/Settings.tsx` and show a balance check in `src/components/Reports.tsx` so users can see when assets do not equal liabilities plus equity.
- **S-corp tax needs may expand into payroll or Form 1120-S mapping:** Keep payroll/W-2 and 1120-S outputs out of this MVP, but model accounts in `src/domain/accounts.ts` so those reports can be added later without changing imported transaction data.
- **Browser-local data can be lost:** Document the risk in `README.md`, show an in-app local-storage warning, and include CSV report exports in `src/components/Reports.tsx` for accountant handoff.