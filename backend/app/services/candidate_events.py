"""Commit notifications for the candidate journal. No applicant data goes on the bus."""
import asyncio
import logging
from collections import defaultdict
from contextlib import contextmanager
from itertools import chain

from sqlalchemy import event, inspect, text
from sqlalchemy.orm import Session

from app.db.models.recruitment import CandidateModel

logger = logging.getLogger(__name__)
_CHANNEL = "hireflow_candidate_changes"
_DIRTY = "candidate_changes_pending"
_subscribers = defaultdict(dict)


@contextmanager
def subscribe(engine, *, personal=False):
    # A slow browser needs only one wake-up. The journal holds the actual changes.
    listeners = _subscribers[engine.sync_engine]
    pending = asyncio.Event()
    listeners[pending] = personal
    try:
        yield pending
    finally:
        listeners.pop(pending, None)
        if not listeners:
            _subscribers.pop(engine.sync_engine, None)


def _wake(engine, audience):
    for pending, personal in _subscribers.get(engine, {}).items():
        if not personal or audience == "all":
            pending.set()


def _candidate_write(session, audience):
    bind = session.get_bind()
    if bind.dialect.name == "postgresql":
        # PostgreSQL collapses identical notifications and releases them only
        # after commit, even when a separate worker performs the analysis.
        session.connection().execute(text("SELECT pg_notify(:channel, :audience)"),
                                     {"channel": _CHANNEL, "audience": audience})
    elif session.info.get(_DIRTY) != "all":
        session.info[_DIRTY] = audience


@event.listens_for(Session, "after_flush")
def _flushed(session, _context):
    candidates = [row for row in chain(session.new, session.dirty, session.deleted)
                  if isinstance(row, CandidateModel)]
    if candidates:
        # New, uninvited applications (including résumé scoring) cannot affect
        # any candidate portal. Avoid waking every applicant for each submission.
        staff_only = all(
            row.authorization_status == "pending" and
            (row in session.new or not inspect(row).attrs.authorization_status.history.has_changes())
            for row in candidates
        )
        _candidate_write(session, "hr" if staff_only else "all")


@event.listens_for(Session, "do_orm_execute")
def _bulk_write(state):
    if (state.is_insert or state.is_update or state.is_delete) and state.bind_mapper is CandidateModel.__mapper__:
        _candidate_write(state.session, "all")


@event.listens_for(Session, "after_commit")
def _committed(session):
    if not session.in_nested_transaction():
        audience = session.info.pop(_DIRTY, None)
        if audience:
            _wake(session.get_bind(), audience)


@event.listens_for(Session, "after_rollback")
def _rolled_back(session):
    if not session.in_nested_transaction():
        session.info.pop(_DIRTY, None)


async def listen_postgres(engine):
    """One LISTEN connection per API process, independent of browser count."""
    while True:
        try:
            async with engine.connect() as connection:
                driver = (await connection.get_raw_connection()).driver_connection
                disconnected = asyncio.Event()

                def notify(_driver, _pid, _channel, audience):
                    _wake(engine.sync_engine, audience)

                def terminated(*_):
                    disconnected.set()

                driver.add_termination_listener(terminated)
                try:
                    await driver.add_listener(_CHANNEL, notify)
                    # Recover commits made before LISTEN or during a disconnect.
                    _wake(engine.sync_engine, "all")
                    await disconnected.wait()
                finally:
                    driver.remove_termination_listener(terminated)
                    if not driver.is_closed():
                        await driver.remove_listener(_CHANNEL, notify)
        except Exception:
            logger.exception("Candidate notification listener disconnected")
        await asyncio.sleep(2)
