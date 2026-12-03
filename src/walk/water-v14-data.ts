import { PLAY_BOUNDS, SEA_BOUNDS, SEA_MARGIN, WORLD_BOUNDS } from '../world/bounds';
import type { Point2 } from '../walk-types';
import type { P3 } from '../world/v12-types';
import type {
  CraftRack, DecorBoat, FarLandmark, ReturnDomain, ReturnGraph, ReturnNode, SailRouteSpec, SeaExtras,
  SeaSwimDomain, ShoreTransfer, SoftZone, WaterActor, WaterBinding, WaterCraft, WaterHazard, WaterPoi, WaterRouteV14,
  WaterSpeeds, WindSpec,
} from '../world/water-v14-types';
import { rng } from './water-policy';

type JsonObject = Record<string, unknown>;
type Guard<T> = (raw: unknown) => raw is T;
const object = (v: unknown): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;
const between = (v: unknown, lo: number, hi: number): v is number => finite(v) && v >= lo && v <= hi;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const sourceIds = (v: unknown) => strings(v) && v.every(id => /^S\d+$/.test(id));

function listed<T extends string>(v: unknown, values: readonly T[]): v is T {
  return values.some(item => item === v);
}
const craft = (v: unknown): v is WaterCraft => listed(v, ['sup', 'kayak', 'sail'] as const);
const actor = (v: unknown): v is WaterActor => v === 'swim' || craft(v);

function list<T>(v: unknown, guard: Guard<T>, minimum = 0): v is T[] {
  return Array.isArray(v) && v.length >= minimum && v.every(item => guard(item));
}
function unique<T>(v: unknown, guard: Guard<T>): v is T[] {
  return list(v, guard, 1) && new Set(v).size === v.length;
}

function bound(v: JsonObject): v is JsonObject & WaterBinding {
  return listed(v.basis, ['schematic', 'map-derived']) && text(v.designNote) &&
    strings(v.sources) && sourceIds(v.sourceIds) &&
    (v.named === undefined || strings(v.named)) && (v.sourceFiles === undefined || strings(v.sourceFiles));
}

function p2(v: unknown): v is Point2 { return list(v, finite) && v.length === 2; }
function p3(v: unknown): v is P3 { return list(v, finite) && v.length === 3; }
function inBox(x: number, z: number, bounds: readonly number[], margin = 0) {
  return x >= bounds[0] + margin && x <= bounds[2] - margin && z >= bounds[1] + margin && z <= bounds[3] - margin;
}
const seaPoint = (v: unknown): v is Point2 => p2(v) && inBox(v[0], v[1], SEA_BOUNDS);
const worldPoint = (v: unknown): v is Point2 => p2(v) && inBox(v[0], v[1], WORLD_BOUNDS);
const navigable = (v: unknown): v is Point2 => p2(v) && inBox(v[0], v[1], SEA_BOUNDS, SEA_MARGIN);
const surface = (v: unknown): v is P3 => p3(v) && inBox(v[0], v[2], SEA_BOUNDS);
const shore = (v: unknown): v is P3 => p3(v) && inBox(v[0], v[2], PLAY_BOUNDS);
const scenic = (v: unknown): v is P3 => p3(v) && v.every(n => Math.abs(n) <= 3000);
function polygon(v: unknown, guard = seaPoint): v is Point2[] {
  if (!list(v, guard, 3)) return false;
  let twiceArea = 0;
  for (let i = 0; i < v.length; i++) {
    const [x, z] = v[i], [nx, nz] = v[(i + 1) % v.length];
    twiceArea += x * nz - z * nx;
  }
  return Math.abs(twiceArea) > 1e-8;
}

const transfer = (v: unknown): v is ShoreTransfer => object(v) && text(v.id) && shore(v.shore) && surface(v.water);
const pointDistance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function route(v: unknown): v is WaterRouteV14 {
  return object(v) && bound(v) && text(v.id) && v.waterId === 'sea-swim' && craft(v.craft) && text(v.model) &&
    shore(v.launchPoint) && shore(v.returnPoint) && navigable(v.spawn) && transfer(v.dock) &&
    polygon(v.corridor, navigable) && list(v.exclusions, (poly): poly is Point2[] => polygon(poly, worldPoint)) && positive(v.hullClearanceM) &&
    list(v.waypoints, navigable, 2) && v.closed === true && positive(v.lengthM);
}

function poi(v: unknown): v is WaterPoi {
  if (!object(v) || !bound(v) || !text(v.id) || !text(v.name) || !text(v.label) || !surface(v.position) ||
      !between(v.radius, 6, 30) || !unique(v.crafts, actor) || (v.model !== undefined && !text(v.model))) return false;
  if (!listed(v.kind, ['start', 'lookout', 'raft', 'drop', 'rock', 'marker'])) return false;
  return v.discover === undefined || (v.kind !== 'rock' && v.kind !== 'marker' &&
    object(v.discover) && text(v.discover.title) && text(v.discover.text));
}

