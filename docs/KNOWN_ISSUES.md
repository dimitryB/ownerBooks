# Known Issues and Improvement Backlog

Remaining findings from a code review on 2026-06-10, plus categorization
follow-ups noted on 2026-06-11.

Already addressed: number inputs saving `0` when cleared, silent failures on
ledger writes and CSV import, missing Ollama request timeout / partial-batch
handling, quadratic transfer-counterpart lookup in the transactions table,
blank CSV line `sourceRow` drift, decimal-comma amount corruption, transfer
targets in learned rules, fiscal-year filtering in Transactions, synchronous
download URL revocation, missing error boundary, import preview recomputation,
settings text-field write amplification, duplicated CSV normalization helpers,
dead storage exports, report CSV formula injection, duplicate CSV headers,
Reports year clamping, tab navigation ARIA state, LLM omission retry and
unanswered reporting, merchant-history corroboration before LLM auto-apply,
Ollama progress and cancellation, learned-rule unlearning, processor-prefix
stripping in learned patterns, Ollama `num_ctx` sizing, and model-emitted
rule-pattern validation, stale Ollama result overwrites, settings save-order
desynchronization, CSV file-read errors, malformed Ollama JSON errors, transfer
match action guards, manual transaction editing and deletion, permanent
re-import tombstones, and bulk categorization.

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
miscategorize under `auto-high-confidence` mode. Output is validated against
known account IDs, model-emitted rule patterns are kept only when they match
the transaction text, and LLM suggestions auto-apply only when the same merchant
has already been categorized to the same account. The residual risk is a wrong
suggestion appearing in manual review, not invented accounts or automatic
application for a novel merchant.

## Smaller items

- Test gaps: the `src/lib/ollama.ts` pure helpers (grouping, example
  selection, prompt/schema building, response normalization, and malformed
  fenced-JSON handling) now have coverage, but the `src/App.tsx` orchestration
  paths are still not covered by component tests.
