"""Unit tests for the optional FastAPI CSCM web bridge."""

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

from cscm.web.api import create_app  # noqa: E402


@pytest.fixture
def client():
    return TestClient(create_app())


def test_health_and_locations(client: TestClient):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["status"] == "ok"
    assert payload["providers"]["harmonic_tide"] is True

    loc_resp = client.get("/api/locations")
    assert loc_resp.status_code == 200
    loc_data = loc_resp.json()
    assert "municipalities" in loc_data
    assert "wellknown_positions" in loc_data
    assert "KOKSIJDE" in loc_data["wellknown_positions"]


def test_simulate_endpoint(client: TestClient):
    resp = client.post(
        "/api/simulate",
        json={
            "start_lat": 51.1194,
            "start_lon": 2.62575,
            "heading_deg": 316.0,
            "duration_hours": 2.0,
            "swimmer_speed_mps": 1.0,
            "time_step_sec": 300,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["points"]) == 25
    assert data["summary"]["net_ground_distance_m"] > 0
