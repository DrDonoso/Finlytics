# Finlytics — Frontend

Personal finance + investments dashboard. Stack: **Vite + React + TypeScript + Recharts**.

> For the full app documentation see the [root README](../README.md).

## Development

```bash
npm install
npm run dev        # http://localhost:5173
```

Requires the backend (FastAPI) to be running at `http://localhost:7777`.

### Mock mode (no backend)

```bash
VITE_USE_MOCK=1 npm run dev
```

`VITE_USE_MOCK=1` only mocks part of the client. For the complete public demo without a backend, use `npm run dev:demo` and sign in with `demo` / `demo`. Use this synthetic dataset for README screenshots, never a real account.

The guided import on Home (`/demo/import`) reviews a built-in statement for the last completed month. Only confirmation changes the in-memory ledger. The demo does not handle `/api/imports` or accept files.

## Production build

```bash
npm run build      # output: frontend/dist/
npm run preview    # serves the build locally at :4173
```

In production, FastAPI serves `frontend/dist/` as a static SPA (`/` → `index.html`, `/api/*` → API).

## Structure

```
src/
├── api/
│   ├── types.ts              # TypeScript interfaces for all API contracts
│   ├── client.ts             # Typed fetch client; never substitutes mock data on failure
│   ├── queries.ts            # Shared read hooks and cache keys
│   └── mock.ts               # Realistic demo data (BBVA + Indexa + Fidelity, May–June 2026)
├── components/
│   ├── Layout.tsx            # Main app shell, mobile drawer and sidebar version button
│   ├── SettingsLayout.tsx    # Shared layout for settings sub-pages
│   ├── GlobalFilterBar.tsx   # Collapsible filters with removable selections
│   ├── PeriodFields.tsx      # Date presets, range fields and period label
│   ├── FinanceNav.tsx        # Mobile tabs and links carrying the selected scope
│   ├── KpiCards.tsx          # Period totals, savings rate and prior-month comparison
│   ├── SpendingRanking.tsx   # Ranked categories and merchants with explicit percentage bases
│   ├── SpendingOverTime.tsx  # Daily or monthly spending vs income (Recharts)
│   ├── SpendingByAccount.tsx # Bar chart by account (Recharts)
│   ├── SpendingHeatmap.tsx   # Calendar and longer-range heatmaps with arrow-key navigation
│   ├── CategoryMovers.tsx    # Categories with highest rise/fall vs previous period
│   ├── CashflowSankey.tsx    # Accessible destination list and expandable diagram
│   ├── TransactionsTable.tsx # Sortable ledger with a compact list below 1200px
│   ├── TransactionDetailModal.tsx # Transaction details, editing and rule creation
│   ├── ImportModal.tsx       # Account selection, grouped review and results
│   ├── ImportLauncher.tsx    # File limits, processing notice and PDF selection
│   ├── InvestmentSnapshotCard.tsx # Investments summary card shown on Home
│   ├── ConfirmDialog.tsx     # Pending-aware confirmation with initial focus on Cancel
│   ├── RuleFormModal.tsx     # Create/edit rule modal
│   ├── CategorySelect.tsx    # Category picker dropdown
│   ├── TagEditor.tsx         # Inline tag editor
│   ├── TagFilterSelect.tsx   # Multi-tag filter selector
│   ├── TagTypeahead.tsx      # Tag typeahead input
│   ├── ColorSwatchPicker.tsx # Color swatch picker for categories/tags
│   └── DateInput.tsx         # Controlled date input
├── contexts/
│   ├── AuthContext.tsx       # Authentication state
│   └── ThemeContext.tsx      # Light/dark/system theme
├── i18n/
│   ├── en.ts                 # English strings
│   ├── es.ts                 # Spanish strings
│   └── index.ts              # i18n helper + Dict interface
├── investments/
│   ├── registry.ts           # Plugin view registry: plugin_id → { icon, name, component }
│   ├── PluginViewWrapper.tsx # Route wrapper that lazy-loads the plugin view
│   └── views/
│       ├── IndexaView.tsx    # Indexa Capital: portfolio KPIs, holdings, evolution, allocation
│       └── FidelityView.tsx  # Fidelity ESPP: KPIs, evolution, lots table, import wizard, reminder
├── pages/
│   ├── LoginPage.tsx         # Login screen
│   ├── SetupPage.tsx         # Initial user setup
│   ├── Dashboard.tsx         # Net worth, monthly result, trend, accounts and investment/mortgage snapshots
│   ├── FinancesOverviewPage.tsx # Filters, period summary, rankings, calendar and linked ledger
│   ├── TransactionsPage.tsx  # Full transaction list with filters
│   ├── AnalyticsPage.tsx     # Tendencias: spending over time, by account, Sankey
│   ├── StatementsPage.tsx    # Extractos: statement import history
│   ├── InvestmentsLandingPage.tsx # Portfolio totals, providers and asset-class allocation
│   ├── RulesPage.tsx         # Rules management
│   ├── CategoriesPage.tsx    # Categories management
│   ├── AccountsPage.tsx      # Accounts management
│   ├── SettingsPage.tsx      # Tags management (settings index redirects here)
│   ├── ConnectorsPage.tsx    # Investment connectors (connect/disconnect Indexa; Fidelity status)
│   ├── AppearancePage.tsx    # Theme & language preferences
│   ├── BackupPage.tsx        # Export/import backup
│   └── AboutPage.tsx         # App version (CalVer), build date, repo/issues/changelog, MIT license
├── whatsNew/                 # Release notes, read state and the version/update indicator
└── utils/
    ├── utils.ts              # Date range helpers (defaultRange, currentMonthRange)
    └── comparison.ts         # previousCalendarMonth helper
```

## Environment variables

| Variable | Values | Description |
|----------|--------|-------------|
| `VITE_USE_MOCK` | `1` / *(empty)* | Enables partial client mocks |
| `VITE_DEMO` | `1` / *(empty)* | Enables the static demo with local MSW handlers |
