import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Compass,
  Info,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import { evaluateCoastalTidalStream } from '../lib/harmonicTide';
import { STRINGS } from '../lib/i18n';
import {
  beaufortScale,
  computeSwimSafetyScore,
  interpolateHourlyAt,
  pacePer100m,
} from '../lib/physics';
import type { ConditionsBundle, Lang, LifeguardPost, Municipality } from '../lib/types';

interface StrandpostViewProps {
  lang: Lang;
  municipalities: Municipality[];
  selectedMuniKey: string;
  selectedPostKey: string;
  onSelectPost: (muniKey: string, postKey: string) => void;
  dateStr: string;
  onDateChange: (dateStr: string) => void;
  swimmerSpeedMps: number;
  onSwimmerSpeedChange: (speed: number) => void;
  bundle: ConditionsBundle | null;
  loading: boolean;
}

interface TimelineSlot {
  idx: number;
  timeUtc: Date;
  localTimeStr: string;
  alongshoreMps: number;
  speedMps: number;
  dirDeg: number;
  waterLevelMTaw: number;
  windSpeedMps: number;
  windFromDeg: number;
  waveHeightM: number;
  wavePeriodS: number;
  seaTempC: number;
  isFlood: boolean;
  isSlack: boolean;
}

export const StrandpostView: React.FC<StrandpostViewProps> = ({
  lang,
  municipalities,
  selectedMuniKey,
  selectedPostKey,
  onSelectPost,
  dateStr,
  onDateChange,
  swimmerSpeedMps,
  onSwimmerSpeedChange,
  bundle,
  loading,
}) => {
  const t = STRINGS[lang];
  const [guideOpen, setGuideOpen] = useState(false);
  const [hoveredSlotIdx, setHoveredSlotIdx] = useState<number | null>(null);

  const activeMuni = useMemo(
    () => municipalities.find((m) => m.key === selectedMuniKey) ?? municipalities[0],
    [municipalities, selectedMuniKey]
  );

  const activePost: LifeguardPost | undefined = useMemo(
    () => activeMuni?.posts.find((p) => p.key === selectedPostKey) ?? activeMuni?.posts[0],
    [activeMuni, selectedPostKey]
  );

  const seawardBearing = activeMuni?.seaward_bearing_deg ?? 335;
  const chainageKm = activePost?.chainage_km ?? 35.25;

  // Build 15-minute slots from 07:00 to 21:00 local time (57 slots)
  const slots: TimelineSlot[] = useMemo(() => {
    const out: TimelineSlot[] = [];
    // Anchor at 05:00 UTC (~06:00 CET / 07:00 CEST) through 20:00 UTC -> show 14h daytime window
    const startUtc = new Date(`${dateStr}T06:00:00Z`);
    const tideMap = new Map<string, number>();
    if (bundle?.tide) {
      for (const s of bundle.tide) {
        tideMap.set(s.timeIso.slice(0, 16), s.waterLevelMTaw);
      }
    }

    for (let i = 0; i <= 56; i++) {
      const dt = new Date(startUtc.getTime() + i * 15 * 60_000);
      const stream = evaluateCoastalTidalStream(dt, chainageKm);
      const h = bundle ? interpolateHourlyAt(bundle.hourly, dt.getTime()) : null;

      // Project 2D stream onto coastal alongshore axis (~seawardBearing + 90 deg = NE flood)
      const floodAxisRad = ((seawardBearing + 90) * Math.PI) / 180;
      const curU = h ? 0.65 * stream.uMps + 0.35 * h.currentUMps : stream.uMps;
      const curV = h ? 0.65 * stream.vMps + 0.35 * h.currentVMps : stream.vMps;
      const along = curU * Math.sin(floodAxisRad) + curV * Math.cos(floodAxisRad);
      const mag = Math.hypot(curU, curV);
      const dir = ((Math.atan2(curU, curV) * 180) / Math.PI + 360) % 360;

      // Match nearest 5-min tide value
      const minuteBucket = Math.floor(dt.getUTCMinutes() / 5) * 5;
      const key = `${dt.toISOString().slice(0, 14)}${minuteBucket.toString().padStart(2, '0')}`;
      const wl = tideMap.get(key) ?? 2.45;

      const localStr = dt.toLocaleTimeString('nl-BE', {
        timeZone: 'Europe/Brussels',
        hour: '2-digit',
        minute: '2-digit',
      });

      out.push({
        idx: i,
        timeUtc: dt,
        localTimeStr: localStr,
        alongshoreMps: along,
        speedMps: mag,
        dirDeg: dir,
        waterLevelMTaw: wl,
        windSpeedMps: h?.windSpeedMps ?? 4.2,
        windFromDeg: h?.windFromDeg ?? 260,
        waveHeightM: h?.waveHeightM ?? 0.35,
        wavePeriodS: h?.wavePeriodS ?? 5.0,
        seaTempC: h?.seaTempC ?? 13.8,
        isFlood: along >= 0,
        isSlack: Math.abs(along) < 0.1,
      });
    }
    return out;
  }, [dateStr, chainageKm, seawardBearing, bundle]);

  const summary = useMemo(() => {
    if (slots.length === 0) return null;
    const peakFlood = slots.reduce((best, s) => (s.alongshoreMps > best.alongshoreMps ? s : best), slots[0]);
    const peakEbb = slots.reduce((best, s) => (s.alongshoreMps < best.alongshoreMps ? s : best), slots[0]);
    const midSlot = slots[Math.floor(slots.length / 2)];
    const peakMag = Math.max(Math.abs(peakFlood.alongshoreMps), Math.abs(peakEbb.alongshoreMps));

    const safety = computeSwimSafetyScore({
      currentMps: peakMag,
      windSpeedMps: midSlot.windSpeedMps,
      windFromDeg: midSlot.windFromDeg,
      waveHeightM: midSlot.waveHeightM,
      wavePeriodS: midSlot.wavePeriodS,
      seawardBearingDeg: seawardBearing,
      swimmerSpeedMps,
      currentUMps: peakFlood.alongshoreMps * Math.sin(((seawardBearing + 90) * Math.PI) / 180),
      currentVMps: peakFlood.alongshoreMps * Math.cos(((seawardBearing + 90) * Math.PI) / 180),
    });

    const hwExtreme = bundle?.extremes.find((e) => e.type === 'HW');
    const lwExtreme = bundle?.extremes.find((e) => e.type === 'LW');
    return { peakFlood, peakEbb, midSlot, safety, hwExtreme, lwExtreme };
  }, [slots, seawardBearing, swimmerSpeedMps, bundle]);

  // SVG Layout Geometry
  const svgW = 920;
  const topPad = 68;
  const rowH = 14;
  const svgH = topPad + slots.length * rowH + 56;
  const spineX = 500;
  const vmax = 1.5;
  const pxPerMps = 210; // +/- 315px span around spine

  const badgeTone =
    summary?.safety.rating === 'favorable'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : summary?.safety.rating === 'caution'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-rose-50 text-rose-800 border-rose-200';

  const activeHovered = hoveredSlotIdx !== null ? slots[hoveredSlotIdx] : null;

  // Build water level area polygon along left side (0..180px mapped to 0..5.5 m TAW)
  const tidePath = useMemo(() => {
    if (slots.length === 0) return { area: '', line: '' };
    const xBase = 48;
    const xMaxWidth = 128;
    const maxTaw = 5.5;
    const pts = slots.map((s, idx) => {
      const y = topPad + idx * rowH;
      const x = xBase + (Math.max(0, Math.min(maxTaw, s.waterLevelMTaw)) / maxTaw) * xMaxWidth;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const yStart = topPad;
    const yEnd = topPad + (slots.length - 1) * rowH;
    return {
      line: `M ${pts.join(' L ')}`,
      area: `M ${xBase},${yStart} L ${pts.join(' L ')} L ${xBase},${yEnd} Z`,
    };
  }, [slots]);

  return (
    <div className="space-y-5">
      {/* Control strip */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs md:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">{t.municipality}</label>
          <select
            aria-label={t.municipality}
            value={selectedMuniKey}
            onChange={(e) => {
              const muni = municipalities.find((m) => m.key === e.target.value);
              if (muni && muni.posts[0]) {
                onSelectPost(muni.key, muni.posts[0].key);
              }
            }}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
          >
            {municipalities.map((m) => (
              <option key={m.key} value={m.key}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">{t.lifeguardPost}</label>
          <select
            aria-label={t.lifeguardPost}
            value={activePost?.key ?? ''}
            onChange={(e) => onSelectPost(activeMuni.key, e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
          >
            {activeMuni?.posts.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">{t.dateLabel}</label>
          <input
            type="date"
            aria-label={t.dateLabel}
            value={dateStr}
            onChange={(e) => onDateChange(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
          />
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
            aria-label={t.swimSpeed}
            min={0.6}
            max={1.4}
            step={0.05}
            value={swimmerSpeedMps}
            onChange={(e) => onSwimmerSpeedChange(Number(e.target.value))}
            className="mt-2 w-full accent-sky-600"
          />
        </div>
      </div>

      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className={`rounded-xl border p-4 ${badgeTone}`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wide">{t.safetyVerdict}</span>
              {summary.safety.rating === 'favorable' ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold">{summary.safety.score}/100</span>
              <span className="text-sm font-semibold">
                {lang === 'nl' ? summary.safety.labelNl : summary.safety.labelEn}
              </span>
            </div>
            <p className="mt-1 text-xs opacity-90">
              {(lang === 'nl' ? summary.safety.reasonsNl : summary.safety.reasonsEn)[0]}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">{t.peakCurrent}</span>
              <Activity className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              +{summary.peakFlood.alongshoreMps.toFixed(2)} m/s
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {lang === 'nl'
                ? `Vloed ${summary.peakFlood.localTimeStr} | Eb ${summary.peakEbb.alongshoreMps.toFixed(2)} m/s`
                : `Flood ${summary.peakFlood.localTimeStr} | Ebb ${summary.peakEbb.alongshoreMps.toFixed(2)} m/s`}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">{t.windLabel}</span>
              <Wind className="h-4 w-4 text-slate-600" />
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {beaufortScale(summary.midSlot.windSpeedMps, lang).force} Bft ({summary.midSlot.windSpeedMps.toFixed(1)} m/s)
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {lang === 'nl' ? summary.safety.shoreRegime.labelNl : summary.safety.shoreRegime.labelEn} (
              {Math.round(summary.midSlot.windFromDeg)}°)
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">{t.wavesLabel}</span>
              <Waves className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              Hs {summary.midSlot.waveHeightM.toFixed(2)} m
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Tp {summary.midSlot.wavePeriodS.toFixed(1)} s •{' '}
              {lang === 'nl'
                ? summary.safety.windAgainstTide.labelNl
                : summary.safety.windAgainstTide.labelEn}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">{t.seaTemp}</span>
              <Thermometer className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {summary.midSlot.seaTempC.toFixed(1)} °C
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {activePost?.name ?? 'Bredene'} ({chainageKm.toFixed(1)} km)
            </p>
          </div>
        </div>
      )}

      {/* Main SVG Strandpost-Profiel */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {activePost?.name ?? 'Strandpostprofiel'} — {dateStr}
            </h2>
            <p className="text-xs text-slate-500">
              {activePost?.description} •{' '}
              {lang === 'nl'
                ? `Zeewaarts ${seawardBearing}° NNW | Bewaakte zone ${activePost?.guarded_zone_m ?? 240} m`
                : `Seaward ${seawardBearing}° NNW | Guarded zone ${activePost?.guarded_zone_m ?? 240} m`}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-1 font-medium text-violet-700">
              <span className="h-2 w-2 rounded-full bg-violet-600" /> {t.ebLeft}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 font-medium text-sky-700">
              <span className="h-2 w-2 rounded-full bg-sky-600" /> {t.floodRight}
            </span>
          </div>
        </div>

        {/* Hover detail banner */}
        <div className="mb-3 flex min-h-9 items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
          {activeHovered ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-slate-900">{activeHovered.localTimeStr}</span>
              <span>
                {activeHovered.isFlood ? 'Vloed' : 'Eb'}:{' '}
                <strong>{Math.abs(activeHovered.alongshoreMps).toFixed(2)} m/s</strong> ({Math.round(activeHovered.dirDeg)}°)
              </span>
              <span>
                Waterstand: <strong>{activeHovered.waterLevelMTaw.toFixed(2)} m TAW</strong>
              </span>
              <span>
                Wind: <strong>{activeHovered.windSpeedMps.toFixed(1)} m/s</strong> ({Math.round(activeHovered.windFromDeg)}°)
              </span>
              <span>
                Golven: <strong>Hs {activeHovered.waveHeightM.toFixed(2)} m</strong>
              </span>
            </div>
          ) : (
            <span className="flex items-center gap-1.5 text-slate-500">
              <Compass className="h-3.5 w-3.5" />
              {loading
                ? 'Gegevens laden...'
                : lang === 'nl'
                ? 'Beweeg over een kwartier-rij om waterstand, stroming, wind en golven te inspecteren.'
                : 'Hover any 15-minute row to inspect water level, current vector, wind, and waves.'}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="mx-auto w-full min-w-[680px] max-w-[960px] select-none"
            role="img"
            aria-label="Strandpost Hydrodynamic Profile"
          >
            <defs>
              <linearGradient id="tideFill" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0284c7" stopOpacity="0.10" />
                <stop offset="100%" stopColor="#0284c7" stopOpacity="0.28" />
              </linearGradient>
            </defs>

            {/* White background */}
            <rect x="0" y="0" width={svgW} height={svgH} fill="#ffffff" rx="8" />

            {/* Column headers */}
            <text x="112" y="28" textAnchor="middle" fontSize="11" fontWeight="600" fill="#475569">
              Waterstand (m TAW)
            </text>
            <text x={spineX - 150} y="28" textAnchor="middle" fontSize="11" fontWeight="600" fill="#6d28d9">
              ← {t.ebLeft}
            </text>
            <text x={spineX} y="28" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">
              Tijd (BE)
            </text>
            <text x={spineX + 150} y="28" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0369a1">
              {t.floodRight} →
            </text>

            {/* Vertical swimmer pace reference lines: +/- 0.5, 1.0, 1.5 m/s */}
            {[0.5, 1.0, 1.5].map((ref) => {
              const dx = ref * pxPerMps;
              const isSwimmerPace = Math.abs(ref - swimmerSpeedMps) < 0.26;
              return (
                <g key={ref}>
                  <line
                    x1={spineX - dx}
                    y1={topPad - 10}
                    x2={spineX - dx}
                    y2={topPad + (slots.length - 1) * rowH}
                    stroke={ref === 1.0 ? '#059669' : '#cbd5e1'}
                    strokeDasharray={ref === 1.0 ? '4 3' : '2 3'}
                    strokeWidth={ref === 1.0 ? 1.4 : 1}
                  />
                  <line
                    x1={spineX + dx}
                    y1={topPad - 10}
                    x2={spineX + dx}
                    y2={topPad + (slots.length - 1) * rowH}
                    stroke={ref === 1.0 ? '#059669' : '#cbd5e1'}
                    strokeDasharray={ref === 1.0 ? '4 3' : '2 3'}
                    strokeWidth={ref === 1.0 ? 1.4 : 1}
                  />
                  <text x={spineX - dx} y={topPad - 16} textAnchor="middle" fontSize="10" fill={isSwimmerPace ? '#059669' : '#64748b'}>
                    -{ref.toFixed(1)}
                  </text>
                  <text x={spineX + dx} y={topPad - 16} textAnchor="middle" fontSize="10" fill={isSwimmerPace ? '#059669' : '#64748b'}>
                    +{ref.toFixed(1)} m/s
                  </text>
                </g>
              );
            })}

            {/* Dynamic user swimmer speed vertical marker */}
            <line
              x1={spineX + swimmerSpeedMps * pxPerMps}
              y1={topPad - 8}
              x2={spineX + swimmerSpeedMps * pxPerMps}
              y2={topPad + (slots.length - 1) * rowH}
              stroke="#059669"
              strokeWidth="2"
              strokeOpacity="0.65"
            />
            <line
              x1={spineX - swimmerSpeedMps * pxPerMps}
              y1={topPad - 8}
              x2={spineX - swimmerSpeedMps * pxPerMps}
              y2={topPad + (slots.length - 1) * rowH}
              stroke="#059669"
              strokeWidth="2"
              strokeOpacity="0.65"
            />

            {/* Water level TAW area & curve on the left */}
            <line x1="48" y1={topPad} x2="48" y2={topPad + (slots.length - 1) * rowH} stroke="#94a3b8" strokeWidth="1" />
            <path d={tidePath.area} fill="url(#tideFill)" />
            <path d={tidePath.line} fill="none" stroke="#0284c7" strokeWidth="2" />

            {/* Central spine */}
            <line
              x1={spineX}
              y1={topPad - 8}
              x2={spineX}
              y2={topPad + (slots.length - 1) * rowH}
              stroke="#334155"
              strokeWidth="1.5"
            />

            {/* 15-minute current rows */}
            {slots.map((s, idx) => {
              const y = topPad + idx * rowH;
              const isHour = s.timeUtc.getUTCMinutes() === 0;
              const clamped = Math.max(-vmax, Math.min(vmax, s.alongshoreMps));
              const barW = Math.abs(clamped) * pxPerMps;
              const xEnd = clamped >= 0 ? spineX + barW : spineX - barW;
              const fillColor = s.isSlack ? '#64748b' : clamped >= 0 ? '#0284c7' : '#7c3aed';
              const isHovered = hoveredSlotIdx === idx;

              return (
                <g
                  key={s.idx}
                  onMouseEnter={() => setHoveredSlotIdx(idx)}
                  onMouseLeave={() => setHoveredSlotIdx(null)}
                  className="cursor-pointer"
                >
                  {/* Subtle full-row hover highlight */}
                  <rect
                    x="12"
                    y={y - rowH / 2}
                    width={svgW - 24}
                    height={rowH}
                    fill={isHovered ? '#f1f5f9' : 'transparent'}
                  />

                  {isHour && (
                    <line
                      x1="48"
                      y1={y}
                      x2={svgW - 24}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth="0.7"
                    />
                  )}

                  {/* Water level text on left at whole hours */}
                  {isHour && (
                    <text x="42" y={y + 3.5} textAnchor="end" fontSize="9.5" fill="#475569">
                      {s.waterLevelMTaw.toFixed(1)}m
                    </text>
                  )}

                  {/* Current vector bar */}
                  {!s.isSlack ? (
                    <>
                      <line
                        x1={spineX}
                        y1={y}
                        x2={xEnd}
                        y2={y}
                        stroke={fillColor}
                        strokeWidth={isHovered ? 5.5 : 4}
                        strokeLinecap="round"
                        strokeOpacity="0.85"
                      />
                      <circle cx={xEnd} cy={y} r={isHovered ? 3.8 : 2.6} fill={fillColor} />
                    </>
                  ) : (
                    <circle cx={spineX} cy={y} r="3" fill="#64748b" />
                  )}

                  {/* Spine timestamp badge at whole hours */}
                  {isHour && (
                    <>
                      <rect
                        x={spineX - 20}
                        y={y - 6.5}
                        width="40"
                        height="13"
                        rx="4"
                        fill="#ffffff"
                        stroke="#cbd5e1"
                        strokeWidth="0.8"
                      />
                      <text x={spineX} y={y + 3} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#0f172a">
                        {s.localTimeStr}
                      </text>
                    </>
                  )}

                  {/* Right-edge wind / wave summary on every 2 hours */}
                  {isHour && s.timeUtc.getUTCHours() % 2 === 0 && (
                    <text x={svgW - 22} y={y + 3} textAnchor="end" fontSize="9.5" fill="#475569">
                      {beaufortScale(s.windSpeedMps, lang).force} Bft • {s.waveHeightM.toFixed(1)}m
                    </text>
                  )}
                </g>
              );
            })}

            {/* Footer caption */}
            <text x="48" y={svgH - 18} fontSize="10" fill="#64748b">
              {lang === 'nl'
                ? `Groene lijn: uw ingesteld zwemtempo (${swimmerSpeedMps.toFixed(2)} m/s) • Waterstand: harmonisch kustmodel TAW`
                : `Green line: your selected swim pace (${swimmerSpeedMps.toFixed(2)} m/s) • Tide: Belgian harmonic TAW model`}
            </text>
          </svg>
        </div>
      </div>

      {/* Collapsible Visual Reading Guide (BL-22) */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => setGuideOpen((o) => !o)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 text-sky-600" />
            {t.readingGuideTitle}
          </span>
          {guideOpen ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
        </button>
        {guideOpen && (
          <div className="border-t border-slate-100 px-4 py-3 text-sm leading-relaxed text-slate-600">
            {t.readingGuideBody}
          </div>
        )}
      </div>
    </div>
  );
};
