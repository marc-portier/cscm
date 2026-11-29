"""Export Marc Portier's Belgian Coast registry & wellknown positions to webapp/src/data/belgianCoast.json."""

import json
from pathlib import Path
import sys
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "src"))

from cscm.wellknown import POSITIONS as WK_POSITIONS  # noqa: E402


def main() -> None:
    yaml_path = REPO_ROOT / "src" / "cscm" / "resources" / "be-full-coast-locations.yaml"
    with open(yaml_path, "r", encoding="utf-8") as f:
        data = yaml.safe_load(f)

    municipalities = []
    for m_key, m_val in (data.get("municipalities") or {}).items():
        posts = []
        for p_key, p_val in (m_val.get("posts") or {}).items():
            posts.append({
                "key": p_key,
                "code": str(p_val.get("code", p_key)),
                "name": p_val.get("name", p_key),
                "description": p_val.get("description", ""),
                "lat": float(p_val["lat"]),
                "lon": float(p_val["lon"]),
                "guarded_zone_m": int(p_val.get("guarded_zone_m", 200)),
                "chainage_km": float(p_val.get("chainage_km", 31.5)),
                "is_hp": bool(p_val.get("is_hp", False)),
                "season": str(p_val.get("season", "")),
                "is_default_benchmark": bool(p_val.get("is_default_benchmark", False)),
            })
        municipalities.append({
            "key": m_key,
            "name": m_val.get("name", m_key),
            "water_level_station": m_val.get("water_level_station", "oostende"),
            "seaward_bearing_deg": float(m_val.get("seaward_bearing_deg", 335.0)),
            "posts": posts,
        })

    # Approximate Colruyt Zeeboerderij / Westdiep offshore mussel farm zone (~5 km offshore Nieuwpoort-Oostduinkerke)
    obstructions = [
        {
            "id": "colruyt-zeeboerderij-westdiep",
            "name": "Zeeboerderij Westdiep (Colruyt mosselzone)",
            "description": "Offshore aquaculture zone ~5 km off Nieuwpoort / Oostduinkerke — maintain safe clearance.",
            "polygon": [
                [51.182, 2.635],
                [51.192, 2.635],
                [51.192, 2.672],
                [51.182, 2.672],
            ],
        }
    ]

    out = {
        "metadata": data.get("metadata", {}),
        "municipalities": municipalities,
        "landmarks": data.get("landmarks", []),
        "chainage_750m": data.get("chainage_750m", []),
        "wellknown": {
            k: {"label": v.label, "lat": v.lat, "lon": v.lon}
            for k, v in WK_POSITIONS.items()
        },
        "obstructions": obstructions,
    }

    out_path = REPO_ROOT / "webapp" / "src" / "data" / "belgianCoast.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print(f"Wrote {out_path} ({len(municipalities)} municipalities, {len(out['landmarks'])} landmarks)")


if __name__ == "__main__":
    main()
