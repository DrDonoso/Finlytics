"""User decisions about recurring payments, without generating transactions."""

import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "recurring_payments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("account_id", sa.Integer(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("pattern_key", sa.String(64), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("match_text", sa.String(200), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("interval_months", sa.Integer(), nullable=False),
        sa.Column("anchor_date", sa.Date(), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("variable", sa.Boolean(), nullable=False),
        sa.Column("reminder_days", sa.Integer()),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("reviewed_through", sa.Date()),
        sa.Column("inactive_on", sa.Date()),
        sa.UniqueConstraint("user_id", "pattern_key", name="uq_recurring_user_pattern"),
        sa.CheckConstraint("interval_months IN (1, 2, 3, 6, 12)", name="ck_recurring_interval"),
        sa.CheckConstraint("amount > 0", name="ck_recurring_amount"),
        sa.CheckConstraint("reminder_days BETWEEN 0 AND 365", name="ck_recurring_reminder"),
        sa.CheckConstraint(
            "status IN ('active', 'paused', 'ended', 'dismissed')", name="ck_recurring_status"
        ),
    )


def downgrade() -> None:
    op.drop_table("recurring_payments")
