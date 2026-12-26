"""Store the recruiter's pipeline placement independently of assessment progress."""
from alembic import op
import sqlalchemy as sa

revision = "005_candidate_pipeline_stage"
down_revision = "004_add_interview_meeting_metadata"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "pipeline_stage" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("candidates")}:
        op.add_column("candidates", sa.Column("pipeline_stage", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("candidates", "pipeline_stage")
