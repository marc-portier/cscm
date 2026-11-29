import { alongshorePhaseLagMinutes, evaluateCoastalTidalStream } from './harmonicTide';
import type {
  DepartureWindowPoint,
  FishboneRib,
  HourlyConditions,
  Lang,
  SimulationPoint,
  SimulationResult,
} from './types';

const BEAUFORT_THRESHOLDS: Array<[number, number, string, string]> = [
  [0.3, 0, 'Stil', 'Calm'],
  [1.6, 1, 'Zwakke wind', 'Light air'],
  [3.4, 2, 'Zwakke bries', 'Light breeze'],
  [5.5, 3, 'Matige bries', 'Gentle breeze'],
  [8.0, 4, 'Matige wind', 'Moderate breeze'],
  [10.8, 5, 'Vrij krachtig', 'Fresh breeze'],
  [13.9, 6, 'Krachtige wind', 'Strong breeze'],
  [17.2, 7, 'Harde wind', 'Near gale'],
  [20.8, 8, 'Stormachtig', 'Gale'],
  [24.5, 9, 'Storm', 'Strong gale'],
  [28.5, 10, 'Zware storm', 'Storm'],
  [32.7, 11, 'Zeer zware storm', 'Violent storm'],
];

export function windFromToTowards(windFromDeg: number): number {
  return (windFromDeg + 180.0) % 360.0;
}

export function beaufortScale(speedMps: number, lang: Lang = 'nl'): { force: number; label: string } {
  const v = Math.max(0, speedMps);
  for (const [upper, force, nl, en] of BEAUFORT_THRESHOLDS) {
    if (v < upper) {
      return { force, label: lang === 'nl' ? nl : en };
    }
  }
  return { force: 12, label: lang === 'nl' ? 'Orkaan' : 'Hurricane' };
}

export function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLam = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dPhi = ((lat2 - lat1) * Math.PI) / 180;
  const dLam = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function windAgainstTideIndex(
  windSpeedMps: number,
  windFromDeg: number,
  currentUMps: number,
  currentVMps: number
) {
  const cMag = Math.hypot(currentUMps, currentVMps);
  const wMag = Math.max(0, windSpeedMps);
  if (cMag < 0.05 || wMag < 1.5) {
    return {
      alignmentCos: 0,
      opposingIndex: 0,
      chopRisk: 'calm' as const,
      labelNl: 'Kentering / rustig water',
      labelEn: 'Slack / calm interaction',
    };
  }
  const towardsRad = (windFromToTowards(windFromDeg) * Math.PI) / 180;
  const wU = Math.sin(towardsRad);
  const wV = Math.cos(towardsRad);
  const alignmentCos = wU * (currentUMps / cMag) + wV * (currentVMps / cMag);
  const opposingIndex = Math.max(0, -alignmentCos) * wMag * cMag;

  if (alignmentCos <= -0.35 && opposingIndex >= 2.0) {
    return {
      alignmentCos,
      opposingIndex,
      chopRisk: 'wind_against_tide' as const,
      labelNl: 'Wind tegen tij (steile chop)',
      labelEn: 'Wind against tide (steep chop)',
    };
  }
  if (Math.abs(alignmentCos) < 0.35 && wMag >= 5.5) {
    return {
      alignmentCos,
      opposingIndex,
      chopRisk: 'cross_chop' as const,
      labelNl: 'Dwarswind op stroom',
      labelEn: 'Cross-wind on current',
    };
  }
  if (alignmentCos >= 0.35) {
    return {
      alignmentCos,
      opposingIndex,
      chopRisk: 'wind_with_tide' as const,
      labelNl: 'Wind mee met tij',
      labelEn: 'Wind with tide',
    };
  }
  return {
    alignmentCos,
    opposingIndex,
    chopRisk: 'calm' as const,
    labelNl: 'Beperkte interactie',
    labelEn: 'Mild interaction',
  };
}

export function onshoreOffshoreAssessment(windFromDeg: number, seawardBearingDeg = 335) {
  const deltaRad = ((windFromDeg - seawardBearingDeg) * Math.PI) / 180;
  const onshoreComponent = Math.cos(deltaRad);
  if (onshoreComponent >= 0.35) {
    return {
      regime: 'onshore' as const,
      onshoreComponent,
      labelNl: 'Aanlandig',
      labelEn: 'Onshore',
    };
  }
  if (onshoreComponent <= -0.35) {
    return {
      regime: 'offshore' as const,
      onshoreComponent,
      labelNl: 'Aflandig (afdrift)',
      labelEn: 'Offshore (drift risk)',
    };
  }
  return {
    regime: 'cross_shore' as const,
    onshoreComponent,
    labelNl: 'Langs de kust',
    labelEn: 'Alongshore',
  };
}

