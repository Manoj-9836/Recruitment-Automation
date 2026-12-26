"""Store onsite interview plans and protect booked interviewer time."""
from alembic import op
import sqlalchemy as sa

revision = "007_interview_loops"
down_revision = "006_application_identity"
branch_labels = None
depends_on = None


def upgrade():
    existing = sa.inspect(op.get_bind()).get_table_names()
    if "interview_loops" not in existing:
        op.create_table("interview_loops", sa.Column("candidate_id", sa.String(64), primary_key=True),
                        sa.Column("day", sa.String(10), nullable=False), sa.Column("sessions", sa.JSON(), nullable=False),
                        sa.Column("booked", sa.Boolean(), nullable=False), sa.Column("version", sa.Integer(), nullable=False))
    if "interview_reservations" not in existing:
        op.create_table("interview_reservations", sa.Column("day", sa.String(10), primary_key=True),
                        sa.Column("interviewer", sa.Integer(), primary_key=True), sa.Column("quarter", sa.Integer(), primary_key=True),
                        sa.Column("candidate_id", sa.String(64), nullable=False, index=True))


def downgrade():
    op.drop_table("interview_reservations")
    op.drop_table("interview_loops")
