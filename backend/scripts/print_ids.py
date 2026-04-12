import asyncio
from app.db.session import AsyncSessionLocal
from sqlalchemy import select
from app.db.models.recruitment import CandidateModel, JobPostingModel

async def f():
    async with AsyncSessionLocal() as s:
        r = await s.execute(select(CandidateModel.id).limit(1))
        print('CAND:', r.scalar_one_or_none())
        r2 = await s.execute(select(JobPostingModel.id).limit(1))
        print('JOB:', r2.scalar_one_or_none())

if __name__ == '__main__':
    asyncio.run(f())