export function leewayDriftVector(windSpeedMps: number, windFromDeg: number, factor = 0.025) {
  const rad = (windFromToTowards(windFromDeg) * Math.PI) / 180;
  const mag = Math.max(0, windSpeedMps) * factor;
  return { uMps: mag * Math.sin(rad), vMps: mag * Math.cos(rad) };
}

export function waveFatigueMultiplier(waveHeightM: number, wavePeriodS: number, relAngleDeg = 0): number {
  const hs = Math.max(0, waveHeightM);
  const tp = Math.max(1.5, wavePeriodS);
  const steepness = hs / (1.56 * tp * tp);
  const headFactor = 0.65 + 0.35 * Math.abs(Math.cos((relAngleDeg * Math.PI) / 180));
  const penalty = Math.min(0.35, 0.14 * hs * headFactor + 1.2 * Math.max(0, steepness - 0.02));
  return Math.max(0.65, Math.min(1.0, 1.0 - penalty));
}

export interface SafetyEvaluation {
  score: number;
  rating: 'favorable' | 'caution' | 'hazardous';
  labelNl: string;
  labelEn: string;
  beaufort: { force: number; label: string };
  windAgainstTide: ReturnType<typeof windAgainstTideIndex>;
  shoreRegime: ReturnType<typeof onshoreOffshoreAssessment>;
  reasonsNl: string[];
  reasonsEn: string[];
}

