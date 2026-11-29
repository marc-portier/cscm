"""
Optional FastAPI Bridge for the CSCM Public Webapp (Milestone 8).

Run locally with:
    uvicorn cscm.web.api:app --port 8095
"""

from datetime import datetime, timedelta, timezone
import logging
import math
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import yaml

from cscm.broker import get_broker
from cscm.meteo.physics import (
    compute_swim_safety_score,
    leeway_drift_vector,
    wave_fatigue_multiplier,
)
from cscm.model import Position, haversine_distance_m
from cscm.tide.harmonic import alongshore_phase_lag_minutes, find_tidal_extremes, predict_harmonic_tide
from cscm.wellknown import POSITIONS as WK_POSITIONS

log = logging.getLogger(__name__)


def _locations_yaml_path() -> Path:
    return Path(__file__).resolve().parents[1] / "resources" / "be-full-coast-locations.yaml"


def _load_coast_registry() -> Dict[str, Any]:
    path = _locations_yaml_path()
    if not path.exists():
        return {"metadata": {}, "municipalities": {}, "landmarks": [], "chainage_750m": []}
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def _nearest_chainage_km(lat: float, lon: float, registry: Dict[str, Any]) -> float:
    nodes = registry.get("chainage_750m", [])
    if not nodes:
        return 31.5
    best = min(
        nodes,
        key=lambda n: (float(n["lat"]) - lat) ** 2 + (float(n["lon"]) - lon) ** 2,
    )
    return float(best.get("chainage_km", 31.5))


class SimulateRequest(BaseModel):
    start_lat: float = Field(51.1194, ge=48.0, le=58.0)
    start_lon: float = Field(2.62575, ge=-5.0, le=10.0)
    start_time_iso: Optional[str] = None
    heading_deg: float = Field(316.0, ge=0.0, le=360.0)
    duration_hours: float = Field(6.0, gt=0.1, le=24.0)
    swimmer_speed_mps: float = Field(1.0, gt=0.2, le=2.5)
    time_step_sec: int = Field(120, ge=30, le=900)
    include_wind_drift: bool = True
    include_wave_fatigue: bool = True


