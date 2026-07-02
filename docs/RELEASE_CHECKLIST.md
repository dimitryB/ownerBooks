# Open Source Release Checklist

Use this before making the repository public or cutting a release.

- Confirm the selected license is still correct.
- Confirm the branch being published contains all intended changes and will be the repository's default branch.
- Run `git status --short` and review every tracked change.
- Review the commit author names and email addresses that will become public.
- Scan the full branch history for secrets and private data, not only the current working tree.
- Confirm sample data is synthetic.
- Run `npm audit`.
- Run `npm test`.
- Run `npm run build`.
- Review `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, and `docs/PRIVACY.md`.
- Enable GitHub private vulnerability reporting or configure another private contact path.
- Confirm GitHub secret scanning is active and enable the available push-protection options.
- Protect the default branch with a ruleset that requires the CI workflow to pass.
- Avoid uploading real financial data in screenshots, fixtures, issues, or release notes.
