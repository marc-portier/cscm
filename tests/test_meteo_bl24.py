"""Unit tests for BL-24 meteorological & wave physics, Open-Meteo caching, and UDAL brokers."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock
import math
import pytest

from cscm.broker import (
    CompositeDataBroker,
    OpenMeteoWaveBroker,
    OpenMeteoWindBroker,
    URI_QUERY_WAVE,
    URI_QUERY_WIND,
    resolve_query_contract,
)
from cscm.meteo import (
    MdkMeteoClient,
    OpenMeteoClient,
    OpenMeteoDataManager,
    beaufort_scale,
    compute_swim_safety_score,
    leeway_drift_vector,
    onshore_offshore_assessment,
    wave_fatigue_multiplier,
    wind_against_tide_index,
    wind_from_to_towards,
)


def test_wind_direction_convention_and_leeway():
    # West wind (from 270 deg) blows towards East (90 deg)
    assert math.isclose(wind_from_to_towards(270.0), 90.0)
    assert math.isclose(wind_from_to_towards(0.0), 180.0)

    drift = leeway_drift_vector(wind_speed_mps=10.0, wind_from_deg=270.0, leeway_factor=0.025)
    assert math.isclose(drift.v_east_mps, 0.25, abs_tol=1e-6)
    assert math.isclose(drift.v_north_mps, 0.0, abs_tol=1e-6)


def test_beaufort_and_shore_assessment():
    assert beaufort_scale(0.1) == (0, "Calm")
    assert beaufort_scale(6.0)[0] == 4
    assert beaufort_scale(12.0)[0] == 6

    onshore = onshore_offshore_assessment(wind_from_deg=335.0, seaward_bearing_deg=335.0)
    assert onshore["regime"] == "onshore"
    assert onshore["onshore_component"] > 0.9

    offshore = onshore_offshore_assessment(wind_from_deg=155.0, seaward_bearing_deg=335.0)
    assert offshore["regime"] == "offshore"
    assert offshore["onshore_component"] < -0.9


def test_wind_against_tide_and_safety_score():
    # Eastward flood current (+0.9 m/s east) vs East wind (from 90 deg -> blowing West 270 deg)
    wat = wind_against_tide_index(
        wind_speed_mps=9.0,
        wind_from_deg=90.0,
        current_u_mps=0.9,
        current_v_mps=0.0,
    )
    assert wat["alignment_cos"] < -0.95
    assert wat["chop_risk"] == "wind_against_tide"
    assert wat["opposing_index"] > 7.0

    # Calm conditions yield favorable high score
    good = compute_swim_safety_score(
        current_mps=0.3,
        wind_speed_mps=2.5,
        wind_from_deg=315.0,
        wave_height_m=0.2,
        wave_period_s=5.0,
        current_u_mps=0.3,
        current_v_mps=0.0,
    )
    assert good["rating"] == "favorable"
    assert good["score"] >= 80

    # Rough wind-against-tide yields hazardous low score
    rough = compute_swim_safety_score(
        current_mps=1.1,
        wind_speed_mps=12.0,
        wind_from_deg=90.0,
        wave_height_m=1.4,
        wave_period_s=4.5,
        current_u_mps=1.1,
        current_v_mps=0.0,
    )
    assert rough["rating"] == "hazardous"
    assert rough["score"] < 42

    assert 0.65 <= wave_fatigue_multiplier(1.5, 4.0, 0.0) < 0.85


def test_open_meteo_manager_and_udal_brokers(tmp_path: Path):
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    timestamps = [(now + timedelta(hours=i)).strftime("%Y-%m-%dT%H:00") for i in range(48)]

    mock_session = MagicMock()

    def fake_get(url, params=None, timeout=20):
        resp = MagicMock()
        resp.raise_for_status = MagicMock()
        if "marine-api" in url:
            resp.json.return_value = {
                "latitude": 51.25,
                "longitude": 2.97,
                "hourly": {
                    "time": timestamps,
                    "wave_height": [0.45] * len(timestamps),
                    "wave_period": [5.2] * len(timestamps),
                    "wave_direction": [330.0] * len(timestamps),
                    "ocean_current_velocity": [0.6] * len(timestamps),
                    "ocean_current_direction": [60.0] * len(timestamps),
                    "sea_surface_temperature": [14.2] * len(timestamps),
                },
            }
        else:
            resp.json.return_value = {
                "latitude": 51.25,
                "longitude": 2.97,
                "hourly": {
                    "time": timestamps,
                    "wind_speed_10m": [5.5] * len(timestamps),
                    "wind_gusts_10m": [7.8] * len(timestamps),
                    "wind_direction_10m": [270.0] * len(timestamps),
                    "temperature_2m": [12.5] * len(timestamps),
                },
            }
        return resp

    mock_session.get.side_effect = fake_get

    client = OpenMeteoClient(session=mock_session)
    manager = OpenMeteoDataManager(data_folder=tmp_path, client=client)
    composite = CompositeDataBroker(
        wind_broker=OpenMeteoWindBroker(manager=manager),
        wave_broker=OpenMeteoWaveBroker(manager=manager),
    )

    assert resolve_query_contract("wind").uri == URI_QUERY_WIND
    assert resolve_query_contract("waves").uri == URI_QUERY_WAVE

    res_wind = composite.query("wind", lat=51.2548, lon=2.9724, start_time=now, end_time=now + timedelta(hours=12))
    df_wind = res_wind.to_dataframe()
    assert len(df_wind) == 13
    assert df_wind["wind_direction_towards_deg"].iloc[0] == 90.0

    # Second query in cache window should hit local CSV cache (no extra HTTP call for wind)
    calls_after_first = mock_session.get.call_count
    res_wind_cached = composite.query("wind", lat=51.2548, lon=2.9724, start_time=now, end_time=now + timedelta(hours=6))
    assert len(res_wind_cached) == 7
    assert mock_session.get.call_count == calls_after_first

    res_wave = composite.query("wave", lat=51.2548, lon=2.9724, start_time=now, end_time=now + timedelta(hours=12))
    df_wave = res_wave.to_dataframe()
    assert len(df_wave) == 13
    assert df_wave["wave_height_m"].iloc[0] == 0.45


def test_mdk_meteo_graceful_without_credentials(monkeypatch):
    monkeypatch.delenv("MDK_USERNAME", raising=False)
    monkeypatch.delenv("MDK_PASSWORD", raising=False)
    mdk_meteo = MdkMeteoClient()
    # Even if .env is absent, unconfigured client should handle safely
    if not mdk_meteo.is_configured():
        df = mdk_meteo.get_sensor_observations()
        assert df.empty
