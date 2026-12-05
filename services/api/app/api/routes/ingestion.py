"""
Admin routes untuk trigger ingestion manual.
Di production, ingestion dipanggil oleh scheduler — bukan dari UI user.
"""

from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal, get_db
from app.providers.registry import get_provider_registry
from app.ingestion.bootstrap import bootstrap_instruments, bootstrap_ohlcv

router = APIRouter(prefix="/admin", tags=["admin"])


async def _load_prices(use_mock: bool) -> None:
    async with AsyncSessionLocal() as db:
        await bootstrap_ohlcv(db, days_back=365, use_mock=use_mock)


@router.post("/bootstrap")
async def trigger_bootstrap(
    background_tasks: BackgroundTasks,
    use_mock: bool = False,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """
    Bootstrap instruments dan OHLCV dari provider nyata (default) atau mock.
    Idempotent — aman dijalankan berkali-kali.
    use_mock=False → gunakan provider pasar yang aktif.
    use_mock=True  → paksa pakai mock (untuk testing/offline).
    """
    registry = get_provider_registry()
    if use_mock:
        registry.get_demo_provider()
    else:
        registry.get_price_provider("IDX")
    symbols = await bootstrap_instruments(db, use_mock=use_mock)
    background_tasks.add_task(_load_prices, use_mock=use_mock)
    return {
        "message": "Bootstrap dimulai",
        "instruments_loaded": len(symbols),
        "ohlcv_job": "running in background",
        "data_source": "mock" if use_mock else "live_provider",
    }


@router.post("/bootstrap-mock")
async def trigger_bootstrap_mock(
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Bootstrap dengan data sintetis — untuk testing/development offline."""
    get_provider_registry().get_demo_provider()
    symbols = await bootstrap_instruments(db, use_mock=True)
    background_tasks.add_task(_load_prices, use_mock=True)
    return {
        "message": "Bootstrap mock dimulai",
        "instruments_loaded": len(symbols),
        "ohlcv_job": "running in background",
        "data_source": "mock",
        "warning": "Data sintetis — tidak mencerminkan kondisi pasar nyata",
    }
