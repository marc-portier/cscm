# Issue Draft 3: Milestone 8 Prototype — Public Serverless "Waze for Swimmers" Webapp

**Target repository:** `marc-portier/cscm`
**Proposed branch / PR:** `thijsmissiaen:feat/public-webapp`
**Related backlog items:** Milestone 8, `BL-22`, `BL-24`, `BL-6`

---

## Summary
Building on your Milestone 8 vision (*"Waze for Swimmers"* serverless public web interface) and your expert panel feedback (`BL-22`), I built a responsive public web application in `webapp/` (React + TypeScript + Vite + Tailwind + Leaflet) together with an optional local FastAPI bridge (`src/cscm/web/api.py`).

## Highlights
- **Zero-backend public deployment (GitHub Pages ready)**: Runs directly in any browser with live **Open-Meteo Weather & Marine API** data (no API keys required), client-side harmonic Belgian tide prediction (`m TAW` + alongshore phase lag), and graceful offline fallback. Automatically upgrades to live CMEMS/HIC/MDK data if a local `uvicorn cscm.web.api:app --port 8095` bridge is running.
- **3 Interactive Views (NL / EN toggle)**:
  1. **Strandpostprofiel**: Interactive SVG lifeguard profile inspired by `v12` (15-min flood/ebb spine, TAW water level curve, pace benchmarks, wind/wave hover details, explainable safety score, and collapsible reading guide per `BL-22`).
  2. **Routeplanner**: Interactive Leaflet + OpenSeaMap map with presets (*Koksijde 6h clear of Colruyt mussel farm*, *Bredene–Vosseslag*, *Nieuwpoort–Oostende*, *Cap Blanc Nez–Dover*), 15-min Visgraat drift ribs, 24-hour Zermelo departure window scanner, wind-drift / wave-fatigue toggles, and GPX 1.1 export.
  3. **Noordzee wind & golven**: Station comparison table across all Belgian coastal municipalities, live wind-vs-current compass rose, and 48h wave/wind timeline.

Would you be open to reviewing this as a Milestone 8 prototype PR (or keeping it deployed via GitHub Pages as a live demo)?
