from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

try:
    from config import settings
except ImportError:
    from apps.backend.config import settings


class _SyncSessionAsyncAdapter:
    """Async-compatible adapter around a synchronous SQLAlchemy Session for SQLite fallback."""

    def __init__(self, session: Session) -> None:
        self._session = session

    async def execute(self, *args, **kwargs):
        return self._session.execute(*args, **kwargs)

    async def scalar(self, *args, **kwargs):
        return self._session.scalar(*args, **kwargs)

    async def scalars(self, *args, **kwargs):
        return self._session.scalars(*args, **kwargs)

    async def commit(self) -> None:
        self._session.commit()

    async def rollback(self) -> None:
        self._session.rollback()

    async def refresh(self, *args, **kwargs) -> None:
        self._session.refresh(*args, **kwargs)

    async def delete(self, instance) -> None:
        self._session.delete(instance)

    async def close(self) -> None:
        self._session.close()

    @asynccontextmanager
    async def begin_nested(self):
        nested = self._session.begin_nested()
        try:
            yield nested
            nested.commit()
        except Exception:
            nested.rollback()
            raise

    def add(self, instance, *args, **kwargs) -> None:
        self._session.add(instance, *args, **kwargs)

    def add_all(self, instances) -> None:
        self._session.add_all(instances)

    async def __aenter__(self) -> "_SyncSessionAsyncAdapter":
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        if exc_type is not None:
            self._session.rollback()
        self._session.close()

    def __getattr__(self, name: str):
        return getattr(self._session, name)


def _create_engine_and_sessionmaker():
    raw_url = settings.DATABASE_URL
    async_url = raw_url
    if async_url.startswith("sqlite://") and not async_url.startswith("sqlite+"):
        async_url = async_url.replace("sqlite://", "sqlite+aiosqlite://", 1)

    try:
        eng_kwargs: dict = {
            "echo": False,
            "future": True,
            "pool_pre_ping": True,
            "pool_recycle": 300,
        }
        if not async_url.startswith("sqlite"):
            eng_kwargs.update({"pool_size": 5, "max_overflow": 5})
        eng = create_async_engine(async_url, **eng_kwargs)
        session_factory = async_sessionmaker(
            bind=eng,
            class_=AsyncSession,
            expire_on_commit=False,
        )
        return eng, session_factory
    except ModuleNotFoundError:
        if not raw_url.startswith("sqlite"):
            raise
        sync_url = raw_url.replace("sqlite+aiosqlite://", "sqlite://", 1)
        eng_kwargs: dict = {
            "echo": False,
            "future": True,
            "pool_pre_ping": True,
            "connect_args": {"check_same_thread": False},
        }
        if ":memory:" in sync_url or sync_url in {"sqlite://", "sqlite+pysqlite://"}:
            eng_kwargs["poolclass"] = StaticPool
        sync_eng = create_engine(sync_url, **eng_kwargs)
        sync_factory = sessionmaker(bind=sync_eng, expire_on_commit=False)

        def _session_factory() -> _SyncSessionAsyncAdapter:
            return _SyncSessionAsyncAdapter(sync_factory())

        return sync_eng, _session_factory


try:
    engine, AsyncSessionLocal = _create_engine_and_sessionmaker()
except Exception:
    engine = None
    AsyncSessionLocal = None


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    global engine, AsyncSessionLocal
    if AsyncSessionLocal is None:
        engine, AsyncSessionLocal = _create_engine_and_sessionmaker()

    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()