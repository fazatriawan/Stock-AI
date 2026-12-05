"""
Registry provider dengan priority chain:
  official → licensed vendor → allowed research adapter → UNAVAILABLE
Tidak pernah silent fallback ke data palsu.
"""
from __future__ import annotations

from app.core.config import get_settings
from app.core.exceptions import ProviderError, StockIntelligenceError
from app.core.logging import get_logger
from app.providers.base import MarketDataProvider, ProviderHealth, ProviderStatus
from app.providers.circuit_breaker import all_circuit_breaker_statuses, get_circuit_breaker
from app.providers.mock_provider import MockProvider
from app.providers.sectors_provider import SectorsProvider
from app.providers.yfinance_provider import YFinanceProvider
from app.providers.openbb_provider import OpenBBProvider

logger = get_logger(__name__)


class ProviderRegistry:
    def __init__(self) -> None:
        settings = get_settings()
        self._providers: dict[str, list[MarketDataProvider]] = {
            "IDX": [],
            "US": [],
        }
        self._provider_by_name: dict[str, MarketDataProvider] = {}

        # Daftarkan provider berdasarkan konfigurasi
        # Sectors — prioritas tertinggi untuk fundamental IDX (lebih akurat dari yfinance)
        if settings.sectors_enabled and settings.sectors_api_key:
            if settings.free_mode or not settings.paid_providers_enabled:
                logger.warning(
                    "budget_guard.blocked_paid_provider",
                    provider="sectors",
                    reason="mode gratis atau izin provider berbayar nonaktif",
                )
            else:
                sectors: MarketDataProvider = SectorsProvider(api_key=settings.sectors_api_key)
                self._providers["IDX"].insert(0, sectors)
                self._provider_by_name["sectors"] = sectors
                logger.info("SectorsProvider aktif untuk IDX fundamental")

        if settings.yfinance_enabled:
            yf: MarketDataProvider = YFinanceProvider()
            self._providers["IDX"].append(yf)
            self._providers["US"].append(yf)
            self._provider_by_name["yfinance"] = yf

        # OpenBB — experimental, US-focused, 500+ rasio finansial
        if settings.openbb_enabled:
            openbb: MarketDataProvider = OpenBBProvider(pat=settings.openbb_pat or None)
            self._providers["US"].append(openbb)
            # IDX support terbatas, tambahkan sebagai fallback saja
            self._providers["IDX"].append(openbb)
            self._provider_by_name["openbb"] = openbb
            logger.info("OpenBBProvider aktif (experimental)")

        if settings.demo_mode:
            self._provider_by_name["mock"] = MockProvider()

    def get_demo_provider(self) -> MarketDataProvider:
        provider = self.get_by_name("mock")
        if provider is None:
            raise StockIntelligenceError("Data contoh hanya tersedia dalam Mode Demo.", "DEMO_DISABLED")
        return provider

    def get_primary(self, market: str) -> MarketDataProvider:
        providers = self._providers.get(market, [])
        if providers:
            return providers[0]
        raise ProviderError(f"Provider data pasar {market} belum tersedia.")

    def get_price_provider(self, market: str) -> MarketDataProvider:
        for provider in self.get_ordered(market):
            if "ohlcv" in provider.capability().datasets:
                return provider
        raise ProviderError(f"Provider harga {market} belum tersedia.")

    def get_fallback(self, market: str) -> MarketDataProvider:
        providers = self.get_ordered(market)
        if len(providers) > 1:
            return providers[1]
        raise ProviderError(f"Provider cadangan {market} belum tersedia.")

    def get_fundamental_provider(self, market: str) -> MarketDataProvider:
        return self.get_primary(market)

    def get_ordered(self, market: str) -> list[MarketDataProvider]:
        """
        Kembalikan semua provider untuk market dalam urutan prioritas.
        Digunakan oleh fallback chain — coba satu per satu sampai ada yang berhasil.
        """
        return list(self._providers.get(market, []))

    def get_by_name(self, name: str) -> MarketDataProvider | None:
        return self._provider_by_name.get(name)

    def all_health(self) -> list[ProviderHealth]:
        results = []
        for name, provider in self._provider_by_name.items():
            cb = get_circuit_breaker(name)
            if not cb.allow_request():
                results.append(ProviderHealth(
                    provider=name,
                    status=ProviderStatus.DOWN,
                    last_error=f"Circuit breaker OPEN — {cb._state.last_error}",
                    notes="Circuit breaker aktif, provider tidak diuji",
                ))
                cb._state.total_calls -= 1  # health probe bukan request sesungguhnya
                continue
            try:
                h = provider.health()
                cb.record_success()
                results.append(h)
            except Exception as e:
                cb.record_failure(str(e))
                results.append(ProviderHealth(
                    provider=name,
                    status=ProviderStatus.DOWN,
                    last_error=str(e),
                ))
        return results

    def all_circuit_breaker_statuses(self) -> list[dict]:
        return all_circuit_breaker_statuses()


_registry: ProviderRegistry | None = None


def get_provider_registry() -> ProviderRegistry:
    global _registry
    if _registry is None:
        _registry = ProviderRegistry()
    return _registry


def get_provider(market: str) -> MarketDataProvider:
    return get_provider_registry().get_primary(market)
