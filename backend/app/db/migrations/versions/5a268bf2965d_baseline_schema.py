"""baseline_schema

Revision ID: 5a268bf2965d
Revises: 
Create Date: 2026-03-15 11:56:24.095183

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '5a268bf2965d'
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    tables = set(sa.inspect(op.get_bind()).get_table_names())
    if 'candidates' not in tables:
        op.create_table('candidates',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('candidate_name', sa.String(length=255), nullable=False),
        sa.Column('job_id', sa.String(length=64), nullable=True),
        sa.Column('pipeline_stage', sa.String(length=16), nullable=True),
        sa.Column('applied_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('stage_entered_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('gender', sa.String(length=16), nullable=True),
        sa.Column('date_of_birth', sa.String(length=10), nullable=True),
        sa.Column('job_role', sa.String(length=255), nullable=False),
        sa.Column('ats_score', sa.Integer(), nullable=False),
        sa.Column('extracted_skills', sa.JSON(), nullable=False),
        sa.Column('certifications', sa.JSON(), nullable=False),
        sa.Column('achievements', sa.JSON(), nullable=False),
        sa.Column('experience', sa.Text(), nullable=False),
        sa.Column('suitability', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=50), nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('phone', sa.String(length=64), nullable=True),
        sa.Column('location', sa.String(length=255), nullable=True),
        sa.Column('education', sa.JSON(), nullable=True),
        sa.Column('languages', sa.JSON(), nullable=True),
        sa.Column('professional_summary', sa.Text(), nullable=True),
        sa.Column('projects', sa.JSON(), nullable=True),
        sa.Column('zoom_link', sa.Text(), nullable=True),
        sa.Column('linkedin_url', sa.Text(), nullable=True),
        sa.Column('github_url', sa.Text(), nullable=True),
        sa.Column('portfolio_url', sa.Text(), nullable=True),
        sa.Column('current_company', sa.String(length=255), nullable=True),
        sa.Column('profile_photo_url', sa.Text(), nullable=True),
        sa.Column('resume_file_url', sa.Text(), nullable=True),
        sa.Column('authorization_status', sa.String(length=50), nullable=False),
        sa.Column('password_hash', sa.String(length=255), nullable=True),
        sa.PrimaryKeyConstraint('id')
        )
    if 'integration_tokens' not in tables:
        op.create_table('integration_tokens',
        sa.Column('provider', sa.String(length=32), nullable=False),
        sa.Column('refresh_token', sa.Text(), nullable=False),
        sa.Column('access_token', sa.Text(), nullable=True),
        sa.Column('access_expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('account_email', sa.String(length=255), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('provider')
        )
    if 'interview_meetings' not in tables:
        op.create_table('interview_meetings',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('candidate_id', sa.String(length=64), nullable=False),
        sa.Column('candidate_name', sa.String(length=255), nullable=False),
        sa.Column('job_role', sa.String(length=255), nullable=False),
        sa.Column('candidate_email', sa.String(length=255), nullable=False),
        sa.Column('title', sa.String(length=512), nullable=False),
        sa.Column('start_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('end_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('timezone', sa.String(length=64), nullable=False),
        sa.Column('interview_type', sa.String(length=32), nullable=False),
        sa.Column('meeting_status', sa.String(length=32), nullable=False),
        sa.Column('zoom_meeting_id', sa.String(length=64), nullable=True),
        sa.Column('zoom_join_url', sa.Text(), nullable=True),
        sa.Column('google_event_id', sa.String(length=255), nullable=True),
        sa.Column('fullscreen_warnings', sa.Integer(), nullable=False),
        sa.Column('confidence_score', sa.Float(), nullable=True),
        sa.Column('eye_contact_score', sa.Float(), nullable=True),
        sa.Column('final_score', sa.Float(), nullable=True),
        sa.Column('analytics_payload', sa.JSON(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id')
        )
        op.create_index(op.f('ix_interview_meetings_candidate_id'), 'interview_meetings', ['candidate_id'], unique=False)
    if 'jobs' not in tables:
        op.create_table('jobs',
        sa.Column('id', sa.String(length=64), nullable=False),
        sa.Column('title', sa.String(length=255), nullable=False),
        sa.Column('department', sa.String(length=128), nullable=True),
        sa.Column('location', sa.String(length=255), nullable=True),
        sa.Column('work_type', sa.String(length=64), nullable=True),
        sa.Column('experience_min', sa.Integer(), nullable=True),
        sa.Column('experience_max', sa.Integer(), nullable=True),
        sa.Column('salary_currency', sa.String(length=16), nullable=True),
        sa.Column('salary_min', sa.Integer(), nullable=True),
        sa.Column('salary_max', sa.Integer(), nullable=True),
        sa.Column('application_deadline', sa.String(length=32), nullable=True),
        sa.Column('required_ats', sa.Integer(), nullable=False),
        sa.Column('jd_file_name', sa.String(length=255), nullable=False),
        sa.Column('jd_file_url', sa.Text(), nullable=True),
        sa.Column('jd_text', sa.Text(), nullable=True),
        sa.Column('apply_slug', sa.String(length=255), nullable=False),
        sa.Column('is_active', sa.Boolean(), nullable=False),
        sa.Column('interview_rounds', sa.JSON(), nullable=True),
        sa.Column('assessment_plan', sa.JSON(), nullable=False),
        sa.Column('question_bank', sa.JSON(), nullable=True),
        sa.Column('questions_locked', sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column('coding_questions', sa.JSON(), nullable=True),
        sa.PrimaryKeyConstraint('id')
        )
        op.create_index(op.f('ix_jobs_apply_slug'), 'jobs', ['apply_slug'], unique=True)
    if 'users' not in tables:
        op.create_table('users',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('password_hash', sa.String(length=255), nullable=False),
        sa.Column('role', sa.String(length=50), nullable=False),
        sa.PrimaryKeyConstraint('id')
        )
        op.create_index(op.f('ix_users_email'), 'users', ['email'], unique=True)


def downgrade() -> None:
    pass
