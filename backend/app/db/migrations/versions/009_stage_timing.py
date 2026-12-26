"""Record stage timing going forward; legacy dates are unknown."""
from alembic import op
import sqlalchemy as sa

revision = "009_stage_timing"
down_revision = "008_recruiter_decisions"
branch_labels = None
depends_on = None


def upgrade():
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("candidates")}
    for field in ("applied_at", "stage_entered_at"):
        if field not in columns:
            op.add_column("candidates", sa.Column(field, sa.DateTime(timezone=True), nullable=True))


def downgrade():
    for field in ("stage_entered_at", "applied_at"):
        op.drop_column("candidates", field)
