"""Unit tests for core domain model in cscm.model and cscm.wellknown."""

from datetime import datetime, timedelta, timezone
import math
import pytest

from cscm.model import (
    Environment,
    EnvironmentModel,
    Position,
    SpeedVector,
    Swimmer,
    TrajectoryCalculator,
    TrajectoryFinder,
    haversine_distance_m,
)
from cscm.wellknown import SWIMMERS, constant, signed_jitter


class StaticEnvironment(Environment):
    def __init__(self, u_mps: float = 0.0, v_mps: float = 0.0):
        self._current = SpeedVector(v_east_mps=u_mps, v_north_mps=v_mps)

    def current(self) -> SpeedVector:
        return self._current


class StaticEnvironmentModel(EnvironmentModel):
    def __init__(self, u_mps: float = 0.0, v_mps: float = 0.0):
        self._env = StaticEnvironment(u_mps=u_mps, v_north_mps=v_mps) if False else StaticEnvironment(u_mps, v_mps)

    def get_environment(self, position: Position, moment: datetime) -> Environment:
        return self._env


def test_speed_vector_compass_convention():
    north = SpeedVector(v_east_mps=0.0, v_north_mps=1.0)
    assert math.isclose(north.speed_mps, 1.0)
    assert math.isclose(north.direction_deg, 0.0, abs_tol=1e-9)

    east = SpeedVector(v_east_mps=1.0, v_north_mps=0.0)
    assert math.isclose(east.direction_deg, 90.0, abs_tol=1e-9)


def test_swimmer_calculate_speed_compass_headings():
    swimmer = Swimmer(name="Test", speed_fn=constant(1.0))
    env = StaticEnvironment()
    swimmer.start(at=Position(51.25, 2.97), environment=env)

    v_north = swimmer.calculate_speed(0.0, 60, env)
    assert math.isclose(v_north.v_east_mps, 0.0, abs_tol=1e-9)
    assert math.isclose(v_north.v_north_mps, 1.0, abs_tol=1e-9)

    v_east = swimmer.calculate_speed(90.0, 60, env)
    assert math.isclose(v_east.v_east_mps, 1.0, abs_tol=1e-9)
    assert math.isclose(v_east.v_north_mps, 0.0, abs_tol=1e-9)


def test_swimmer_elapsed_time_and_jitter_not_doubled():
    # Speed increases linearly with elapsed time (self.time_s)
    swimmer = Swimmer(
        name="FatigueTest",
        speed_fn=lambda elapsed_s: 1.0 - 0.1 * (elapsed_s / 3600.0),
        speed_jitter_fn=lambda elapsed_s, s: s * 0.99,
        heading_jitter_fn=signed_jitter(0.0),
    )
    env = StaticEnvironment()
    swimmer.start(at=Position(51.25, 2.97), environment=env)

    # First move at elapsed=0 -> speed=0.99 (not 1.0 + 0.99)
    s0 = swimmer.calculate_proper_speed_mps(0.0, 60, env)
    assert math.isclose(s0, 0.99, rel_tol=1e-6)

    new_pos = swimmer.move(0.0, 3600, env)
    assert isinstance(new_pos, Position)
    assert new_pos.lat > 51.25
    assert swimmer.time_s == 3600

    # At elapsed=3600, speed_fn(3600)=0.90 -> 0.90 * 0.99 = 0.891
    s1 = swimmer.calculate_proper_speed_mps(0.0, 60, env)
    assert math.isclose(s1, 0.891, rel_tol=1e-6)


def test_wellknown_mpo_speed_within_realistic_bounds():
    mpo = SWIMMERS["MPO"]
    env = StaticEnvironment()
    mpo.start(at=Position(51.25, 2.97), environment=env)
    for _ in range(20):
        s = mpo.calculate_proper_speed_mps(45.0, 60, env)
        assert 0.85 <= s <= 0.97
        dev = mpo.calculate_proper_direction_deviation(45.0, 60, env)
        assert -2.0 <= dev <= 2.0


def test_trajectory_calculator_and_finder_tolerance():
    swimmer = Swimmer(name="Const", speed_fn=constant(1.0))
    env_model = StaticEnvironmentModel(u_mps=0.5, v_mps=0.0)
    calc = TrajectoryCalculator(time_step_s=60)
    t0 = datetime(2026, 10, 20, 10, 0, tzinfo=timezone.utc)
    start = Position(51.25, 2.97)

    result = calc.calculate_trajectory(
        moving_object=swimmer,
        start_position=start,
        start_time=t0,
        heading_deg_fn=lambda t: 0.0,
        duration_s=600,
        environment_model=env_model,
    )
    assert result.duration_s == 600
    assert len(result.trajectory) == 11
    assert len(result.guidance) == 10
    final_pos = result.trajectory[-1][1]
    assert final_pos.lat > start.lat
    assert final_pos.lon > start.lon

    # Finder tolerance check
    finder = TrajectoryFinder(calc_time_step_s=60, environment_model=env_model)
    assert finder._is_within_tolerance(final_pos, final_pos, tolerance_m=10.0)
    assert not finder._is_within_tolerance(start, final_pos, tolerance_m=10.0)
    assert haversine_distance_m(start, final_pos) > 500.0
    assert env_model.get_environment(start, t0).wind() is None
    assert env_model.get_environment(start, t0).waves() is None
