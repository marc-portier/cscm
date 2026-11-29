import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Download, Navigation, SlidersHorizontal, Sparkles } from 'lucide-react';
import { STRINGS } from '../lib/i18n';
import {
  buildGpxXml,
  computeBearingDeg,
  haversineDistanceM,
  pacePer100m,
  scanOptimalDepartureWindows,
  simulateTrajectoryRK2,
} from '../lib/physics';
import type { CoastDataset, ConditionsBundle, Lang } from '../lib/types';

interface PlannerViewProps {
  lang: Lang;
  coast: CoastDataset;
  dateStr: string;
  swimmerSpeedMps: number;
  onSwimmerSpeedChange: (speed: number) => void;
  bundle: ConditionsBundle | null;
}

interface RoutePreset {
  id: string;
  labelNl: string;
  labelEn: string;
  startLat: number;
  startLon: number;
  endLat: number;
  endLon: number;
  durationHours: number;
  chainageKm: number;
  alongshore: boolean;
}

const PRESETS: RoutePreset[] = [
  {
    id: 'koksijde-6h',
    labelNl: 'Koksijde 6u test (langs mosselboerderij)',
    labelEn: 'Koksijde 6h test (clear of mussel farm)',
    startLat: 51.13456,
    startLon: 2.6101,
    endLat: 51.248,
    endLon: 2.435,
    durationHours: 6.0,
    chainageKm: 6.75,
    alongshore: false,
  },
  {
    id: 'bredene-vosseslag',
    labelNl: 'Bredene Post 4 → Vosseslag (langs de kust)',
    labelEn: 'Bredene Post 4 → Vosseslag (alongshore)',
    startLat: 51.2548,
    startLon: 2.9724,
    endLat: 51.275,
    endLon: 3.014,
    durationHours: 1.5,
    chainageKm: 35.25,
    alongshore: true,
  },
  {
    id: 'nieuwpoort-oostende',
    labelNl: 'Nieuwpoort → Oostende kustzwem (16 km)',
    labelEn: 'Nieuwpoort → Oostende coastal swim (16 km)',
    startLat: 51.15667,
    startLon: 2.72333,
    endLat: 51.2333,
    endLon: 2.9167,
    durationHours: 4.5,
    chainageKm: 22.0,
    alongshore: true,
  },
  {
    id: 'cap-blanc-nez-dover',
    labelNl: 'Het Kanaal: Cap Blanc Nez → Dover',
    labelEn: 'English Channel: Cap Blanc Nez → Dover',
    startLat: 50.9202,
    startLon: 1.6962,
    endLat: 51.1132,
    endLon: 1.306,
    durationHours: 11.0,
    chainageKm: 0.0,
    alongshore: false,
  },
];

