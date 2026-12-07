"""remove the Zitadel identity column

Sign-in is handled entirely by CPC (email + password + OTP). The Zitadel subject column is no
longer read anywhere; accounts that were created through Zitadel keep their email, role and
assignments and set a password with Forgot password.

Revision ID: 0046
Revises: 0045
"""

import sqlalchemy as sa
from alembic import op


revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if "zitadel_sub" not in {column["name"] for column in inspector.get_columns("users")}:
        return
    # Older databases carry two unique indexes on the column (the named one and MySQL's implicit one).
    for index in inspector.get_indexes("users"):
        if index["column_names"] == ["zitadel_sub"]:
            op.drop_index(index["name"], table_name="users")
    op.drop_column("users", "zitadel_sub")


def downgrade() -> None:
    op.add_column("users", sa.Column("zitadel_sub", sa.String(255), nullable=True))
    op.create_index("ix_users_zitadel_sub", "users", ["zitadel_sub"], unique=True)