export function computeSwimSafetyScore(params: {
  currentMps: number;
  windSpeedMps: number;
  windFromDeg: number;
  waveHeightM: number;
  wavePeriodS: number;
  seawardBearingDeg: number;
  swimmerSpeedMps: number;
  currentUMps: number;
  currentVMps: number;
}): SafetyEvaluation {
  let score = 100;
  const reasonsNl: string[] = [];
  const reasonsEn: string[] = [];
  const cMag = Math.max(Math.abs(params.currentMps), Math.hypot(params.currentUMps, params.currentVMps));
  const ratio = cMag / Math.max(0.4, params.swimmerSpeedMps);

  if (ratio >= 1.0) {
    score -= 32;
    reasonsNl.push(`Stroming (${cMag.toFixed(2)} m/s) overstijgt zwemtempo (${params.swimmerSpeedMps.toFixed(2)} m/s)`);
    reasonsEn.push(`Current (${cMag.toFixed(2)} m/s) exceeds swim pace (${params.swimmerSpeedMps.toFixed(2)} m/s)`);
  } else if (ratio >= 0.7) {
    score -= 18;
    reasonsNl.push(`Sterke getijstroom (${cMag.toFixed(2)} m/s)`);
    reasonsEn.push(`Strong tidal stream (${cMag.toFixed(2)} m/s)`);
  } else if (ratio >= 0.45) {
    score -= 7;
  }

  const bft = beaufortScale(params.windSpeedMps, 'nl');
  if (params.windSpeedMps >= 10.8) {
    score -= 32;
    reasonsNl.push(`Harde wind (${bft.force} Bft, ${params.windSpeedMps.toFixed(1)} m/s)`);
    reasonsEn.push(`Strong wind (${bft.force} Bft, ${params.windSpeedMps.toFixed(1)} m/s)`);
  } else if (params.windSpeedMps >= 8.0) {
    score -= 18;
    reasonsNl.push(`Vrij krachtige wind (${bft.force} Bft)`);
    reasonsEn.push(`Fresh breeze (${bft.force} Bft)`);
  } else if (params.windSpeedMps >= 5.5) {
    score -= 8;
  }

  if (params.waveHeightM >= 1.2) {
    score -= 28;
    reasonsNl.push(`Hoge golven (Hs ${params.waveHeightM.toFixed(2)} m)`);
    reasonsEn.push(`High waves (Hs ${params.waveHeightM.toFixed(2)} m)`);
  } else if (params.waveHeightM >= 0.7) {
    score -= 14;
    reasonsNl.push(`Matige golven (Hs ${params.waveHeightM.toFixed(2)} m)`);
    reasonsEn.push(`Moderate waves (Hs ${params.waveHeightM.toFixed(2)} m)`);
  } else if (params.waveHeightM >= 0.4) {
    score -= 5;
  }

  const wat = windAgainstTideIndex(params.windSpeedMps, params.windFromDeg, params.currentUMps, params.currentVMps);
  if (wat.chopRisk === 'wind_against_tide') {
    score -= 15;
    reasonsNl.push(wat.labelNl);
    reasonsEn.push(wat.labelEn);
  } else if (wat.chopRisk === 'cross_chop') {
    score -= 7;
  }

  const shore = onshoreOffshoreAssessment(params.windFromDeg, params.seawardBearingDeg);
  if (shore.regime === 'offshore' && params.windSpeedMps >= 6.0) {
    score -= 10;
    reasonsNl.push('Aflandige wind met verhoogd afdrijfrisico');
    reasonsEn.push('Offshore wind with elevated drift risk');
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const rating = finalScore >= 70 ? 'favorable' : finalScore >= 42 ? 'caution' : 'hazardous';
  if (reasonsNl.length === 0) {
    reasonsNl.push('Beheerste stroming, wind en golfslag');
    reasonsEn.push('Manageable current, wind, and sea state');
  }

  return {
    score: finalScore,
    rating,
    labelNl: rating === 'favorable' ? 'Gunstig' : rating === 'caution' ? 'Opgelet' : 'Gevaarlijk',
    labelEn: rating === 'favorable' ? 'Favorable' : rating === 'caution' ? 'Caution' : 'Hazardous',
    beaufort: bft,
    windAgainstTide: wat,
    shoreRegime: shore,
    reasonsNl,
    reasonsEn,
  };
}

export function interpolateHourlyAt(hourly: HourlyConditions[], momentMs: number): HourlyConditions | null {
  if (hourly.length === 0) return null;
  if (momentMs <= Date.parse(hourly[0].timeIso)) return hourly[0];
  if (momentMs >= Date.parse(hourly[hourly.length - 1].timeIso)) return hourly[hourly.length - 1];

  for (let i = 0; i < hourly.length - 1; i++) {
    const t0 = Date.parse(hourly[i].timeIso);
    const t1 = Date.parse(hourly[i + 1].timeIso);
    if (momentMs >= t0 && momentMs <= t1) {
      const f = t1 === t0 ? 0 : (momentMs - t0) / (t1 - t0);
      const a = hourly[i];
      const b = hourly[i + 1];
      const lerp = (x: number, y: number) => x + f * (y - x);
      return {
        timeIso: new Date(momentMs).toISOString(),
        windSpeedMps: lerp(a.windSpeedMps, b.windSpeedMps),
        windGustsMps: lerp(a.windGustsMps, b.windGustsMps),
        windFromDeg: a.windFromDeg,
        windTowardsDeg: a.windTowardsDeg,
        airTempC: lerp(a.airTempC, b.airTempC),
        waveHeightM: lerp(a.waveHeightM, b.waveHeightM),
        wavePeriodS: lerp(a.wavePeriodS, b.wavePeriodS),
        waveFromDeg: a.waveFromDeg,
        currentSpeedMps: lerp(a.currentSpeedMps, b.currentSpeedMps),
        currentDirDeg: a.currentDirDeg,
        currentUMps: lerp(a.currentUMps, b.currentUMps),
        currentVMps: lerp(a.currentVMps, b.currentVMps),
        seaTempC: lerp(a.seaTempC, b.seaTempC),
      };
    }
  }
  return hourly[0];
}

export function simulateTrajectoryRK2(params: {
  startLat: number;
  startLon: number;
  startUtc: Date;
  headingDeg: number;
  durationHours: number;
  swimmerSpeedMps: number;
  chainageKm: number;
  hourly: HourlyConditions[];
  includeWindDrift: boolean;
  includeWaveFatigue: boolean;
  alongshoreConstrained?: boolean;
  stepSec?: number;
}): SimulationResult {
  const stepSec = params.stepSec ?? 120;
  const durationSec = Math.round(params.durationHours * 3600);
  const headingRad = (params.headingDeg * Math.PI) / 180;

  let lat = params.startLat;
  let lon = params.startLon;
  let curMs = params.startUtc.getTime();

  const points: SimulationPoint[] = [];
  const ribs: FishboneRib[] = [];
  let maxCurrentMps = 0;
  let sumCurrentMps = 0;
  let effectiveSpeedSum = 0;

  const getEnvVelocity = (ms: number) => {
    const h = interpolateHourlyAt(params.hourly, ms);
    const tideStream = evaluateCoastalTidalStream(new Date(ms), params.chainageKm);
    // Blend Open-Meteo offshore velocity with coastal tidal phase stream if available
    const curU = h ? 0.55 * tideStream.uMps + 0.45 * h.currentUMps : tideStream.uMps;
    const curV = h ? 0.55 * tideStream.vMps + 0.45 * h.currentVMps : tideStream.vMps;
    const windDrift =
      params.includeWindDrift && h ? leewayDriftVector(h.windSpeedMps, h.windFromDeg) : { uMps: 0, vMps: 0 };
    const fatigue =
      params.includeWaveFatigue && h
        ? waveFatigueMultiplier(h.waveHeightM, h.wavePeriodS, Math.abs(h.waveFromDeg - params.headingDeg))
        : 1.0;
    const swimSpeed = params.swimmerSpeedMps * fatigue;
    return { curU, curV, windU: windDrift.uMps, windV: windDrift.vMps, swimSpeed };
  };

  for (let elapsed = 0; elapsed <= durationSec; elapsed += stepSec) {
    const env = getEnvVelocity(curMs);
    const cMag = Math.hypot(env.curU, env.curV);
    maxCurrentMps = Math.max(maxCurrentMps, cMag);
    sumCurrentMps += cMag;
    effectiveSpeedSum += env.swimSpeed;

    points.push({
      elapsedSec: elapsed,
      timeIso: new Date(curMs).toISOString(),
      lat,
      lon,
      uCurrentMps: env.curU,
      vCurrentMps: env.curV,
      currentSpeedMps: cMag,
    });

    // Generate 15-minute (900s) Visgraat ribs along intended backbone
    if (elapsed > 0 && elapsed % 900 === 0) {
      const bLat = params.startLat + (params.swimmerSpeedMps * Math.cos(headingRad) * elapsed) / 111132.0;
      const bLon =
        params.startLon +
        (params.swimmerSpeedMps * Math.sin(headingRad) * elapsed) /
          (111132.0 * Math.cos((bLat * Math.PI) / 180));
      const ribLat = (env.curV * 900.0) / 111132.0;
      const ribLon = (env.curU * 900.0) / (111132.0 * Math.cos((bLat * Math.PI) / 180));
      ribs.push({
        timeIso: new Date(curMs).toISOString(),
        elapsedSec: elapsed,
        backboneLat: bLat,
        backboneLon: bLon,
        tipLat: bLat + ribLat,
        tipLon: bLon + ribLon,
        speedMps: cMag,
        driftM: cMag * 900.0,
      });
    }

    if (elapsed >= durationSec) break;

    const midEnv = getEnvVelocity(curMs + 0.5 * stepSec * 1000);
    let vEast = midEnv.swimSpeed * Math.sin(headingRad) + midEnv.curU + midEnv.windU;
    let vNorth = midEnv.swimSpeed * Math.cos(headingRad) + midEnv.curV + midEnv.windV;

    if (params.alongshoreConstrained) {
      // Project combined velocity onto course tangent
      const tE = Math.sin(headingRad);
      const tN = Math.cos(headingRad);
      const along = Math.max(0.05, vEast * tE + vNorth * tN);
      vEast = along * tE;
      vNorth = along * tN;
    }

    lat += (vNorth * stepSec) / 111132.0;
    lon += (vEast * stepSec) / (111132.0 * Math.cos((lat * Math.PI) / 180));
    curMs += stepSec * 1000;
  }

  const endLatBack = params.startLat + (params.swimmerSpeedMps * Math.cos(headingRad) * durationSec) / 111132.0;
  const endLonBack =
    params.startLon +
    (params.swimmerSpeedMps * Math.sin(headingRad) * durationSec) /
      (111132.0 * Math.cos((params.startLat * Math.PI) / 180));

  const endPt = points[points.length - 1];
  return {
    points,
    backboneEnd: { lat: endLatBack, lon: endLonBack },
    ribs,
    effectiveSwimSpeedMps: effectiveSpeedSum / Math.max(1, points.length),
    netGroundDistanceM: haversineDistanceM(params.startLat, params.startLon, endPt.lat, endPt.lon),
    intendedDistanceM: params.swimmerSpeedMps * durationSec,
    driftFromBackboneM: haversineDistanceM(endPt.lat, endPt.lon, endLatBack, endLonBack),
    maxCurrentMps,
    meanCurrentMps: sumCurrentMps / Math.max(1, points.length),
  };
}

export function scanOptimalDepartureWindows(params: {
  dayStartUtc: Date;
  startLat: number;
  startLon: number;
  headingDeg: number;
  durationHours: number;
  swimmerSpeedMps: number;
  chainageKm: number;
  seawardBearingDeg: number;
  hourly: HourlyConditions[];
  includeWindDrift: boolean;
  includeWaveFatigue: boolean;
}): DepartureWindowPoint[] {
  const results: DepartureWindowPoint[] = [];
  for (let min = 0; min < 24 * 60; min += 30) {
    const startUtc = new Date(params.dayStartUtc.getTime() + min * 60_000);
    const sim = simulateTrajectoryRK2({
      startLat: params.startLat,
      startLon: params.startLon,
      startUtc,
      headingDeg: params.headingDeg,
      durationHours: params.durationHours,
      swimmerSpeedMps: params.swimmerSpeedMps,
      chainageKm: params.chainageKm,
      hourly: params.hourly,
      includeWindDrift: params.includeWindDrift,
      includeWaveFatigue: params.includeWaveFatigue,
      stepSec: 300,
    });
    const midH = interpolateHourlyAt(params.hourly, startUtc.getTime() + params.durationHours * 1800_000);
    const cMid = evaluateCoastalTidalStream(
      new Date(startUtc.getTime() + params.durationHours * 1800_000),
      params.chainageKm
    );
    const safety = computeSwimSafetyScore({
      currentMps: sim.meanCurrentMps,
      windSpeedMps: midH?.windSpeedMps ?? 4.0,
      windFromDeg: midH?.windFromDeg ?? 270.0,
      waveHeightM: midH?.waveHeightM ?? 0.35,
      wavePeriodS: midH?.wavePeriodS ?? 5.0,
      seawardBearingDeg: params.seawardBearingDeg,
      swimmerSpeedMps: params.swimmerSpeedMps,
      currentUMps: cMid.uMps,
      currentVMps: cMid.vMps,
    });

    const headingRad = (params.headingDeg * Math.PI) / 180;
    const endPt = sim.points[sim.points.length - 1];
    const progressAlongHeading =
      ((endPt.lat - params.startLat) * 111132 * Math.cos(headingRad) +
        (endPt.lon - params.startLon) * 111132 * Math.cos((params.startLat * Math.PI) / 180) * Math.sin(headingRad));

    const localStr = startUtc.toLocaleTimeString('nl-BE', {
      timeZone: 'Europe/Brussels',
      hour: '2-digit',
      minute: '2-digit',
    });

    results.push({
      startIso: startUtc.toISOString(),
      localLabel: localStr,
      driftM: Math.round(sim.driftFromBackboneM),
      netProgressM: Math.round(progressAlongHeading),
      meanAlongshoreAssistMps: Math.round(((progressAlongHeading / (params.durationHours * 3600)) - sim.effectiveSwimSpeedMps) * 100) / 100,
      safetyScore: safety.score,
      effectiveSpeedMps: Math.round(sim.effectiveSwimSpeedMps * 100) / 100,
    });
  }
  return results;
}

export function buildGpxXml(trackName: string, points: SimulationPoint[]): string {
  const pts = points
    .map(
      (p) =>
        `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">\n        <time>${p.timeIso}</time>\n      </trkpt>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="CSCM Webapp (Waze voor Zwemmers)" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${trackName}</name>
    <desc>North Sea open-water trajectory generated by CSCM</desc>
  </metadata>
  <trk>
    <name>${trackName}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>`;
}

export function pacePer100m(speedMps: number): string {
  const secPer100 = 100 / Math.max(0.2, speedMps);
  const mins = Math.floor(secPer100 / 60);
  const secs = Math.round(secPer100 % 60);
  return `${mins}:${secs.toString().padStart(2, '0')} /100m`;
}

export { alongshorePhaseLagMinutes };
