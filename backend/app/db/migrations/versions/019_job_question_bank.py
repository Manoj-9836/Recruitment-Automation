"""Keep shared assessment questions and their first-use lock on the job."""
from alembic import op
import sqlalchemy as sa

revision = "019_job_question_bank"
down_revision = "018_job_coding_questions"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("jobs"):
        return
    fields = {c["name"] for c in inspector.get_columns("jobs")}
    if "question_bank" not in fields:
        op.add_column("jobs", sa.Column("question_bank", sa.JSON(), nullable=True))
    if "questions_locked" not in fields:
        op.add_column("jobs", sa.Column("questions_locked", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    with op.batch_alter_table("jobs") as batch:
        batch.drop_column("questions_locked")
        batch.drop_column("question_bank")
