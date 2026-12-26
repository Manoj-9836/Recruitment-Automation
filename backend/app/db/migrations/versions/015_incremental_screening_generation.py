"""Track background generation of the next screening section."""
from alembic import op
import sqlalchemy as sa

revision = "015_incremental_screening_generation"
down_revision = "014_candidate_screening_assessments"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments"):
        columns = {
            column["name"]
            for column in inspector.get_columns("candidate_screening_assessments")
        }
        if "generation_status" not in columns:
            op.add_column(
                "candidate_screening_assessments",
                sa.Column(
                    "generation_status",
                    sa.String(16),
                    nullable=False,
                    server_default="idle",
                ),
            )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("candidate_screening_assessments") and "generation_status" in {
        column["name"]
        for column in inspector.get_columns("candidate_screening_assessments")
    }:
        with op.batch_alter_table("candidate_screening_assessments") as batch:
            batch.drop_column("generation_status")
