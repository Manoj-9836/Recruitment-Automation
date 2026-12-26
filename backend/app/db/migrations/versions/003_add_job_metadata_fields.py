"""add_job_metadata_fields

Revision ID: 003_add_job_metadata_fields
Revises: 002_create_round_scores
Create Date: 2026-04-05 16:30:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = "003_add_job_metadata_fields"
down_revision = "002_create_round_scores"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = {col["name"] for col in sa.inspect(op.get_bind()).get_columns("jobs")}
    if "department" not in existing:
        op.add_column("jobs", sa.Column("department", sa.String(length=128), nullable=True))
    if "location" not in existing:
        op.add_column("jobs", sa.Column("location", sa.String(length=255), nullable=True))
    if "work_type" not in existing:
        op.add_column("jobs", sa.Column("work_type", sa.String(length=64), nullable=True))
    if "experience_min" not in existing:
        op.add_column("jobs", sa.Column("experience_min", sa.Integer(), nullable=True))
    if "experience_max" not in existing:
        op.add_column("jobs", sa.Column("experience_max", sa.Integer(), nullable=True))
    if "salary_currency" not in existing:
        op.add_column("jobs", sa.Column("salary_currency", sa.String(length=16), nullable=True))
    if "salary_min" not in existing:
        op.add_column("jobs", sa.Column("salary_min", sa.Integer(), nullable=True))
    if "salary_max" not in existing:
        op.add_column("jobs", sa.Column("salary_max", sa.Integer(), nullable=True))
    if "application_deadline" not in existing:
        op.add_column("jobs", sa.Column("application_deadline", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("jobs", "application_deadline")
    op.drop_column("jobs", "salary_max")
    op.drop_column("jobs", "salary_min")
    op.drop_column("jobs", "salary_currency")
    op.drop_column("jobs", "experience_max")
    op.drop_column("jobs", "experience_min")
    op.drop_column("jobs", "work_type")
    op.drop_column("jobs", "location")
    op.drop_column("jobs", "department")
