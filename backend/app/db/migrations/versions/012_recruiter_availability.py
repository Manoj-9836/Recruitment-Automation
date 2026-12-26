"""Store recruiter busy time and HR availability alerts."""
import sqlalchemy as sa
from alembic import op

revision = "012_recruiter_availability"
down_revision = "011_recruiter_notices"
branch_labels = None
depends_on = None


def upgrade():
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if "recruiter_availability" not in tables:
        op.create_table(
            "recruiter_availability",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("email", sa.String(254), nullable=False),
            sa.Column("kind", sa.String(8), nullable=False),
            sa.Column("day", sa.String(10), nullable=True),
            sa.Column("weekday", sa.Integer(), nullable=True),
            sa.Column("start_minute", sa.Integer(), nullable=False),
            sa.Column("end_minute", sa.Integer(), nullable=False),
            sa.Column("timezone", sa.String(64), nullable=False),
            sa.Column("label", sa.String(120), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index(
            "ix_recruiter_availability_email",
            "recruiter_availability",
            ["email"],
        )
    if "recruiter_availability_checks" not in tables:
        op.create_table(
            "recruiter_availability_checks",
            sa.Column("email", sa.String(254), primary_key=True),
            sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False),
        )
    if "recruiter_availability_notifications" not in tables:
        op.create_table(
            "recruiter_availability_notifications",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("email", sa.String(254), nullable=False),
            sa.Column("action", sa.String(16), nullable=False),
            sa.Column("label", sa.String(120), nullable=False),
            sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index(
            "ix_recruiter_availability_notifications_email",
            "recruiter_availability_notifications",
            ["email"],
        )


def downgrade():
    op.drop_index("ix_recruiter_availability_notifications_email", table_name="recruiter_availability_notifications")
    op.drop_table("recruiter_availability_notifications")
    op.drop_table("recruiter_availability_checks")
    op.drop_index("ix_recruiter_availability_email", table_name="recruiter_availability")
    op.drop_table("recruiter_availability")
