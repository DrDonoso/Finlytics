"""Propose internal transfers once for the existing ledger, without confirming any."""

import sqlalchemy as sa
from alembic import op

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_transactions_import_run_id", "transactions", ["import_run_id"])
    op.create_index(
        "ix_transactions_transfer_match", "transactions",
        [sa.text("upper(currency)"), "amount", "transaction_date"],
        postgresql_where=sa.text("is_system IS FALSE"),
    )
    op.create_table(
        "transfer_pairs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("debit_id", sa.BigInteger(), sa.ForeignKey("transactions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("credit_id", sa.BigInteger(), sa.ForeignKey("transactions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(10), server_default="pending", nullable=False),
        sa.UniqueConstraint("debit_id", "credit_id", name="uq_transfer_pair"),
        sa.CheckConstraint("debit_id <> credit_id", name="ck_transfer_distinct"),
        sa.CheckConstraint("status IN ('pending', 'confirmed', 'rejected')", name="ck_transfer_status"),
    )
    op.create_index("ix_transfer_credit", "transfer_pairs", ["credit_id"])
    for side in ("debit", "credit"):
        op.create_index(
            f"uq_transfer_{side}", "transfer_pairs", [f"{side}_id"], unique=True,
            postgresql_where=sa.text("status = 'confirmed'"),
        )
    op.execute("""
        INSERT INTO transfer_pairs (debit_id, credit_id)
        SELECT d.id, c.id
          FROM transactions d
          JOIN transactions c ON c.account_id <> d.account_id
               AND upper(c.currency) = upper(d.currency) AND c.amount = -d.amount
               AND c.transaction_date BETWEEN d.transaction_date - 5 AND d.transaction_date + 5
          JOIN accounts a ON a.id = d.account_id
          JOIN accounts b ON b.id = c.account_id
         WHERE d.amount < 0 AND d.is_system IS FALSE AND c.is_system IS FALSE
           AND a.type IN ('bank', 'checking', 'savings')
           AND b.type IN ('bank', 'checking', 'savings')
    """)


def downgrade() -> None:
    op.drop_table("transfer_pairs")
    op.drop_index("ix_transactions_transfer_match", table_name="transactions")
    op.drop_index("ix_transactions_import_run_id", table_name="transactions")
