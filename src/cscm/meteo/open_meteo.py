"""
Open-Meteo Weather & Marine API Client and Managed Data Store (BL-24).

Retrieves 10 m wind forecasts, significant wave height/period/direction,
and sea surface temperature without requiring API credentials.
"""

from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path
from typing import Any, Dict, Optional, Union

import numpy as np
import pandas as pd
import requests

from cscm.meteo.physics import wind_from_to_towards
from cscm.storage.base import AbstractDataStoreManager, CatalogEntry

log = logging.getLogger(__name__)

OPEN_METEO_WEATHER_URL = "https://api.open-meteo.com/v1/forecast"
OPEN_METEO_MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"


class OpenMeteoClient:
    """Lightweight HTTP client for Open-Meteo atmospheric & marine forecasts."""

    def __init__(self, session: Optional[requests.Session] = None, timeout: int = 20):
        self.session = session or requests.Session()
        self.timeout = timeout

    def get_wind_forecast(
        self,
        lat: float,
        lon: float,
        forecast_days: int = 7,
        past_days: int = 1,
    ) -> pd.DataFrame:
        """Fetch hourly 10 m wind (m/s), gusts, wind direction, and 2 m air temperature."""
        params = {
            "latitude": round(lat, 5),
            "longitude": round(lon, 5),
            "hourly": "wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m",
            "wind_speed_unit": "ms",
            "timezone": "UTC",
            "forecast_days": max(1, min(16, int(forecast_days))),
            "past_days": max(0, min(7, int(past_days))),
        }
        resp = self.session.get(OPEN_METEO_WEATHER_URL, params=params, timeout=self.timeout)
        resp.raise_for_status()
        payload = resp.json()
        hourly = payload.get("hourly", {})
        times = hourly.get("time", [])
        if not times:
            return pd.DataFrame(
                columns=[
                    "timestamp",
                    "lat",
                    "lon",
                    "wind_speed_10m_m_s",
                    "wind_gusts_10m_m_s",
                    "wind_direction_from_deg",
                    "wind_direction_towards_deg",
                    "air_temp_c",
                    "source",
                ]
            )

        dir_from = np.asarray(hourly.get("wind_direction_10m", [0.0] * len(times)), dtype=float)
        dir_towards = (dir_from + 180.0) % 360.0
        return pd.DataFrame({
            "timestamp": pd.to_datetime(times, utc=True),
            "lat": float(payload.get("latitude", lat)),
            "lon": float(payload.get("longitude", lon)),
            "wind_speed_10m_m_s": np.asarray(hourly.get("wind_speed_10m", [0.0] * len(times)), dtype=float),
            "wind_gusts_10m_m_s": np.asarray(hourly.get("wind_gusts_10m", [0.0] * len(times)), dtype=float),
            "wind_direction_from_deg": dir_from,
            "wind_direction_towards_deg": dir_towards,
            "air_temp_c": np.asarray(hourly.get("temperature_2m", [np.nan] * len(times)), dtype=float),
            "source": "open-meteo",
        })

    def get_marine_forecast(
        self,
        lat: float,
        lon: float,
        forecast_days: int = 7,
        past_days: int = 1,
    ) -> pd.DataFrame:
        """Fetch hourly significant wave height (Hs), wave period (Tp), wave direction, and SST."""
        params = {
            "latitude": round(lat, 5),
            "longitude": round(lon, 5),
            "hourly": "wave_height,wave_period,wave_direction,ocean_current_velocity,ocean_current_direction,sea_surface_temperature",
            "timezone": "UTC",
            "forecast_days": max(1, min(10, int(forecast_days))),
            "past_days": max(0, min(7, int(past_days))),
        }
        resp = self.session.get(OPEN_METEO_MARINE_URL, params=params, timeout=self.timeout)
        resp.raise_for_status()
        payload = resp.json()
        hourly = payload.get("hourly", {})
        times = hourly.get("time", [])
        if not times:
            return pd.DataFrame(
                columns=[
                    "timestamp",
                    "lat",
                    "lon",
                    "wave_height_m",
                    "wave_period_s",
                    "wave_direction_from_deg",
                    "ocean_current_velocity_m_s",
                    "ocean_current_direction_deg",
                    "sea_surface_temp_c",
                    "source",
                ]
            )

        return pd.DataFrame({
            "timestamp": pd.to_datetime(times, utc=True),
            "lat": float(payload.get("latitude", lat)),
            "lon": float(payload.get("longitude", lon)),
            "wave_height_m": np.asarray(hourly.get("wave_height", [0.0] * len(times)), dtype=float),
            "wave_period_s": np.asarray(hourly.get("wave_period", [0.0] * len(times)), dtype=float),
            "wave_direction_from_deg": np.asarray(hourly.get("wave_direction", [0.0] * len(times)), dtype=float),
            "ocean_current_velocity_m_s": np.asarray(hourly.get("ocean_current_velocity", [np.nan] * len(times)), dtype=float),
            "ocean_current_direction_deg": np.asarray(hourly.get("ocean_current_direction", [np.nan] * len(times)), dtype=float),
            "sea_surface_temp_c": np.asarray(hourly.get("sea_surface_temperature", [np.nan] * len(times)), dtype=float),
            "source": "open-meteo-marine",
        })


