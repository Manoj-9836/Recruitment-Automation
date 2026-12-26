"""Keep the latest interview questions for each application and interview stage."""
from alembic import op
import sqlalchemy as sa

revision = "022_recruiter_question_sets"
down_revision = "021_interview_accounts"
branch_labels = None
depends_on = None


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("recruiter_question_sets"):
        op.create_table(
            "recruiter_question_sets",
            sa.Column("candidate_id", sa.String(64), primary_key=True),
            sa.Column("stage", sa.String(2), primary_key=True),
            sa.Column("source_hash", sa.String(64), nullable=False),
            sa.Column("questions", sa.JSON(), nullable=False),
            sa.Column("fallback_reason", sa.String(24), nullable=True),
        )


def downgrade():
    op.drop_table("recruiter_question_sets")
