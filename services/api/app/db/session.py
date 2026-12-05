from collections.abc import AsyncGenerator
from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria
from app.db.models import FinancialFact, PriceBar
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from app.core.config import get_settings

settings = get_settings()

# SQLite (dipakai saat test) tidak mendukung pool_size / max_overflow
_is_sqlite = settings.database_url.startswith("sqlite")
_engine_kwargs = {} if _is_sqlite else {
    "pool_size": settings.db_pool_size,
    "max_overflow": settings.db_max_overflow,
}

engine = create_async_engine(
    settings.database_url,
    echo=settings.debug,
    **_engine_kwargs,
)

class MarketSessionScope(Session):
    """Sesi aplikasi dengan visibilitas data sesuai Mode Demo."""


@event.listens_for(MarketSessionScope, "do_orm_execute")
def _exclude_demo_data(state: ORMExecuteState) -> None:
    if state.is_select and state.is_orm_statement and not get_settings().demo_mode:
        state.statement = state.statement.options(
            with_loader_criteria(PriceBar, PriceBar.provider != "mock", include_aliases=True),
            with_loader_criteria(FinancialFact, FinancialFact.source_id.is_distinct_from("src_mock"),
                                 include_aliases=True),
        )


AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    sync_session_class=MarketSessionScope,
    expire_on_commit=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
