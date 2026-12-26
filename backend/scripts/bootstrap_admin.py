"""Local, interactive bootstrap. Never log credentials or change an existing admin."""
import asyncio
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pydantic import EmailStr, TypeAdapter
from sqlalchemy import func, select
from app.db.models.recruitment import UserModel
from app.db.session import AsyncSessionLocal, engine
from app.utils.security import hash_account_password


async def bootstrap():
    email = TypeAdapter(EmailStr).validate_python(input("Admin email: ").strip()).lower()
    async with AsyncSessionLocal() as db:
        if await db.scalar(select(UserModel.id).where(UserModel.role == "admin")):
            raise SystemExit("An administrator already exists.")
        user = (await db.execute(select(UserModel).where(func.lower(UserModel.email) == email))).scalar_one_or_none()
        if user and user.role != "hr":
            raise SystemExit("Use a new email or the existing legacy HR identity.")
        password = getpass.getpass("New password (at least 14 characters): ")
        if len(password) < 14 or password != getpass.getpass("Repeat password: "):
            raise SystemExit("Passwords must match and be at least 14 characters.")
        if not user:
            user = UserModel(email=email)
            db.add(user)
        user.role, user.password_hash = "admin", hash_account_password(password)
        await db.commit()
        print("Administrator ready.")
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(bootstrap())
