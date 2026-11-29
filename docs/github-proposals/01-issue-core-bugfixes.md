# Issue Draft 1: Core Domain Model (`model.py`) & Simulation Engine (`predict.py`) Bugfixes

**Target repository:** `marc-portier/cscm`
**Proposed branch / PR:** `thijsmissiaen:fix/core-model-and-simulation`
**Related backlog items:** `BL-18`, `BL-17`

---

## Summary
While reviewing `cscm` (specifically `src/cscm/model.py` and `src/cscm/simulation/`) in preparation for contributing North Sea wind/wave forcing (`BL-24`) and a public web prototype (Milestone 8), I spotted several runtime bugs and portability/performance gaps that prevent `MovingObject` / `TrajectoryCalculator` from running and affect `simulate_test_swim` / `plot_daily_simulations`.

I already prepared and verified fixes with full unit tests (`pytest`) on a dedicated branch (`fix/core-model-and-simulation`) and would love to open a small, clean PR if this aligns with your current `BL-18` work.

## Key Findings & Fixes
1. **`src/cscm/model.py` & `src/cscm/wellknown.py`**:
   - Fixed compass vs. math angle swap in `MovingObject.calculate_speed` (`v_east = v * sin(θ)`, `v_north = v * cos(θ)`) and fixed keyword args (`v_east_mps`, `v_north_mps`).
   - Fixed `MovingObject.start` (`at` instead of `at.pos`) and `MovingObject.move` (`environment.current()`, `Position.relative_speed_time`, added `return new_position`).
   - Fixed `Swimmer.calculate_proper_speed_mps` passing elapsed `self.time_s` to `speed_fn` and not double-adding `speed + speed_jitter_fn(...)`.
   - Fixed typo `TrajectoryResult.durartion_s` -> `duration_s`, implemented `TrajectoryFinder._is_within_tolerance`, and fixed `SWIMMERS["MPO"]` symmetric jitter.
2. **`src/cscm/simulation/`**:
   - Guarded optional `coastline_wkt_path` before logging in `plot_daily_simulations`.
   - Replaced hardcoded `UTC+2 / CEST` with `zoneinfo.ZoneInfo(cfg.tz_str)`.
   - Fixed legend max current speed (`df['v_magnitude'].max()` instead of `df.iloc[-1]`) and wired `calc.swimmer_speed_mps` from `wellknown.SWIMMERS` into `simulate_test_swim` and plot labels.
   - Added pre-built `scipy.interpolate.RegularGridInterpolator` + midpoint (`rk2`) integrator to `CmemsForecastCurrentsModel` / `simulate_test_swim`.
   - Replaced hardcoded `/tmp` paths with `tempfile.gettempdir()` for Windows/cross-platform support and added `SMTP_STARTTLS` support on port 587.
3. **Performance & Packaging**:
   - Vectorized `classify_grid_cells` with `scipy.ndimage.binary_dilation`.
   - Made `cscm.moon.phases` ephemeris loading lazy so importing the module triggers no disk/network I/O.
   - Merged overlapping NetCDF files along `time` in `CmemsCurrentBroker`.
   - Added MIT `LICENSE`, relaxed `requires-python = ">=3.12"`, and added `.github/workflows/ci.yml`.
