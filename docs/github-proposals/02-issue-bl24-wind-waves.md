# Issue Draft 2: BL-24 Wind & Wave Forcing Integration (`cscm.meteo` & UDAL Brokers) + BL-6 Harmonic Tide

**Target repository:** `marc-portier/cscm`
**Proposed branch / PR:** `thijsmissiaen:feat/wind-wave-forcing-bl24`
**Related backlog items:** `BL-24`, `BL-6`, `BL-17`

---

## Summary
From earlier North Sea wind/coastal modeling work, I would like to contribute an initial implementation of **`BL-24` (Wave & Wind Forcing Datasets Integration)** that plugs cleanly into your existing **UDAL (`cscm.broker`)** and **`AbstractDataStoreManager` (`cscm.storage`)** architecture, paired with **`BL-6` (Standalone Harmonic Tidal Model)** for offline/non-BE fallback.

## Proposed Architecture
1. **`cscm.meteo.physics`**:
   - Explicit directional convention separation (`wind_from_deg` meteorological vs. `wind_towards_deg` drift vector) to avoid 180° errors.
   - **Wind-against-tide chop index** (`wind_against_tide_index`), **onshore/offshore beach safety** (`onshore_offshore_assessment` against `seaward_bearing_deg`), **surface leeway drift** (`leeway_drift_vector`), **wave fatigue pace multiplier**, and an explainable **0–100 swim safety score**.
2. **Open-Meteo Weather & Marine + Optional MDK Adapter**:
   - `OpenMeteoClient` & `OpenMeteoDataManager` (zero API credentials required, `catalog.json` caching with 3h refresh).
   - `OpenMeteoWindBroker` (`urn:cscm:query:wind`) and `OpenMeteoWaveBroker` (`urn:cscm:query:wave`) registered on `CompositeDataBroker`.
   - `MdkMeteoClient` wrapping `MdkClient` for Westhinder/Oostende/Zeebrugge buoys/anemometers when `MDK_USERNAME`/`MDK_PASSWORD` are set (`BL-17` graceful degradation when absent).
3. **`cscm.tide.harmonic` (`BL-6`)**:
   - Standalone harmonic tide predictor (`M2, S2, N2, K2, K1, O1, M4`) calibrated for the Belgian coast with alongshore chainage phase lag and HW/LW extreme detection.

All logic is covered by mocked hermetic unit tests (`tests/test_meteo_bl24.py`, `tests/test_harmonic_tide.py`) so `pytest` runs 100% offline. Let me know if you'd like me to open the PR!
