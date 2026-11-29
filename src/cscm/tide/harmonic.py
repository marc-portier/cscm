"""
Standalone Harmonic Tidal Prediction Model (BL-6).

Computes astronomical coastal water levels (m TAW) for the Belgian North Sea
using primary semi-diurnal, diurnal, and shallow-water overtide constituents
(M2, S2, N2, K2, K1, O1, M4) without requiring network access.
"""

from datetime import datetime, timedelta, timezone
import math
from typing import Any, Dict, List

import numpy as np
import pandas as pd

# Reference epoch: J2000 (2000-01-01T00:00:00 UTC)
_EPOCH_UTC = datetime(2000, 1, 1, 0, 0, 0, tzinfo=timezone.utc)

# Calibrated Belgian Coast harmonic constituents relative to Oostende (OST)
# Tuple: (speed_deg_per_hour, amplitude_m, phase_deg)
_OST_CONSTITUENTS: Dict[str, tuple[float, float, float]] = {
    "M2": (28.9841042, 1.78, 12.0),
    "S2": (30.0000000, 0.51, 64.0),
    "N2": (28.4397295, 0.30, 344.0),
    "K2": (30.0821373, 0.14, 62.0),
    "K1": (15.0410686, 0.08, 355.0),
    "O1": (13.9430356, 0.11, 212.0),
    "M4": (57.9682084, 0.14, 240.0),  # Shallow-water flood asymmetry
}

_MEAN_LEVEL_M_TAW = 2.45

# Phase propagation along the Belgian coast relative to Oostende (chainage 31.5 km)
_OST_CHAINAGE_KM = 31.5
_PHASE_RATE_MIN_PER_KM = 0.96


def alongshore_phase_lag_minutes(chainage_km: float) -> float:
    """Compute approximate tidal phase shift in minutes relative to Oostende (OST)."""
    return (chainage_km - _OST_CHAINAGE_KM) * _PHASE_RATE_MIN_PER_KM


def evaluate_harmonic_level_m_taw(
    moment_utc: datetime,
    chainage_km: float = _OST_CHAINAGE_KM,
) -> float:
    """Evaluate single astronomical water level in m TAW at `moment_utc`."""
    if moment_utc.tzinfo is None:
        moment_utc = moment_utc.replace(tzinfo=timezone.utc)
    else:
        moment_utc = moment_utc.astimezone(timezone.utc)

    lag_hours = alongshore_phase_lag_minutes(chainage_km) / 60.0
    t_hours = (moment_utc - _EPOCH_UTC).total_seconds() / 3600.0 - lag_hours

    level = _MEAN_LEVEL_M_TAW
    for speed_deg_h, amp_m, phase_deg in _OST_CONSTITUENTS.values():
        angle_rad = math.radians(speed_deg_h * t_hours - phase_deg)
        level += amp_m * math.cos(angle_rad)
    return round(level, 3)


def predict_harmonic_tide(
    start_time: datetime,
    end_time: datetime,
    step_minutes: int = 5,
    chainage_km: float = _OST_CHAINAGE_KM,
    station: str = "OST",
) -> pd.DataFrame:
    """
    Generate a 5-minute astronomical water level curve in meters TAW.
    """
    s_utc = start_time.replace(tzinfo=timezone.utc) if start_time.tzinfo is None else start_time.astimezone(timezone.utc)
    e_utc = end_time.replace(tzinfo=timezone.utc) if end_time.tzinfo is None else end_time.astimezone(timezone.utc)

    timestamps = pd.date_range(start=s_utc, end=e_utc, freq=f"{int(step_minutes)}min", tz="UTC")
    lag_hours = alongshore_phase_lag_minutes(chainage_km) / 60.0
    t_hours = (timestamps - pd.Timestamp(_EPOCH_UTC)).total_seconds().to_numpy(dtype=float) / 3600.0 - lag_hours

    levels = np.full(len(t_hours), _MEAN_LEVEL_M_TAW, dtype=float)
    for speed_deg_h, amp_m, phase_deg in _OST_CONSTITUENTS.values():
        levels += amp_m * np.cos(np.radians(speed_deg_h * t_hours - phase_deg))

    return pd.DataFrame({
        "timestamp": timestamps,
        "station": station,
        "water_level_m_taw": np.round(levels, 3),
        "source": "harmonic",
    })


def find_tidal_extremes(df: pd.DataFrame) -> List[Dict[str, Any]]:
    """Detect High Water (HW) and Low Water (LW) extrema in a water-level timeseries."""
    if len(df) < 3:
        return []
    vals = df["water_level_m_taw"].to_numpy(dtype=float)
    times = df["timestamp"].tolist()
    extremes: List[Dict[str, Any]] = []
    for i in range(1, len(vals) - 1):
        if vals[i] > vals[i - 1] and vals[i] >= vals[i + 1]:
            extremes.append({"type": "HW", "timestamp": times[i], "water_level_m_taw": float(vals[i])})
        elif vals[i] < vals[i - 1] and vals[i] <= vals[i + 1]:
            extremes.append({"type": "LW", "timestamp": times[i], "water_level_m_taw": float(vals[i])})
    return extremes
