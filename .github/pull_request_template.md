<!--
Thanks for contributing! Please read CONTRIBUTING.md first:
https://github.com/DrDonoso/Finlytics/blob/main/CONTRIBUTING.md
Report security vulnerabilities privately (see SECURITY.md), never in a pull request.
-->

## Summary

<!-- What does this pull request change, and why? -->

## Related issue

<!-- For example: Closes #123. For larger changes, please open an issue first. -->

## Validation

<!-- The commands you ran and their results, plus any manual checks. -->

## Checklist

<!-- Check what applies and write "N/A" next to items that do not. -->

- [ ] Tests are added or updated.
- [ ] Backend checks pass: `pytest`, `mypy`, `ruff` and `scripts/export_openapi.py --check`.
- [ ] Frontend checks pass: `npm run gen:api -- --check`, `lint`, `test`, `build` and `e2e`.
- [ ] API changes: `openapi.json` and `schema.gen.ts` are regenerated and committed, and the demo answers the change.
- [ ] New or changed interface text is translated in `en.ts` and `es.ts`.
- [ ] Changes people will notice come with a What's new note (`frontend/src/whatsNew/notes/`).
- [ ] Schema changes include a new Alembic migration.
- [ ] Documentation is updated (README, `AGENTS.md`, `.env.example`).
- [ ] No secrets or real financial data in code, fixtures, logs or screenshots.

## Screenshots

<!-- For interface changes: before and after, with synthetic data only. -->
