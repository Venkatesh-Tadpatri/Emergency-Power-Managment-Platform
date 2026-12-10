"""sync stored panel PNUMBER prefixes with the customer's CUSTCODE"""

import re

import sqlalchemy as sa
from alembic import op

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None

PNUMBER = re.compile(r"^.*?P(\d+)$", re.IGNORECASE)


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT p.id, p.panel_mqtt_id, c.customer_code "
        "FROM panels p JOIN systems s ON s.id = p.system_id "
        "JOIN customers c ON c.id = s.company_id "
        "WHERE p.panel_mqtt_id IS NOT NULL AND c.customer_code IS NOT NULL"
    )).mappings().all()
    updates: list[tuple[str, str]] = []
    for row in rows:
        match = PNUMBER.match(str(row["panel_mqtt_id"]).strip())
        if match:
            updates.append((row["id"], f"{row['customer_code']}P{match.group(1)}"))
    # Avoid collisions while changing prefixes in place.
    for index, (panel_id, _new_code) in enumerate(updates, start=1):
        bind.execute(sa.text("UPDATE panels SET panel_mqtt_id = :code WHERE id = :id"), {"code": f"__SYNC_{index}__", "id": panel_id})
    for panel_id, new_code in updates:
        bind.execute(sa.text("UPDATE panels SET panel_mqtt_id = :code WHERE id = :id"), {"code": new_code, "id": panel_id})


def downgrade() -> None:
    pass
