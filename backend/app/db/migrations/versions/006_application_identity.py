"""Keep self-reported application details separate from the screening summary."""
import sqlalchemy as sa
from alembic import op

revision = "006_application_identity"
down_revision = "005_candidate_pipeline_stage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("candidates")}
    for name, length in (("gender", 16), ("date_of_birth", 10)):
        if name not in existing:
            op.add_column("candidates", sa.Column(name, sa.String(length), nullable=True))


def downgrade() -> None:
    op.drop_column("candidates", "date_of_birth")
    op.drop_column("candidates", "gender")
