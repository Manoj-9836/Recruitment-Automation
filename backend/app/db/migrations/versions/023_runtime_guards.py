"""Durable queue and concurrency guards. Never guess which duplicate score to discard."""
from alembic import op
import sqlalchemy as sa

revision = "023_runtime_guards"
down_revision = "022_recruiter_question_sets"
branch_labels = depends_on = None


def upgrade():
    bind = op.get_bind()
    if bind.execute(sa.text("SELECT 1 FROM round_scores GROUP BY candidate_id, job_id, round_index HAVING COUNT(*) > 1 LIMIT 1")).first():
        raise RuntimeError("Review duplicate round scores before applying migration 023")
    if not sa.inspect(bind).has_table("work_items"):
        op.create_table("work_items", sa.Column("key", sa.String(255), primary_key=True),
            sa.Column("kind", sa.String(32), nullable=False, index=True),
            sa.Column("payload", sa.JSON(), nullable=False), sa.Column("due", sa.Integer(), index=True),
            sa.Column("attempts", sa.Integer(), nullable=False))
    op.create_index("ix_candidate_email_lower", "candidates", [sa.text("lower(email)")], if_not_exists=True)
    op.create_index("ix_candidate_job_stage", "candidates", ["job_id","pipeline_stage","id"], if_not_exists=True)
    op.create_index("ix_assignment_email_job", "recruiter_assignments", ["email","job_id"], if_not_exists=True)
    op.create_index("uq_round_submission", "round_scores", ["candidate_id","job_id","round_index"], unique=True, if_not_exists=True)


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM work_items LIMIT 1")).first():
        raise RuntimeError("Drain and preserve work items before downgrading")
    for table, name in [("round_scores","uq_round_submission"),("recruiter_assignments","ix_assignment_email_job"),
                        ("candidates","ix_candidate_job_stage"),("candidates","ix_candidate_email_lower")]:
        op.drop_index(name, table_name=table)
    op.drop_table("work_items")
