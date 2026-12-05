"""Regresi biaya layanan dan pemisahan data contoh dari data pasar."""
from datetime import date
from unittest.mock import Mock, patch

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.ai.adapter import enrich_with_ai, generate_screener_insight
from app.core.config import get_settings
from app.core.exceptions import ProviderError
from app.db.base import Base
from app.db.models import PriceBar, FinancialFact
from app.db.session import MarketSessionScope
from app.providers import registry


@pytest.mark.asyncio
async def test_free_mode_blocks_ai_and_paid_catalog_with_keys(client, monkeypatch):
    cfg = get_settings()
    for name, value in dict(free_mode=True, anthropic_api_key="test", sectors_enabled=True,
                            sectors_api_key="test", paid_providers_enabled=True).items():
        monkeypatch.setattr(cfg, name, value)
    with patch("anthropic.AsyncAnthropic") as external, patch.object(registry, "SectorsProvider") as sectors:
        providers = registry.ProviderRegistry()
        assert providers.get_by_name("sectors") is None
        sectors.assert_not_called()
        response = await client.post("/api/v1/chat", json={"message": "Ringkasan"})
        assert response.json()["skip_reason"] == "Mode Gratis aktif"
        assert (await enrich_with_ai(Mock(), api_key="test")).skip_reason == "Mode Gratis aktif"
        insight = await generate_screener_insight("TEST", None, [], "WEAK", 0, [], [], api_key="test")
        assert insight == {"skipped": True, "reason": "Mode Gratis aktif"}
        external.assert_not_called()


@pytest.mark.asyncio
async def test_no_implicit_demo_on_live_requests(client, monkeypatch):
    cfg = get_settings()
    for key in ("demo_mode", "sectors_enabled", "openbb_enabled", "yfinance_enabled"):
        monkeypatch.setattr(cfg, key, False)
    providers = registry.ProviderRegistry()
    monkeypatch.setattr(registry, "_registry", providers)
    for path in ("bootstrap-mock", "bootstrap?use_mock=true", "bootstrap"):
        res = await client.post(f"/api/v1/admin/{path}")
        assert res.status_code == (503 if path == "bootstrap" else 403)
    assert providers.get_by_name("mock") is None
    monkeypatch.setattr(cfg, "demo_mode", True)
    demo = registry.ProviderRegistry()
    assert demo.get_demo_provider().name == "mock"
    for getter in (demo.get_primary, demo.get_fundamental_provider, demo.get_price_provider, demo.get_fallback):
        with pytest.raises(ProviderError):
            getter("IDX")


@pytest.mark.asyncio
async def test_legacy_mock_rows_hidden_by_default(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        factory = async_sessionmaker(engine, sync_session_class=MarketSessionScope)
        async with factory() as db:
            for provider, source in (("mock", "src_mock"), ("yfinance", None)):
                db.add(PriceBar(provider=provider, instrument_id="TEST", session_date=date.today(), close=1))
                db.add(FinancialFact(metric="TEST", instrument_id="TEST", period_end=date.today(), source_id=source))
            await db.commit()
            for demo, expected in ((False, 1), (True, 2)):
                monkeypatch.setattr(get_settings(), "demo_mode", demo)
                assert await db.scalar(select(func.count()).select_from(PriceBar)) == expected
                assert len((await db.scalars(select(FinancialFact))).all()) == expected
    finally:
        await engine.dispose()
