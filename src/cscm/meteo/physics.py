"""
Meteorological & Wave Physics for Open-Water Swimming (BL-24).

Enforces strict directional convention clarity:
- Meteorological wind direction (`wind_from_deg`) is the direction FROM which the wind blows.
- Oceanographic current & drift directions (`towards_deg`) are the direction TOWARDS which water moves.
"""

import math
from typing import Any, Dict, List

from cscm.model import SpeedVector

_BEAUFORT_THRESHOLDS: list[tuple[float, int, str]] = [
    (0.3, 0, "Calm"),
    (1.6, 1, "Light air"),
    (3.4, 2, "Light breeze"),
    (5.5, 3, "Gentle breeze"),
    (8.0, 4, "Moderate breeze"),
    (10.8, 5, "Fresh breeze"),
    (13.9, 6, "Strong breeze"),
    (17.2, 7, "Near gale"),
    (20.8, 8, "Gale"),
    (24.5, 9, "Strong gale"),
    (28.5, 10, "Storm"),
    (32.7, 11, "Violent storm"),
]


def wind_from_to_towards(wind_from_deg: float) -> float:
    """Convert meteorological 'wind from' bearing to vector 'wind towards' bearing [0, 360)."""
    return (wind_from_deg + 180.0) % 360.0


def beaufort_scale(speed_mps: float) -> tuple[int, str]:
    """Return WMO (Beaufort force, English description) for 10 m wind speed in m/s."""
    v = max(0.0, float(speed_mps))
    for upper, force, label in _BEAUFORT_THRESHOLDS:
        if v < upper:
            return force, label
    return 12, "Hurricane"


def wind_against_tide_index(
    wind_speed_mps: float,
    wind_from_deg: float,
    current_u_mps: float,
    current_v_mps: float,
) -> Dict[str, Any]:
    """
    Evaluate wind-against-tide interaction (steep chop generation in the North Sea).

    Returns alignment_cos (+1 = wind with current, -1 = wind directly against current),
    opposing_index = max(0, -alignment_cos) * wind_speed * current_speed, and risk label.
    """
    c_mag = math.hypot(current_u_mps, current_v_mps)
    w_mag = max(0.0, float(wind_speed_mps))

    if c_mag < 0.05 or w_mag < 1.5:
        return {
            "alignment_cos": 0.0,
            "opposing_index": 0.0,
            "chop_risk": "calm",
            "label_nl": "Kentering / rustig water",
            "label_en": "Slack / calm interaction",
        }

    towards_rad = math.radians(wind_from_to_towards(wind_from_deg))
    w_u = math.sin(towards_rad)
    w_v = math.cos(towards_rad)
    c_u = current_u_mps / c_mag
    c_v = current_v_mps / c_mag

    alignment_cos = w_u * c_u + w_v * c_v
    opposing_index = max(0.0, -alignment_cos) * w_mag * c_mag

    if alignment_cos <= -0.35 and opposing_index >= 2.0:
        chop_risk = "wind_against_tide"
        label_nl = "Wind tegen tij (korte, steile golfslag)"
        label_en = "Wind against tide (steep chop)"
    elif abs(alignment_cos) < 0.35 and w_mag >= 5.5:
        chop_risk = "cross_chop"
        label_nl = "Dwarswind op getijstroom"
        label_en = "Cross-wind on tidal stream"
    elif alignment_cos >= 0.35:
        chop_risk = "wind_with_tide"
        label_nl = "Wind mee met getijstroom"
        label_en = "Wind aligned with tide"
    else:
        chop_risk = "calm"
        label_nl = "Beperkte wind-tij interactie"
        label_en = "Mild wind-tide interaction"

    return {
        "alignment_cos": round(alignment_cos, 4),
        "opposing_index": round(opposing_index, 3),
        "chop_risk": chop_risk,
        "label_nl": label_nl,
        "label_en": label_en,
    }


def onshore_offshore_assessment(
    wind_from_deg: float,
    seaward_bearing_deg: float = 335.0,
) -> Dict[str, Any]:
    """
    Classify wind relative to beach orientation (`seaward_bearing_deg`, default 335 deg NNW).

    `onshore_component` is +1.0 for pure onshore wind (blowing from sea onto the beach)
    and -1.0 for pure offshore wind (blowing from beach out to sea).
    """
    delta_rad = math.radians(wind_from_deg - seaward_bearing_deg)
    onshore_component = math.cos(delta_rad)

    if onshore_component >= 0.35:
        regime = "onshore"
        label_nl = "Aanlandig (branding/golven)"
        label_en = "Onshore (surf & chop)"
    elif onshore_component <= -0.35:
        regime = "offshore"
        label_nl = "Aflandig (verhoogd afdrijfrisico)"
        label_en = "Offshore (elevated drift risk)"
    else:
        regime = "cross_shore"
        label_nl = "Langs de kust"
        label_en = "Alongshore / cross-shore"

    return {
        "regime": regime,
        "onshore_component": round(onshore_component, 4),
        "label_nl": label_nl,
        "label_en": label_en,
    }


def leeway_drift_vector(
    wind_speed_mps: float,
    wind_from_deg: float,
    leeway_factor: float = 0.025,
) -> SpeedVector:
    """
    Estimate surface wind leeway / Stokes drift vector for an open-water swimmer.
    Default leeway_factor is 2.5% of 10 m wind speed in the 'towards' direction.
    """
    towards_rad = math.radians(wind_from_to_towards(wind_from_deg))
    mag = max(0.0, float(wind_speed_mps)) * leeway_factor
    return SpeedVector(
        v_east_mps=mag * math.sin(towards_rad),
        v_north_mps=mag * math.cos(towards_rad),
    )


