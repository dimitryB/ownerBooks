# Known Issues and Improvement Backlog

Findings from a code review on 2026-06-10 that have not been fixed yet.
Already addressed in that review: number inputs saving `0` when cleared,
silent failures on ledger writes and CSV import, missing Ollama request
timeout / partial-batch handling, and the quadratic transfer-counterpart
lookup in the transactions table.

## Correctness

### Blank CSV lines shift `sourceRow`
`parseCsv` (`src/lib/csv.ts`) drops blank rows, but `normalizeCsvRows`
computes `sourceRow` as `index + 2` over the filtered array. A blank line
mid-file makes every later row's reported number wrong, and because
`sourceRow` is part of `stableTransactionId`, a re-downloaded statement that
gains or loses a blank line produces different IDs and duplicate imports.
Fix: track the physical line number during parsing. The empty-row re-check in
`normalizeCsvRows` becomes dead code once that is done.

### European decimal commas misparse silently
`parseMoney("1,5")` strips the comma and returns `15` — a silent 10x error
rather than a validation failure. `"1.234,56"` is rejected, but a plain
decimal comma corrupts the amount. Consider rejecting commas not followed by
exactly three digits, or adding a locale option.

### Learned rules can target the Transfer account and silently never match
The rule editor in `src/components/Settings.tsx` offers
`categorizationAccounts`, which includes `transfer-between-accounts`, but
`categoryAccountIds` in `src/domain/categorization.ts` excludes it, so such a
rule matches nothing with no feedback. Filter the transfer account out of the
rule-editor dropdown.

### Transactions "Tax year" filter is calendar year
`src/components/TransactionsTable.tsx` filters on `date.slice(0, 4)` but the
label says "Tax year". With `taxYearStartMonth !== 1` this disagrees with
Reports, which uses `fiscalYearOf`. Use `fiscalYearOf` or relabel to "Year".

## Robustness

### Report CSV download revokes the blob URL synchronously
`downloadCsv` in `src/components/Reports.tsx` calls `URL.revokeObjectURL`
immediately after `click()`, which can abort the download in some browsers.
`downloadJson` in `src/App.tsx` already does it safely (append link, revoke
via `setTimeout`). Extract one shared download helper and use it in both.

### No React error boundary
A render-time exception blanks the whole app. A top-level error boundary with
a "reload" hint would be a better failure mode for a data-entry app.

## Performance

### Import preview recomputes on every render
In `src/components/CsvImport.tsx`, `previewTransactions`,
`previewTransactionByRow`, and the per-row rule-suggestion pass
(O(rows x rules)) run on every render, including keystrokes in unrelated
fields. Wrap them in `useMemo`.

### Settings write to IndexedDB on every keystroke
Company name, rule patterns, and account name edits each trigger a full
`saveSettings` per keypress. Debounce (~300 ms) or save on blur. Saving rule
patterns per keystroke also means a transient half-typed pattern is briefly
live and could match broadly if suggestions run at that moment.

### No pagination or virtualization in the transactions table
"All years" renders every transaction (each with a `<select>`). Counterpart
lookup is now memoized, but rendering thousands of rows is still slow. Simple
pagination (~200 rows/page) would help.

## Code quality

### `normalizeDate` duplicated
Identical implementations in `src/lib/csv.ts` and
`src/lib/quickbooksImport.ts`; `amountFromRow` / `amountFromQuickBooksRow`
are near-identical too. Export shared helpers from `csv.ts`.

### Dead export: `updateTransactionAccount`
`src/lib/storage.ts` exports `updateTransactionAccount`, but nothing calls it
(the app writes through `saveTransactions`). Remove it.

### ID migration runs on every load
`migrateTransactionIds` rehashes the entire ledger on every
`loadTransactions()` call. Harmless at small scale, but pure overhead after
the first run. A one-time migration flag (or a `DB_VERSION` bump handled in
`onupgradeneeded`) would retire it.

## Security notes (low severity)

### Prompt injection via CSV descriptions
Transaction descriptions flow into the Ollama prompt (`src/lib/ollama.ts`). A
crafted bank description could instruct the model to emit confidence 1.0 and
miscategorize under `auto-high-confidence` mode. Output is already validated
against known account IDs and confidence is clamped; consider capping LLM
auto-apply or documenting the risk in `SECURITY.md`.

### CSV formula injection in report exports
`reportRowsToCsv` in `src/components/Reports.tsx` quote-escapes but does not
neutralize leading `=`, `+`, `-`, or `@` in account names. A custom account
named `=HYPERLINK(...)` executes when the export is opened in Excel. Prefix
such cells with `'`.

## Smaller items

- Duplicate CSV headers collapse: `parseCsv` keys row objects by header name,
  so the last duplicate column silently wins. QuickBooks exports sometimes
  have unnamed or duplicate columns; de-duplicate headers (`Amount`,
  `Amount (2)`).
- Reports keeps the selected year when `taxYearStartMonth` changes while the
  tab is mounted; clamp the selection to the recomputed `years` list.
- Tab navigation could use `role="tablist"` / `aria-selected` for
  accessibility.
- Test gaps: `src/lib/ollama.ts` (response parsing, `extractJson` fallbacks)
  and the `src/App.tsx` orchestration paths (for example, transfer-unlink on
  recategorization) have no coverage. The ollama parsing helpers are pure and
  easy to test.