export const PlannerView: React.FC<PlannerViewProps> = ({
  lang,
  coast,
  dateStr,
  swimmerSpeedMps,
  onSwimmerSpeedChange,
  bundle,
}) => {
  const t = STRINGS[lang];
  const [presetId, setPresetId] = useState<string>(PRESETS[0].id);
  const [startPt, setStartPt] = useState<{ lat: number; lon: number }>({
    lat: PRESETS[0].startLat,
    lon: PRESETS[0].startLon,
  });
  const [endPt, setEndPt] = useState<{ lat: number; lon: number }>({
    lat: PRESETS[0].endLat,
    lon: PRESETS[0].endLon,
  });
  const [durationHours, setDurationHours] = useState<number>(PRESETS[0].durationHours);
  const [alongshoreConstrained, setAlongshoreConstrained] = useState<boolean>(PRESETS[0].alongshore);
  const [includeWindDrift, setIncludeWindDrift] = useState<boolean>(true);
  const [includeWaveFatigue, setIncludeWaveFatigue] = useState<boolean>(true);
  const [showSeaMap, setShowSeaMap] = useState<boolean>(true);
  const [departureTimeStr, setDepartureTimeStr] = useState<string>('09:00');
  const clickPhaseRef = useRef<'start' | 'end'>('start');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const seaMapLayerRef = useRef<L.TileLayer | null>(null);

  const headingDeg = useMemo(
    () => computeBearingDeg(startPt.lat, startPt.lon, endPt.lat, endPt.lon),
    [startPt, endPt]
  );

  const departureUtc = useMemo(() => {
    const [hh, mm] = departureTimeStr.split(':').map((n) => Number(n) || 0);
    // Treat input as Europe/Brussels roughly UTC+1/+2 via local Date string
    const localIso = `${dateStr}T${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}:00`;
    return new Date(localIso);
  }, [dateStr, departureTimeStr]);

  const activePreset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];

  const simResult = useMemo(
    () =>
      simulateTrajectoryRK2({
        startLat: startPt.lat,
        startLon: startPt.lon,
        startUtc: departureUtc,
        headingDeg,
        durationHours,
        swimmerSpeedMps,
        chainageKm: activePreset.chainageKm,
        hourly: bundle?.hourly ?? [],
        includeWindDrift,
        includeWaveFatigue,
        alongshoreConstrained,
      }),
    [
      startPt,
      departureUtc,
      headingDeg,
      durationHours,
      swimmerSpeedMps,
      activePreset.chainageKm,
      bundle,
      includeWindDrift,
      includeWaveFatigue,
      alongshoreConstrained,
    ]
  );

  const windows24h = useMemo(
    () =>
      scanOptimalDepartureWindows({
        dayStartUtc: new Date(`${dateStr}T00:00:00Z`),
        startLat: startPt.lat,
        startLon: startPt.lon,
        headingDeg,
        durationHours,
        swimmerSpeedMps,
        chainageKm: activePreset.chainageKm,
        seawardBearingDeg: 335,
        hourly: bundle?.hourly ?? [],
        includeWindDrift,
        includeWaveFatigue,
      }),
    [
      dateStr,
      startPt,
      headingDeg,
      durationHours,
      swimmerSpeedMps,
      activePreset.chainageKm,
      bundle,
      includeWindDrift,
      includeWaveFatigue,
    ]
  );

  const bestWindow = useMemo(
    () =>
      windows24h.reduce(
        (best, w) => (w.safetyScore - w.driftM / 120 > best.safetyScore - best.driftM / 120 ? w : best),
        windows24h[0]
      ),
    [windows24h]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [startPt.lat, startPt.lon],
      zoom: 11,
      scrollWheelZoom: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    const seaLayer = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenSeaMap',
      opacity: 0.75,
    });
    if (showSeaMap) seaLayer.addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (clickPhaseRef.current === 'start') {
        setStartPt({ lat: ev.latlng.lat, lon: ev.latlng.lng });
        clickPhaseRef.current = 'end';
      } else {
        setEndPt({ lat: ev.latlng.lat, lon: ev.latlng.lng });
        clickPhaseRef.current = 'start';
      }
    });

    mapRef.current = map;
    layersRef.current = group;
    seaMapLayerRef.current = seaLayer;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const sea = seaMapLayerRef.current;
    if (!map || !sea) return;
    if (showSeaMap && !map.hasLayer(sea)) sea.addTo(map);
    if (!showSeaMap && map.hasLayer(sea)) map.removeLayer(sea);
  }, [showSeaMap]);

  // Redraw trajectory, backbone, Visgraat ribs, obstructions & landmarks
  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // Obstructions (Colruyt mussel farm)
    for (const obs of coast.obstructions) {
      L.polygon(obs.polygon, {
        color: '#c026d3',
        weight: 2,
        fillColor: '#f0abfc',
        fillOpacity: 0.35,
        dashArray: '5 4',
      })
        .bindPopup(`<strong>${obs.name}</strong><br/>${obs.description}`)
        .addTo(group);
    }

    // Intended backbone (dotted)
    L.polyline(
      [
        [startPt.lat, startPt.lon],
        [simResult.backboneEnd.lat, simResult.backboneEnd.lon],
      ],
      { color: '#64748b', weight: 2, dashArray: '6 5', opacity: 0.8 }
    ).addTo(group);

    // Visgraat 15-min ribs
    for (const rib of simResult.ribs) {
      L.polyline(
        [
          [rib.backboneLat, rib.backboneLon],
          [rib.tipLat, rib.tipLon],
        ],
        { color: '#d97706', weight: 2, opacity: 0.85 }
      ).addTo(group);
      L.circleMarker([rib.tipLat, rib.tipLon], {
        radius: 3,
        color: '#d97706',
        fillColor: '#d97706',
        fillOpacity: 1,
      }).addTo(group);
    }

    // Actual simulated trajectory
    const trackLatLngs: [number, number][] = simResult.points.map((p) => [p.lat, p.lon]);
    const trackLine = L.polyline(trackLatLngs, { color: '#0284c7', weight: 3.5 }).addTo(group);

    // Start & End markers (divIcon / circleMarker so Vite never breaks default PNGs)
    L.circleMarker([startPt.lat, startPt.lon], {
      radius: 7,
      color: '#0f172a',
      weight: 2,
      fillColor: '#10b981',
      fillOpacity: 1,
    })
      .bindPopup(t.startPoint)
      .addTo(group);

    L.circleMarker([endPt.lat, endPt.lon], {
      radius: 7,
      color: '#0f172a',
      weight: 2,
      fillColor: '#e11d48',
      fillOpacity: 1,
    })
      .bindPopup(t.endPoint)
      .addTo(group);

    const endActual = simResult.points[simResult.points.length - 1];
    L.circleMarker([endActual.lat, endActual.lon], {
      radius: 6,
      color: '#0369a1',
      weight: 2,
      fillColor: '#38bdf8',
      fillOpacity: 1,
    })
      .bindPopup('Simulated landing')
      .addTo(group);

    const bounds = trackLine.getBounds().extend([endPt.lat, endPt.lon]);
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.25));
    }
  }, [simResult, startPt, endPt, coast.obstructions, t.startPoint, t.endPoint]);

  const handlePresetChange = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setStartPt({ lat: p.startLat, lon: p.startLon });
    setEndPt({ lat: p.endLat, lon: p.endLon });
    setDurationHours(p.durationHours);
    setAlongshoreConstrained(p.alongshore);
  };

  const handleDownloadGpx = () => {
    const gpx = buildGpxXml(`CSCM_${presetId}_${dateStr}`, simResult.points);
    const blob = new Blob([gpx], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cscm-${presetId}-${dateStr}.gpx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const targetDistKm = haversineDistanceM(startPt.lat, startPt.lon, endPt.lat, endPt.lon) / 1000;

  return (
    <div className="space-y-5">
      {/* Top configuration panel */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t.presetLabel}</label>
            <select
              aria-label={t.presetLabel}
              value={presetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
            >
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {lang === 'nl' ? p.labelNl : p.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t.departureTime}</label>
              <input
                type="time"
                aria-label={t.departureTime}
                value={departureTimeStr}
                onChange={(e) => setDepartureTimeStr(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t.durationHours}: {durationHours.toFixed(1)} h
              </label>
              <input
                type="range"
                min={0.5}
                max={14}
                step={0.5}
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="mt-2 w-full accent-sky-600"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t.swimSpeed}</span>
              <span className="font-semibold text-sky-700">
                {swimmerSpeedMps.toFixed(2)} m/s ({pacePer100m(swimmerSpeedMps)})
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={1.4}
              step={0.05}
              value={swimmerSpeedMps}
              onChange={(e) => onSwimmerSpeedChange(Number(e.target.value))}
              className="w-full accent-sky-600"
            />
          </div>

          <div className="space-y-1.5 border-t border-slate-100 pt-2 text-xs text-slate-700">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setAlongshoreConstrained(false)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  !alongshoreConstrained ? 'bg-white text-sky-700 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {t.modeOpenWater}
              </button>
              <button
                type="button"
                onClick={() => setAlongshoreConstrained(true)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  alongshoreConstrained ? 'bg-white text-sky-700 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {t.modeAlongshore}
              </button>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeWindDrift}
                onChange={(e) => setIncludeWindDrift(e.target.checked)}
                className="rounded accent-sky-600"
              />
              <span>{t.includeWindDrift}</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeWaveFatigue}
                onChange={(e) => setIncludeWaveFatigue(e.target.checked)}
                className="rounded accent-sky-600"
              />
              <span>{t.includeWaveFatigue}</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showSeaMap}
                onChange={(e) => setShowSeaMap(e.target.checked)}
                className="rounded accent-sky-600"
              />
              <span>{t.showSeaMap}</span>
            </label>
          </div>

          <button
            type="button"
            onClick={handleDownloadGpx}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            <Download className="h-4 w-4" />
            {t.downloadGpx}
          </button>
        </div>

        {/* Interactive Leaflet Map */}
        <div className="space-y-2 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <Navigation className="h-3.5 w-3.5 text-sky-600" />
              Koers: <strong>{headingDeg.toFixed(0)}° N</strong> • Doelafstand:{' '}
              <strong>{targetDistKm.toFixed(1)} km</strong>
            </span>
            <span>{t.clickMapTip}</span>
          </div>
          <div
            ref={mapContainerRef}
            className="h-[380px] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
          />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">{t.netGroundDist}</div>
              <div className="text-base font-bold text-slate-900">
                {(simResult.netGroundDistanceM / 1000).toFixed(2)} km
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">{t.driftDistance}</div>
              <div className="text-base font-bold text-amber-700">
                {(simResult.driftFromBackboneM / 1000).toFixed(2)} km
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">{t.effectivePace}</div>
              <div className="text-base font-bold text-slate-900">
                {simResult.effectiveSwimSpeedMps.toFixed(2)} m/s
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-[11px] text-slate-500">{t.maxCurrent}</div>
              <div className="text-base font-bold text-sky-700">
                {simResult.maxCurrentMps.toFixed(2)} m/s
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 24-hour Zermelo Departure Window Scanner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <SlidersHorizontal className="h-4 w-4 text-sky-600" />
              {t.departureScannerTitle}
            </h3>
            <p className="text-xs text-slate-500">{t.departureScannerHint}</p>
          </div>
          {bestWindow && (
            <button
              type="button"
              onClick={() => setDepartureTimeStr(bestWindow.localLabel)}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {lang === 'nl'
                ? `Optimaal venster: ${bestWindow.localLabel} (drift ${(bestWindow.driftM / 1000).toFixed(1)} km)`
                : `Best window: ${bestWindow.localLabel} (drift ${(bestWindow.driftM / 1000).toFixed(1)} km)`}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <svg viewBox="0 0 960 175" className="w-full min-w-[680px]">
            <rect x="0" y="0" width="960" height="175" fill="#ffffff" />
            {windows24h.map((w, idx) => {
              const barW = 16;
              const x = 30 + idx * 19;
              const maxDrift = Math.max(2000, ...windows24h.map((item) => item.driftM));
              const h = Math.max(10, (w.driftM / maxDrift) * 110);
              const y = 135 - h;
              const isSelected = w.localLabel === departureTimeStr;
              const isBest = bestWindow && w.localLabel === bestWindow.localLabel;
              const fill = isSelected ? '#0284c7' : isBest ? '#059669' : '#cbd5e1';
              return (
                <g
                  key={w.startIso}
                  onClick={() => setDepartureTimeStr(w.localLabel)}
                  className="cursor-pointer"
                >
                  <title>
                    {`${w.localLabel} — Drift: ${(w.driftM / 1000).toFixed(2)} km | Score: ${w.safetyScore}/100`}
                  </title>
                  <rect x={x} y={y} width={barW} height={h} rx="3" fill={fill} />
                  {idx % 4 === 0 && (
                    <text x={x + barW / 2} y="155" textAnchor="middle" fontSize="9.5" fill="#475569">
                      {w.localLabel}
                    </text>
                  )}
                </g>
              );
            })}
            <text x="30" y="16" fontSize="10" fill="#64748b">
              {lang === 'nl'
                ? 'Staafhoogte = zijdelingse drift (m) — lager is koersvaster (groen = optimaal venster)'
                : 'Bar height = lateral drift (m) — lower stays closer to course (green = optimal window)'}
            </text>
          </svg>
        </div>
      </div>
    </div>
  );
};
