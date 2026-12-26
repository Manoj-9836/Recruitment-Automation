"""Dedicated worker process: python -m app.worker."""
import asyncio
import signal

from app.core import coordination, queue
from app.db.session import engine
from app.services.database_seed import init_database


async def main():
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:
            pass
    try:
        await init_database()
        await coordination.connect()
        queue.start_workers()
        while not stop.is_set():
            if not queue.workers_ready():
                raise RuntimeError("Consumer stopped unexpectedly")
            try:
                await asyncio.wait_for(stop.wait(), 5)
            except TimeoutError:
                pass
    finally:
        await queue.stop_workers()
        await coordination.close()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
