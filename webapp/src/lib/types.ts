export type Lang = 'nl' | 'en';

export interface LifeguardPost {
  key: string;
  code: string;
  name: string;
  description: string;
  lat: number;
  lon: number;
  guarded_zone_m: number;
  chainage_km: number;
  is_hp: boolean;
  season: string;
  is_default_benchmark: boolean;
}

export interface Municipality {
  key: string;
  name: string;
  water_level_station: string;
  seaward_bearing_deg: number;
  posts: LifeguardPost[];
}

export interface Landmark {
  name: string;
  type: string;
  chainage_km: number;
  lat: number;
  lon: number;
  description: string;
}

export interface ChainageNode {
  marker: string;
  chainage_km: number;
  lat: number;
  lon: number;
}

export interface ObstructionZone {
  id: string;
  name: string;
  description: string;
  polygon: [number, number][];
}

export interface CoastDataset {
  metadata: {
    country_code?: string;
    region?: string;
    timezone?: string;
    seaward_bearing_deg?: number;
    tidal_cycle_hours?: number;
    total_chainage_km?: number;
  };
  municipalities: Municipality[];
  landmarks: Landmark[];
  chainage_750m: ChainageNode[];
  wellknown: Record<string, { label: string; lat: number; lon: number }>;
  obstructions: ObstructionZone[];
}

export interface HourlyConditions {
  timeIso: string;
  windSpeedMps: number;
  windGustsMps: number;
  windFromDeg: number;
  windTowardsDeg: number;
  airTempC: number;
  waveHeightM: number;
  wavePeriodS: number;
  waveFromDeg: number;
  currentSpeedMps: number;
  currentDirDeg: number;
  currentUMps: number;
  currentVMps: number;
  seaTempC: number;
}

export interface TideSample {
  timeIso: string;
  waterLevelMTaw: number;
  source: 'harmonic' | 'bridge';
}

export interface TideExtreme {
  type: 'HW' | 'LW';
  timeIso: string;
  waterLevelMTaw: number;
}

export interface ConditionsBundle {
  lat: number;
  lon: number;
  chainageKm: number;
  hourly: HourlyConditions[];
  tide: TideSample[];
  extremes: TideExtreme[];
  dataMode: 'live-open-meteo' | 'local-bridge' | 'offline-fallback';
  fetchedAtIso: string;
}

export interface SimulationPoint {
  elapsedSec: number;
  timeIso: string;
  lat: number;
  lon: number;
  uCurrentMps: number;
  vCurrentMps: number;
  currentSpeedMps: number;
}

export interface FishboneRib {
  timeIso: string;
  elapsedSec: number;
  backboneLat: number;
  backboneLon: number;
  tipLat: number;
  tipLon: number;
  speedMps: number;
  driftM: number;
}

export interface SimulationResult {
  points: SimulationPoint[];
  backboneEnd: { lat: number; lon: number };
  ribs: FishboneRib[];
  effectiveSwimSpeedMps: number;
  netGroundDistanceM: number;
  intendedDistanceM: number;
  driftFromBackboneM: number;
  maxCurrentMps: number;
  meanCurrentMps: number;
}

export interface DepartureWindowPoint {
  startIso: string;
  localLabel: string;
  driftM: number;
  netProgressM: number;
  meanAlongshoreAssistMps: number;
  safetyScore: number;
  effectiveSpeedMps: number;
}
