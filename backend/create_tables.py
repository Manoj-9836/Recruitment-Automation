import asyncio
from app.db.session import engine
from app.db.base import Base
from app.db.models.recruitment import RoundScoreModel

async def main():
    print("Creating tables...")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    print("Done!")

if __name__ == "__main__":
    asyncio.run(main())
