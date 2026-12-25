"""Monthly category limits and the owner's opt-in to threshold alerts."""

import sqlalchemy as sa
from alembic import op

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column(
        "budget_alerts_enabled", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))
    op.create_table(
        "category_budgets",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("month", sa.Date(), primary_key=True),
        sa.Column("category_id", sa.Integer(), sa.ForeignKey("categories.id"), primary_key=True),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.CheckConstraint("amount > 0", name="ck_budget_amount"),
        sa.CheckConstraint("EXTRACT(DAY FROM month) = 1", name="ck_budget_month"),
    )


def downgrade() -> None:
    op.drop_table("category_budgets")
    op.drop_column("users", "budget_alerts_enabled")
