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
Reports year clamping, and tab navigation ARIA state.

## Performance

### No pagination or virtualization in the transactions table
"All years" renders every transaction (each with a `<select>`). Counterpart
lookup is now memoized, but rendering thousands of rows is still slow. Simple
pagination (~200 rows/page) would help.

## Categorization (LLM mode)

These are the follow-ups left after the 2026-06-11 LLM-mode work (few-shot
examples, JSON-schema output, merchant dedupe). They live in `src/lib/ollama.ts`
and the `handleSuggestCategories` flow in `src/App.tsx`.

### Skipped transactions are silently dropped
A batch can come back missing some of the transactions it was sent (the model
just omits them). Those rows get no suggestion and no signal that they were
attempted — they look identical to "nothing to suggest." Track which batch IDs
came back unanswered and surface the count, or retry them once in a smaller
batch.

### LLM self-reported confidence is unreliable
`auto-high-confidence` mode auto-applies on the model's own confidence number,
which a small local model essentially makes up (and which a crafted description
can inflate — see the prompt-injection note below). Consider capping normalized
LLM confidence below the auto-apply ceiling unless the suggestion agrees with a
sub-threshold learned-rule match, so auto-apply requires two independent
signals.

### No progress or cancellation for long runs
Batches run sequentially, each with a 120s timeout, so a large backlog can sit
"busy" for minutes with no feedback and no way to stop. Partial results are
already preserved per batch, so a "batch i of n" progress callback and an
`AbortController` wired to a cancel button would both be cheap to add.

### Rejected or overridden suggestions don't adjust learned rules
Rejecting a suggestion (`handleRejectSuggestion`) only removes it from the
review map, and overriding a rule-applied category doesn't touch the rule.
Learned-rule confidence is otherwise frozen at 0.95, so a bad rule resurfaces
forever. Decrementing confidence (or disabling after repeated overrides) would
let the system unlearn.

### Learned-rule patterns over-match on processor prefixes
`suggestedRulePatternFor` takes the first three usable tokens, so payment-
processor prefixes ("paypal", "sq", "zelle") can dominate the learned pattern
and match unrelated transactions. Preferring tokens that are rare across the
ledger, or extending `ignoredDescriptionTokens` with common processor
prefixes, would make learned rules more specific.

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
against known account IDs (the JSON schema now constrains `accountId` to the
chart) and confidence is clamped, so the residual risk is miscategorization,
not invented accounts. Capping LLM auto-apply (see "LLM self-reported
confidence is unreliable" above) or documenting the risk in `SECURITY.md`
would close it.

## Smaller items

- Test gaps: the `src/lib/ollama.ts` pure helpers (grouping, example
  selection, prompt/schema building, response normalization) now have
  coverage, but `extractJson`'s fenced-/embedded-JSON fallbacks and the
  `src/App.tsx` orchestration paths (for example, transfer-unlink on
  recategorization) are still untested.
