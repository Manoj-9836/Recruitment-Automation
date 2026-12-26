"""Read-only schema readiness. Run Alembic explicitly before starting the server."""
from sqlalchemy import inspect, text
from app.db.session import engine
from app.db.models.recruitment import Base


async def init_database():
    async with engine.connect() as connection:
        def check_schema(conn):
            schema = inspect(conn)
            tables = set(schema.get_table_names())
            for name, table in Base.metadata.tables.items():
                if name not in tables or set(table.columns.keys()) - {c["name"] for c in schema.get_columns(name)}:
                    raise RuntimeError(f"Schema mismatch for {name}. Run alembic upgrade head in backend.")
            if "alembic_version" not in tables or conn.scalar(text("SELECT version_num FROM alembic_version")) != "024_scaling":
                raise RuntimeError("Run alembic upgrade head in backend before startup")
        await connection.run_sync(check_schema)
