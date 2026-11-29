"""Unit tests for BL-6 standalone harmonic tidal model."""

from datetime import datetime, timedelta, timezone
import pytest

from cscm.tide.harmonic import (
    alongshore_phase_lag_minutes,
    evaluate_harmonic_level_m_taw,
    find_tidal_extremes,
    predict_harmonic_tide,
)


def test_harmonic_tide_range_and_extremes():
    t0 = datetime(2026, 10, 24, 0, 0, tzinfo=timezone.utc)
    t1 = t0 + timedelta(hours=25)
    df = predict_harmonic_tide(t0, t1, step_minutes=5, chainage_km=31.5, station="OST")

    assert len(df) == 301
    assert df["source"].iloc[0] == "harmonic"
    assert 0.0 <= df["water_level_m_taw"].min() <= 2.0
    assert 3.0 <= df["water_level_m_taw"].max() <= 5.5

    extremes = find_tidal_extremes(df)
    hw_events = [e for e in extremes if e["type"] == "HW"]
    lw_events = [e for e in extremes if e["type"] == "LW"]
    assert len(hw_events) >= 2
    assert len(lw_events) >= 2


def test_harmonic_alongshore_phase_shift():
    # Nieuwpoort (15.0 km) leads Oostende (31.5 km), Zeebrugge (53.25 km) lags Oostende
    assert alongshore_phase_lag_minutes(15.0) < 0.0
    assert alongshore_phase_lag_minutes(31.5) == 0.0
    assert alongshore_phase_lag_minutes(53.25) > 0.0

    moment = datetime(2026, 10, 24, 10, 0, tzinfo=timezone.utc)
    h_npt = evaluate_harmonic_level_m_taw(moment, chainage_km=15.0)
    h_zld = evaluate_harmonic_level_m_taw(moment, chainage_km=53.25)
    assert h_npt != h_zld
