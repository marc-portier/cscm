import React, { useMemo } from 'react';
import { Compass, Waves, Wind } from 'lucide-react';
import { evaluateCoastalTidalStream } from '../lib/harmonicTide';
import { STRINGS } from '../lib/i18n';
import {
  beaufortScale,
  computeSwimSafetyScore,
  interpolateHourlyAt,
  windFromToTowards,
} from '../lib/physics';
import type { ConditionsBundle, Lang, Municipality } from '../lib/types';

interface ConditionsViewProps {
  lang: Lang;
  municipalities: Municipality[];
  swimmerSpeedMps: number;
  bundle: ConditionsBundle | null;
}

export const ConditionsView: React.FC<ConditionsViewProps> = ({
  lang,
  municipalities,
  swimmerSpeedMps,
  bundle,
}) => {
  const t = STRINGS[lang];
  const nowUtc = useMemo(() => new Date(), []);

  const stationRows = useMemo(() => {
    const sampleH = bundle ? interpolateHourlyAt(bundle.hourly, nowUtc.getTime()) : null;
    const windSpeed = sampleH?.windSpeedMps ?? 4.5;
    const windFrom = sampleH?.windFromDeg ?? 255;
    const hs = sampleH?.waveHeightM ?? 0.4;
    const tp = sampleH?.wavePeriodS ?? 5.1;

    return municipalities
      .filter((m) => m.posts.length > 0)
      .map((m) => {
        const post = m.posts[0];
        const stream = evaluateCoastalTidalStream(nowUtc, post.chainage_km);
        const evalRes = computeSwimSafetyScore({
          currentMps: stream.speedMps,
          windSpeedMps: windSpeed,
          windFromDeg: windFrom,
          waveHeightM: hs,
          wavePeriodS: tp,
          seawardBearingDeg: m.seaward_bearing_deg,
          swimmerSpeedMps,
          currentUMps: stream.uMps,
          currentVMps: stream.vMps,
        });
        return {
          muni: m.name,
          postName: post.name,
          chainageKm: post.chainage_km,
          currentMps: stream.speedMps,
          currentDir: stream.dirDeg,
          windSpeed,
          windFrom,
          hs,
          tp,
          seaTempC: sampleH?.seaTempC ?? 13.8,
          evalRes,
        };
      });
  }, [municipalities, bundle, nowUtc, swimmerSpeedMps]);

  const hourly48 = useMemo(() => (bundle?.hourly ?? []).slice(0, 48), [bundle]);
  const currentSample = hourly48[0];

  const windTowardsRad = ((windFromToTowards(currentSample?.windFromDeg ?? 255) - 90) * Math.PI) / 180;
  const curRad = (((currentSample?.currentDirDeg ?? 65) - 90) * Math.PI) / 180;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Wind vs Current Compass Rose */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Compass className="h-4 w-4 text-sky-600" />
            {t.compassTitle}
          </h3>
          <svg viewBox="0 0 240 240" className="mx-auto w-56">
            <circle cx="120" cy="120" r="90" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
            <circle cx="120" cy="120" r="56" fill="none" stroke="#e2e8f0" strokeDasharray="3 3" />
            <text x="120" y="22" textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">N</text>
            <text x="220" y="124" textAnchor="middle" fontSize="11" fontWeight="600" fill="#64748b">O</text>
            <text x="120" y="228" textAnchor="middle" fontSize="11" fontWeight="600" fill="#64748b">Z</text>
            <text x="20" y="124" textAnchor="middle" fontSize="11" fontWeight="600" fill="#64748b">W</text>

            {/* Current vector (towards) */}
            <line
              x1="120"
              y1="120"
              x2={120 + 68 * Math.cos(curRad)}
              y2={120 + 68 * Math.sin(curRad)}
              stroke="#0284c7"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <circle
              cx={120 + 68 * Math.cos(curRad)}
              cy={120 + 68 * Math.sin(curRad)}
              r="5"
              fill="#0284c7"
            />

            {/* Wind drift vector (towards) */}
            <line
              x1="120"
              y1="120"
              x2={120 + 78 * Math.cos(windTowardsRad)}
              y2={120 + 78 * Math.sin(windTowardsRad)}
              stroke="#d97706"
              strokeWidth="3"
              strokeDasharray="5 3"
              strokeLinecap="round"
            />
            <circle
              cx={120 + 78 * Math.cos(windTowardsRad)}
              cy={120 + 78 * Math.sin(windTowardsRad)}
              r="4.5"
              fill="#d97706"
            />
          </svg>
          <div className="mt-2 flex justify-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 text-sky-700">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-600" />
              Stroming ({(currentSample?.currentSpeedMps ?? 0.6).toFixed(2)} m/s)
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-700">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-600" />
              Windrichting (naar)
            </span>
          </div>
        </div>

        {/* 48-hour Wind & Wave Timeline SVG */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-8">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Waves className="h-4 w-4 text-sky-600" />
            {t.timelineTitle}
          </h3>
          <div className="overflow-x-auto">
            <svg viewBox="0 0 680 220" className="w-full min-w-[520px]">
              <rect x="0" y="0" width="680" height="220" fill="#ffffff" />
              {[0, 0.5, 1.0, 1.5, 2.0].map((hs) => {
                const y = 180 - (hs / 2.2) * 145;
                return (
                  <g key={hs}>
                    <line x1="42" y1={y} x2="660" y2={y} stroke="#f1f5f9" />
                    <text x="36" y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                      {hs.toFixed(1)}m
                    </text>
                  </g>
                );
              })}

              {/* Wave height polyline */}
              {hourly48.length > 1 && (
                <>
                  <polyline
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth="2.5"
                    points={hourly48
                      .map((h, i) => {
                        const x = 44 + (i / (hourly48.length - 1)) * 612;
                        const y = 180 - (Math.min(2.2, h.waveHeightM) / 2.2) * 145;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ')}
                  />
                  {/* Wind speed scaled / 10 (e.g. 10 m/s -> 1.0 on axis) */}
                  <polyline
                    fill="none"
                    stroke="#d97706"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                    points={hourly48
                      .map((h, i) => {
                        const x = 44 + (i / (hourly48.length - 1)) * 612;
                        const y = 180 - (Math.min(2.2, h.windSpeedMps / 10) / 2.2) * 145;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ')}
                  />
                </>
              )}

              {hourly48.map((h, i) =>
                i % 8 === 0 ? (
                  <text
                    key={h.timeIso}
                    x={44 + (i / Math.max(1, hourly48.length - 1)) * 612}
                    y="198"
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="#475569"
                  >
                    {new Date(h.timeIso).toLocaleTimeString('nl-BE', {
                      timeZone: 'Europe/Brussels',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </text>
                ) : null
              )}
              <text x="44" y="16" fontSize="10" fill="#0369a1">
                Blauw: golfhoogte Hs (m) • Oranje stippellijn: 10 m wind (×10 m/s)
              </text>
            </svg>
          </div>
        </div>
      </div>

      {/* Coastal Strip Comparison Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Wind className="h-4 w-4 text-slate-700" />
          {t.coastalCompareTitle}
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2 pr-3">{t.station}</th>
                <th className="py-2 px-3">Stroming</th>
                <th className="py-2 px-3">{t.windLabel}</th>
                <th className="py-2 px-3">{t.shoreRegime}</th>
                <th className="py-2 px-3">{t.wavesLabel}</th>
                <th className="py-2 px-3">{t.seaTemp}</th>
                <th className="py-2 pl-3">{t.score}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stationRows.map((row) => {
                const badgeClass =
                  row.evalRes.rating === 'favorable'
                    ? 'bg-emerald-50 text-emerald-700'
                    : row.evalRes.rating === 'caution'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-rose-50 text-rose-700';
                return (
                  <tr key={row.muni} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-medium text-slate-900">
                      {row.muni} <span className="block text-xs font-normal text-slate-500">{row.postName}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-700">
                      {row.currentMps.toFixed(2)} m/s ({Math.round(row.currentDir)}°)
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {beaufortScale(row.windSpeed, lang).force} Bft ({row.windSpeed.toFixed(1)} m/s)
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">
                      {lang === 'nl' ? row.evalRes.shoreRegime.labelNl : row.evalRes.shoreRegime.labelEn}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">
                      {row.hs.toFixed(2)} m / {row.tp.toFixed(1)} s
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{row.seaTempC.toFixed(1)} °C</td>
                    <td className="py-2.5 pl-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                        {row.evalRes.score}/100 ({lang === 'nl' ? row.evalRes.labelNl : row.evalRes.labelEn})
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
