"""Persist safe screening-generation failure details for portal diagnostics."""
from alembic import op
import sqlalchemy as sa

revision = "016_screening_generation_error"
down_revision = "015_incremental_screening_generation"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments"):
        columns = {
            column["name"]
            for column in inspector.get_columns("candidate_screening_assessments")
        }
        if "generation_error" not in columns:
            op.add_column(
                "candidate_screening_assessments",
                sa.Column("generation_error", sa.Text(), nullable=True),
            )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments") and "generation_error" in {
        column["name"]
        for column in inspector.get_columns("candidate_screening_assessments")
    }:
        with op.batch_alter_table("candidate_screening_assessments") as batch:
            batch.drop_column("generation_error")
