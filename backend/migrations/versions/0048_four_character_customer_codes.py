"""limit CUSTCODE values to four characters"""

import sqlalchemy as sa
from alembic import op

revision = "0048"
down_revision = "0047"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT id, name, customer_code FROM customers "
        "WHERE customer_code IS NOT NULL ORDER BY id"
    )).mappings().all()
    # Move every value out of the way first because 0047 already installed a
    # unique index and a direct swap can otherwise collide mid-migration.
    for index, row in enumerate(rows, start=1):
        bind.execute(
            sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"),
            # Keep the temporary value within the final VARCHAR(4) limit so
            # the migration can still shrink the column after an interrupted run.
            {"code": f"T{index:03d}", "id": row["id"]},
        )
    used: set[str] = set()
    for row in rows:
        original = (row["customer_code"] or "").strip().upper()
        source = row["name"] if original.startswith(("TMP", "T")) else (original or row["name"] or "CUST")
        base = "".join(ch for ch in source if ch.isalnum()).upper()[:4] or "CUST"
        code = base if base not in used else ""
        if not code:
            for suffix in range(0, 10):
                candidate = f"{base[:3]}{suffix}"
                if candidate not in used:
                    code = candidate
                    break
        if not code:
            for suffix in range(0, 100):
                candidate = f"{base[:2]}{suffix:02d}"
                if candidate not in used:
                    code = candidate
                    break
        if not code:
            raise RuntimeError(f"Unable to allocate four-character CUSTCODE for customer {row['id']}")
        if code != original:
            bind.execute(sa.text("UPDATE customers SET customer_code = :code WHERE id = :id"), {"code": code, "id": row["id"]})
        used.add(code)
    op.alter_column("customers", "customer_code", existing_type=sa.String(length=12), type_=sa.String(length=4), existing_nullable=True)


def downgrade() -> None:
    op.alter_column("customers", "customer_code", existing_type=sa.String(length=4), type_=sa.String(length=12), existing_nullable=True)
