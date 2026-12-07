"""alarm rule source columns

Alarms raised by the configurable alarm engine record which rule and device raised them, so the
engine can clear the same alarm when the condition returns to normal.

Revision ID: 0045
Revises: 0044
"""

import sqlalchemy as sa
from alembic import op


revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("alarms", sa.Column("source", sa.String(20), nullable=False, server_default="manual"))
    op.add_column("alarms", sa.Column("rule_key", sa.String(64)))
    op.add_column("alarms", sa.Column("device_id", sa.String(36)))
    op.create_index("ix_alarms_rule_state", "alarms", ["source", "status"])


def downgrade() -> None:
    op.drop_index("ix_alarms_rule_state", table_name="alarms")
    op.drop_column("alarms", "device_id")
    op.drop_column("alarms", "rule_key")
    op.drop_column("alarms", "source")
