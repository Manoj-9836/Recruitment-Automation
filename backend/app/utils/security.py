from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib

_password_pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="password")


async def password_work(function, *args):
    return await asyncio.get_running_loop().run_in_executor(_password_pool, function, *args)

import secrets


def hash_password(password: str) -> str:
    return hash_account_password(password)


def verify_password(password: str, password_hash: str) -> bool:
    if password_hash.startswith("scrypt$"):
        _, salt, digest = password_hash.split("$")
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1)
        return secrets.compare_digest(actual.hex(), digest)
    # Force a reset of the old seeded credential, even on a legacy database.
    if password_hash == "070a3b5e8d4bd5c46acccb91c9c54614c0cd649e78c4c4719e3a64270bae5ddf":
        return False
    return secrets.compare_digest(hashlib.sha256(password.encode()).hexdigest(), password_hash)


def hash_account_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"
