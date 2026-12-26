"""Persist background screening evaluation failures."""
from alembic import op
import sqlalchemy as sa

revision = "017_screening_evaluation_status"
down_revision = "016_screening_generation_error"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments"):
        columns = {
            column["name"]
            for column in inspector.get_columns("candidate_screening_assessments")
        }
        if "evaluation_error" not in columns:
            op.add_column(
                "candidate_screening_assessments",
                sa.Column("evaluation_error", sa.Text(), nullable=True),
            )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments") and "evaluation_error" in {
        column["name"]
        for column in inspector.get_columns("candidate_screening_assessments")
    }:
        with op.batch_alter_table("candidate_screening_assessments") as batch:
            batch.drop_column("evaluation_error")
