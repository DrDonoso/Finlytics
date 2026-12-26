"""SQLAlchemy 2 ORM models for Finlytics.

Table summary
─────────────
accounts                    – one row per bank/broker (BBVA, Indexa Capital, …)
categories                  – taxonomy of spending categories; is_base=True → seed data
import_runs                 – one row per statement-file import; holds import stats
transactions                – core ledger; dedup_hash enforces idempotent ingestion
transfer_pairs              – possible transfers and the owner's decisions, separate from the ledger
category_budgets            – monthly category limits, never snapshots of spending
recurring_payments          – personal billing schedules and dismissed patterns, never ledger rows
tags                        – free-form labels; M:N with transactions via transaction_tags
transaction_tags            – join table for Transaction ↔ Tag many-to-many
investment_connections      – encrypted provider connections (Indexa, Fidelity ESPP, …)
investment_import_runs      – audit trail per CSV import (Fidelity ESPP)
espp_lots                   – immutable tax-lot per ESPP purchase row
price_history               – daily EOD close cache for portfolio valuation
investment_portfolio_cache  – per-connection DB cache for live portfolio data (24h freshness)
assistant_conversations     – chat threads with the finance assistant (per user)
assistant_messages          – user/assistant turns inside a conversation
assistant_usage             – append-only token ledger; survives deleting a conversation
mortgages                   – mortgage loan contract (fixed / variable / mixed)
mortgage_rate_periods       – interest-rate tranches; models all three rate types uniformly
mortgage_bonuses            – linked-product discounts that reduce the effective spread
mortgage_prepayments        – lump-sum overpayments (reduce term or reduce payment)
euribor_rates               – monthly Euribor index series (ECB Data Portal)
revoked_tokens              – session ids ended by logout, kept until the token expires
notification_preferences    – alert types a user muted for push and Telegram
push_subscriptions          – devices that receive push notifications, tied to a session
push_deliveries             – alerts still to be pushed to each device (worker queue)
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Table,
    Text,
    UniqueConstraint,
    false,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from finlytics.contracts import TransferStatus
from finlytics.recurring import BillingInterval


class Base(DeclarativeBase):
    """Shared declarative base for all Finlytics models."""


class User(Base):
    """Single application user for authentication.

    Only one User row is ever created (enforced at the application layer in
    the /api/auth/setup endpoint).  The UNIQUE constraint on ``username``
    acts as a last-resort safety net.
    """

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(150), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    # Every session token carries the version it was minted under; bumping it
    # (password change, "sign out other devices") invalidates all of them.
    token_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    # Ids of the "what's new" notes the user has read (see api/whats_new.py); NULL until the
    # interface records any, which is how a new user skips notes written before they existed.
    whats_new_seen: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))
    budget_alerts_enabled: Mapped[bool] = mapped_column(Boolean, server_default=false())
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<User id={self.id} username={self.username!r}>"


class RevokedToken(Base):
    """A session token ended by logout before its natural expiry.

    A JWT stays cryptographically valid until ``exp``, so deleting the cookie
    alone leaves a copied token usable.  Rows only need to outlive the token
    they name, and are purged once ``expires_at`` has passed.
    """

    __tablename__ = "revoked_tokens"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Account(Base):
    """A bank or brokerage account (e.g. BBVA, Indexa Capital)."""

    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    # IBAN or other account identifier; unique when non-NULL (enforced by partial index).
    account_number: Mapped[str | None] = mapped_column(String(34), nullable=True, unique=True)
    # e.g. "bank", "broker", "savings"
    type: Mapped[str] = mapped_column(String(50), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, server_default="EUR")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    import_runs: Mapped[list[ImportRun]] = relationship(back_populates="account")
    transactions: Mapped[list[Transaction]] = relationship(back_populates="account")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Account id={self.id} name={self.name!r}>"


class Category(Base):
    """Spending / income category.

    is_base=True  → part of the seed taxonomy (canonical; never deleted)
    is_base=False → LLM-proposed or user-created
    """

    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    name_es: Mapped[str | None] = mapped_column(String(100), nullable=True)
    is_base: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    color: Mapped[str] = mapped_column(
        String(7), nullable=False, server_default="#64748b"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    transactions: Mapped[list[Transaction]] = relationship(back_populates="category")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Category id={self.id} name={self.name!r} base={self.is_base}>"


class Tag(Base):
    """Free-form label that can be attached to any transaction (many-to-many).

    Names are stored normalised: stripped and lowercased for dedup consistency
    (e.g. "Luz", " LUZ " → "luz").  This is enforced at the persistence layer
    in ``repository.get_or_create_tag``.

    ``color`` is a 7-character CSS hex string (e.g. "#3b82f6").  New tags get
    the default slate-grey palette entry unless an explicit colour is supplied.
    """

    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    color: Mapped[str] = mapped_column(
        String(7), nullable=False, server_default="#64748b"
    )
    emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Tag id={self.id} name={self.name!r}>"


# ── Many-to-many: Transaction ↔ Tag ──────────────────────────────────────────
# Using a plain Table (not a mapped model) because there are no extra columns.
# FKs use ON DELETE CASCADE so deleting a transaction cleans up its tag links.
transaction_tags = Table(
    "transaction_tags",
    Base.metadata,
    Column(
        "transaction_id",
        BigInteger,
        ForeignKey("transactions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "tag_id",
        Integer,
        ForeignKey("tags.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)
# Index on tag_id so filtering transactions by tag is fast.
Index("ix_transaction_tags_tag_id", transaction_tags.c.tag_id)


class ImportRun(Base):
    """Audit record for a single statement-file import.

    One ImportRun is created per upload; it links every imported Transaction
    back to its source file so imports are fully traceable.
    """

    __tablename__ = "import_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id"), nullable=False
    )
    source_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    # ISO month string, e.g. "2024-01"; optional when period cannot be determined
    period: Mapped[str | None] = mapped_column(String(7), nullable=True)
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    num_parsed: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    num_inserted: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    num_duplicates: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    # Relative filename under settings.upload_dir; None when no PDF was captured.
    source_path: Mapped[str | None] = mapped_column(String(500), nullable=True)

    account: Mapped[Account] = relationship(back_populates="import_runs")
    transactions: Mapped[list[Transaction]] = relationship(back_populates="import_run")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<ImportRun id={self.id} file={self.source_filename!r} "
            f"inserted={self.num_inserted} dupes={self.num_duplicates}>"
        )


class Transaction(Base):
    """An individual financial transaction.

    ``dedup_hash`` is a SHA-256 of (account_id, transaction_date, amount,
    description, detail) and acts as the idempotency key — re-importing the
    same statement never creates duplicates.

    Shared contract with Banner (extractor):
      transaction_date, amount, currency, description, raw_line,
      category, category_confidence, account_ref, balance_after
    """

    __tablename__ = "transactions"
    __table_args__ = (
        # Supports aggregation queries: by account + period
        Index("ix_transactions_account_date", "account_id", "transaction_date"),
        Index("ix_transactions_import_run_id", "import_run_id"),
        # Supports aggregation queries: by category
        Index("ix_transactions_category_id", "category_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id"), nullable=False
    )
    import_run_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("import_runs.id"), nullable=False
    )

    # ── Core financial fields (the shared contract) ───────────────────────────
    transaction_date: Mapped[date] = mapped_column(Date, nullable=False)
    # SIGNED: negative = expense / money out; positive = income / refund
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, server_default="EUR")
    description: Mapped[str] = mapped_column(Text, nullable=False)
    raw_line: Mapped[str | None] = mapped_column(Text, nullable=True)
    category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id"), nullable=True
    )
    category_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    balance_after: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)

    # ── Merchant (normalized brand name from LLM extraction) ─────────────────
    # Nullable; NOT part of dedup_hash so edits never break idempotency.
    merchant: Mapped[str | None] = mapped_column(String(200), nullable=True)

    # ── Detail (non-bold sub-line from statement, e.g. "GCREOCTOPUSENERGY") ──
    # Nullable; IS part of dedup_hash when non-empty so the same concept line
    # with different detail sub-texts produces distinct rows.
    detail: Mapped[str | None] = mapped_column(String(500), nullable=True)

    # ── Idempotency ───────────────────────────────────────────────────────────
    dedup_hash: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True
    )

    # ── System flag ───────────────────────────────────────────────────────────
    # True for synthetic rows created by Finlytics itself (e.g. opening-balance
    # "Saldo inicial" entries).  Excluded from all KPI / flow aggregations so
    # they never distort income or expense totals.
    is_system: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    # ── Relationships ─────────────────────────────────────────────────────────
    account: Mapped[Account] = relationship(back_populates="transactions")
    import_run: Mapped[ImportRun] = relationship(back_populates="transactions")
    category: Mapped[Category | None] = relationship(back_populates="transactions")
    # Tags are loaded lazily by default; use selectinload() for bulk reads.
    # passive_deletes=True defers secondary-table cleanup to the DB-level CASCADE.
    tags: Mapped[list[Tag]] = relationship(
        secondary=transaction_tags,
        lazy="select",
        passive_deletes=True,
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<Transaction id={self.id} date={self.transaction_date} "
            f"amount={self.amount} desc={self.description[:30]!r}>"
        )


Index(
    "ix_transactions_transfer_match",
    func.upper(Transaction.currency), Transaction.amount, Transaction.transaction_date,
    postgresql_where=Transaction.is_system.is_(False),
)


class TransferPair(Base):
    __tablename__ = "transfer_pairs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    debit_id: Mapped[int] = mapped_column(ForeignKey("transactions.id", ondelete="CASCADE"))
    credit_id: Mapped[int] = mapped_column(ForeignKey("transactions.id", ondelete="CASCADE"))
    status: Mapped[TransferStatus] = mapped_column(String(10), server_default="pending")

    __table_args__ = (
        UniqueConstraint("debit_id", "credit_id", name="uq_transfer_pair"),
        CheckConstraint("debit_id <> credit_id", name="ck_transfer_distinct"),
        CheckConstraint("status IN ('pending', 'confirmed', 'rejected')", name="ck_transfer_status"),
        Index("ix_transfer_credit", "credit_id"),
        Index("uq_transfer_debit", "debit_id", unique=True,
              postgresql_where=status == "confirmed", sqlite_where=status == "confirmed"),
        Index("uq_transfer_credit", "credit_id", unique=True,
              postgresql_where=status == "confirmed", sqlite_where=status == "confirmed"),
    )


class CategoryBudget(Base):
    __tablename__ = "category_budgets"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    month: Mapped[date] = mapped_column(Date, primary_key=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), primary_key=True)
    currency: Mapped[str] = mapped_column(String(3))
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))

    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_budget_amount"),
        CheckConstraint(func.extract("day", month) == 1, name="ck_budget_month"),
    )


class RecurringPayment(Base):
    """A user's decision about a billing pattern. Evidence stays in the ledger."""

    __tablename__ = "recurring_payments"
    __table_args__ = (
        UniqueConstraint("user_id", "pattern_key", name="uq_recurring_user_pattern"),
        CheckConstraint("interval_months IN (1, 2, 3, 6, 12)", name="ck_recurring_interval"),
        CheckConstraint("amount > 0", name="ck_recurring_amount"),
        CheckConstraint("reminder_days BETWEEN 0 AND 365", name="ck_recurring_reminder"),
        CheckConstraint(
            "status IN ('active', 'paused', 'ended', 'dismissed')", name="ck_recurring_status"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    pattern_key: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(160))
    match_text: Mapped[str] = mapped_column(String(200))
    currency: Mapped[str] = mapped_column(String(3))
    interval_months: Mapped[BillingInterval] = mapped_column(Integer)
    anchor_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    variable: Mapped[bool] = mapped_column(Boolean)
    reminder_days: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10))
    # Charges for cycles already reviewed when saving the price are history, not new rises.
    reviewed_through: Mapped[date | None] = mapped_column(Date)
    inactive_on: Mapped[date | None] = mapped_column(Date)


