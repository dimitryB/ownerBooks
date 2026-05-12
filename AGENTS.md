# Agent Instructions

## Project Overview
- This is a Vite + React + TypeScript app for local owner-operator bookkeeping summaries.
- Data is browser-local only, using IndexedDB; do not introduce backend, auth, sync, or cloud storage unless explicitly requested.
- The app imports bank/QuickBooks CSVs, supports manual categorization, and exports year-end P&L and balance sheet CSVs.

## Commands
- Install dependencies: `npm install`
- Start dev server: `npm run dev`
- Build: `npm run build`
- Test: `npm test`
- Preview production build: `npm run preview`

## Code Style
- Keep changes minimal, focused, and consistent with existing React function components and TypeScript types.
- Prefer explicit domain types from `src/domain/types.ts` over ad-hoc shapes.
- Keep accounting/reporting logic in domain or library modules rather than embedding it in UI components.
- Preserve local-first behavior and avoid adding external services or network dependencies.
- Do not add comments unless they clarify non-obvious accounting or CSV parsing behavior.

## Accounting Behavior
- Money received is positive; money spent is negative.
- Uncategorized transactions should remain visible in reports and should not be silently omitted from review workflows.
- Balance sheet behavior depends on opening balances from Settings; avoid changing report semantics without tests.
- This app provides bookkeeping summaries only and must not present itself as tax preparation, tax filing, payroll, W-2, 1120-S, or K-1 software.

## Testing Guidance
- Run focused tests for changed reporting, import, storage, or UI behavior when possible.
- Run `npm run build` before finalizing TypeScript or production-impacting changes when practical.
- Add or update tests for changes to CSV parsing, account mapping, report calculations, or balance sheet logic.
