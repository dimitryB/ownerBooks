# Contributing

Thanks for helping improve Owner Books. This project is intentionally small, browser-local, and focused on bookkeeping summaries for accountant handoff.

## Ground Rules

- Do not include real bank exports, customer data, taxpayer data, or private company details in issues, tests, fixtures, screenshots, or pull requests.
- Preserve the local-first architecture. Do not add backend services, auth, sync, telemetry, or cloud storage unless the project maintainers explicitly accept that direction.
- Keep tax and payroll boundaries clear. The app must not present itself as tax preparation, tax filing, payroll, W-2, Form 1120-S, or K-1 software.
- Keep accounting/reporting behavior in domain or library modules rather than embedding it in UI components.

## Development

```bash
npm install
npm run dev
```

Useful checks:

```bash
npm test
npm run build
```

## Pull Requests

Before opening a pull request:

- Add or update tests for CSV parsing, account mapping, report calculations, balance sheet behavior, import behavior, or storage changes.
- Run `npm test` for focused logic changes.
- Run `npm run build` for TypeScript, UI, or production-impacting changes.
- Use fake data only. Sample files should be obviously synthetic.
- Note any accounting assumption changes in the pull request description.

Small, focused pull requests are easier to review and safer for bookkeeping behavior.
