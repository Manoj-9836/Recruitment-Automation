"""One-time recruiter setup and durable role notifications."""
import sqlalchemy as sa
from alembic import op

revision = "011_recruiter_notices"
down_revision = "010_recruiter_assignments"
branch_labels = None
depends_on = None


def upgrade():
    tables = sa.inspect(op.get_bind()).get_table_names()
    if "recruiter_invites" not in tables:
        op.create_table("recruiter_invites",
            sa.Column("email", sa.String(254), primary_key=True),
            sa.Column("digest", sa.String(64), unique=True, nullable=False),
            sa.Column("expires", sa.Integer, nullable=False))
    if "recruiter_notices" not in tables:
        op.create_table("recruiter_notices",
            sa.Column("job_id", sa.String(64), sa.ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("email", sa.String(254), primary_key=True),
            sa.Column("signature", sa.String(64), nullable=False),
            sa.Column("status", sa.String(16), nullable=False))


def downgrade():
    op.drop_table("recruiter_notices")
    op.drop_table("recruiter_invites")
