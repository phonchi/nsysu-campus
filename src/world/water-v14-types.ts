import type { Basis, Point2 } from '../walk-types';
import type { P3, SourceBinding } from './v12-types';

export type WaterCraft = 'sup' | 'kayak' | 'sail';
export type WaterActor = WaterCraft | 'swim';
export type WaterPeriod = 'day' | 'sunset' | 'night';

export interface WaterBinding extends Omit<SourceBinding, 'sourceIds'> {
  sourceIds: `S${number}`[];
  basis: Basis;
  designNote: string;
  named?: string[];
  sourceFiles?: string[];
}

export interface ShoreTransfer {
  id: string;
  shore: P3;
  water: P3;
}

export interface SeaSwimDomain extends WaterBinding {
  id: 'sea-swim';
  surfaceY: number;
  polygon: Point2[];
  buoys: P3[];
  transfers: ShoreTransfer[];
  gameSetting: true;
  shoreOffsetRangeM: Point2;
}

export interface WaterRouteV14 extends WaterBinding {
  id: string;
  waterId: 'sea-swim';
  craft: WaterCraft;
  model: string;
  launchPoint: P3;
  returnPoint: P3;
  spawn: Point2;
  dock: ShoreTransfer;
  corridor: Point2[];
  exclusions: Point2[][];
  hullClearanceM: number;
  waypoints: Point2[];
  closed: true;
  lengthM: number;
}

export type SailRouteSpec = WaterRouteV14 & { craft: 'sail' };

export interface CraftRack {
  position: P3;
  rental: true;
  crafts: WaterCraft[];
  reach: number;
}

export interface WaterHazard extends WaterBinding {
  id: string;
  kind: 'breakwater';
  polygon: Point2[];
}

export interface SoftZone extends WaterBinding {
  id: string;
  kind: 'regatta' | 'rest';
  polygon: Point2[];
  crafts: WaterCraft[];
}

export interface WaterPoi extends WaterBinding {
  id: string;
  kind: 'start' | 'lookout' | 'raft' | 'drop' | 'rock' | 'marker';
  name: string;
  label: string;
  position: P3;
  radius: number;
  crafts: WaterActor[];
  model?: string;
  discover?: { title: string; text: string };
}

export interface ReturnNode {
  id: string;
  p: Point2;
  landing?: P3;
  next: string | null;
  dist: number;
}

export interface ReturnDomain {
  id: WaterActor;
  region: Point2[];
  exclusions: Point2[][];
  nodes: ReturnNode[];
}

export interface ReturnGraph extends WaterBinding {
  version: 1;
  algorithm: 'visibility-dijkstra-v1';
  region: Point2[];
  coverage: { sampleStepM: number; maxApproachM: number };
  domains: ReturnDomain[];
  nodes: ReturnNode[];
}

interface CruiseSpeed { cruise: number; sprint: number; tauS: number }
interface CraftSpeed extends CruiseSpeed { turnDegPerS: number }

export interface WaterSpeeds {
  version: 1;
  swimSea: CruiseSpeed;
  swimPool: { cruise: number };
  sup: CraftSpeed;
  kayak: CraftSpeed;
  sail: { run: number; reach: number; noGo: number; noGoDeg: number; tauS: number; turnDegPerS: number };
  stamina: { cruisePerS: number; sprintPerS: number; restPerS: number; restDelayS: number };
  craftSprint: { drainS: number; refillS: number };
  rescue: { min: number; max: number; targetS: number; fadeAfterS: number };
}

export interface WindSpec extends WaterBinding {
  algorithm: 'daily-wind-v1';
  timezone: 'Asia/Taipei';
  fromDeg: number[];
  seedXor: number;
}

export interface FarLandmark extends WaterBinding {
  id: string;
  kind: 'hill' | 'lighthouse' | 'beacon' | 'vessel-research' | 'vessel-cargo';
  label: string;
  labelFallback: string;
  position: P3;
  yaw: number;
  scale?: number;
  model: string;
  footprintRadiusM: number;
  placement?: { anchor: string; heightMode: 'model-top' };
  light?: { color: string; periodS?: number };
  motion?: { path: P3[]; periodS: number; when: WaterPeriod[] };
}

export interface DecorBoat extends WaterBinding {
  id: string;
  center: Point2;
  r: number;
  phase: number;
  hullRadiusM: number;
}

/** Independent optional features from the same sea.json response as the legacy sea data. */
export interface SeaExtras {
  swim?: SeaSwimDomain;
  routes: WaterRouteV14[];
  sailRoute?: SailRouteSpec;
  hazards: WaterHazard[];
  softZones: SoftZone[];
  pois: WaterPoi[];
  returnGraph?: ReturnGraph;
  speeds: WaterSpeeds;
  wind?: WindSpec;
  farLandmarks: FarLandmark[];
  /** Absent in older data. An explicitly empty list places no ambient boats. */
  decorBoats?: DecorBoat[];
  craftRack?: CraftRack;
  lines: Record<string, string>;
  signboard: Record<string, string>;
  issues: string[];
}
