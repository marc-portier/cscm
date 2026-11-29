"""
Universal Data Access Layer (UDAL) - Wind & Wave Domain Brokers (BL-24).
"""

from datetime import datetime, timedelta, timezone
import logging
from typing import Optional

from cscm.broker.base import AbstractDataBroker, NamedQuery, QueryResult
from cscm.broker.catalogue import (
    URI_QUERY_WAVE,
    URI_QUERY_WIND,
    resolve_query_contract,
)
from cscm.broker.exceptions import (
    GeographicOutOfDomainError,
    InvalidQueryParameterError,
    TemporalOutOfDomainError,
)
from cscm.meteo.open_meteo import OpenMeteoDataManager

log = logging.getLogger(__name__)


class _BaseOpenMeteoBroker(AbstractDataBroker):
    """Shared validation and execution wrapper for Open-Meteo wind and wave brokers."""

    target_uri: str = ""
    dataset_kind: str = ""

    def __init__(self, manager: Optional[OpenMeteoDataManager] = None):
        self.manager = manager or OpenMeteoDataManager()

    def named_query(self, uri: str) -> NamedQuery:
        contract = resolve_query_contract(uri)
        if contract.uri != self.target_uri:
            raise ValueError(f"{self.__class__.__name__} only handles '{self.target_uri}', got '{uri}'")
        return NamedQuery(uri=contract.uri, contract=contract, broker=self)

    def _execute_query(self, query: NamedQuery) -> QueryResult:
        params = query.params
        lat = float(params.get("lat") if params.get("lat") is not None else 51.2548)
        lon = float(params.get("lon") if params.get("lon") is not None else 2.9724)
        start_time: Optional[datetime] = params.get("start_time")
        end_time: Optional[datetime] = params.get("end_time")

        now_utc = datetime.now(timezone.utc)
        if start_time is None:
            start_time = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
        if end_time is None:
            end_time = start_time + timedelta(days=2)

        if start_time.tzinfo is None:
            start_time = start_time.replace(tzinfo=timezone.utc)
        if end_time.tzinfo is None:
            end_time = end_time.replace(tzinfo=timezone.utc)

        if start_time > end_time:
            raise InvalidQueryParameterError(
                f"Query start_time ({start_time.isoformat()}) must be before end_time ({end_time.isoformat()})."
            )

        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            raise GeographicOutOfDomainError(lat=lat, lon=lon, provider="Open-Meteo", max_distance_km=0.0)

        if end_time > now_utc + timedelta(days=11):
            raise TemporalOutOfDomainError(
                f"Requested end_time ({end_time.isoformat()}) exceeds Open-Meteo marine/wind forecast horizon."
            )

        df = self.manager.get_series(
            kind=self.dataset_kind,
            lat=lat,
            lon=lon,
            start_time=start_time,
            end_time=end_time,
        )

        metadata = {
            "uri": self.target_uri,
            "provider": "open-meteo",
            "kind": self.dataset_kind,
            "lat": lat,
            "lon": lon,
            "units": (
                {
                    "wind_speed_10m_m_s": "m/s",
                    "wind_gusts_10m_m_s": "m/s",
                    "wind_direction_from_deg": "degrees (meteorological from)",
                    "wind_direction_towards_deg": "degrees (vector towards)",
                }
                if self.dataset_kind == "wind"
                else {
                    "wave_height_m": "m",
                    "wave_period_s": "s",
                    "wave_direction_from_deg": "degrees (from)",
                    "sea_surface_temp_c": "deg C",
                }
            ),
        }
        return QueryResult(_df=df, metadata=metadata)


class OpenMeteoWindBroker(_BaseOpenMeteoBroker):
    """Domain broker handling 'urn:cscm:query:wind' queries."""

    target_uri = URI_QUERY_WIND
    dataset_kind = "wind"

    def named_query(self, uri: str = URI_QUERY_WIND) -> NamedQuery:
        return super().named_query(uri)


class OpenMeteoWaveBroker(_BaseOpenMeteoBroker):
    """Domain broker handling 'urn:cscm:query:wave' queries."""

    target_uri = URI_QUERY_WAVE
    dataset_kind = "wave"

    def named_query(self, uri: str = URI_QUERY_WAVE) -> NamedQuery:
        return super().named_query(uri)
