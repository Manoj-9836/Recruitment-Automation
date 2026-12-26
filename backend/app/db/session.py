from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

settings = get_settings()

def make_engine(url):
    options = {}
    if url.startswith("postgresql+asyncpg://"):
        options.update(pool_size=settings.db_pool_size, max_overflow=settings.db_overflow,
                       pool_timeout=settings.db_wait_seconds, pool_recycle=1800, pool_use_lifo=True,
                       connect_args={"timeout": settings.db_wait_seconds, "command_timeout": 30})
    elif url.startswith("sqlite+aiosqlite:///") and not url.endswith(":memory:"):
        options.update(connect_args={"timeout": 15}, pool_size=5, max_overflow=0, pool_timeout=20)
    return create_async_engine(url, hide_parameters=True, pool_pre_ping=True, **options)


engine = make_engine(settings.database_url)
reporting_engine = make_engine(settings.reporting_database_url) if settings.reporting_database_url else engine


async def reporting_session():
    async with AsyncSession(reporting_engine, expire_on_commit=False) as session:
        yield session

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """
    Commit after each successful request so implicit transactions (e.g. after
    `refresh()`) are not left open — otherwise session close logs a scary ROLLBACK.
    Routes that already call `commit()` get a no-op second commit when nothing is pending.
    """
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
