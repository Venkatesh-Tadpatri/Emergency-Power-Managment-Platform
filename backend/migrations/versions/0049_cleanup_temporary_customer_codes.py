"""replace any temporary values left by the interrupted four-character repair"""

import sqlalchemy as sa
from alembic import op

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, name, customer_code FROM customers ORDER BY id")).mappings().all()
    used = {row["customer_code"] for row in rows if row["customer_code"] and not str(row["customer_code"]).startswith("TMP")}
    for row in rows:
        if not str(row["customer_code"] or "").startswith(("TMP", "T")):
            continue
        base = "".join(ch for ch in (row["name"] or "CUST") if ch.isalnum()).upper()[:4] or "CUST"
        code = base if base not in used else ""
        for suffix in range(2, 10):
            if code:
                break
            candidate = f"{base[:3]}{suffix}"
            if candidate not in used:
                code = candidate
        if not code:
            raise RuntimeError(f"Unable to repair customer code for {row['id']}")
        bind.execute(sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"), {"code": code, "id": row["id"]})
        used.add(code)


def downgrade() -> None:
    pass
