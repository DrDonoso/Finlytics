# Contributing to Finlytics

Thanks for your interest in Finlytics! Bug reports, fixes, translations and ideas are all
welcome. It is a personal project maintained in spare time, so replies can take a few days.
For anything bigger than a small fix, please
[open an issue](https://github.com/DrDonoso/Finlytics/issues/new/choose) first so we can agree
on the approach before you invest time in it.

## Ground rules

- This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). By taking part, you agree to
  uphold it.
- **Report security vulnerabilities privately**, as described in [SECURITY.md](SECURITY.md),
  never in public issues or pull requests.
- **Never share real financial data.** Do not add real bank statements, exported movements,
  balances, account numbers, backups, connector tokens or screenshots of your own accounts to
  issues, pull requests, tests or fixtures. The [demo](https://demo.finlytics.drdonoso.com) has
  synthetic data for screenshots.
- Write code, comments, commit messages and pull requests in English. Spanish belongs only in
  the Spanish translations.
- By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## Setting up

You need Python 3.12 or newer (CI and the image use 3.14), [uv](https://docs.astral.sh/uv/),
Node.js 26 and, for the full stack, Docker.

```bash
git clone https://github.com/<your-user>/Finlytics.git
cd Finlytics
uv sync --locked --extra test    # creates .venv with the runtime and test dependencies
cd frontend
npm ci
```

- **Interface only:** `npm run dev:demo` in `frontend/` answers the API in the browser with
  synthetic data. Sign in with `demo` / `demo`.
- **Full stack:** set `POSTGRES_PASSWORD` and `AUTH_SECRET` in a copy of `.env.example` named
  `.env`, then run `docker compose -f docker-compose.local.yml up -d --build` and open
  <http://localhost:7777>. With it running, `npm run dev` in `frontend/` serves the interface
  with hot reload.

## Checks

CI runs all of these on every pull request, and the `application` check, which gathers them,
must pass before merging. Run the ones that cover your change before you push:

```bash
# Backend, from the repository root
uv run pytest -q
uv run mypy
uv run ruff check src tests alembic
uv run python scripts/export_openapi.py --check

# Frontend, from frontend/
npm run gen:api -- --check
npm run lint
npm test
npm run build
npm run e2e                      # Playwright, against the built demo
```

The tests in `tests/pg/` need a disposable PostgreSQL server in `TEST_DATABASE_URL` and are
skipped without one; [AGENTS.md](AGENTS.md#backend-conventions) has the command to start it.
Never point it at a database with real data.

## Rules for changes

[AGENTS.md](AGENTS.md) documents the architecture and the conventions of every module. Read the
section of what you change; these are the ones that affect most pull requests:

- **Tests.** New behaviour comes with tests, and a fix with one that fails without it.
- **Translations.** The interface is in English and Spanish. Every new text goes in the three
  files of `frontend/src/i18n/`: `index.ts`, `en.ts` and `es.ts`.
- **What's new.** A change people will notice comes with a note in both languages in
  `frontend/src/whatsNew/notes/`. Dependency updates, refactoring, CI and documentation need none.
- **API contract.** After changing routes or schemas, run `uv run python scripts/export_openapi.py`
  and `npm run gen:api`, and commit both generated files. Never edit them by hand.
- **Demo.** Every endpoint the interface calls needs a handler in `frontend/src/demo/`.
- **Database.** Schema changes need a new numbered migration in `alembic/versions/`. Never edit one
  that has been released.
- **Dependencies.** `uv.lock` must resolve from PyPI and `frontend/package-lock.json` from
  `https://registry.npmjs.org/`: CI rejects any other registry. It also rejects dependencies under
  the GPL, LGPL, AGPL or SSPL.

## Pull requests

1. Create a branch from an up-to-date `main` in your fork.
2. Keep each pull request focused on one change, with a title that says what it changes and a
   description that explains why.
3. Fill in the template: what changed, how you validated it and, for visible changes,
   screenshots with synthetic data.
4. CI on pull requests from forks starts after the maintainer approves it.
