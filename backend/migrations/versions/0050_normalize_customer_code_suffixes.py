"""normalize duplicate suffixes to start at 2"""

import sqlalchemy as sa
from alembic import op

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, name, customer_code FROM customers ORDER BY id")).mappings().all()
    for index, row in enumerate(rows, start=1):
        bind.execute(sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"), {"code": f"T{index:03d}", "id": row["id"]})
    used: set[str] = set()
    for row in rows:
        base = "".join(ch for ch in (row["name"] or "CUST") if ch.isalnum()).upper()[:4] or "CUST"
        code = base if base not in used else ""
        for suffix in range(2, 10):
            if code:
                break
            candidate = f"{base[:3]}{suffix}"
            if candidate not in used:
                code = candidate
        if not code:
            raise RuntimeError(f"Unable to normalize customer code for {row['id']}")
        bind.execute(sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"), {"code": code, "id": row["id"]})
        used.add(code)


def downgrade() -> None:
    pass