def wave_fatigue_multiplier(
    wave_height_m: float,
    wave_period_s: float,
    relative_angle_deg: float = 0.0,
) -> float:
    """
    Compute swimmer pace multiplier in [0.65, 1.0] due to wave height and steepness.
    """
    hs = max(0.0, float(wave_height_m))
    tp = max(1.5, float(wave_period_s))
    steepness = hs / (1.56 * tp * tp)
    head_factor = 0.65 + 0.35 * abs(math.cos(math.radians(relative_angle_deg)))
    penalty = min(0.35, 0.14 * hs * head_factor + 1.2 * max(0.0, steepness - 0.02))
    return round(max(0.65, min(1.0, 1.0 - penalty)), 4)


def compute_swim_safety_score(
    current_mps: float,
    wind_speed_mps: float,
    wind_from_deg: float,
    wave_height_m: float,
    wave_period_s: float,
    seaward_bearing_deg: float = 335.0,
    swimmer_speed_mps: float = 1.0,
    current_u_mps: float = 0.0,
    current_v_mps: float = 0.0,
) -> Dict[str, Any]:
    """
    Compute an explainable 0-100 open-water swim safety score and classification.
    """
    score = 100.0
    reasons_nl: List[str] = []
    reasons_en: List[str] = []

    c_mag = max(abs(current_mps), math.hypot(current_u_mps, current_v_mps))
    ratio = c_mag / max(0.4, swimmer_speed_mps)
    if ratio >= 1.0:
        score -= 32.0
        reasons_nl.append(f"Stroming ({c_mag:.2f} m/s) overstijgt zwemsnelheid ({swimmer_speed_mps:.2f} m/s)")
        reasons_en.append(f"Current ({c_mag:.2f} m/s) exceeds swimmer pace ({swimmer_speed_mps:.2f} m/s)")
    elif ratio >= 0.7:
        score -= 18.0
        reasons_nl.append(f"Sterke getijstroom ({c_mag:.2f} m/s)")
        reasons_en.append(f"Strong tidal current ({c_mag:.2f} m/s)")
    elif ratio >= 0.45:
        score -= 7.0

    bft, bft_desc = beaufort_scale(wind_speed_mps)
    if wind_speed_mps >= 10.8:  # 6 Bft+
        score -= 32.0
        reasons_nl.append(f"Harde wind ({bft} Bft, {wind_speed_mps:.1f} m/s)")
        reasons_en.append(f"Strong wind ({bft} Bft, {wind_speed_mps:.1f} m/s)")
    elif wind_speed_mps >= 8.0:  # 5 Bft
        score -= 18.0
        reasons_nl.append(f"Vrij krachtige wind ({bft} Bft)")
        reasons_en.append(f"Fresh breeze ({bft} Bft)")
    elif wind_speed_mps >= 5.5:  # 4 Bft
        score -= 8.0

    if wave_height_m >= 1.2:
        score -= 28.0
        reasons_nl.append(f"Hoge golfslag (Hs {wave_height_m:.2f} m)")
        reasons_en.append(f"High waves (Hs {wave_height_m:.2f} m)")
    elif wave_height_m >= 0.7:
        score -= 14.0
        reasons_nl.append(f"Matige golven (Hs {wave_height_m:.2f} m, Tp {wave_period_s:.1f} s)")
        reasons_en.append(f"Moderate waves (Hs {wave_height_m:.2f} m, Tp {wave_period_s:.1f} s)")
    elif wave_height_m >= 0.4:
        score -= 5.0

    wat = wind_against_tide_index(wind_speed_mps, wind_from_deg, current_u_mps, current_v_mps)
    if wat["chop_risk"] == "wind_against_tide":
        score -= 15.0
        reasons_nl.append(wat["label_nl"])
        reasons_en.append(wat["label_en"])
    elif wat["chop_risk"] == "cross_chop":
        score -= 7.0

    shore = onshore_offshore_assessment(wind_from_deg, seaward_bearing_deg)
    if shore["regime"] == "offshore" and wind_speed_mps >= 6.0:
        score -= 10.0
        reasons_nl.append("Aflandige wind bij matige/krachtige bries")
        reasons_en.append("Offshore wind with moderate/fresh breeze")

    final_score = int(max(0, min(100, round(score))))
    if final_score >= 70:
        rating = "favorable"
        label_nl = "Gunstig"
        label_en = "Favorable"
    elif final_score >= 42:
        rating = "caution"
        label_nl = "Opgelet"
        label_en = "Caution"
    else:
        rating = "hazardous"
        label_nl = "Gevaarlijk"
        label_en = "Hazardous"

    if not reasons_nl:
        reasons_nl.append("Beheerste stroming, wind en golfslag")
        reasons_en.append("Manageable current, wind, and wave conditions")

    return {
        "score": final_score,
        "rating": rating,
        "label_nl": label_nl,
        "label_en": label_en,
        "beaufort": bft,
        "beaufort_desc": bft_desc,
        "wind_against_tide": wat,
        "shore_regime": shore,
        "reasons_nl": reasons_nl,
        "reasons_en": reasons_en,
    }
