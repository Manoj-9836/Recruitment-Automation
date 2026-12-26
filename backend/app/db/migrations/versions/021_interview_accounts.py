"""Personal OAuth grants. Never assign the old global credentials to a user."""
from alembic import op
import sqlalchemy as sa

revision = "021_interview_accounts"
down_revision = "020_application_decisions"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("connected_accounts"):
        op.create_table("connected_accounts",
            sa.Column("owner", sa.String(280), primary_key=True),
            sa.Column("provider", sa.String(16), primary_key=True),
            sa.Column("account_email", sa.String(255), nullable=False),
            sa.Column("refresh_token", sa.Text(), nullable=False),
            sa.Column("access_token", sa.Text(), nullable=False),
            sa.Column("expires", sa.Integer(), nullable=False))
    if not inspector.has_table("connection_requests"):
        op.create_table("connection_requests",
            sa.Column("state_hash", sa.String(64), primary_key=True),
            sa.Column("browser_hash", sa.String(64), nullable=False),
            sa.Column("owner", sa.String(280), nullable=False),
            sa.Column("provider", sa.String(16), nullable=False),
            sa.Column("expires", sa.Integer(), nullable=False))


def downgrade():
    op.drop_table("connection_requests")
    op.drop_table("connected_accounts")
