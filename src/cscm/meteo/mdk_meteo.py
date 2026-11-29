"""
Optional Meetnet Vlaamse Banken (MDK) Wind & Wave Sensor Adapter (BL-24 / BL-17).

Wraps `MdkClient` for coastal anemometers and wave buoys when MDK credentials
are configured, and degrades gracefully without failing when credentials are absent.
"""

from datetime import datetime, timedelta, timezone
import logging
from typing import Dict, List, Optional

import pandas as pd

from cscm.tide.be.mdk import MdkClient

log = logging.getLogger(__name__)

# Standard MDK 6-character parameter IDs for Flemish coastal wind & wave sensors
MDK_WIND_WAVE_PARAMS: Dict[str, Dict[str, str]] = {
    "MP7": {
        "wind_speed": "MP7WVC",
        "wind_dir": "MP7WDR",
        "wave_height": "MP7GTH",
        "wave_period": "MP7GHZ",
    },
    "OHM": {
        "wind_speed": "OHMWVC",
        "wind_dir": "OHMWDR",
    },
    "ZWD": {
        "wind_speed": "ZWDWVC",
        "wind_dir": "ZWDWDR",
    },
}


class MdkMeteoClient:
    """Optional sensor adapter for MDK wind and wave observations."""

    def __init__(self, client: Optional[MdkClient] = None):
        self.client = client or MdkClient()

    def is_configured(self) -> bool:
        """Return True if MDK credentials are available."""
        return bool(self.client.username and self.client.password)

    def get_sensor_observations(
        self,
        station: str = "MP7",
        start_time: Optional[datetime] = None,
        end_time: Optional[datetime] = None,
    ) -> pd.DataFrame:
        """
        Fetch historical wind/wave sensor measurements from MDK.
        Returns an empty DataFrame with a warning if MDK credentials are not configured.
        """
        if not self.is_configured():
            log.warning("MDK credentials not configured; skipping optional MDK meteo sensor lookup.")
            return pd.DataFrame(columns=["timestamp", "parameter_id", "value"])

        now_utc = datetime.now(timezone.utc)
        start_dt = start_time or (now_utc - timedelta(hours=24))
        end_dt = end_time or now_utc
        param_map = MDK_WIND_WAVE_PARAMS.get(station.upper(), MDK_WIND_WAVE_PARAMS["MP7"])
        ids: List[str] = list(param_map.values())

        raw = self.client.get_data(ids=ids, start_time=start_dt, end_time=end_dt)
        series_list = raw.get("Values", []) if isinstance(raw, dict) else raw
        rows = []
        for series in series_list:
            if not isinstance(series, dict):
                continue
            pid = series.get("ID", "")
            for pt in series.get("Values") or []:
                ts_str = pt.get("Timestamp")
                val = pt.get("Value")
                if ts_str is not None and val is not None:
                    rows.append({
                        "timestamp": pd.to_datetime(ts_str, utc=True),
                        "parameter_id": pid,
                        "value": float(val),
                    })
        return pd.DataFrame(rows).sort_values("timestamp").reset_index(drop=True) if rows else pd.DataFrame(
            columns=["timestamp", "parameter_id", "value"]
        )
