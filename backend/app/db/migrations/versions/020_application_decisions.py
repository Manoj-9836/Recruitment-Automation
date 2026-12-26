"""Queue a single decision email per application, independent of candidate deletion."""
import sqlalchemy as sa
from alembic import op

revision = "020_application_decisions"
down_revision = "019_job_question_bank"
branch_labels = None
depends_on = None


def upgrade():
    if sa.inspect(op.get_bind()).has_table("application_decision_notices"):
        return
    op.create_table(
        "application_decision_notices",
        sa.Column("candidate_id", sa.String(64), primary_key=True),
        sa.Column("previous_stage", sa.String(16)),
        sa.Column("recipient", sa.String(255)),
        sa.Column("name", sa.String(255)),
        sa.Column("role", sa.String(255)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("due_at", sa.Integer(), index=True),
    )


def downgrade():
    op.drop_table("application_decision_notices")
