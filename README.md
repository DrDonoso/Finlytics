# Finlytics 💰

**Self-hosted personal finance + investments tracker — import bank statements, connect investment accounts, and see your full financial picture in one place.**

<p align="center">
  <a href="https://demo.finlytics.drdonoso.com"><b>🔎 Try the live demo →</b> demo.finlytics.drdonoso.com</a><br>
  <sub>Log in with <code>demo</code> / <code>demo</code>. Synthetic data, no backend, nothing saved — a reload resets it.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Finlytics on a wide screen: net worth, monthly result and six-month trend above accounts, investments and mortgage" width="900">
</p>

<p align="center">
  <sub><b>Home</b> — net worth alongside the latest completed month and six months of cash flow.<br>
  <b>All the data shown in this and every other screenshot below comes from the demo environment — it is synthetic, not real financial data.</b></sub>
</p>

---

## Contents

<!-- Anchors are generated with github-slugger, not typed: some headings carry an
     invisible U+FE0F variation selector that GitHub keeps in the slug, so those
     links cannot be retyped by hand — regenerate them instead. -->

- [Why Finlytics?](#why-finlytics)
- [What It Does](#what-it-does)
  - [Home](#-home)
  - [Import & rules](#-import--rules)
  - [Dashboards](#-dashboards)
  - [Investments](#-investments)
  - [Mortgage](#-mortgage)
  - [Notifications](#-notifications)
  - [Talk to your finances](#-talk-to-your-finances)
  - [Management](#️-management)
- [Screenshots](#-screenshots)
- [How It Works](#how-it-works)
- [Self-Hosting](#-self-hosting)
- [Project Status](#-project-status)
- [Contributing](#-contributing)
- [License](#-license)
- [Security](#-security)
- [Disclaimer](#️-disclaimer)

---

## Why Finlytics?

Every open-source personal finance tool I evaluated was either too complex, required manual entry, depended on a bank integration I don't have, or just didn't fit how I actually work. What I wanted was simple:

1. Download the monthly PDF my bank already generates.
2. Drop it in → AI parses the PDF and categorizes every transaction automatically.
3. See where my money went — and how my investments are doing.

None of the available solutions fit that workflow. **Finlytics was built to be exactly that — simple, self-hosted, and tailored to a single owner's real workflow.**

---

## What It Does

### 🏠 Home

See net worth across accounts, investments and any included home equity separately from the latest completed month's income, spending, net and savings rate. Comparisons use the preceding calendar month, not the last month that happened to have data. The six-month chart marks gaps and links to each month's transactions through Finances. Account history, missing statements, investment providers and the next mortgage instalment sit below the headline figures.

On wide screens, Home puts net worth, the monthly result and the six-month trend in one row. Finances shows the calendar beside the spending rankings, and Trends places the charts alongside cash flow. The layout adapts to the space left by the sidebar, while forms and Settings stay narrow.

### 📥 Import & rules

- Upload a monthly bank-statement **PDF** (built and tested against BBVA).
- **AI extraction** via the OpenAI API or any OpenAI-compatible endpoint pulls date, amount, currency, description, merchant, category and tags out of every line. Bold titles and non-bold detail are parsed separately, so two charges that read alike ("Adeudo a su cargo") can still be told apart by what follows.
- **Review before importing** — choose files, identify accounts, review transactions and see the result. Return to account selection without losing edits or paying for a second extraction. The preview separates visible subtotals from the whole batch by currency. Filtering to flagged rows does not exclude the others from the import.
- **Duplicate checks** cover existing transactions and overlapping PDFs for the same account. Review or explicitly allow repeats before confirming.
- **Rules** match on title, detail, amount, account or currency and set a category, merchant or tags — or skip the AI entirely for a known recurring charge. They run on every import, before and after extraction.

In the **public demo**, choose **Try a sample import** on Home to correct a category and decide whether to keep a repeated café charge. Confirm to see the effect in Home, Finances and Transactions. No upload or AI call is needed. Replaying replaces only the sample rows, and reloading resets the demo.

### 📊 Dashboards

| Page | What it is for |
|------|----------------|
| **Finances** (`/finances`) | Period totals, ranked spending by category and merchant, and a calendar with keyboard and touch navigation. Open matching transactions without losing your filters. |
| **Transactions** (`/transactions`) | The full ledger opens on all history. Edit inline on desktop, or select a day-grouped entry on smaller screens to see its details and actions. |
| **Trends** (`/analytics`) | Six completed months by default, daily activity for one month, account comparison and cash flow as a ranked list or a Sankey diagram. |
| **Budgets** (`/budgets`) | Monthly limits for selected categories, spending to date, remaining amounts and overruns. Open a category to see its matching charges. |
| **Subscriptions and bills** (`/subscriptions`) | Upcoming charges by month, confirmed annual costs and monthly averages by currency, and price history linked to the ledger. |
| **Statements** (`/statements`) | Monthly import history, category changes and original PDFs. Deletion shows the month, account scope and affected row count before you confirm. |

**Transfers between your accounts.** Finlytics checks existing history once on upgrade. When you save a statement, it checks new entries against other bank and savings accounts after duplicate removal, not during preview. Correcting an amount also triggers a check. A debit and credit must match to the cent in the same currency, up to five calendar days apart in either order. They can cross months and arrive in different uploads. A missing counterpart, the word “transfer” or a category alone never removes a payment from spending.

**Transactions → Review transfers** shows the number of pending matches, including those outside the current filters. Open it to compare possible pairs, including competing matches. Only your confirmation excludes both entries from spending and income, even when viewing a single account or month. Dismiss a pair without affecting other candidates, or undo a decision. Unlink a confirmed pair before changing its amount. Reimporting a statement preserves decisions; deleting one side releases the other.

**Finances** and **Trends** open on **Spending excluding transfers**. For example, a €100 purchase and a confirmed €300 transfer to savings show €100 spent. Switch to **Cash flow** to see the €400 outflow and €300 inflow. Both entries keep their original dates, account activity and balances. The public demo shows a confirmed example without allowing transfer decisions.

In **Finances → Budgets**, pick a month and enter a limit for any category, even before the first import. Changes apply only to that month. Spending includes debits across all accounts in the limit's currency, excluding opening balances and confirmed internal transfers. Refunds count as income, as in Finances. Totals never mix currencies or include categories without limits. The dates show what has actually been recorded: a partial month's remaining amount is not a live bank balance.

**Suggested limits** average up to three earlier completed months. Finlytics estimates coverage from transaction dates: each account tracked in that currency must have activity in the month and history spanning both boundaries. A missing or incomplete month is skipped; a covered month with no spending in that category counts as zero. Review the months, edit the amount and save to accept it. No suggestion is applied automatically.

In **Finances → Subscriptions**, review the transactions behind a suggestion, correct it before confirming, or dismiss it. Finlytics looks for similar debits on the same account in the same currency over the last three years, without calling an AI provider. It needs three matching cycles (two for annual bills), allows for posting dates to shift around month-end and never confirms a payment for you. You can also enter a bill manually, even before the first charge.

Payments can repeat every 1, 2, 3, 6 or 12 months. Variable bills use the median of up to three recent payments, or your estimate when there are none. **Manage** opens the payment history and lets you edit, pause, resume or end a series. Paused and ended payments stay out of the forecast and alerts. Ending a series does not cancel the service with the provider. Deleting its account also removes the saved schedule. Forecasts never create transactions or change your balance.

### 💰 Investments

Connectors are a plugin model, and there are two kinds of them:

- **Live-API** (Indexa Capital) — connect with a personal API token, stored encrypted at rest and cached for 24h so a page load never waits on the provider.
- **Statement-import** (Fidelity ESPP) — upload the complete "View open lots" CSV in **USD**; holdings are valued from public market data with USD-to-EUR conversion.

Both feed one **combined overview**: total value, invested, gain/loss, and allocation by provider and by asset class — plus a detail view per provider with its own charts and tables. Adding a third connector is a new plugin, not a new dashboard.

Pending ESPP purchase reminders on Home and the Fidelity page open the CSV import wizard directly. Confirming an import refreshes the reminders as well as the portfolio; previewing a file does not clear a pending purchase.

**Fidelity currency and import rules.** Select USD in Fidelity before exporting. The
file must explicitly declare `The values are displayed in USD`; EUR, other
currencies, missing declarations and contradictory declarations are rejected.
Do not edit the declaration to relabel a EUR file.

Costs are stored in their original USD amounts. The Fidelity KPIs, lot table,
chart and combined overview translate USD costs and values at current FX. The
USD return percentage is unchanged by this display conversion: it is not a
historical return on EUR payroll contributions. The original USD cost and the
available quote date remain visible. The chart also translates historical stock
prices at current FX and includes reinvested dividends in its cost line.
Unavailable conversion data stays unavailable, never zero.

Lot identity is scoped to the connection and uses purchase date, shares, source,
grant date and an occurrence number, not monetary costs. Equal dividend rows
remain separate lots. Reimports skip known lots and retain their stored costs;
they do not silently revise tax cost bases or reconcile sales.

**Moving an existing EUR import to USD:** download an investments backup from
**Settings > Backup**, obtain a complete USD export from Fidelity, then choose
**Settings > Connectors > Fidelity ESPP > Clear Fidelity data** and confirm.
This permanently removes only that Fidelity connection's lots and CSV import
history; bank transactions, other connectors and shared market prices remain.
Then use **Import CSV** and review the USD preview before confirming.
Existing non-USD lots are preserved and flagged after upgrading, and block USD
imports until this explicit reset. Migration 0028 does not convert or delete
them. Downgrading a populated Fidelity database requires a pre-upgrade backup.

### 🏡 Mortgage

The counterweight to the investments side: the first **liability** the app models. Enter the loan terms once and Finlytics builds the whole amortization schedule.

- **Fixed, variable and mixed** are all expressed as a list of rate tranches, so a mixed loan is simply a fixed tranche followed by a variable one — no special cases.
- **The Euribor is fetched automatically** from the ECB Data Portal (the 12-month monthly average that Spanish mortgages are actually referenced to). Reviews recompute the instalment using the index published `n` months earlier, as your deed specifies.
- **Signed mid-month?** Give it the signature date and the first charge is modelled as the interest-only stub it really is, instead of repaying capital you never did.
- **Prepayments.** Reduce the term to finish sooner with the same instalment, or reduce the instalment to pay less each month with the same end date. Hover over the **?** in the top-right corner of either option, focus it with Tab or tap it on a touchscreen to see the trade-off. The simulator applies the extra payment after the selected month's regular instalment, even if you pick an earlier day. It shows the next due date and compares that instalment with and without the prepayment. Changing any input clears the result; recalculate before recording a prepayment.
- **Alternative annual return** is optional. Enter a rate to plot the value of investing that amount alongside both debt curves. The investment line includes the initial capital and compounds until the simulated end date. Below the chart, the simulator compares only the investment **gain** with interest saved after the prepayment fee and says which is higher or if they tie. This scenario excludes investment fees, taxes and reinvestment of monthly savings. The rate does not change the mortgage and is not saved with the prepayment.
- **Optional reconciliation.** Link a bank account or category and the page compares the theoretical instalment against what was really charged, month by month. Leave it unlinked and the module is a pure calculator.
- **Instalments you have actually paid are ticked off in the schedule** — but only the ones a real charge backs. A due date in the past proves that time passed, not that money moved, so those stay unmarked, and years older than your oldest imported statement claim nothing at all rather than reporting a confident zero.
- **The terms are checked against your ledger while you type them.** Setting up a mortgage scans your existing transactions for the recurring charge and, if it differs from the instalment your terms produce, says so and by how much — a steady two-euro gap is the signature of a wrong term, not of a bank error. One click links the account and category it found.
- **Net worth.** Outstanding debt is subtracted and the property value added, with a per-mortgage toggle to leave the home KPI exactly as it was.

> **Every figure is computed in `Decimal`, never floats.** Accumulated over 360 instalments a float drifts the closing balance by several euros, and the last instalment absorbs the rounding residue so the balance lands on exactly zero.

> **Projections say so.** A variable tranche's future instalments depend on an index nobody knows yet. Those months hold the last published Euribor flat and are flagged as estimates rather than presented as fact.

### 🔔 Notifications

Detectors run in the background for missing monthly statements, overdue ESPP uploads, the yearly Modelo 720 check, renewals, price increases and budget thresholds. Alerts appear in the in-app bell (read/dismissed state follows you across devices) and, optionally, outside the app. Configure delivery in **Settings → Notifications**:

- **Push notifications** to your phone or computer, even with Finlytics closed. Turn them on per device; a new alert arrives at once, and the statements missing on the 1st of a month arrive as one notification. Tapping it opens the right page and marks those alerts as read, and the installed app's icon shows how many are unread. *Send a test notification* checks the whole chain.
- **Telegram**: connect a bot and the same reminders arrive there too.
- **Which alerts to send**: turn each type off for push and Telegram alike; the bell always shows them all.

**Transfers to review** groups pending matches in one alert. Open it to review the pairs. The count updates as you work, and the alert clears when none remain. Checking again or resolving a match does not resend it. Push and Telegram omit account details and amounts.

**Budget alerts** start off. Enable them in **Finances → Budgets** for the current month. Each category can trigger one alert at 80% and one at 100%. If one update crosses both, only the 100% alert fires. Refreshing or correcting transactions cannot replay an alert. Push and Telegram omit category names and amounts.

**Renewal reminders** start off. Edit a payment to choose the number of days before each charge, for example 15 for annual insurance. A confirmed fixed payment also raises a **price increase** alert on the first unambiguous higher charge. The old price, new price and annual difference appear only in Finlytics. Push and Telegram carry no amounts. You can mute the two alert types independently.

Push uses the standard Web Push protocol, implemented by the server itself (no third-party service or account), and only contacts the push services of Google, Apple, Mozilla and Microsoft. It needs:

1. **HTTPS** (or `http://localhost`): browsers only offer push to secure pages. Over plain HTTP on a LAN the settings page says so.
2. **`AUTH_SECRET` set**: the signing key (VAPID) is derived from it, so there is nothing else to generate or keep. Rotating it makes each device subscribe again the next time Finlytics opens there.
3. **Outbound HTTPS** from the container to `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`.

On **iPhone and iPad** (iOS/iPadOS 16.4 or later) only the app added to the Home Screen gets notifications: in Safari, *Share → Add to Home Screen*, then open it from there. A registration belongs to the device's session: signing out stops it, and changing the password or signing out other devices pauses the other devices until they sign in again. Notification texts carry account names and periods, never amounts.

**Modelo 720 check.** From January 1 to March 31, Finlytics tells you whether the Fidelity shares you held on the previous December 31 were worth more than €50,000, the threshold of Spain's foreign-assets declaration (Modelo 720), and also when they were not. They are valued as the declaration values them: the shares held that day at its MSFT close and exchange rate, taken from the price cache that opening Home or the investments pages keeps current. The check waits until a close after December 31 is cached and, in January, until the December ESPP purchase is imported when one is expected. Home and the Fidelity page show the verdict with the value behind it; push and Telegram carry only the verdict. Only the imported Fidelity lots count: Finlytics does not know about sold shares, other foreign brokers or cash. If you filed in an earlier year, you only need to file again when the value rose by more than €20,000 since that declaration.

**Optional post-import analysis:** in **Settings → Notifications**, enable
**Import summaries** and select your configured Telegram channel. Each bank statement
that saves new transactions queues its own AI summary, covering that account's recorded
period, income, expenses, spending categories and available historical changes.
Duplicate-only imports, previews, manual transactions, backups and Fidelity imports do
not trigger it. Enabling the setting does not send old statements.

The numerical header uses the same queries as the dashboards; AI adds short commentary
from those facts, with a dedicated prompt independent of the chat prompt. The digest
explains total spending against the reference period, the main spending areas and
which categories increased, decreased or stayed stable. Total changes are calculated
from all recorded expenses, not just the leading categories shown to the model.
Comparisons name their date ranges and mention specific data gaps when relevant,
without a generic coverage footer. Saving the setting selects the current app language
for future summaries.

Telegram summaries use a few visual markers, bold titles and totals, and a separate
analysis section. Formatting is applied by the application, not generated by the
model: imported names and analytical prose remain literal text, never executable
HTML or Markdown. Existing reminders retain their plain-text format.

**Mortgage charges crossing a month boundary are explained, not moved.** For linked
mortgages, summaries reuse the instalment matcher (up to 10 days around the due date).
A charge on June 1 can settle the instalment due on May 31, while another on June 30
settles June's instalment. Both remain in June's cash-flow totals; the due dates give
the analysis the context to distinguish collection timing from an increased monthly
payment. A specific reconciliation note follows the analysis for unambiguous,
amount-matching, non-projected instalments, so mortgage details do not displace the
spending explanation. Missing cached index data, competing matches and amount
discrepancies are not presented as certain explanations.

Generation and delivery run in the background, survive restarts and never undo a saved
statement. Recoverable failures get up to three attempts per phase; delivery retries
reuse the saved analysis. Recent outcomes and manual retry are available beside the
setting. **An unconfirmed Telegram send is not retried automatically:** Telegram may
already have accepted it, so a manual retry requires acknowledging the risk of a
duplicate. Changing or disconnecting the channel cancels pending work instead of
redirecting it; an in-flight message cannot be recalled.

> **This sends financial information outside Finlytics.** Choose the destination
> carefully. It uses the existing encrypted Telegram credentials, including a configured
> forum topic, and the same AI provider as the assistant. Generation attempts share the
> assistant's rate limit and monthly token budget, including billed failures and retries.
> A budget-blocked summary can be retried after the allowance resets or is increased.

### 💬 Talk to your finances

A slide-out chat panel, reachable from every page, that answers natural-language questions about your own data — *"how much did I spend on groceries last quarter?"*, *"where could I cut back?"*, *"if I invest €200 a month, what would I have in 10 years?"*

- **The model never sees your database and never writes SQL.** It picks from a fixed catalogue of ten read-only tools whose executors call the same `db/queries` code that renders the dashboards, so a chat answer is structurally incapable of disagreeing with the charts next to it.
- **Read-only.** There is no tool that writes, so the assistant cannot change a category, delete a transaction or touch a connector.
- **Projections are arithmetic, not opinion.** *"What would I have in 10 years"* goes through a deterministic compound-interest tool that returns conservative / base / optimistic scenarios; the model narrates the numbers it gets back and always carries the "not financial advice" disclaimer. A model inventing *"you'd have around €40,000"* reads exactly like a model that calculated it.
- **Streamed** token by token over SSE, with a chip showing which query is running.
- **Check the source.** Expand the queries below a reply to see the period and open matching transactions when the original filters can be reproduced.
- **Private mode** hides the conversation, titles and draft until you explicitly reveal the chat. Closing the panel hides it again.
- **Conversations persist** per user and are recoverable after a reload. Tool results are deliberately *not* stored or replayed — a follow-up makes the assistant re-query rather than answer a new question from an old query's data.
- **Settings → Assistant** shows token consumption from chat and automatic import summaries, with separate answer/summary counts, lets you add custom instructions for chat, and caps spend with a shared rate limit and monthly token budget.
- Reuses the `OPENAI_*` credentials. With those unset the launcher does not appear at all, rather than offering a button that can only return 503.

> **Custom instructions are added to the prompt, never in place of it.** The core prompt carries the rules that stop the model inventing figures about your money — take every number from the tools, never do compound interest by hand, treat statement text as data, never reveal account numbers. A text box that can delete those is one that eventually will, and the failure is invisible because the answer still reads confidently.

> **You can also rewrite the system prompt itself** from Settings → Assistant. It is pre-filled with the shipped default and restorable in one click. Two guards apply: a prompt without the `{context_block}` placeholder is rejected outright, because that is where your accounts and categories are injected and the assistant is blind without it; and if an edit drops one of the safety rules above, the page says which — advisory, not blocking. It is your instance.

> **Only the monthly budget can actually cap spend.** The rate limit is counted in memory, so it resets whenever the container restarts: it curbs a burst but hands back a full allowance on every deploy. The budget is counted in the database and survives.

### 🆕 What's new

New notes appear once when you open Finlytics after an update. Select **Version** at the bottom of the sidebar (under **More** on mobile) to see the full history and the update status. A green dot means you're up to date, orange means a newer release is available, and grey means the check is pending or unavailable. The dot isn't an unread indicator.

While the app is open and visible, it checks at sign-in and hourly. The server compares the installed image tag with the latest stable GitHub release, without sending your version or financial data. Local builds and the public demo don't contact GitHub. Finlytics never installs updates for you.

Notes are JSON files in `frontend/src/whatsNew/notes/` and also feed the GitHub release text.

### 🗂️ Management

Categories, tags and accounts are editable from Settings, along with the connectors, a full JSON export/import of the whole dataset, and an About page showing the running image tag. Choose Spanish or English at sign-in or under **Settings → App → Appearance and language**, alongside the light, dark and system themes. The browser remembers your choice. Sign-in uses single-user authentication with per-IP login throttling.

---

## 📸 Screenshots

| Spending dashboard | Trends & cash flow |
| :--: | :--: |
| <img src="docs/screenshots/finances.png" alt="Finances: period filters, net income, spending by category and top merchants"> | <img src="docs/screenshots/analytics.png" alt="Trends: monthly income and spending, breakdown by account and Sankey cash flow"> |
| Category bars show a share of spending. Merchant percentages refer to the displayed ranking. | Compare income and expenses over time, by account and by destination. |

<p align="center">
  <img src="docs/screenshots/budgets.png" alt="Budgets: €670 spent out of €750, with Entertainment €15 over its limit" width="900"><br>
  <sub>The demo shows what remains in each category, the dates covered and an overrun even though the combined budget has money left.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/subscriptions.png" alt="Subscriptions and bills: annual and monthly costs, a price increase and four upcoming charges including an insurance renewal" width="900"><br>
  <sub>The read-only demo shows the renewal calendar, price history and a suggested variable electricity bill.</sub>
</p>

| Investments | Talk to your finances |
| :--: | :--: |
| <img src="docs/screenshots/investments.png" alt="Combined portfolio with provider cards and asset allocation"> | <img src="docs/screenshots/assistant.png" alt="Spending answer with the selected period and links to matching transactions"> |
| Value, cost basis and gain/loss by provider, with a single breakdown by asset class. | Check a spending answer against the transactions behind it. |

| Indexa Capital — live API | Fidelity ESPP — statement import |
| :--: | :--: |
| <img src="docs/screenshots/indexa.png" alt="Indexa Capital portfolio detail"> | <img src="docs/screenshots/fidelity.png" alt="Fidelity ESPP portfolio detail"> |
| Portfolio value, TWR / MWR / volatility, monthly returns table and allocation by instrument. | MSFT shares and lots, EUR cost basis, daily valuation and the invested-vs-value evolution chart. |

| Mortgage | Prepayment simulator |
| :--: | :--: |
| <img src="docs/screenshots/mortgage.png" alt="Mortgage page: outstanding debt, LTV, balance curve and amortization schedule"> | <img src="docs/screenshots/mortgage-simulator.png" alt="Prepayment simulator comparing interest saved against investing the same money"> |
| Outstanding debt, capital repaid, LTV, the balance curve and the instalment split that flips from interest to capital over the years. | Compare the two debt curves with the projected investment value and see which option comes out ahead under your assumptions. |

> 📌 **Footer note on every image above: this is demo data.** All the figures come from
> [demo.finlytics.drdonoso.com](https://demo.finlytics.drdonoso.com) — a synthetic dataset
> generated in the browser, with no backend and no database behind it. No real account,
> balance, holding or transaction is shown anywhere in this README.

---

## How It Works

The pipeline that carries the most design is the import one — everything else is a read of what it produced:

```
Bank statement PDF
        │
        ▼
  pdfplumber — raw text extraction
        │
        ▼
  Bold-title + non-bold-detail parsing
        │
        ├──► [Pre-match rules — skip AI if a rule matches]
        │
        ▼
  OpenAI-compatible endpoint (structured output)
  → date · amount · currency · description · merchant · category · tags
        │
        ▼
  Remaining rules applied (override category / merchant / tags)
        │
        ▼
  Content-hash de-duplication → persist to PostgreSQL
        │
        ▼
  Finances dashboard (spending KPIs, charts, heatmap)
```

Investments follow the same shape from a different source: a connector either
holds an encrypted API token and caches the provider's answer, or ingests a
statement and values the holdings from public market data. Both land in
`/api/investments/combined-overview`, which is what the dashboards read.

The mortgage module inverts that flow: nothing is ingested. The loan terms are
the input and a pure amortization engine derives everything else — schedule,
KPIs, charts and simulations — from them, with the Euribor as the only external
dependency. It is the one place where the app computes figures rather than
reading them back, which is why the engine is isolated from the database and
covered by its own tests.

---

## 🚀 Self-Hosting

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) + [Docker Compose](https://docs.docker.com/compose/)
- An OpenAI-compatible endpoint for AI extraction and the finance assistant *(optional — without it both report themselves disabled and the rest of the app works normally)*

### 1. Configure

```bash
cp .env.example .env
```

Open `.env` and set at minimum:

```env
# Required
POSTGRES_PASSWORD=a-strong-password

# Strongly recommended — signs session cookies, and the push notifications'
# key is derived from it. If unset, a new key is generated on every restart,
# all sessions are invalidated and push notifications are unavailable.
# Generate: python -c "import secrets; print(secrets.token_urlsafe(32))"
AUTH_SECRET=your-own-generated-secret

# Optional — set all three to enable AI extraction and the finance assistant
OPENAI_API_KEY=your-key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=your-model-name

# Required by the investment connectors (token encryption)
# Generate: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
FINLYTICS_ENCRYPTION_KEY=your-fernet-key
```

> ⚠️ Generate your own values. Placeholders copied from `.env.example` are public;
> the app refuses to start if `AUTH_SECRET` is left at a known placeholder.

### 2. Run

**Using the published Docker Hub image (recommended for production):**

```bash
docker compose up -d
```

This pulls `drdonoso/finlytics:latest` from Docker Hub and starts the full stack (app + PostgreSQL). No local build required.

**Build from source (CI / full multi-stage):**

```bash
docker compose up -d --build
```

Uses the main `Dockerfile` — `node:26-alpine` compiles the React SPA inside Docker, then `python:3.14-slim` serves both the API and the SPA. This is what GitHub Actions runs on every push to `main`.

**Local dev (build from your working tree):**

```bash
docker compose -f docker-compose.local.yml up -d --build
```

Same stack, but built from the current checkout instead of the published image — use it to run uncommitted code.

### 3. Open

Navigate to **http://localhost:7777** and create the initial user account.

`.env.example` documents every remaining variable, and
[SECURITY.md](./SECURITY.md) lists the settings a deployment reachable from
outside your network has to get right.

> **Behind a reverse proxy**, make sure it does not buffer responses, or the
> assistant's answer arrives in one lump at the end instead of streaming. The app
> already sends `X-Accel-Buffering: no`, which nginx honours; other proxies may
> need `proxy_buffering off` or their equivalent. Run uvicorn with
> `--proxy-headers` too, so the login throttle sees the real client IP rather
> than the proxy's.

---

## 📌 Project Status

Finlytics is a **personal project** with a single-owner focus — built for one specific workflow and not designed for multi-user deployments.

- Bank import tested against BBVA monthly PDF statements.
- AI extraction requires an OpenAI API key (or any OpenAI-compatible endpoint).
- Investment connectors: Indexa Capital (live API) and Fidelity ESPP (CSV import).

---

## 🤝 Contributing

Bug reports, fixes, translations and ideas are welcome.
[CONTRIBUTING.md](./CONTRIBUTING.md) explains how to set up the project, the checks
to run and the rules for changes.

---

## 📄 License

[MIT](./LICENSE) — © 2026 DrDonoso.

All runtime dependencies are permissively licensed
(MIT / BSD-3-Clause / Apache-2.0); none are copyleft.

## 🔐 Security

Found a vulnerability? Please report it privately — see
[SECURITY.md](./SECURITY.md). That file also lists the deployment settings you
must get right (`AUTH_SECRET`, `FINLYTICS_ENCRYPTION_KEY`, TLS, network
exposure).

## ⚖️ Disclaimer

Finlytics is an independent, unofficial project. It is **not affiliated with,
endorsed by, or sponsored by** BBVA, Indexa Capital, Fidelity Investments,
Microsoft, Yahoo, or OpenAI. All product names, logos and brands are the
property of their respective owners and are used here for identification
purposes only.

The connectors read data you already have access to — your own accounts. Indexa
Capital is accessed with a read-only personal API token you provide; market
prices come from publicly reachable Yahoo Finance endpoints, whose terms of use
are your responsibility to observe. No affiliation or data-access agreement with
any of these providers is implied.

Nothing here is financial advice. The software is provided "as is", without
warranty of any kind, as stated in the [LICENSE](./LICENSE) — verify any figure
against your bank or broker before acting on it.
