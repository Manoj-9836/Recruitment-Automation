"""Add password_hash column to users table

Revision ID: 001_add_password_hash
Revises: 5a268bf2965d
Create Date: 2026-03-20 10:20:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '001_add_password_hash'
down_revision = '5a268bf2965d'
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "password_hash" not in {col["name"] for col in sa.inspect(op.get_bind()).get_columns("users")}:
        op.add_column("users", sa.Column("password_hash", sa.String(255), nullable=False, server_default=""))


def downgrade() -> None:
    # Drop password_hash column
    op.drop_column('users', 'password_hash')
