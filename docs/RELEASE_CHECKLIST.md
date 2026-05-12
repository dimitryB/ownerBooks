# Open Source Release Checklist

Use this before making the repository public or cutting a release.

- Confirm the selected license is still correct.
- Run `git status --short` and review every tracked change.
- Run a sensitive-data scan, for example `rg -n "(api[_-]?key|secret|token|password|credential|account number|routing)" .`.
- Confirm sample data is synthetic.
- Run `npm test`.
- Run `npm run build`.
- Review `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, and `docs/PRIVACY.md`.
- Confirm GitHub private vulnerability reporting or another private contact path is configured.
- Avoid uploading real financial data in screenshots, fixtures, issues, or release notes.