def create_app() -> FastAPI:
    app = FastAPI(
        title="CSCM Hydrodynamic & Swim Planning API",
        version="0.1.0",
        description="Optional local bridge connecting CSCM UDAL brokers and RK2 trajectory simulator to the web UI.",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    def health() -> Dict[str, Any]:
        cmems_dir = Path(os.environ.get("CMEMS_DATA_FOLDER", "src/cscm/current/cmems/data_store"))
        nc_count = len(list(cmems_dir.glob("*.nc"))) if cmems_dir.exists() else 0
        return {
            "status": "ok",
            "service": "cscm-web-bridge",
            "providers": {
                "cmems_cached_files": nc_count,
                "hic_waterinfo": True,
                "mdk_configured": bool(os.environ.get("MDK_USERNAME") and os.environ.get("MDK_PASSWORD")),
                "open_meteo": True,
                "harmonic_tide": True,
            },
        }

    @app.get("/api/locations")
    def locations() -> Dict[str, Any]:
        reg = _load_coast_registry()
        wellknown = {
            k: {"label": v.label, "lat": v.lat, "lon": v.lon}
            for k, v in WK_POSITIONS.items()
        }
        return {
            "metadata": reg.get("metadata", {}),
            "municipalities": reg.get("municipalities", {}),
            "landmarks": reg.get("landmarks", []),
            "chainage_750m": reg.get("chainage_750m", []),
            "wellknown_positions": wellknown,
        }

    @app.get("/api/conditions")
    def conditions(
        lat: float = Query(51.2548, ge=48.0, le=58.0),
        lon: float = Query(2.9724, ge=-5.0, le=10.0),
        date: Optional[str] = Query(None, description="YYYY-MM-DD in UTC"),
        seaward_bearing: float = Query(335.0, ge=0.0, le=360.0),
        swimmer_speed: float = Query(1.0, gt=0.2, le=2.5),
    ) -> Dict[str, Any]:
        reg = _load_coast_registry()
        chainage_km = _nearest_chainage_km(lat, lon, reg)
        if date:
            try:
                day_start = datetime.fromisoformat(date).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=timezone.utc)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=f"Invalid date format: {exc}") from exc
        else:
            day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        day_end = day_start + timedelta(hours=24)

        broker = get_broker()
        sources_used: Dict[str, str] = {}

        # Tide water level: try broker, fall back to standalone harmonic model
        tide_df = None
        try:
            res_tide = broker.query("tide", lat=lat, lon=lon, start_time=day_start, end_time=day_end)
            df_t = res_tide.to_dataframe()
            if not df_t.empty:
                tide_df = df_t
                sources_used["tide"] = str(res_tide.metadata.get("provider", "hic/mdk"))
        except Exception as e:
            log.info(f"Tide broker fallback to harmonic model: {e}")

        if tide_df is None or tide_df.empty:
            tide_df = predict_harmonic_tide(day_start, day_end, step_minutes=5, chainage_km=chainage_km)
            sources_used["tide"] = "harmonic"

        extremes = find_tidal_extremes(tide_df)

        # Wind & Wave via Open-Meteo broker with graceful offline fallback
        wind_rows: List[Dict[str, Any]] = []
        wave_rows: List[Dict[str, Any]] = []
        try:
            df_w = broker.query("wind", lat=lat, lon=lon, start_time=day_start, end_time=day_end).to_dataframe()
            wind_rows = df_w.to_dict(orient="records")
            sources_used["wind"] = "open-meteo"
        except Exception as e:
            log.info(f"Wind broker unavailable: {e}")
            sources_used["wind"] = "unavailable"

        try:
            df_wav = broker.query("wave", lat=lat, lon=lon, start_time=day_start, end_time=day_end).to_dataframe()
            wave_rows = df_wav.to_dict(orient="records")
            sources_used["wave"] = "open-meteo-marine"
        except Exception as e:
            log.info(f"Wave broker unavailable: {e}")
            sources_used["wave"] = "unavailable"

        # Compute summary safety score at midday / first sample
        w0 = wind_rows[len(wind_rows) // 2] if wind_rows else {"wind_speed_10m_m_s": 4.0, "wind_direction_from_deg": 250.0}
        wav0 = wave_rows[len(wave_rows) // 2] if wave_rows else {"wave_height_m": 0.4, "wave_period_s": 5.0, "ocean_current_velocity_m_s": 0.6}
        c_u = float(wav0.get("ocean_current_velocity_m_s") or 0.6) * math.sin(math.radians(float(wav0.get("ocean_current_direction_deg") or 65.0)))
        c_v = float(wav0.get("ocean_current_velocity_m_s") or 0.6) * math.cos(math.radians(float(wav0.get("ocean_current_direction_deg") or 65.0)))
        safety = compute_swim_safety_score(
            current_mps=math.hypot(c_u, c_v),
            wind_speed_mps=float(w0.get("wind_speed_10m_m_s") or 0.0),
            wind_from_deg=float(w0.get("wind_direction_from_deg") or 270.0),
            wave_height_m=float(wav0.get("wave_height_m") or 0.0),
            wave_period_s=float(wav0.get("wave_period_s") or 5.0),
            seaward_bearing_deg=seaward_bearing,
            swimmer_speed_mps=swimmer_speed,
            current_u_mps=c_u,
            current_v_mps=c_v,
        )

        # Serialize timestamps cleanly
        tide_series = [
            {
                "timestamp": pd_ts.isoformat() if hasattr(pd_ts, "isoformat") else str(pd_ts),
                "water_level_m_taw": float(row["water_level_m_taw"]),
                "source": str(row.get("source", sources_used["tide"])),
            }
            for pd_ts, row in zip(tide_df["timestamp"], tide_df.to_dict(orient="records"))
        ]

        return {
            "lat": lat,
            "lon": lon,
            "chainage_km": chainage_km,
            "phase_lag_minutes": round(alongshore_phase_lag_minutes(chainage_km), 2),
            "sources": sources_used,
            "safety": safety,
            "tide_extremes": [
                {
                    "type": ex["type"],
                    "timestamp": ex["timestamp"].isoformat() if hasattr(ex["timestamp"], "isoformat") else str(ex["timestamp"]),
                    "water_level_m_taw": ex["water_level_m_taw"],
                }
                for ex in extremes
            ],
            "tide_series": tide_series,
            "wind_series": [
                {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in r.items()}
                for r in wind_rows
            ],
            "wave_series": [
                {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in r.items()}
                for r in wave_rows
            ],
        }

    @app.post("/api/simulate")
    def simulate(req: SimulateRequest) -> Dict[str, Any]:
        start_dt = (
            datetime.fromisoformat(req.start_time_iso.replace("Z", "+00:00"))
            if req.start_time_iso
            else datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        )
        if start_dt.tzinfo is None:
            start_dt = start_dt.replace(tzinfo=timezone.utc)

        # Use harmonic coastal tidal stream model when live CMEMS is not cached
        duration_sec = int(req.duration_hours * 3600)
        heading_rad = math.radians(req.heading_deg)

        wind_speed = 4.5 if req.include_wind_drift else 0.0
        wind_from = 250.0
        wave_hs = 0.45 if req.include_wave_fatigue else 0.0
        wave_tp = 5.2

        effective_swim_speed = req.swimmer_speed_mps * (
            wave_fatigue_multiplier(wave_hs, wave_tp, 0.0) if req.include_wave_fatigue else 1.0
        )
        v_swim_e = effective_swim_speed * math.sin(heading_rad)
        v_swim_n = effective_swim_speed * math.cos(heading_rad)
        leeway = leeway_drift_vector(wind_speed, wind_from) if req.include_wind_drift else leeway_drift_vector(0.0, 0.0)

        def coastal_stream(moment: datetime) -> tuple[float, float]:
            # Semi-diurnal coastal tidal stream aligned ~65° / 245° (Belgian coast)
            hours = (moment - datetime(2000, 1, 1, tzinfo=timezone.utc)).total_seconds() / 3600.0
            omega = 2.0 * math.pi / 12.4206
            along_mps = 0.85 * math.sin(omega * hours)
            axis_rad = math.radians(65.0)
            return along_mps * math.sin(axis_rad), along_mps * math.cos(axis_rad)

        pos = Position(req.start_lat, req.start_lon)
        cur_t = start_dt
        points = []
        for elapsed in range(0, duration_sec + req.time_step_sec, req.time_step_sec):
            u_c, v_c = coastal_stream(cur_t)
            points.append({
                "elapsed_s": elapsed,
                "time": cur_t.isoformat(),
                "lat": round(pos.lat, 6),
                "lon": round(pos.lon, 6),
                "u_current": round(u_c, 4),
                "v_current": round(v_c, 4),
                "current_speed_mps": round(math.hypot(u_c, v_c), 4),
            })
            if elapsed >= duration_sec:
                break
            half = 0.5 * req.time_step_sec
            u_mid, v_mid = coastal_stream(cur_t + timedelta(seconds=half))
            v_e = v_swim_e + u_mid + leeway.v_east_mps
            v_n = v_swim_n + v_mid + leeway.v_north_mps
            pos = Position(
                lat=pos.lat + (v_n * req.time_step_sec) / 111132.0,
                lon=pos.lon + (v_e * req.time_step_sec) / (111132.0 * math.cos(math.radians(pos.lat))),
            )
            cur_t += timedelta(seconds=req.time_step_sec)

        intended_end = Position(
            lat=req.start_lat + (v_swim_n * duration_sec) / 111132.0,
            lon=req.start_lon + (v_swim_e * duration_sec) / (111132.0 * math.cos(math.radians(req.start_lat))),
        )
        drift_m = haversine_distance_m(pos, intended_end)
        net_dist_m = haversine_distance_m(Position(req.start_lat, req.start_lon), pos)

        return {
            "points": points,
            "summary": {
                "start_time_utc": start_dt.isoformat(),
                "end_time_utc": cur_t.isoformat(),
                "effective_swim_speed_mps": round(effective_swim_speed, 3),
                "net_ground_distance_m": round(net_dist_m, 1),
                "drift_from_backbone_m": round(drift_m, 1),
                "end_lat": round(pos.lat, 6),
                "end_lon": round(pos.lon, 6),
            },
        }

    return app


app = create_app()
