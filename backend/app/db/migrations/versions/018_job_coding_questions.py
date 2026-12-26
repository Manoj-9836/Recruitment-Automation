"""Store the coding question set shared by a job's candidates."""
from alembic import op
import sqlalchemy as sa

revision = "018_job_coding_questions"
down_revision = "017_screening_evaluation_status"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("jobs") and "coding_questions" not in {
        column["name"] for column in inspector.get_columns("jobs")
    }:
        op.add_column("jobs", sa.Column("coding_questions", sa.JSON(), nullable=True))


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("jobs") and "coding_questions" in {
        column["name"] for column in inspector.get_columns("jobs")
    }:
        with op.batch_alter_table("jobs") as batch:
            batch.drop_column("coding_questions")
