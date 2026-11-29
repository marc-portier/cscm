import { findTidalExtremes, predictHarmonicTide, evaluateCoastalTidalStream } from './harmonicTide';
import type { ConditionsBundle, HourlyConditions } from './types';

const WEATHER_BASE = 'https://api.open-meteo.com/v1/forecast';
const MARINE_BASE = 'https://marine-api.open-meteo.com/v1/marine';

function resolveLocalBridgeUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramBridge = params.get('bridge');
    if (paramBridge) return paramBridge === '1' ? 'http://localhost:8095' : paramBridge.replace(/\/$/, '');
    const stored = localStorage.getItem('cscm_bridge_url');
    if (stored) return stored.replace(/\/$/, '');
  } catch {
    // ignore
  }
  return null;
}

function buildFallbackHourly(startUtc: Date, hours = 48, chainageKm = 31.5): HourlyConditions[] {
  const rows: HourlyConditions[] = [];
  for (let h = 0; h < hours; h++) {
    const dt = new Date(startUtc.getTime() + h * 3_600_000);
    const stream = evaluateCoastalTidalStream(dt, chainageKm);
    const windSpeedMps = 4.6 + 1.4 * Math.sin(h / 5.5);
    const windFromDeg = (255 + 22 * Math.sin(h / 8)) % 360;
    rows.push({
      timeIso: dt.toISOString(),
      windSpeedMps,
      windGustsMps: windSpeedMps * 1.35,
      windFromDeg,
      windTowardsDeg: (windFromDeg + 180) % 360,
      airTempC: 12.5 + 2.0 * Math.sin((h - 8) / 4),
      waveHeightM: 0.38 + 0.12 * Math.sin(h / 6),
      wavePeriodS: 5.1,
      waveFromDeg: 325,
      currentSpeedMps: stream.speedMps,
      currentDirDeg: stream.dirDeg,
      currentUMps: stream.uMps,
      currentVMps: stream.vMps,
      seaTempC: 13.8,
    });
  }
  return rows;
}

