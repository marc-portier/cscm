"""
Meteorological & Wave Forcing Module (BL-24).

Provides Open-Meteo weather/marine ingestion, optional MDK buoy/anemometer integration,
and open-water hydrodynamic/meteorological physics (wind-against-tide chop, leeway drift,
onshore/offshore safety, and wave fatigue).
"""

from cscm.meteo.physics import (
    beaufort_scale,
    compute_swim_safety_score,
    leeway_drift_vector,
    onshore_offshore_assessment,
    wave_fatigue_multiplier,
    wind_against_tide_index,
    wind_from_to_towards,
)
from cscm.meteo.open_meteo import OpenMeteoClient, OpenMeteoDataManager
from cscm.meteo.mdk_meteo import MdkMeteoClient

__all__ = [
    "wind_from_to_towards",
    "beaufort_scale",
    "wind_against_tide_index",
    "onshore_offshore_assessment",
    "leeway_drift_vector",
    "wave_fatigue_multiplier",
    "compute_swim_safety_score",
    "OpenMeteoClient",
    "OpenMeteoDataManager",
    "MdkMeteoClient",
]