class InvestmentConnection(Base):
    """An encrypted connection to an external investment provider.

    One row per discovered provider account.  Multiple accounts from the
    same token share the same ``token_enc`` ciphertext.  Token is NEVER
    stored in plaintext (Romanoff §1).
    """

    __tablename__ = "investment_connections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    plugin_id: Mapped[str] = mapped_column(String(50), nullable=False)
    # active | error | disconnected
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default="active"
    )
    # Masked account label: first3•••last2 (e.g. "PBK•••Z5")
    account_label_masked: Mapped[str | None] = mapped_column(String(50), nullable=True)
    # Fernet ciphertext of the provider API token — NEVER the plaintext.
    # NULL for statement-import providers (e.g. Fidelity ESPP) that have no API token.
    token_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<InvestmentConnection id={self.id} plugin={self.plugin_id!r} "
            f"mask={self.account_label_masked!r} status={self.status!r}>"
        )


class InvestmentImportRun(Base):
    """Audit trail for a single Fidelity ESPP CSV import.

    file_hash (sha256 of raw file bytes) is unique per connection — re-uploading the same
    file is detected here at the file level before touching espp_lots.
    """

    __tablename__ = "investment_import_runs"
    __table_args__ = (
        UniqueConstraint("connection_id", "file_hash", name="uq_investment_import_runs_connection_file"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    connection_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("investment_connections.id", ondelete="CASCADE"),
        nullable=False,
    )
    # SHA-256 hex digest of the raw file bytes — file-level idempotency key
    file_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source_currency: Mapped[str] = mapped_column(String(3), nullable=False)
    lots_inserted: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    lots_skipped: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0"
    )
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<InvestmentImportRun id={self.id} conn={self.connection_id} "
            f"inserted={self.lots_inserted} skipped={self.lots_skipped}>"
        )


