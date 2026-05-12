# Security Policy

Owner Books handles sensitive financial records in the browser. Please do not share real CSV exports, backup files, account numbers, taxpayer details, or screenshots containing private transaction data in public issues or pull requests.

## Supported Versions

Security fixes target the current `main` branch. The project is pre-1.0 and does not currently maintain older release branches.

## Reporting a Vulnerability

Use GitHub private vulnerability reporting if it is enabled for the repository. If private reporting is not available, open a public issue with only a minimal description and ask for a private contact path. Do not include exploit details or sensitive financial data in the public issue.

## Data Handling Scope

By default, data stays in the browser's IndexedDB storage. Full backup exports are JSON files and may contain complete ledger data, learned categorization rules, settings, custom accounts, and opening balances.

Optional Ollama categorization sends transaction descriptions, amounts, dates, source account IDs, and related import metadata to the configured Ollama URL from the browser. Only enable it for a server you trust.
