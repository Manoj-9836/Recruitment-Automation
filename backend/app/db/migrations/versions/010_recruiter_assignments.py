"""Recruiter assignments and stable candidate-to-job identity."""
from alembic import op
import sqlalchemy as sa

revision = "010_recruiter_assignments"
down_revision = "009_stage_timing"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "recruiter_assignments" not in inspector.get_table_names():
        op.create_table("recruiter_assignments",
            sa.Column("job_id", sa.String(64), sa.ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("email", sa.String(254), primary_key=True),
            sa.Column("type", sa.String(2), primary_key=True),
            sa.Column("name", sa.String(120), nullable=False))
    if "job_id" not in {c["name"] for c in inspector.get_columns("candidates")}:
        op.add_column("candidates", sa.Column("job_id", sa.String(64)))
        op.execute("UPDATE candidates SET job_id=(SELECT MIN(id) FROM jobs WHERE jobs.title=candidates.job_role HAVING COUNT(*)=1)")


def downgrade():
    op.drop_table("recruiter_assignments")
    op.drop_column("candidates", "job_id")