function hazard(v: unknown): v is WaterHazard {
  return object(v) && bound(v) && text(v.id) && v.kind === 'breakwater' && polygon(v.polygon, worldPoint);
}

function softZone(v: unknown): v is SoftZone {
  return object(v) && bound(v) && text(v.id) && listed(v.kind, ['regatta', 'rest']) &&
    polygon(v.polygon) && unique(v.crafts, craft);
}

function craftRack(v: unknown): v is CraftRack {
  return object(v) && shore(v.position) && v.rental === true && unique(v.crafts, craft) && positive(v.reach);
}

function landmark(v: unknown): v is FarLandmark {
  if (!object(v) || !bound(v) || !text(v.id) || !text(v.label) || !text(v.labelFallback) || !text(v.model) ||
      !listed(v.kind, ['hill', 'lighthouse', 'beacon', 'vessel-research', 'vessel-cargo']) ||
      !scenic(v.position) || !finite(v.yaw) || !positive(v.footprintRadiusM) ||
      (v.scale !== undefined && !positive(v.scale))) return false;
  if (v.kind === 'lighthouse') {
    if (!object(v.placement) || !text(v.placement.anchor) || v.placement.heightMode !== 'model-top') return false;
  } else if (v.placement !== undefined) return false;
  if (v.light !== undefined && !(object(v.light) && text(v.light.color) &&
      /^#[0-9a-f]{6}$/i.test(v.light.color) && (v.light.periodS === undefined || positive(v.light.periodS)))) return false;
  return v.motion === undefined || (v.kind.startsWith('vessel-') && object(v.motion) && list(v.motion.path, scenic, 2) &&
    finite(v.motion.periodS) && v.motion.periodS >= 60 && unique(v.motion.when, (when): when is 'day' | 'sunset' | 'night' =>
      listed(when, ['day', 'sunset', 'night'])));
}
function decor(v: unknown): v is DecorBoat {
  return object(v) && bound(v) && text(v.id) && p2(v.center) && v.center.every(n => Math.abs(n) <= 3000) &&
    positive(v.r) && finite(v.phase) && positive(v.hullRadiusM);
}

export const DEFAULT_SPEEDS: WaterSpeeds = {
  version: 1, swimSea: { cruise: 2.4, sprint: 3.6, tauS: .25 }, swimPool: { cruise: 1.65 },
  sup: { cruise: 4, sprint: 6, tauS: .5, turnDegPerS: 140 },
  kayak: { cruise: 5.5, sprint: 8.2, tauS: .7, turnDegPerS: 110 },
  sail: { run: 9, reach: 7, noGo: 2.5, noGoDeg: 45, tauS: .9, turnDegPerS: 80 },
  stamina: { cruisePerS: 1 / 240, sprintPerS: 1 / 45, restDelayS: 2, restPerS: 1 / 40 },
  craftSprint: { drainS: 12, refillS: 8 }, rescue: { min: 2.5, max: 13, targetS: 12, fadeAfterS: 10 },
};
const speed = (v: unknown): v is number => positive(v) && v <= 13;
function cruise(v: unknown, turns: boolean) {
  return object(v) && speed(v.cruise) && speed(v.sprint) && v.sprint > v.cruise && between(v.tauS, .05, 3) &&
    (!turns || between(v.turnDegPerS, 30, 360));
}
function speeds(v: unknown): v is WaterSpeeds {
  if (!object(v) || v.version !== 1 || !cruise(v.swimSea, false) || !cruise(v.sup, true) || !cruise(v.kayak, true) ||
      !object(v.swimPool) || v.swimPool.cruise !== 1.65 || 'sprint' in v.swimPool) return false;
  const { sail, rescue, craftSprint, stamina } = v;
  return object(sail) && speed(sail.run) && speed(sail.reach) && speed(sail.noGo) && sail.run >= sail.reach &&
    sail.reach > sail.noGo && between(sail.noGoDeg, 20, 80) && between(sail.tauS, .05, 3) && between(sail.turnDegPerS, 30, 360) &&
    object(rescue) && speed(rescue.min) && speed(rescue.max) && rescue.max >= rescue.min &&
    positive(rescue.targetS) && positive(rescue.fadeAfterS) && object(craftSprint) && positive(craftSprint.drainS) &&
    positive(craftSprint.refillS) && object(stamina) && positive(stamina.cruisePerS) && positive(stamina.sprintPerS) &&
    positive(stamina.restPerS) && between(stamina.restDelayS, 0, Infinity);
}
function wind(v: unknown): v is WindSpec {
  return object(v) && bound(v) && v.algorithm === 'daily-wind-v1' && v.timezone === 'Asia/Taipei' &&
    between(v.seedXor, 0, 0xffffffff) && Number.isInteger(v.seedXor) &&
    unique(v.fromDeg, finite) && v.fromDeg.every(deg => deg >= 0 && deg < 360);
}

/** The caller may supply a Taipei civil date (YYYYMMDD), or an instant in any time zone. */
export function dailyWindDirection(date: number | string | Date, spec: WindSpec): number {
  const day = date instanceof Date
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date).filter(p => p.type !== 'literal')
    : undefined;
  const civil = day ? ['year', 'month', 'day'].map(k => day.find(p => p.type === k)?.value).join('') : String(date);
  const iso = civil.slice(0, 4) + '-' + civil.slice(4, 6) + '-' + civil.slice(6);
  const midnight = new Date(iso + 'T00:00:00Z');
  if (!/^\d{8}$/.test(civil) || !Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== iso) {
    throw new RangeError('日期須為有效的 YYYYMMDD');
  }
  const draw = rng(Number(civil) ^ spec.seedXor)();
  return spec.fromDeg[Math.floor(draw * spec.fromDeg.length)];
}

/** Shape errors are local to the feature or row. The generator checks the full terrain and route geometry. */
class Reader {
  readonly issues: string[] = [];

  one<T>(key: string, raw: unknown, validate: Guard<T>): T | undefined {
    if (validate(raw)) return raw;
    this.issues.push(key + '：缺少資料或格式錯誤');
    return undefined;
  }

  rows<T extends { id: string }>(key: string, raw: unknown, validate: Guard<T>): T[] {
    if (!Array.isArray(raw)) {
      this.issues.push(key + '：預期陣列');
      return [];
    }
    const seen = new Set<string>();
    const valid: T[] = [];
    for (const [i, row] of raw.entries()) {
      const entry = this.one(key + '[' + i + ']', row, validate);
      if (!entry) continue;
      if (seen.has(entry.id)) {
        this.issues.push(key + '：重複 ID ' + entry.id);
      } else {
        seen.add(entry.id);
        valid.push(entry);
      }
    }
    return valid;
  }

  copy(key: string, raw: unknown, isLine: boolean): Record<string, string> {
    if (!object(raw)) {
      this.issues.push(key + '：預期文字物件');
      return {};
    }
    const entries: [string, string][] = [];
    for (const [id, entry] of Object.entries(raw)) {
      let value = entry;
      if (isLine) value = object(entry) && sourceIds(entry.sourceIds) ? entry.text : undefined;
      if (text(value)) entries.push([id, value]);
      else this.issues.push(key + '.' + id + '：缺少文字或來源');
    }
    return Object.fromEntries(entries);
  }
}

function swimDomain(raw: unknown, reader: Reader): SeaSwimDomain | undefined {
  if (!object(raw) || !bound(raw) || raw.id !== 'sea-swim' || raw.gameSetting !== true || !finite(raw.surfaceY) ||
      !polygon(raw.polygon, navigable) || !p2(raw.shoreOffsetRangeM) ||
      raw.shoreOffsetRangeM[0] !== 25 || raw.shoreOffsetRangeM[1] !== 150) {
    reader.issues.push('seaV14.swim：無效泳區');
    return undefined;
  }
  const transfers = reader.rows('seaV14.swim.transfers', raw.transfers, transfer);
  if (!transfers.length) {
    reader.issues.push('seaV14.swim：缺少岸水轉場');
    return undefined;
  }
  const buoys: P3[] = [];
  if (Array.isArray(raw.buoys)) {
    for (const [i, item] of raw.buoys.entries()) {
      const p = reader.one('seaV14.swim.buoys[' + i + ']', item, surface);
      if (p) buoys.push(p);
    }
  } else reader.issues.push('seaV14.swim.buoys：預期陣列');
  return { ...raw, id: raw.id, polygon: raw.polygon, surfaceY: raw.surfaceY,
    gameSetting: true, shoreOffsetRangeM: raw.shoreOffsetRangeM, transfers, buoys };
}

function returnNode(v: unknown): v is ReturnNode {
  if (!object(v) || !text(v.id) || !seaPoint(v.p) || !between(v.dist, 0, Infinity)) return false;
  return v.next === null ? shore(v.landing) && v.dist === 0 : text(v.next) && v.dist > 0 && v.landing === undefined;
}

function sameNode(a: ReturnNode, b: ReturnNode): boolean {
  return a.next === b.next && a.dist === b.dist && a.p.every((n, i) => n === b.p[i]) &&
    a.landing?.length === b.landing?.length && (a.landing?.every((n, i) => n === b.landing?.[i]) ?? true);
}

function returnGraph(raw: unknown, reader: Reader): ReturnGraph | undefined {
  if (!object(raw) || !bound(raw) || raw.version !== 1 || raw.algorithm !== 'visibility-dijkstra-v1' ||
      !polygon(raw.region) || !object(raw.coverage) || !positive(raw.coverage.sampleStepM) ||
      !positive(raw.coverage.maxApproachM) || !Array.isArray(raw.domains)) {
    reader.issues.push('returnGraph：缺少返航圖或表頭格式錯誤');
    return undefined;
  }
  const registry = new Map(reader.rows('returnGraph.nodes', raw.nodes, returnNode).map(node => [node.id, node]));
  const domains: ReturnDomain[] = [];
  const used = new Set<string>();
  for (const [i, domain] of raw.domains.entries()) {
    const key = 'returnGraph.domains[' + i + ']';
    if (!object(domain) || !actor(domain.id) || !polygon(domain.region) ||
        !list(domain.exclusions, (poly): poly is Point2[] => polygon(poly, worldPoint)) || domains.some(d => d.id === domain.id)) {
      reader.issues.push(key + '：無效的返航區域');
      continue;
    }
    const nodes = reader.rows(key + '.nodes', domain.nodes, returnNode);
    // Every successor must already have a verified, strictly shorter chain to a landing in this same domain.
    const safe = new Map<string, ReturnNode>();
    for (const node of [...nodes].sort((a, b) => a.dist - b.dist)) {
      const canonical = registry.get(node.id);
      const successor = node.next !== null ? safe.get(node.next) : undefined;
      if (!canonical || used.has(node.id) || !sameNode(canonical, node) ||
          (node.next !== null && (!successor || successor.dist >= node.dist ||
            Math.abs(node.dist - successor.dist - pointDistance(node.p, successor.p)) > .1))) {
        reader.issues.push(key + '.nodes.' + node.id + '：無有效回岸路徑');
        continue;
      }
      safe.set(node.id, canonical);
      used.add(node.id);
    }
    if (safe.size) domains.push({ id: domain.id, region: domain.region, exclusions: domain.exclusions,
      nodes: nodes.filter(n => safe.has(n.id)) });
    else reader.issues.push(key + '：沒有可達的回岸點');
  }
  if (registry.size !== used.size) reader.issues.push('returnGraph.nodes：忽略未連回岸點的節點');
  if (!domains.length) return undefined;
  return { ...raw, version: 1, algorithm: raw.algorithm, region: raw.region, domains,
    coverage: { sampleStepM: raw.coverage.sampleStepM, maxApproachM: raw.coverage.maxApproachM },
    nodes: [...registry.values()].filter(n => used.has(n.id)) };
}

export function parseSeaExtras(input: unknown): SeaExtras {
  const reader = new Reader();
  const raw = object(input) ? input : {};
  const sea = object(raw.seaV14) && raw.seaV14.version === 1 ? raw.seaV14 : undefined;
  if (!sea) reader.issues.push('seaV14：缺少版本 1 的水域資料');
  const useSpeeds = reader.one('speeds', raw.speeds, speeds);
  const decorBoats = reader.rows('decorBoats', raw.decorBoats, decor);
  const landmarks = reader.rows('farLandmarks', raw.farLandmarks, landmark);
  const farLandmarks = landmarks.filter(l => {
    if (!l.placement || landmarks.some(h => h.id === l.placement!.anchor && h.kind === 'hill')) return true;
    reader.issues.push('farLandmarks.' + l.id + '：找不到山形錨點');
    return false;
  });
  return {
    swim: sea && swimDomain(sea.swim, reader),
    routes: sea ? reader.rows('seaV14.routes', sea.routes, route) : [],
    sailRoute: reader.one('sailRoute', raw.sailRoute, (r): r is SailRouteSpec =>
      route(r) && r.craft === 'sail' && r.model === 'laser_dinghy'),
    hazards: sea ? reader.rows('seaV14.hazards', sea.hazards, hazard) : [],
    softZones: reader.rows('softZones', raw.softZones, softZone),
    pois: reader.rows('waterPois', raw.waterPois, poi),
    returnGraph: returnGraph(raw.returnGraph, reader),
    speeds: useSpeeds ?? structuredClone(DEFAULT_SPEEDS),
    wind: reader.one('wind', raw.wind, wind),
    farLandmarks,
    decorBoats: raw.decorBoats === undefined ? undefined : decorBoats,
    craftRack: sea && reader.one('seaV14.craftRack', sea.craftRack, craftRack),
    lines: sea ? reader.copy('seaV14.lines', sea.lines, true) : {},
    signboard: sea ? reader.copy('seaV14.signboard', sea.signboard, false) : {},
    issues: reader.issues,
  };
}
