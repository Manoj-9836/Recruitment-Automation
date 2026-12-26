"""Persist recruiter scorecards and offer terms."""
from alembic import op
import sqlalchemy as sa

revision = "008_recruiter_decisions"
down_revision = "007_interview_loops"
branch_labels = None
depends_on = None


def upgrade():
    if "recruiter_decisions" not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table("recruiter_decisions",
                        sa.Column("candidate_id", sa.String(64), primary_key=True),
                        sa.Column("kind", sa.String(16), primary_key=True),
                        sa.Column("author", sa.String(255), primary_key=True),
                        sa.Column("content", sa.JSON(), nullable=False))


def downgrade():
    op.drop_table("recruiter_decisions")
