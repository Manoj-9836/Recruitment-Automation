"""create_round_scores

Revision ID: 002_create_round_scores
Revises: 001_add_password_hash
Create Date: 2026-03-25 12:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '002_create_round_scores'
down_revision = '001_add_password_hash'
branch_labels = None
depends_on = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("round_scores"):
        return
    op.create_table(
        'round_scores',
        sa.Column('id', sa.String(length=64), primary_key=True),
        sa.Column('candidate_id', sa.String(length=64), nullable=False, index=False),
        sa.Column('job_id', sa.String(length=64), nullable=False, index=False),
        sa.Column('round_name', sa.String(length=255), nullable=False),
        sa.Column('round_index', sa.Integer(), nullable=False),
        sa.Column('correct_answers', sa.Integer(), nullable=False),
        sa.Column('total_questions', sa.Integer(), nullable=False),
        sa.Column('percentage', sa.Integer(), nullable=False),
        sa.Column('is_completed', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    # create indexes
    op.create_index(op.f('ix_round_scores_candidate_id'), 'round_scores', ['candidate_id'], unique=False)
    op.create_index(op.f('ix_round_scores_job_id'), 'round_scores', ['job_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_round_scores_job_id'), table_name='round_scores')
    op.drop_index(op.f('ix_round_scores_candidate_id'), table_name='round_scores')
    op.drop_table('round_scores')
