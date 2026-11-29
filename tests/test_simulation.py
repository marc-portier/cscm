"""Unit tests for simulation engine, fast grid interpolation, plot fixes, and grid classification."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import numpy as np
import pandas as pd
import pytest
import xarray as xr

from cscm.current.cmems.analyse import classify_grid_cells
from cscm.model import Position
from cscm.simulation.jobs import JobCalcConfig, parse_job_file
from cscm.simulation.mailer import send_simulation_email
from cscm.simulation.predict import (
    CmemsForecastCurrentsModel,
    plot_daily_simulations,
    simulate_test_swim,
)


def _make_synthetic_ds() -> xr.Dataset:
    times = pd.date_range("2026-01-15T00:00:00Z", periods=25, freq="1h").tz_localize(None)
    lats = np.linspace(51.05, 51.35, 7)
    lons = np.linspace(2.55, 3.05, 7)

    t_hours = np.arange(len(times), dtype=float)[:, None, None]
    omega = 2.0 * np.pi / 12.42
    uo = 0.8 * np.sin(omega * t_hours) * np.ones((len(times), len(lats), len(lons)))
    vo = 0.2 * np.cos(omega * t_hours) * np.ones((len(times), len(lats), len(lons)))
    # Mark southern row as land (NaN)
    uo[:, 0, :] = np.nan
    vo[:, 0, :] = np.nan

    return xr.Dataset(
        data_vars={
            "uo": (("time", "latitude", "longitude"), uo),
            "vo": (("time", "latitude", "longitude"), vo),
        },
        coords={"time": times, "latitude": lats, "longitude": lons},
    )


def test_fast_interpolator_matches_xarray_interp():
    ds = _make_synthetic_ds()
    model = CmemsForecastCurrentsModel(ds)
    assert model._u_interp is not None

    pos = Position(51.20, 2.80)
    moment = datetime(2026, 1, 15, 3, 30, tzinfo=timezone.utc)
    u_fast, v_fast = model.get_current_vector(pos, moment)

    # Disable fast interpolator to compare against xarray reference
    model._u_interp = None
    u_xr, v_xr = model.get_current_vector(pos, moment)

    assert np.isclose(u_fast, u_xr, atol=1e-6)
    assert np.isclose(v_fast, v_xr, atol=1e-6)


def test_simulate_rk2_and_swimmer_speed():
    ds = _make_synthetic_ds()
    model = CmemsForecastCurrentsModel(ds)
    start_pos = Position(51.20, 2.80)
    t0 = datetime(2026, 1, 15, 1, 0, tzinfo=timezone.utc)

    df_rk2 = simulate_test_swim(
        model=model,
        start_pos=start_pos,
        start_time=t0,
        heading_deg=316.0,
        duration_hours=2.0,
        time_step_sec=300,
        swimmer_speed_mps=0.85,
        integrator="rk2",
    )
    assert len(df_rk2) == 25
    assert df_rk2["v_magnitude"].max() > 0.5


def test_plot_daily_simulations_without_coastline_and_winter_tz(tmp_path: Path):
    ds = _make_synthetic_ds()
    model = CmemsForecastCurrentsModel(ds)
    status_mask, _ = classify_grid_cells(ds)
    lats = ds["latitude"].values
    lons = ds["longitude"].values

    t0 = datetime(2026, 1, 15, 10, 0, tzinfo=timezone.utc)
    df = simulate_test_swim(model, Position(51.20, 2.80), t0, 316.0, duration_hours=1.0, time_step_sec=300)
    calc_cfg = JobCalcConfig(
        calc_id="test",
        from_pos=Position(51.20, 2.80),
        bearing_deg=316.0,
        duration_hours=1.0,
        swimmer_speed_mps=0.9,
    )
    out_png = tmp_path / "overview.png"
    plot_daily_simulations(
        df_list=[(df, "PFC", t0, calc_cfg)],
        day_label="15 January 2026",
        output_path=out_png,
        status_mask=status_mask,
        lats=lats,
        lons=lons,
        model=model,
        coastline_wkt_path=None,
        obstructions_wkt_path=None,
        tz_str="Europe/Brussels",
    )
    assert out_png.exists() and out_png.stat().st_size > 1000


def test_parse_job_file_resolves_swimmer_speed(tmp_path: Path):
    job_yaml = tmp_path / "job.yaml"
    job_yaml.write_text(
        """
title: MPO Test
tz: Europe/Brussels
calc:
  - id: mpo-run
    from: KOKSIJDE
    by: MPO
    bearing: 333
    duration: 4h
""",
        encoding="utf-8",
    )
    cfg = parse_job_file(job_yaml)
    assert len(cfg.calculations) == 1
    assert cfg.calculations[0].swimmer_id == "MPO"
    assert np.isclose(cfg.calculations[0].swimmer_speed_mps, 0.91)


def test_classify_grid_cells_vectorized_semantics():
    ds = _make_synthetic_ds()
    status_mask, is_boundary = classify_grid_cells(ds)
    # Row 0 is NaN -> Land (0)
    assert np.all(status_mask[0, :] == 0)
    # Row 1 borders land -> Boundary (1)
    assert np.all(status_mask[1, :] == 1)
    # Outer edges (row -1, col 0, col -1) -> Boundary (1)
    assert np.all(status_mask[-1, :] == 1)
    assert np.all(status_mask[1:, 0] == 1)
    assert np.all(status_mask[1:, -1] == 1)
    # Interior cells away from land & border -> Water (2)
    assert np.all(status_mask[2:-1, 1:-1] == 2)
    assert np.array_equal(is_boundary, status_mask == 1)


def test_mailer_fallback_cross_platform(monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    # Should save local HTML fallback without crashing on Windows (no hardcoded /tmp)
    send_simulation_email(
        to_list=["test@example.com"],
        subject="Fallback Check",
        html_body="<p>OK</p>",
    )
