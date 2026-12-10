"""repair duplicate CUSTCODE values and enforce global uniqueness

Existing rows can contain duplicates because the original backfill preserved
panel prefixes without checking other customers. Keep the first row's code and
give later rows the next available suffix (ABBC, ABBC2, ABBC3, ...).
"""

import sqlalchemy as sa
from alembic import op


revision = "0047"
down_revision = "0046"
branch_labels = None
depends_on = None


def _base(code: str | None, name: str | None) -> str:
    value = code or name or "CUST"
    return "".join(character for character in value if character.isalnum()).upper()[:4] or "CUST"


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT id, name, customer_code FROM customers "
        "WHERE customer_code IS NOT NULL ORDER BY id"
    )).mappings().all()
    used: set[str] = set()
    for row in rows:
        current = (row["customer_code"] or "").strip().upper()
        if current and current not in used:
            code = current
        else:
            base = _base(current, row["name"])
            code, suffix = base, 2
            while code in used:
                code, suffix = f"{base}{suffix}", suffix + 1
            bind.execute(
                sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"),
                {"code": code[:12], "id": row["id"]},
            )
            code = code[:12]
        used.add(code)
    # A unique index works on both PostgreSQL and the SQLite database used by
    # the local test/dev setup, and NULL remains allowed for legacy rows.
    op.create_index("uq_customers_customer_code", "customers", ["customer_code"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_customers_customer_code", table_name="customers")
