"""Persist ordered job screening tests and candidate scorecards."""
from alembic import op
import sqlalchemy as sa

revision = "014_candidate_screening_assessments"
down_revision = "013_candidate_setup_links"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "assessment_plan" not in {column["name"] for column in inspector.get_columns("jobs")}:
        op.add_column(
            "jobs",
            sa.Column(
                "assessment_plan",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[\"aptitude\", \"verbal\", \"coding\"]'"),
            ),
        )
    if not inspector.has_table("candidate_screening_assessments"):
        op.create_table(
            "candidate_screening_assessments",
            sa.Column("candidate_id", sa.String(64), primary_key=True),
            sa.Column("job_id", sa.String(64), primary_key=True),
            sa.Column("status", sa.String(16), nullable=False, server_default="ready"),
            sa.Column("questions", sa.JSON(), nullable=False),
            sa.Column("answers", sa.JSON(), nullable=True),
            sa.Column("scorecard", sa.JSON(), nullable=True),
            sa.Column("ai_analysis", sa.JSON(), nullable=True),
            sa.Column(
                "proctor_signals",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[]'"),
            ),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        )


def downgrade():
    op.drop_table("candidate_screening_assessments")
    with op.batch_alter_table("jobs") as batch:
        batch.drop_column("assessment_plan")
