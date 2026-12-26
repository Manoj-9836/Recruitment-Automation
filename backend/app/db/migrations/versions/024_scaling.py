"""Bounded read paths and transactional candidate change feed."""
from alembic import op
import sqlalchemy as sa

revision = "024_scaling"
down_revision = "023_runtime_guards"
branch_labels = depends_on = None

INDEXES = [
    ("ix_recent_jobs", "jobs", ["created_at", "id"]),
    ("ix_recent_people", "candidates", ["applied_at", "id"]),
    ("ix_top_people", "candidates", ["ats_score", "id"]),
    ("ix_recent_meetings", "interview_meetings", ["created_at", "id"]),
    ("ix_candidate_stage", "candidates", ["pipeline_stage","id"]),
    ("ix_job_applied", "candidates", ["job_id","applied_at","id"]),
    ("ix_meeting_history", "interview_meetings", ["candidate_id","start_at"]),
    ("ix_meeting_start", "interview_meetings", ["start_at","id"]),
    ("ix_loop_day", "interview_loops", ["day","candidate_id"]),
    ("ix_assessment_job", "candidate_screening_assessments", ["job_id","candidate_id"]),
    ("ix_assessment_status", "candidate_screening_assessments", ["status","candidate_id"]),
    ("ix_work_kind_due", "work_items", ["kind", "due", "key"]),
    ("ix_work_dispatch", "work_items", ["due","key"]),
    ("ix_work_expiry", "work_items", ["kind","created_at"]),
    ("ix_notice_read", "recruiter_availability_notifications", ["read_at","occurred_at"]),
    ("ix_job_scores", "round_scores", ["job_id","candidate_id","round_index"]),
    ("ix_change_expiry", "candidate_changes", ["created_at", "seq"]),
    ("ix_change_tx", "candidate_changes", ["tx", "seq"]),
    ("ix_user_lower", "users", [sa.text("lower(email)")]),
]


def upgrade():
    op.add_column("jobs", sa.Column("created_at", sa.DateTime(timezone=True)))
    op.add_column("candidates", sa.Column("revision", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("work_items", sa.Column("created_at", sa.DateTime(timezone=True)))
    # SQLite's DateTime equality includes six fractional digits in lease fences.
    stamp = "CURRENT_TIMESTAMP" if op.get_bind().dialect.name == "postgresql" else "CURRENT_TIMESTAMP || '.000000'"
    op.execute(f"UPDATE work_items SET created_at = {stamp} WHERE created_at IS NULL")
    op.create_table("candidate_changes",
                    sa.Column("seq", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), primary_key=True),
                    sa.Column("tx", sa.BigInteger(), nullable=False),
                    sa.Column("candidate_id", sa.String(64), nullable=False),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sqlite_autoincrement=True)
    for name, table, columns in INDEXES:
        op.create_index(name, table, columns)
    if op.get_bind().dialect.name == "postgresql":
        op.execute("""
            CREATE FUNCTION log_candidate_change() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                INSERT INTO candidate_changes(tx, candidate_id)
                VALUES (txid_current(), CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END);
                RETURN NULL;
            END $$""")
        op.execute("""CREATE TRIGGER candidate_change AFTER INSERT OR UPDATE OR DELETE ON candidates
                      FOR EACH ROW EXECUTE FUNCTION log_candidate_change()""")
    else:
        for event in ("INSERT", "UPDATE", "DELETE"):
            row = "OLD" if event == "DELETE" else "NEW"
            op.execute(f"""CREATE TRIGGER change_{event} AFTER {event} ON candidates
                BEGIN INSERT INTO candidate_changes(tx, candidate_id) VALUES (0, {row}.id); END""")


def downgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP TRIGGER candidate_change ON candidates")
        op.execute("DROP FUNCTION log_candidate_change()")
    else:
        for event in ("INSERT", "UPDATE", "DELETE"):
            op.execute(f"DROP TRIGGER change_{event}")
    for name, table, _ in reversed(INDEXES):
        op.drop_index(name, table_name=table)
    op.drop_table("candidate_changes")
    op.drop_column("work_items", "created_at")
    op.drop_column("candidates", "revision")
    op.drop_column("jobs", "created_at")
