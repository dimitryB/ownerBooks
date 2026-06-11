# Known Issues and Improvement Backlog

Remaining findings from a code review on 2026-06-10.

Already addressed: number inputs saving `0` when cleared, silent failures on
ledger writes and CSV import, missing Ollama request timeout / partial-batch
handling, quadratic transfer-counterpart lookup in the transactions table,
blank CSV line `sourceRow` drift, decimal-comma amount corruption, transfer
targets in learned rules, fiscal-year filtering in Transactions, synchronous
download URL revocation, missing error boundary, import preview recomputation,
settings text-field write amplification, duplicated CSV normalization helpers,
dead storage exports, report CSV formula injection, duplicate CSV headers,
Reports year clamping, and tab navigation ARIA state.

## Performance

### No pagination or virtualization in the transactions table
"All years" renders every transaction (each with a `<select>`). Counterpart
lookup is now memoized, but rendering thousands of rows is still slow. Simple
pagination (~200 rows/page) would help.

## Code quality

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

## Smaller items

- Test gaps: `src/lib/ollama.ts` (response parsing, `extractJson` fallbacks)
  and the `src/App.tsx` orchestration paths (for example, transfer-unlink on
  recategorization) have no coverage. The ollama parsing helpers are pure and
  easy to test.
