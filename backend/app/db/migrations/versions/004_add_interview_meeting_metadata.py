"""add_interview_meeting_metadata

Revision ID: 004_add_interview_meeting_metadata
Revises: 003_add_job_metadata_fields
Create Date: 2026-04-06 10:30:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = "004_add_interview_meeting_metadata"
down_revision = "003_add_job_metadata_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = {col["name"] for col in sa.inspect(op.get_bind()).get_columns("interview_meetings")}
    if "interview_type" not in existing:
        op.add_column("interview_meetings", sa.Column("interview_type", sa.String(length=32), nullable=False, server_default="hr"))
    if "meeting_status" not in existing:
        op.add_column("interview_meetings", sa.Column("meeting_status", sa.String(length=32), nullable=False, server_default="scheduled"))
    if "fullscreen_warnings" not in existing:
        op.add_column("interview_meetings", sa.Column("fullscreen_warnings", sa.Integer(), nullable=False, server_default="0"))
    if "confidence_score" not in existing:
        op.add_column("interview_meetings", sa.Column("confidence_score", sa.Float(), nullable=True))
    if "eye_contact_score" not in existing:
        op.add_column("interview_meetings", sa.Column("eye_contact_score", sa.Float(), nullable=True))
    if "final_score" not in existing:
        op.add_column("interview_meetings", sa.Column("final_score", sa.Float(), nullable=True))
    if "analytics_payload" not in existing:
        op.add_column("interview_meetings", sa.Column("analytics_payload", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("interview_meetings", "analytics_payload")
    op.drop_column("interview_meetings", "final_score")
    op.drop_column("interview_meetings", "eye_contact_score")
    op.drop_column("interview_meetings", "confidence_score")
    op.drop_column("interview_meetings", "fullscreen_warnings")
    op.drop_column("interview_meetings", "meeting_status")
    op.drop_column("interview_meetings", "interview_type")