class OpenMeteoDataManager(AbstractDataStoreManager):
    """Caches Open-Meteo wind and marine wave datasets in `catalog.json`."""

    env_var_name = "METEO_DATA_FOLDER"
    default_subfolder_name = "data_store"
    FORECAST_REFRESH_SECONDS = 3 * 3600

    def __init__(
        self,
        data_folder: Optional[Union[str, Path]] = None,
        client: Optional[OpenMeteoClient] = None,
    ):
        super().__init__(data_folder=data_folder)
        self.client = client or OpenMeteoClient()

    def retrieve(
        self,
        kind: str = "wind",
        lat: float = 51.2548,
        lon: float = 2.9724,
        forecast_days: int = 7,
        past_days: int = 1,
        **kwargs,
    ) -> Path:
        """Fetch wind or wave data from Open-Meteo and register in catalog.json."""
        kind_clean = kind.strip().lower()
        if kind_clean == "wind":
            df = self.client.get_wind_forecast(lat=lat, lon=lon, forecast_days=forecast_days, past_days=past_days)
        elif kind_clean in ("wave", "waves", "marine"):
            df = self.client.get_marine_forecast(lat=lat, lon=lon, forecast_days=forecast_days, past_days=past_days)
            kind_clean = "wave"
        else:
            raise ValueError(f"Unsupported OpenMeteo dataset kind '{kind}'. Expected 'wind' or 'wave'.")

        now_utc = datetime.now(timezone.utc)
        start_dt = df["timestamp"].min().to_pydatetime() if not df.empty else now_utc
        end_dt = df["timestamp"].max().to_pydatetime() if not df.empty else now_utc

        file_name = f"openmeteo_{kind_clean}_{lat:.3f}_{lon:.3f}.csv"
        out_path = self.data_folder / file_name
        df.to_csv(out_path, index=False)

        entry = CatalogEntry(
            file_name=file_name,
            start_dt=start_dt,
            end_dt=end_dt,
            retrieved_at=now_utc,
            is_forecast=True,
            file_hash=self.compute_file_hash(out_path),
            metadata={
                "kind": kind_clean,
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "rows": len(df),
            },
        )
        self.register_entry(entry)
        return out_path

    def get_series(
        self,
        kind: str,
        lat: float,
        lon: float,
        start_time: datetime,
        end_time: datetime,
        force: bool = False,
    ) -> pd.DataFrame:
        """Return cached wind or wave DataFrame sliced to [start_time, end_time]."""
        kind_clean = "wave" if kind.strip().lower() in ("wave", "waves", "marine") else "wind"
        now_utc = datetime.now(timezone.utc)
        if start_time.tzinfo is None:
            start_time = start_time.replace(tzinfo=timezone.utc)
        if end_time.tzinfo is None:
            end_time = end_time.replace(tzinfo=timezone.utc)

        if not force:
            for entry in self.get_catalog():
                meta = entry.metadata
                if (
                    meta.get("kind") == kind_clean
                    and abs(float(meta.get("lat", -999)) - lat) <= 0.05
                    and abs(float(meta.get("lon", -999)) - lon) <= 0.05
                    and entry.covers(start_time, end_time)
                    and (now_utc - entry.retrieved_at).total_seconds() < self.FORECAST_REFRESH_SECONDS
                ):
                    file_path = self.data_folder / entry.file_name
                    if file_path.exists():
                        df = pd.read_csv(file_path)
                        df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
                        mask = (df["timestamp"] >= start_time) & (df["timestamp"] <= end_time)
                        return df[mask].sort_values("timestamp").reset_index(drop=True)

        days_ahead = max(1, min(10, int((end_time - now_utc).total_seconds() / 86400.0) + 2))
        days_past = max(0, min(7, int((now_utc - start_time).total_seconds() / 86400.0) + 1))
        csv_path = self.retrieve(
            kind=kind_clean,
            lat=lat,
            lon=lon,
            forecast_days=days_ahead,
            past_days=days_past,
        )
        df = pd.read_csv(csv_path)
        df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
        mask = (df["timestamp"] >= start_time) & (df["timestamp"] <= end_time)
        return df[mask].sort_values("timestamp").reset_index(drop=True)
