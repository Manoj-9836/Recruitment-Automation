"""One-time setup links for candidate portal access."""
from alembic import op
import sqlalchemy as sa

revision = "013_candidate_setup_links"
down_revision = "012_recruiter_availability"
branch_labels = None
depends_on = None


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("candidate_setup_links"):
        op.create_table("candidate_setup_links",
                        sa.Column("email", sa.String(255),primary_key=True),
                        sa.Column("digest", sa.String(64),nullable=False,unique=True),
                        sa.Column("expires",sa.Integer,nullable=False))


def downgrade():
    op.drop_table("candidate_setup_links")