class EsppLot(Base):
    """An immutable ESPP tax-lot record — one row per CSV purchase row.

    The dedup key includes the connection, dates, shares, source and ordinal,
    never a monetary amount or display currency.

    INSERT ON CONFLICT (dedup_hash) DO NOTHING makes re-imports idempotent.
    share_source: 'SP' = stock purchase, 'DO' = dividend reinvestment.
    source_currency: USD for new imports; legacy currencies are preserved until reset.
    """

    __tablename__ = "espp_lots"
    __table_args__ = (
        Index("ix_espp_lots_connection_purchase", "connection_id", "purchase_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    connection_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("investment_connections.id", ondelete="CASCADE"),
        nullable=False,
    )
    ticker: Mapped[str] = mapped_column(
        String(10), nullable=False, server_default="MSFT"
    )
    purchase_date: Mapped[date] = mapped_column(Date, nullable=False)
    grant_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    shares: Mapped[Decimal] = mapped_column(Numeric(18, 8), nullable=False)
    cost_basis: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    cost_basis_per_share: Mapped[Decimal] = mapped_column(
        Numeric(18, 6), nullable=False
    )
    # Currency of cost_basis values (from CSV footer, e.g. 'EUR')
    source_currency: Mapped[str] = mapped_column(String(3), nullable=False)
    # 'SP' = stock purchase | 'DO' = dividend reinvestment
    share_source: Mapped[str] = mapped_column(String(2), nullable=False)
    holding_period: Mapped[str | None] = mapped_column(String(50), nullable=True)
    dedup_ordinal: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    dedup_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<EsppLot id={self.id} ticker={self.ticker!r} "
            f"date={self.purchase_date} shares={self.shares}>"
        )


