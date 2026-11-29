import type { TideExtreme, TideSample } from './types';

const EPOCH_UTC_MS = Date.UTC(2000, 0, 1, 0, 0, 0);
const OST_CHAINAGE_KM = 31.5;
const PHASE_RATE_MIN_PER_KM = 0.96;
const MEAN_LEVEL_M_TAW = 2.45;

// Calibrated harmonic constituents matching src/cscm/tide/harmonic.py
const CONSTITUENTS: Array<[number, number, number]> = [
  [28.9841042, 1.78, 12.0], // M2
  [30.0000000, 0.51, 64.0], // S2
  [28.4397295, 0.30, 344.0], // N2
  [30.0821373, 0.14, 62.0], // K2
  [15.0410686, 0.08, 355.0], // K1
  [13.9430356, 0.11, 212.0], // O1
  [57.9682084, 0.14, 240.0], // M4
];

export function alongshorePhaseLagMinutes(chainageKm: number): number {
  return (chainageKm - OST_CHAINAGE_KM) * PHASE_RATE_MIN_PER_KM;
}

export function evaluateHarmonicLevelMTaw(date: Date, chainageKm = OST_CHAINAGE_KM): number {
  const lagHours = alongshorePhaseLagMinutes(chainageKm) / 60.0;
  const tHours = (date.getTime() - EPOCH_UTC_MS) / 3_600_000 - lagHours;
  let level = MEAN_LEVEL_M_TAW;
  for (const [speedDegH, ampM, phaseDeg] of CONSTITUENTS) {
    const rad = ((speedDegH * tHours - phaseDeg) * Math.PI) / 180.0;
    level += ampM * Math.cos(rad);
  }
  return Math.round(level * 1000) / 1000;
}

export function predictHarmonicTide(
  startUtc: Date,
  endUtc: Date,
  stepMinutes = 5,
  chainageKm = OST_CHAINAGE_KM
): TideSample[] {
  const samples: TideSample[] = [];
  const stepMs = stepMinutes * 60_000;
  for (let ms = startUtc.getTime(); ms <= endUtc.getTime(); ms += stepMs) {
    const d = new Date(ms);
    samples.push({
      timeIso: d.toISOString(),
      waterLevelMTaw: evaluateHarmonicLevelMTaw(d, chainageKm),
      source: 'harmonic',
    });
  }
  return samples;
}

export function findTidalExtremes(samples: TideSample[]): TideExtreme[] {
  if (samples.length < 3) return [];
  const extremes: TideExtreme[] = [];
  for (let i = 1; i < samples.length - 1; i++) {
    const prev = samples[i - 1].waterLevelMTaw;
    const curr = samples[i].waterLevelMTaw;
    const next = samples[i + 1].waterLevelMTaw;
    if (curr > prev && curr >= next) {
      extremes.push({ type: 'HW', timeIso: samples[i].timeIso, waterLevelMTaw: curr });
    } else if (curr < prev && curr <= next) {
      extremes.push({ type: 'LW', timeIso: samples[i].timeIso, waterLevelMTaw: curr });
    }
  }
  return extremes;
}

export function evaluateCoastalTidalStream(
  momentUtc: Date,
  chainageKm = OST_CHAINAGE_KM
): { uMps: number; vMps: number; speedMps: number; dirDeg: number; alongshoreMps: number } {
  // Semi-diurnal coastal stream aligned along Belgian coast (~65 deg ENE flood / 245 deg WSW ebb)
  // Spring-neap modulation via M2 + S2 beat period
  const lagHours = alongshorePhaseLagMinutes(chainageKm) / 60.0;
  const tHours = (momentUtc.getTime() - EPOCH_UTC_MS) / 3_600_000 - lagHours;
  const omegaM2 = (28.9841042 * Math.PI) / 180.0;
  const omegaS2 = (30.0 * Math.PI) / 180.0;
  const springBeat = 0.78 + 0.24 * Math.cos((omegaS2 - omegaM2) * tHours - 0.9);
  const alongshoreMps = springBeat * Math.sin(omegaM2 * tHours + 0.45);
  const axisRad = (65.0 * Math.PI) / 180.0;
  const uMps = alongshoreMps * Math.sin(axisRad);
  const vMps = alongshoreMps * Math.cos(axisRad);
  const dirDeg = ((Math.atan2(uMps, vMps) * 180.0) / Math.PI + 360.0) % 360.0;
  return {
    uMps,
    vMps,
    speedMps: Math.hypot(uMps, vMps),
    dirDeg,
    alongshoreMps,
  };
}
