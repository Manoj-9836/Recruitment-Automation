"""Shared admission, optional dashboard cache and ephemeral WebRTC signaling."""
import asyncio
import base64
import hashlib
import hmac
import json
import secrets
import time

from fastapi import HTTPException
from redis import Redis as BlockingRedis
from redis.asyncio import Redis
from redis.exceptions import RedisError, WatchError

from app.core.config import get_settings

client: Redis | None = None
_provider: BlockingRedis | None = None


def key(suffix):
    return f"{get_settings().coordination_prefix}:{suffix}"


async def connect():
    global client, _provider
    settings = get_settings()
    if not settings.distributed:
        return
    options = dict(decode_responses=True, socket_connect_timeout=2, socket_timeout=3)
    client = Redis.from_url(settings.redis_url, **options)
    await client.ping()
    _provider = BlockingRedis.from_url(settings.redis_url, **options)
    from ai.providers.candidate_evaluation import set_admission
    set_admission(provider_admission)


async def close():
    global client, _provider
    if client:
        await client.aclose()
        client = None
    if _provider:
        from ai.providers.candidate_evaluation import set_admission
        set_admission(None)
        _provider.close()
        _provider = None


def provider_admission(tokens):
    # Called inside the provider thread, including retries and fallback models.
    from ai.providers.candidate_evaluation import OpenRouterError
    minute = int(time.time()) // 60
    prefix = key(f"ai:{minute}")
    try:
        with _provider.pipeline() as pipe:
            pipe.incr(prefix).expire(prefix, 120)
            pipe.incrby(prefix + ":tokens", tokens).expire(prefix + ":tokens", 120)
            calls, _, budget, _ = pipe.execute()
    except RedisError as exc:
        raise OpenRouterError("Provider quota store unavailable") from exc
    if calls > get_settings().provider_rpm or budget > get_settings().provider_token_budget:
        raise OpenRouterError("Shared model budget exhausted")


async def admit(ip, category, limit):
    address = hashlib.sha256(ip.encode()).hexdigest()
    name = key(f"limit:{category}:{address}:{int(time.time()) // 60}")
    async with client.pipeline() as pipe:
        pipe.incr(name).expire(name, 120)
        count, _ = await pipe.execute()
    return count <= limit


def ice_servers():
    settings = get_settings()
    if not settings.turn_urls:
        return []
    user = f"{int(time.time()) + 7200}:{secrets.token_hex(12)}"
    signature = hmac.digest(settings.turn_secret.encode(), user.encode(), "sha1")
    return [{"urls": settings.turn_urls.split(","), "username": user,
             "credential": base64.b64encode(signature).decode()}]


async def change_owner(name, owner, release=False):
    async with client.pipeline() as pipe:
        try:
            await pipe.watch(name)
            if await pipe.get(name) != owner:
                return False
            pipe.multi()
            if release:
                pipe.delete(name)
            else:
                pipe.expire(name, 45)
            await pipe.execute()
            return True
        except WatchError:
            return False


async def relay(socket, meeting, role, authorize):
    """One owner per role. A new connection never receives a prior owner's SDP."""
    room = key("room:" + hashlib.sha256(meeting.encode()).hexdigest())
    other = "candidate" if role == "hr" else "hr"
    mine, peer = room + ":" + role, room + ":" + other
    owner = secrets.token_hex(16)
    async with client.pubsub() as sub:
        await sub.subscribe(room + ":" + owner)
        await asyncio.wait_for(sub.get_message(timeout=None), 3)
        if not await client.set(mine, owner, ex=45, nx=True):
            raise HTTPException(409)

        async def send(payload):
            target = await client.get(peer)
            if target:
                await client.publish(room + ":" + target, json.dumps([owner, payload]))

        async def outbound():
            while True:
                message = await sub.get_message(ignore_subscribe_messages=True, timeout=1)
                if message and message["type"] == "message":
                    sender, payload = json.loads(message["data"])
                    current = await client.get(peer)
                    if current == sender or (not current and payload["type"] == "participant-left"):
                        await asyncio.wait_for(socket.send_json(payload), 5)

        async def inbound():
            while True:
                raw = await socket.receive_text()
                if len(raw) > 65536 or await client.get(mine) != owner:
                    raise HTTPException(403)
                await send({"type": "signal", "from": role, "payload": json.loads(raw)})

        async def renew():
            while True:
                await asyncio.sleep(15)
                await authorize()
                if not await change_owner(mine, owner):
                    raise HTTPException(403)

        tasks = []
        try:
            await socket.send_json({"type": "participants", "roles": [other] if await client.get(peer) else [],
                                    "iceServers": ice_servers()})
            await send({"type": "participant-joined", "role": role})
            tasks = [asyncio.create_task(fn()) for fn in (inbound, outbound, renew)]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            if await change_owner(mine, owner, release=True):
                await send({"type": "participant-left", "role": role})