class PriceHistory(Base):
    """Daily EOD close price for a ticker, with EUR/USD FX rate.

    Serves two purposes:
    (1) On-request price cache: fetch from Stooq / yfinance, store here.
    (2) Historical series: used by the evolution endpoint to compute
        value_eur(d) = shares_held(d) × close_usd(d) × fx_eur_usd(d).

    close_eur is a derived field computed at insert time:
        close_eur = close_usd × fx_eur_usd
    UNIQUE(ticker, price_date) → INSERT ON CONFLICT DO NOTHING for idempotent backfill.
    """

    __tablename__ = "price_history"
    __table_args__ = (
        UniqueConstraint("ticker", "price_date", name="uq_price_history_ticker_date"),
        Index("ix_price_history_ticker_date", "ticker", "price_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(10), nullable=False)
    price_date: Mapped[date] = mapped_column(Date, nullable=False)
    close_usd: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    fx_eur_usd: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    # Derived: close_usd × fx_eur_usd — stored for query efficiency
    close_eur: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<PriceHistory ticker={self.ticker!r} date={self.price_date} "
            f"close_usd={self.close_usd} close_eur={self.close_eur}>"
        )


class InvestmentPortfolioCache(Base):
    """Per-connection DB cache for the live-fetched NormalizedPortfolio.

    One row per InvestmentConnection (connection_id UNIQUE).
    payload stores the JSON-serialised NormalizedPortfolio so the
    /portfolio endpoint can return immediately without hitting the
    Indexa API on every page load.

    Cache freshness: ~24 h (_CACHE_MAX_AGE in investments/service.py).
    Stale entries are served immediately while a FastAPI BackgroundTask
    re-fetches from Indexa and updates the row asynchronously.
    ON DELETE CASCADE cleans up the row when the parent connection is deleted.
    """

    __tablename__ = "investment_portfolio_cache"
    __table_args__ = (
        UniqueConstraint("connection_id", name="uq_portfolio_cache_connection_id"),
        Index("ix_portfolio_cache_connection_id", "connection_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    connection_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("investment_connections.id", ondelete="CASCADE"),
        nullable=False,
    )
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<InvestmentPortfolioCache connection_id={self.connection_id} "
            f"fetched_at={self.fetched_at}>"
        )


class Rule(Base):
    """User-defined rule for deterministic transaction categorisation.

    Rules are evaluated in ascending (priority, id) order — lower priority
    integer = matched first.  The first matching rule wins (no fall-through).

    Match criteria (all AND-ed with description_mode/value):
      amount_sign, account_ref, currency — each null = wildcard.

    Actions: set_category, set_merchant, add_tags override AI output.
    skip_ai = True removes the line from the LLM call entirely (Phase 2).
    Validation: skip_ai=True requires set_category to be non-null.
    """

    __tablename__ = "rules"
    __table_args__ = (
        Index("ix_rules_priority_id", "priority", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False, server_default="100")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")

    # ── Match criteria ────────────────────────────────────────────────────────
    # description_mode: contains | starts_with | exact | regex
    description_mode: Mapped[str] = mapped_column(String(20), nullable=False)
    description_value: Mapped[str] = mapped_column(Text, nullable=False)
    amount_sign: Mapped[str | None] = mapped_column(String(10), nullable=True)
    # Magnitude filters (abs-value comparison, sign-agnostic). Each is independent;
    # either, both, or neither may be set.  Semantics: abs(tx.amount) >= amount_min
    # and abs(tx.amount) <= amount_max.  Both must be >= 0 when set.
    amount_min: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    amount_max: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    account_ref: Mapped[str | None] = mapped_column(String(100), nullable=True)
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    # detail_mode / detail_value mirror description_mode/value but match against
    # Transaction.detail (the non-bold sub-line).  Both null = no detail filter.
    detail_mode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    detail_value: Mapped[str | None] = mapped_column(String(500), nullable=True)

    # ── Actions ───────────────────────────────────────────────────────────────
    set_category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    set_merchant: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # JSON array of tag name strings; empty list = no tags to add.
    add_tags: Mapped[list] = mapped_column(JSON, nullable=False, server_default=text("'[]'"))
    skip_ai: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")

    # ── Metadata ──────────────────────────────────────────────────────────────
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Rule id={self.id} name={self.name!r} priority={self.priority}>"


# ── Notifications ─────────────────────────────────────────────────────────────

class Notification(Base):
    """A detected notification for a user.

    Rows are upserted by (user_id, dedup_key) — one row per standing condition.
    read_at / dismissed_at survive detector re-evaluations (never cleared on
    upsert). resolved_at is set when the condition is no longer detected; the
    row is kept so Telegram never re-sends a delivered notification.

    dedup_key examples:
      statement:missing:2026-06:acct-3   — one per (account × month)
      espp:overdue:2026-Q2               — one per ESPP quarter
    """

    __tablename__ = "notifications"
    __table_args__ = (
        UniqueConstraint("user_id", "dedup_key", name="uq_notifications_user_dedup"),
        Index("ix_notifications_user_id", "user_id"),
        Index("ix_notifications_user_read", "user_id", "read_at"),
        Index("ix_notifications_user_status", "user_id", "dismissed_at", "resolved_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # "statement" | "espp" | …
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    # "missing_statement" | "espp_overdue" | …
    type: Mapped[str] = mapped_column(String(50), nullable=False)
    # "info" | "warning"
    severity: Mapped[str] = mapped_column(String(20), nullable=False, server_default="info")
    # stable identity key — never changes for the same condition instance
    dedup_key: Mapped[str] = mapped_column(String(200), nullable=False)
    # i18n key + args for the notification title (rendered on the frontend)
    title_key: Mapped[str] = mapped_column(String(100), nullable=False)
    title_args: Mapped[dict] = mapped_column(JSON, nullable=False, server_default=text("'{}'"))
    # optional body text (i18n key + args)
    body_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    body_args: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # frontend route to navigate on click (e.g. "/finances?account_id=3")
    action_link: Mapped[str | None] = mapped_column(String(500), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # state columns — null means unset; dismissed_at / read_at survive upserts
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # set by auto-resolve when the condition is no longer detected; row is kept
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Notification id={self.id} user={self.user_id} key={self.dedup_key!r}>"


class NotificationChannel(Base):
    """Encrypted notification delivery channel config (e.g. Telegram).

    config_enc stores a Fernet-encrypted JSON blob {bot_token, chat_id}.
    label is a human-readable masked display name (e.g. "Telegram · ••••1234").
    NEVER log or return config_enc; never return bot_token.
    """

    __tablename__ = "notification_channels"
    __table_args__ = (
        UniqueConstraint("user_id", "channel", name="uq_notification_channels_user_type"),
        Index("ix_notification_channels_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # "telegram" (extensible to future channels)
    channel: Mapped[str] = mapped_column(String(50), nullable=False)
    # Fernet ciphertext of JSON {bot_token, chat_id} — NEVER the plaintext
    config_enc: Mapped[str] = mapped_column(Text, nullable=False)
    # Masked display label for the UI (e.g. "Telegram · ••••1234")
    label: Mapped[str | None] = mapped_column(String(100), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<NotificationChannel id={self.id} user={self.user_id} channel={self.channel!r}>"


class NotificationDelivery(Base):
    """Delivery audit log for a single notification × channel send attempt.

    UNIQUE(notification_id, channel) is the idempotency guard that prevents
    double-sending: before sending, INSERT-or-skip on this constraint.
    """

    __tablename__ = "notification_deliveries"
    __table_args__ = (
        UniqueConstraint("notification_id", "channel", name="uq_notification_delivery"),
        Index("ix_notification_deliveries_notification_id", "notification_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    notification_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("notifications.id", ondelete="CASCADE"), nullable=False
    )
    # "telegram" (matches NotificationChannel.channel)
    channel: Mapped[str] = mapped_column(String(50), nullable=False)
    # "sent" | "failed"
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<NotificationDelivery id={self.id} notif={self.notification_id} "
            f"channel={self.channel!r} status={self.status!r}>"
        )


class NotificationPreference(Base):
    """Whether one alert type (a detector's ``source``) leaves the app, by push or Telegram.

    No row means it does: every type is on until the user turns it off. The in-app
    bell always lists every alert, whatever is chosen here.
    """

    __tablename__ = "notification_preferences"

    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    source: Mapped[str] = mapped_column(String(50), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False)


class PushSubscription(Base):
    """A browser or installed app that receives push notifications (Web Push).

    It belongs to the session that registered it: signing out there deletes it,
    and a ``token_version`` behind the user's (password change, "sign out other
    devices") pauses it until the device signs in again and registers anew. The
    endpoint is an address of the browser's push service and is never logged.
    """

    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
        Index("ix_push_subscriptions_user_id", "user_id"),
        Index("ix_push_subscriptions_session_jti", "session_jti"),
        CheckConstraint("locale IN ('es', 'en')", name="ck_push_subscriptions_locale"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    token_version: Mapped[int] = mapped_column(Integer, nullable=False)
    session_jti: Mapped[str] = mapped_column(String(64), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(2048), nullable=False)
    p256dh: Mapped[str] = mapped_column(String(100), nullable=False)
    auth: Mapped[str] = mapped_column(String(40), nullable=False)
    # The origin the device uses Finlytics from: the pages a notification opens.
    origin: Mapped[str] = mapped_column(String(255), nullable=False)
    locale: Mapped[str] = mapped_column(String(2), nullable=False)
    # Notifications in a row its push service refused; reset by a delivery.
    failures: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<PushSubscription id={self.id} user={self.user_id}>"


class PushDelivery(Base):
    """An alert still to be pushed to one device: the push worker's durable queue.

    Queued in the transaction that creates the alert, deleted once delivered or
    dropped. A round claims a row by moving ``next_attempt_at`` past its lease
    before sending, so another worker skips it and a send lost in a crash is
    tried again once the lease expires.
    """

    __tablename__ = "push_deliveries"
    __table_args__ = (
        UniqueConstraint("subscription_id", "notification_id", name="uq_push_deliveries_target"),
        Index("ix_push_deliveries_next_attempt_at", "next_attempt_at"),
        Index("ix_push_deliveries_notification_id", "notification_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    subscription_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("push_subscriptions.id", ondelete="CASCADE"), nullable=False
    )
    notification_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("notifications.id", ondelete="CASCADE"), nullable=False
    )
    attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# ── Finance assistant ─────────────────────────────────────────────────────────

class ImportSummarySettings(Base):
    __tablename__ = "import_summary_settings"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    channel_id: Mapped[int | None] = mapped_column(
        ForeignKey("notification_channels.id", ondelete="SET NULL")
    )
    language: Mapped[str] = mapped_column(String(2), default="en", server_default="en")


class ImportSummaryJob(Base):
    """A committed import's analysis and delivery, never a detector notification."""

    __tablename__ = "import_summary_jobs"
    __table_args__ = (
        UniqueConstraint("user_id", "import_run_id", name="uq_import_summary_user_run"),
        Index("ix_import_summary_jobs_due", "status", "next_attempt_at"),
        Index("ix_import_summary_jobs_user", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    import_run_id: Mapped[int | None] = mapped_column(
        ForeignKey("import_runs.id", ondelete="SET NULL")
    )
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL")
    )
    channel_id: Mapped[int | None] = mapped_column(
        ForeignKey("notification_channels.id", ondelete="SET NULL")
    )
    channel_version: Mapped[str] = mapped_column(String(64))
    account_name: Mapped[str] = mapped_column(String(100))
    from_date: Mapped[date] = mapped_column(Date)
    to_date: Mapped[date] = mapped_column(Date)
    language: Mapped[str] = mapped_column(String(2))
    status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending")
    generation_attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    delivery_attempts: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    claim_token: Mapped[str | None] = mapped_column(String(36))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    message_text: Mapped[str | None] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ImportSummaryAttempt(Base):
    """Usage survives source deletion and is attributed to the provider-call date."""

    __tablename__ = "import_summary_attempts"
    __table_args__ = (
        Index("ix_import_summary_attempts_user_date", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("import_summary_jobs.id", ondelete="CASCADE"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    prompt_tokens: Mapped[int | None] = mapped_column(Integer)
    completion_tokens: Mapped[int | None] = mapped_column(Integer)
    total_tokens: Mapped[int | None] = mapped_column(Integer)
    answered: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class AssistantSettings(Base):
    """Per-user assistant configuration, editable from the UI.

    Every column is nullable and means "fall back to the shipped default".
    That keeps an emptied field in the UI going back to the shipped value
    instead of the first save silently freezing today's defaults into the
    database.

    ``custom_instructions`` is APPENDED to the system prompt.  ``system_prompt``
    REPLACES it outright — this is a self-hosted app and its owner may have good
    reason to rewrite it. Null means "use the shipped default", so clearing the
    field restores it instead of sending an empty system message.
    """

    __tablename__ = "assistant_settings"
    __table_args__ = (
        UniqueConstraint("user_id", name="uq_assistant_settings_user"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    custom_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Full replacement for the shipped prompt; null = use the default.
    system_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    rate_limit_messages: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rate_limit_window_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Hard stop on spend for the calendar month. Null means no cap.
    monthly_token_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<AssistantSettings id={self.id} user={self.user_id}>"


class AssistantConversation(Base):
    """A chat thread between a user and the finance assistant.

    Scoped per user like notifications, even though the ledger itself is global
    (Transaction has no user_id): a conversation is personal context, not data.

    ``title`` is derived from the first user message, never generated by a
    second LLM call — that would double the cost of starting a thread.
    """

    __tablename__ = "assistant_conversations"
    __table_args__ = (
        Index("ix_assistant_conversations_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    messages: Mapped[list[AssistantMessage]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
        order_by="AssistantMessage.id",
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<AssistantConversation id={self.id} user={self.user_id} title={self.title!r}>"


class AssistantMessage(Base):
    """One turn in an assistant conversation.

    Only ``user`` and ``assistant`` roles are stored. Tool round-trips are NOT
    persisted as rows and are never replayed into the model on a later turn:
    doing so would grow the token bill without bound and let the assistant
    answer a *new* question from a *previous* query's results. ``tool_calls``
    keeps a JSON audit trail of what was queried purely so the UI can show it.
    """

    __tablename__ = "assistant_messages"
    __table_args__ = (
        Index("ix_assistant_messages_conversation_id", "conversation_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    conversation_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("assistant_conversations.id", ondelete="CASCADE"), nullable=False
    )
    # "user" | "assistant"
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # [{"name": "get_spending_by_category", "arguments": {...}}, …] — audit only
    tool_calls: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # Token usage for the whole turn, summed across the several provider calls a
    # tool round-trip makes. A turn's cost sits on exactly one row: its answer,
    # or — when it failed or was stopped before answering — the question that
    # opened it, because the calls that did finish were billed all the same.
    # Display only: budgets and reports read ``assistant_usage``, which outlives
    # the conversation. Nullable because not every provider reports usage.
    prompt_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    completion_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    conversation: Mapped[AssistantConversation] = relationship(back_populates="messages")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<AssistantMessage id={self.id} conv={self.conversation_id} role={self.role!r}>"


class AssistantUsage(Base):
    """Append-only token ledger: one row per billed assistant turn.

    The monthly budget and the usage report read this table, never the
    messages. Deleting a conversation cascades its messages away, so counting
    them would hand back the tokens that conversation spent — deleting a thread
    would reset the cap. ``conversation_id`` is kept only for reference and is
    nulled when the thread goes.
    """

    __tablename__ = "assistant_usage"
    __table_args__ = (
        Index("ix_assistant_usage_user_created", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    conversation_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("assistant_conversations.id", ondelete="SET NULL"), nullable=True
    )
    prompt_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    completion_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # False when the turn failed, hit the iteration cap or was stopped.
    answered: Mapped[bool] = mapped_column(Boolean, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<AssistantUsage id={self.id} user={self.user_id} total={self.total_tokens}>"


# ── Mortgage ─────────────────────────────────────────────────────────────────

class Mortgage(Base):
    """A mortgage loan contract.

    The contract row holds only what never changes over the life of the loan.
    Interest conditions live in ``mortgage_rate_periods`` so that fixed,
    variable and mixed mortgages are all expressed with the same structure:

        fixed     → 1 period  kind='fixed'
        variable  → 1 period  kind='variable'
        mixed     → 1 period  kind='fixed'  +  1 period  kind='variable'

    ``linked_account_id`` / ``linked_category_id`` are OPTIONAL.  When set, the
    reconciliation endpoint compares the theoretical schedule against the real
    transactions charged in that account/category.  When NULL the mortgage
    behaves as a pure amortization calculator.

    ``include_in_net_worth`` gates whether the outstanding debt and the
    property value participate in the Dashboard net-worth KPI.
    """

    __tablename__ = "mortgages"
    __table_args__ = (
        Index("ix_mortgages_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    lender: Mapped[str | None] = mapped_column(String(100), nullable=True)
    initial_principal: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    # Date of the first instalment. When signature_date is set and earlier, this
    # is the interest-only opening charge and capital starts amortizing a month
    # later.
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    # Date the deed was signed. Optional: without it the loan is modelled as
    # amortizing from the first charge, which is what most calculators assume.
    signature_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    term_months: Mapped[int] = mapped_column(Integer, nullable=False)
    payment_day: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    # 'fixed' | 'variable' | 'mixed'
    rate_type: Mapped[str] = mapped_column(String(10), nullable=False)
    # 'french' is the only system supported in v1
    amortization_system: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default="french"
    )
    linked_account_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    linked_category_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    property_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    property_value_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    include_in_net_worth: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("true")
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    rate_periods: Mapped[list[MortgageRatePeriod]] = relationship(
        back_populates="mortgage",
        cascade="all, delete-orphan",
        order_by="MortgageRatePeriod.start_month",
    )
    bonuses: Mapped[list[MortgageBonus]] = relationship(
        back_populates="mortgage", cascade="all, delete-orphan"
    )
    prepayments: Mapped[list[MortgagePrepayment]] = relationship(
        back_populates="mortgage",
        cascade="all, delete-orphan",
        order_by="MortgagePrepayment.payment_date",
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<Mortgage id={self.id} name={self.name!r} "
            f"principal={self.initial_principal} type={self.rate_type!r}>"
        )


class MortgageRatePeriod(Base):
    """One interest-rate tranche of a mortgage.

    ``start_month`` is a 0-based offset from the first instalment, so tranches
    are independent of calendar dates and survive a change of ``start_date``.

    For ``kind='variable'`` the applied annual rate at each review is:

        rate = euribor(review_date − review_lag_months) + spread − Σ active bonuses

    clamped to [floor_rate, cap_rate] when those are set.  ``review_lag_months``
    defaults to 2 because Spanish deeds typically apply the index published two
    months before the review date, but it varies by contract.
    """

    __tablename__ = "mortgage_rate_periods"
    __table_args__ = (
        Index("ix_mortgage_rate_periods_mortgage_id", "mortgage_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mortgage_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("mortgages.id", ondelete="CASCADE"), nullable=False
    )
    start_month: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    # 'fixed' | 'variable'
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    # Annual nominal rate (TIN) as a percentage, e.g. 3.25 = 3.25%
    fixed_rate: Mapped[Decimal | None] = mapped_column(Numeric(8, 5), nullable=True)
    index_name: Mapped[str | None] = mapped_column(String(20), nullable=True)
    spread: Mapped[Decimal | None] = mapped_column(Numeric(8, 5), nullable=True)
    review_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    review_lag_months: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="2"
    )
    floor_rate: Mapped[Decimal | None] = mapped_column(Numeric(8, 5), nullable=True)
    cap_rate: Mapped[Decimal | None] = mapped_column(Numeric(8, 5), nullable=True)

    mortgage: Mapped[Mortgage] = relationship(back_populates="rate_periods")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<MortgageRatePeriod id={self.id} mortgage={self.mortgage_id} "
            f"start_month={self.start_month} kind={self.kind!r}>"
        )


class MortgageBonus(Base):
    """A linked product (home/life insurance, payroll…) that discounts the rate.

    ``spread_reduction`` is subtracted from the applied annual rate while the
    bonus is active.  ``annual_cost`` records what the product actually costs,
    so the UI can show whether the discount is worth it.
    """

    __tablename__ = "mortgage_bonuses"
    __table_args__ = (
        Index("ix_mortgage_bonuses_mortgage_id", "mortgage_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mortgage_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("mortgages.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    spread_reduction: Mapped[Decimal] = mapped_column(
        Numeric(8, 5), nullable=False, server_default="0"
    )
    annual_cost: Mapped[Decimal] = mapped_column(
        Numeric(18, 2), nullable=False, server_default="0"
    )
    active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("true")
    )
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    mortgage: Mapped[Mortgage] = relationship(back_populates="bonuses")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<MortgageBonus id={self.id} name={self.name!r} "
            f"reduction={self.spread_reduction}>"
        )


class MortgagePrepayment(Base):
    """A lump-sum overpayment applied on top of a scheduled instalment.

    mode='reduce_term'    → instalment unchanged, remaining term shortens
    mode='reduce_payment' → term unchanged, instalment is recomputed
    """

    __tablename__ = "mortgage_prepayments"
    __table_args__ = (
        Index("ix_mortgage_prepayments_mortgage_date", "mortgage_id", "payment_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mortgage_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("mortgages.id", ondelete="CASCADE"), nullable=False
    )
    payment_date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    # 'reduce_term' | 'reduce_payment'
    mode: Mapped[str] = mapped_column(String(20), nullable=False)
    fee: Mapped[Decimal] = mapped_column(
        Numeric(18, 2), nullable=False, server_default="0"
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    mortgage: Mapped[Mortgage] = relationship(back_populates="prepayments")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<MortgagePrepayment id={self.id} date={self.payment_date} "
            f"amount={self.amount} mode={self.mode!r}>"
        )


class EuriborRate(Base):
    """Monthly average of a reference index, sourced from the ECB Data Portal.

    ``period`` is the first day of the month the average belongs to.
    UNIQUE(index_name, period) makes the backfill/top-up idempotent via
    INSERT ... ON CONFLICT, mirroring ``price_history``.
    """

    __tablename__ = "euribor_rates"
    __table_args__ = (
        UniqueConstraint("index_name", "period", name="uq_euribor_rates_index_period"),
        Index("ix_euribor_rates_index_period", "index_name", "period"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    index_name: Mapped[str] = mapped_column(String(20), nullable=False)
    period: Mapped[date] = mapped_column(Date, nullable=False)
    # Annual rate as a percentage, e.g. 2.855 = 2.855%
    rate: Mapped[Decimal] = mapped_column(Numeric(8, 5), nullable=False)
    source: Mapped[str] = mapped_column(String(20), nullable=False, server_default="ecb")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<EuriborRate index={self.index_name!r} period={self.period} "
            f"rate={self.rate}>"
        )