export async function fetchConditionsBundle(params: {
  lat: number;
  lon: number;
  chainageKm: number;
  dateStr: string;
  seawardBearingDeg: number;
  swimmerSpeedMps: number;
}): Promise<ConditionsBundle> {
  const cacheKey = `cscm_cond_${params.lat.toFixed(3)}_${params.lon.toFixed(3)}_${params.dateStr}`;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as ConditionsBundle;
      if (Date.now() - Date.parse(parsed.fetchedAtIso) < 30 * 60_000) {
        return parsed;
      }
    }
  } catch {
    // ignore sessionStorage restrictions
  }

  const dayStart = new Date(`${params.dateStr}T00:00:00Z`);
  const dayEnd = new Date(dayStart.getTime() + 48 * 3_600_000);
  const tideEnd = new Date(dayStart.getTime() + 25 * 3_600_000);

  // 1. Optional local Python CSCM FastAPI bridge check (only when ?bridge=1 or cscm_bridge_url is set)
  const bridgeBase = resolveLocalBridgeUrl();
  if (bridgeBase) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 800);
      const bridgeResp = await fetch(
        `${bridgeBase}/api/conditions?lat=${params.lat}&lon=${params.lon}&date=${params.dateStr}&seaward_bearing=${params.seawardBearingDeg}&swimmer_speed=${params.swimmerSpeedMps}`,
        { signal: ctrl.signal }
      );
      clearTimeout(timer);
      if (bridgeResp.ok) {
        const data = await bridgeResp.json();
        if (Array.isArray(data.wind_series) && data.wind_series.length > 0) {
          const waveMap = new Map<string, Record<string, number>>();
          for (const w of data.wave_series ?? []) {
            waveMap.set(String(w.timestamp).slice(0, 16), w);
          }
          const hourly: HourlyConditions[] = data.wind_series.map((w: Record<string, unknown>) => {
            const tIso = String(w.timestamp);
            const wav = waveMap.get(tIso.slice(0, 16)) ?? {};
            const curSpeed = Number(wav.ocean_current_velocity_m_s ?? 0.5);
            const curDir = Number(wav.ocean_current_direction_deg ?? 65);
            const curRad = (curDir * Math.PI) / 180;
            const windFrom = Number(w.wind_direction_from_deg ?? 250);
            return {
              timeIso: tIso,
              windSpeedMps: Number(w.wind_speed_10m_m_s ?? 4),
              windGustsMps: Number(w.wind_gusts_10m_m_s ?? 6),
              windFromDeg: windFrom,
              windTowardsDeg: (windFrom + 180) % 360,
              airTempC: Number(w.air_temp_c ?? 12),
              waveHeightM: Number(wav.wave_height_m ?? 0.4),
              wavePeriodS: Number(wav.wave_period_s ?? 5),
              waveFromDeg: Number(wav.wave_direction_from_deg ?? 325),
              currentSpeedMps: curSpeed,
              currentDirDeg: curDir,
              currentUMps: curSpeed * Math.sin(curRad),
              currentVMps: curSpeed * Math.cos(curRad),
              seaTempC: Number(wav.sea_surface_temp_c ?? 13.5),
            };
          });
          const tide = (data.tide_series ?? []).map((t: Record<string, unknown>) => ({
            timeIso: String(t.timestamp),
            waterLevelMTaw: Number(t.water_level_m_taw),
            source: 'bridge' as const,
          }));
          const extremes = (data.tide_extremes ?? []).map((e: Record<string, unknown>) => ({
            type: e.type as 'HW' | 'LW',
            timeIso: String(e.timestamp),
            waterLevelMTaw: Number(e.water_level_m_taw),
          }));
          return {
            lat: params.lat,
            lon: params.lon,
            chainageKm: params.chainageKm,
            hourly,
            tide,
            extremes,
            dataMode: 'local-bridge',
            fetchedAtIso: new Date().toISOString(),
          };
        }
      }
    } catch {
      // bridge is optional; proceed seamlessly to serverless Open-Meteo
    }
  }

  // 2. Direct serverless browser fetch to Open-Meteo (zero API keys, CORS-enabled)
  const tide = predictHarmonicTide(dayStart, tideEnd, 5, params.chainageKm);
  const extremes = findTidalExtremes(tide);

  try {
    const startStr = dayStart.toISOString().slice(0, 10);
    const endStr = dayEnd.toISOString().slice(0, 10);
    const wUrl = `${WEATHER_BASE}?latitude=${params.lat.toFixed(4)}&longitude=${params.lon.toFixed(4)}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m&wind_speed_unit=ms&timezone=UTC&start_date=${startStr}&end_date=${endStr}`;
    const mUrl = `${MARINE_BASE}?latitude=${params.lat.toFixed(4)}&longitude=${params.lon.toFixed(4)}&hourly=wave_height,wave_period,wave_direction,ocean_current_velocity,ocean_current_direction,sea_surface_temperature&timezone=UTC&start_date=${startStr}&end_date=${endStr}`;

    const [wRes, mRes] = await Promise.all([fetch(wUrl), fetch(mUrl)]);
    if (!wRes.ok || !mRes.ok) {
      throw new Error(`Open-Meteo HTTP ${wRes.status}/${mRes.status}`);
    }
    const [wJson, mJson] = await Promise.all([wRes.json(), mRes.json()]);

    const times: string[] = wJson.hourly?.time ?? [];
    const hourly: HourlyConditions[] = times.map((t: string, idx: number) => {
      const iso = t.endsWith('Z') ? t : `${t}:00Z`;
      const windFrom = Number(wJson.hourly?.wind_direction_10m?.[idx] ?? 250);
      const stream = evaluateCoastalTidalStream(new Date(iso), params.chainageKm);
      const curVelRaw = mJson.hourly?.ocean_current_velocity?.[idx];
      const curDirRaw = mJson.hourly?.ocean_current_direction?.[idx];
      const curSpeed = curVelRaw != null && !Number.isNaN(Number(curVelRaw)) ? Number(curVelRaw) : stream.speedMps;
      const curDir = curDirRaw != null && !Number.isNaN(Number(curDirRaw)) ? Number(curDirRaw) : stream.dirDeg;
      const curRad = (curDir * Math.PI) / 180;

      return {
        timeIso: iso,
        windSpeedMps: Number(wJson.hourly?.wind_speed_10m?.[idx] ?? 4.0),
        windGustsMps: Number(wJson.hourly?.wind_gusts_10m?.[idx] ?? 6.0),
        windFromDeg: windFrom,
        windTowardsDeg: (windFrom + 180) % 360,
        airTempC: Number(wJson.hourly?.temperature_2m?.[idx] ?? 12.0),
        waveHeightM: Number(mJson.hourly?.wave_height?.[idx] ?? 0.35),
        wavePeriodS: Number(mJson.hourly?.wave_period?.[idx] ?? 5.0),
        waveFromDeg: Number(mJson.hourly?.wave_direction?.[idx] ?? 325),
        currentSpeedMps: curSpeed,
        currentDirDeg: curDir,
        currentUMps: curSpeed * Math.sin(curRad),
        currentVMps: curSpeed * Math.cos(curRad),
        seaTempC: Number(mJson.hourly?.sea_surface_temperature?.[idx] ?? 13.8),
      };
    });

    if (hourly.length === 0) throw new Error('Empty Open-Meteo hourly array');

    const bundle: ConditionsBundle = {
      lat: params.lat,
      lon: params.lon,
      chainageKm: params.chainageKm,
      hourly,
      tide,
      extremes,
      dataMode: 'live-open-meteo',
      fetchedAtIso: new Date().toISOString(),
    };
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(bundle));
    } catch {
      // ignore quota
    }
    return bundle;
  } catch {
    return {
      lat: params.lat,
      lon: params.lon,
      chainageKm: params.chainageKm,
      hourly: buildFallbackHourly(dayStart, 48, params.chainageKm),
      tide,
      extremes,
      dataMode: 'offline-fallback',
      fetchedAtIso: new Date().toISOString(),
    };
  }
}
