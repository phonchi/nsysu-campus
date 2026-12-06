/** v19 後山步道的臺灣獼猴群：情人道一群、萬里長城一群，各四隻。
 * They are part of the scenery, not NPCs: no dialogue, no schedule, no place in NpcManager (its visible cap, the
 * talk list, the gesture replies and the 大膽 chase never see them) and no physics body, so a macaque can never
 * block or trap the player. Which animal sits where is schematic (示意).
 * Positions are planned from the trail polylines of the outdoor graph and the terrain: beside the trail, never on it.
 * By day and at sunset the troops are out; at night they are back in the forest (Formosan macaques are diurnal, and
 * the campus macaques m2-mother and m3-thief are `night: null` in npcs.json as well).
 * Cost: one skinned mesh and its outline hull per animal, no shadow. The troops stand far apart and a troop is drawn
 * only near the player, so at most one troop (4 animals: 8 draw calls) is ever drawn. */
import * as T from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { addOutlines } from '../render/outline';
import { configureCharacterCoverage } from '../render/character-surface';
import type { AmenityPoint, LifeEntry } from '../walk/amenities';

type P2 = readonly [number, number];
export interface TrailLine { id: string; name: string; points: readonly P2[] }
/** The two stretches of 中山大學登山步道 (OSM ways 1000206349 and 263083090), by their end points in world metres. */
export const BACKHILL_TRAILS: readonly { id: string; name: string; from: P2; to: P2 }[] = [
  { id: 'lovers-lane', name: '情人道', from: [303.7, -232.4], to: [-143.3, -332.4] },
  { id: 'great-wall', name: '萬里長城', from: [-143.3, -332.4], to: [-560.1, -1006.6] },
];

export const MACAQUE_ENTRY: LifeEntry = { id: 'nature:macaques', kind: 'nature', title: '觀察臺灣獼猴' };
export const MACAQUE_LABEL = '觀察獼猴';
/** One sentence per press, in turn. Every one carries the 請勿餵食 reminder; there is no feeding action. */
export const MACAQUE_LINES: readonly string[] = [
  '幾隻臺灣獼猴在樹下理毛。遠遠看就好，請勿餵食。',
  '獼猴靠過來時，把食物收好，慢慢走開。請勿餵食。',
  '請勿餵食、不接觸、不干擾，獼猴會自己回到林子裡。',
];

export const MACAQUE = {
  /** Animals per troop. */
  size: 4,
  /** The player this close makes an animal move away; it settles again once the player is `calm` away. */
  alert: 3, calm: 5,
  /** Resting spots keep this far from every path centreline; a moving animal never comes nearer than `edge`. */
  clear: 2.6, edge: 1.2,
  /** How far an animal may go from the middle of its troop. */
  leash: 13,
  /** A troop is drawn within `show` of the player, moves within `active`, and has outlines within `outline`. */
  show: 80, active: 45, outline: 40,
  /** Reach of the 觀察獼猴 point, which lies on the trail beside the troop. */
  reach: 6.5,
  speed: { stroll: .6, back: .8, flee: 3.4 },
} as const;

export type MacaqueRole = 'sit' | 'groom' | 'roam' | 'idle';
export interface MacaqueSpot { id: string; role: MacaqueRole; home: [number, number]; yaw: number; scale: number; partner?: number }
export interface MacaqueTroop {
  id: string; name: string;
  /** Middle of the resting spots. */
  centre: [number, number];
  /** The point of the trail beside the troop: where the player stands to watch. */
  watch: [number, number];
  /** Unit vector from the trail to the troop. */
  out: [number, number];
  spots: MacaqueSpot[];
  /** The pieces of path centreline around the troop. The plan makes sure no other path comes inside the leash, so
   * the distance to these is the distance to the nearest path for every place an animal can be. */
  paths: [number, number][][];
}

// ---- plane geometry ---------------------------------------------------------------------------------------
const toSegment = (x: number, z: number, a: P2, b: P2) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
/** Distance from (x, z) to the nearest of the given polylines. */
export const trailDistance = (x: number, z: number, trails: readonly TrailLine[]) => {
  let best = Infinity;
  for (const t of trails) for (let i = 1; i < t.points.length; i++) best = Math.min(best, toSegment(x, z, t.points[i - 1], t.points[i]));
  return best;
};
const lengthOf = (points: readonly P2[]) => points.reduce((s, p, i) => i ? s + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0, 0);
/** Point and unit tangent at arc length s. */
function along(points: readonly P2[], s: number): { p: [number, number]; t: [number, number] } {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= l || i === points.length - 1) { const k = l ? Math.max(0, Math.min(1, s / l)) : 0; return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], t: l ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [1, 0] }; }
    s -= l;
  }
  return { p: [points[0][0], points[0][1]], t: [1, 0] };
}
/** The parts of a polyline within r of (x, z), as separate runs. */
function piecesNear(points: readonly P2[], x: number, z: number, r: number) {
  const out: [number, number][][] = []; let run: [number, number][] | undefined;
  for (let i = 1; i < points.length; i++) {
    if (toSegment(x, z, points[i - 1], points[i]) > r) { run = undefined; continue; }
    if (!run) out.push(run = [[points[i - 1][0], points[i - 1][1]]]);
    run.push([points[i][0], points[i][1]]);
  }
  return out;
}
/** Distance from (x, z) to the troop's own pieces of path. */
export const troopPathDistance = (troop: Pick<MacaqueTroop, 'paths'>, x: number, z: number) => {
  let best = Infinity;
  for (const run of troop.paths) for (let i = 1; i < run.length; i++) best = Math.min(best, toSegment(x, z, run[i - 1], run[i]));
  return best;
};
/** Heading of the game's characters: 0 looks along -Z. */
const headingTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);
function mulberry(seed: number) { return () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ---- planning ---------------------------------------------------------------------------------------------
export interface MacaquePlanInput {
  trails: readonly TrailLine[];
  ground(x: number, z: number): number;
  /** Distance to the nearest path of the whole network (OutdoorRoutes.edgeDistance): other paths are kept clear too. */
  pathDistance?(x: number, z: number): number;
  /** Places of the campus (building anchors). The troop takes the side of the trail that faces the nearest one,
   * so it stays inside the campus boundary. Without it the lower side of the slope is used. */
  campus?: readonly P2[];
  /** Force a side per trail id: 1 is the left of the direction the polyline runs, -1 the right. */
  side?: Readonly<Record<string, 1 | -1>>;
  /** Things that stand beside the trail (signs, fence posts, NPC posts): a resting spot keeps `r` away. */
  avoid?: readonly { x: number; z: number; r: number }[];
}
/** Resting spots in the troop's frame: [along the trail, away from the trail] in metres from the troop's middle.
 * A sitter with a groomer beside it, a young one that strolls, and one more that sits apart. */
const LAYOUT: readonly { role: MacaqueRole; at: P2; scale: number; partner?: number }[] = [
  { role: 'sit', at: [-1.9, -.9], scale: 1 },
  { role: 'groom', at: [-1.35, -.55], scale: .92, partner: 0 },
  { role: 'roam', at: [.9, .9], scale: .64 },
  { role: 'idle', at: [2.3, -1.3], scale: 1.05 },
];
const OFFSET = 5.4;
/** One troop per trail, on the gentlest ground of the middle part of the trail. Deterministic: the same data gives
 * the same spots. A trail with no acceptable site gets no troop. */
export function planMacaqueTroops(input: MacaquePlanInput): MacaqueTroop[] {
  const out: MacaqueTroop[] = [], y = input.ground, avoid = input.avoid ?? [];
  const pathDistance = (x: number, z: number) => Math.min(trailDistance(x, z, input.trails), input.pathDistance?.(x, z) ?? Infinity);
  for (const trail of input.trails) {
    const total = lengthOf(trail.points); if (trail.points.length < 2 || total < 100) continue;
    let best: { score: number; troop: MacaqueTroop } | undefined;
    for (let s = total * .3; s <= total * .7; s += 4) {
      const { p, t } = along(trail.points, s), base = y(p[0], p[1]);
      // The watching stretch of the trail itself must be gentle, or the 觀察 point is out of reach in height.
      const walk = Math.max(...[-MACAQUE.reach, MACAQUE.reach].map(d => Math.abs(y(...along(trail.points, s + d).p) - base)));
      if (walk > 1.6) continue;
      for (const side of [1, -1] as const) {
        if (input.side?.[trail.id] && input.side[trail.id] !== side) continue;
        const n: [number, number] = [t[1] * side, -t[0] * side], centre: [number, number] = [p[0] + n[0] * OFFSET, p[1] + n[1] * OFFSET];
        if (!input.side?.[trail.id]) {
          // The campus side: nearer to the campus, or (without that hint) downhill.
          const other: [number, number] = [p[0] - n[0] * OFFSET, p[1] - n[1] * OFFSET];
          const rank = (q: P2) => input.campus?.length ? Math.min(...input.campus.map(c => Math.hypot(c[0] - q[0], c[1] - q[1]))) : y(p[0] + (q[0] - p[0]) * 4, p[1] + (q[1] - p[1]) * 4);
          if (rank(centre) > rank(other)) continue;
        }
        const spots: MacaqueSpot[] = LAYOUT.map((l, i) => ({ id: `${trail.id}-${i + 1}`, role: l.role, scale: l.scale, partner: l.partner, yaw: 0, home: [centre[0] + t[0] * l.at[0] + n[0] * l.at[1], centre[1] + t[1] * l.at[0] + n[1] * l.at[1]] }));
        const heights = spots.map(q => y(q.home[0], q.home[1]));
        if (spots.some(q => pathDistance(q.home[0], q.home[1]) < MACAQUE.clear || avoid.some(a => Math.hypot(a.x - q.home[0], a.z - q.home[1]) < a.r + .4))) continue;
        const spread = Math.max(...heights) - Math.min(...heights), step = Math.max(...heights.map(h => Math.abs(h - base)));
        if (spread > 1.4 || step > 2.2) continue;
        // No other path of the network inside the leash: the animals then only ever need to know their own trail.
        const paths = input.trails.flatMap(o => piecesNear(o.points, centre[0], centre[1], MACAQUE.leash + 8));
        let alone = true;
        for (let dx = -MACAQUE.leash; alone && dx <= MACAQUE.leash; dx += 2) for (let dz = -MACAQUE.leash; alone && dz <= MACAQUE.leash; dz += 2) {
          if (Math.hypot(dx, dz) > MACAQUE.leash + 1.5) continue;
          const x = centre[0] + dx, z = centre[1] + dz, own = troopPathDistance({ paths }, x, z);
          if (input.pathDistance && own < 12 && input.pathDistance(x, z) < own - .05) alone = false;
        }
        if (!alone) continue;
        // Gentle ground first; then the middle of the trail.
        const score = spread + step * .6 + walk * .5 + Math.abs(s / total - .5) * .8;
        if (best && best.score <= score) continue;
        spots.forEach((q, i) => {
          const mate = q.partner === undefined ? undefined : spots[q.partner];
          // The groomer looks at the one it grooms; the rest look across the trail, each a little differently.
          q.yaw = mate ? headingTo(mate.home[0] - q.home[0], mate.home[1] - q.home[1]) : headingTo(-n[0], -n[1]) + [.5, 0, -.9, -.35][i % 4];
        });
        best = { score, troop: { id: trail.id, name: trail.name, centre, watch: p, out: n, spots, paths } };
      }
    }
    if (best) out.push(best.troop);
  }
  return out;
}
export const macaqueGroupId = (troop: MacaqueTroop) => `macaques:${troop.id}`;
/** The 觀察獼猴 point of a troop: on the trail, so its height is the height the player walks at. */
export function macaqueAmenityPoints(troop: MacaqueTroop): AmenityPoint[] {
  return [{ id: 'watch', kind: 'nature', label: MACAQUE_LABEL, position: troop.watch, radius: MACAQUE.reach, entry: MACAQUE_ENTRY, items: MACAQUE_LINES, text: '{item}' }];
}

// ---- behaviour (no scene objects: checked with fixtures) ---------------------------------------------------
export type MacaqueMode = 'rest' | 'stroll' | 'flee' | 'wary' | 'back';
export interface MacaqueState {
  spot: MacaqueSpot; x: number; z: number; heading: number;
  mode: MacaqueMode; clip: 'Sit' | 'Idle' | 'Walk';
  /** Where it is walking to. */
  to?: [number, number];
  /** Seconds until the next change of mind. */
  wait: number;
  speed: number;
  /** Times in a row the way home was blocked by something solid. */
  stuck: number;
}
export interface MacaqueWorld {
  troop: MacaqueTroop;
  ground(x: number, z: number): number;
  /** Solid things an animal must not walk into (signs, the boundary fence). */
  blocked?(x: number, z: number): boolean;
  random(): number;
}
const restClip = (role: MacaqueRole) => role === 'sit' ? 'Sit' : 'Idle';
export function macaqueStart(spot: MacaqueSpot, random: () => number): MacaqueState {
  return { spot, x: spot.home[0], z: spot.home[1], heading: spot.yaw, mode: 'rest', clip: restClip(spot.role), to: undefined, wait: 4 + random() * 10, speed: 0, stuck: 0 };
}
/** May an animal stand at (x, z)? Off every path, inside the leash, on ground it can reach from (fx, fz). */
function free(w: MacaqueWorld, x: number, z: number, fx: number, fz: number, clear: number) {
  if (Math.hypot(x - w.troop.centre[0], z - w.troop.centre[1]) > MACAQUE.leash) return false;
  if (troopPathDistance(w.troop, x, z) < clear || w.blocked?.(x, z)) return false;
  return Math.abs(w.ground(x, z) - w.ground(fx, fz)) <= Math.max(.6, Math.hypot(x - fx, z - fz) * .9);
}
/** Where to go when the player (px, pz) is too close: away from the player, never across or onto a path. */
function retreat(w: MacaqueWorld, m: MacaqueState, px: number, pz: number): [number, number] | undefined {
  let dx = m.x - px, dz = m.z - pz; const d = Math.hypot(dx, dz);
  if (d > 1e-4) { dx /= d; dz /= d; } else { dx = w.troop.out[0]; dz = w.troop.out[1]; }
  let best: { score: number; p: [number, number] } | undefined;
  for (const reach of [4.5, 3, 1.8]) {
    for (const turn of [0, .6, -.6, 1.2, -1.2, 1.9, -1.9]) {
      const c = Math.cos(turn), s = Math.sin(turn), p: [number, number] = [m.x + (dx * c - dz * s) * reach, m.z + (dx * s + dz * c) * reach];
      // The whole step stays off the paths, not only its end.
      if (!free(w, p[0], p[1], m.x, m.z, MACAQUE.edge) || !free(w, (m.x + p[0]) / 2, (m.z + p[1]) / 2, m.x, m.z, MACAQUE.edge)) continue;
      const score = Math.hypot(p[0] - px, p[1] - pz) + troopPathDistance(w.troop, p[0], p[1]) * .15;
      if (!best || score > best.score) best = { score, p };
    }
    if (best) return best.p;
  }
  return undefined;
}
/** One step of one animal. `player` is undefined when the player is on another level (a bridge, far above). */
export function stepMacaque(m: MacaqueState, w: MacaqueWorld, dt: number, player: P2 | undefined, mates: readonly MacaqueState[] = []) {
  if (!(dt > 0)) return;
  const near = player ? Math.hypot(player[0] - m.x, player[1] - m.z) : Infinity;
  if (player && near < MACAQUE.alert && (m.mode !== 'flee' || !m.to)) {
    const to = retreat(w, m, player[0], player[1]);
    m.mode = 'flee'; m.to = to; m.speed = MACAQUE.speed.flee; m.wait = 0;
  }
  if (m.mode === 'flee' && !m.to) {
    // Nowhere to go (cornered by a path or the leash): it stays and watches. It has no body, so it is not in the way.
    if (near >= MACAQUE.calm) { m.mode = 'wary'; m.wait = 3 + w.random() * 2; }
    else if (player) m.heading = headingTo(player[0] - m.x, player[1] - m.z);
    m.clip = 'Idle'; return;
  }
  if (m.to) {
    const dx = m.to[0] - m.x, dz = m.to[1] - m.z, d = Math.hypot(dx, dz), step = Math.min(d, m.speed * dt);
    const nx = d > 1e-6 ? m.x + dx / d * step : m.x, nz = d > 1e-6 ? m.z + dz / d * step : m.z;
    // Never onto a path, whatever the target was planned from (on the way home the leash is not a reason to stop).
    // Something solid (a trunk, a sign) is walked around; after several tries the animal goes straight home past it,
    // rather than wait behind it for good. It has no body, so nothing is pushed.
    const offPath = troopPathDistance(w.troop, nx, nz) >= MACAQUE.edge, solid = !!w.blocked?.(nx, nz) && !(m.mode === 'back' && m.stuck > 6);
    const allowed = offPath && !solid;
    if (d > .05 && allowed) {
      m.x = nx; m.z = nz; m.clip = 'Walk';
      const want = headingTo(dx, dz); m.heading += Math.atan2(Math.sin(want - m.heading), Math.cos(want - m.heading)) * (1 - Math.exp(-10 * dt));
      return;
    }
    m.to = undefined;
    if (m.mode === 'flee') { if (near < MACAQUE.alert) return; m.mode = 'wary'; m.wait = 3 + w.random() * 2; m.clip = 'Idle'; return; }
    if (m.mode === 'back' && d > .05) {
      // Blocked on the way home: step round it, to the free place nearest to home.
      m.stuck++;
      let best: { score: number; p: [number, number] } | undefined;
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + m.stuck, p: [number, number] = [m.x + Math.cos(a) * 1.4, m.z + Math.sin(a) * 1.4];
        if (!free(w, p[0], p[1], m.x, m.z, MACAQUE.edge) || w.blocked?.((m.x + p[0]) / 2, (m.z + p[1]) / 2)) continue;
        const score = Math.hypot(p[0] - m.spot.home[0], p[1] - m.spot.home[1]) + (k % 2) * .01;
        if (!best || score < best.score) best = { score, p };
      }
      if (best) { m.to = best.p; return; }
      m.mode = 'wary'; m.wait = 1; m.clip = 'Idle'; return;
    }
    if (m.mode === 'back' && Math.hypot(m.x - m.spot.home[0], m.z - m.spot.home[1]) > .05) { m.to = [m.spot.home[0], m.spot.home[1]]; return; } // a detour point: now home
    m.stuck = 0;
    m.mode = 'rest'; m.clip = restClip(m.spot.role); m.wait = 6 + w.random() * 12;
    if (m.spot.role !== 'roam' || Math.hypot(m.x - m.spot.home[0], m.z - m.spot.home[1]) < .1) m.heading = m.spot.yaw;
    return;
  }
  m.wait -= dt;
  if (m.mode === 'wary') {
    // Watches the player from a distance, then walks back to its spot.
    if (player && near < 12) { const want = headingTo(player[0] - m.x, player[1] - m.z); m.heading += Math.atan2(Math.sin(want - m.heading), Math.cos(want - m.heading)) * (1 - Math.exp(-4 * dt)); }
    m.clip = 'Idle';
    if (m.wait > 0 || near < MACAQUE.calm) return;
    // Home is next to where the player now stands: stay away a little longer.
    if (player && Math.hypot(player[0] - m.spot.home[0], player[1] - m.spot.home[1]) < MACAQUE.calm) { m.wait = 2; return; }
    m.mode = 'back'; m.to = [m.spot.home[0], m.spot.home[1]]; m.speed = MACAQUE.speed.back; return;
  }
  if (m.wait > 0) return;
  if (m.spot.role === 'roam') {
    // The young one strolls around its spot.
    for (let k = 0; k < 6; k++) {
      const a = w.random() * Math.PI * 2, r = .8 + w.random() * 2, p: [number, number] = [m.spot.home[0] + Math.cos(a) * r, m.spot.home[1] + Math.sin(a) * r];
      if (!free(w, p[0], p[1], m.x, m.z, MACAQUE.clear) || mates.some(o => o !== m && Math.hypot(o.x - p[0], o.z - p[1]) < .7)) continue;
      m.mode = 'stroll'; m.to = p; m.speed = MACAQUE.speed.stroll; return;
    }
    m.wait = 3; return;
  }
  // The others change how they sit now and then; the groomer keeps at it.
  if (m.spot.role !== 'groom') m.clip = m.clip === 'Sit' ? 'Idle' : 'Sit';
  m.wait = 12 + w.random() * 20;
}

// ---- display ----------------------------------------------------------------------------------------------
export interface MacaqueModel { scene: T.Object3D; animations: readonly T.AnimationClip[] }
export interface MacaquePorts {
  /** The scene. */
  root: T.Object3D;
  ground(x: number, z: number): number;
  blocked?(x: number, z: number): boolean;
  /** The toonified monkey model (models/characters/monkey.glb). Asked for once, when a troop first comes near. */
  load(): Promise<MacaqueModel>;
  register(group: string, points: readonly AmenityPoint[]): void;
  unregister(group: string): void;
  random?(): number;
}
interface Body { state: MacaqueState; root: T.Group; hulls: T.Object3D[]; mixer?: T.AnimationMixer; actions: Map<string, T.AnimationAction>; current?: T.AnimationAction }
interface LiveTroop { troop: MacaqueTroop; world: MacaqueWorld; group: T.Group; bodies: Body[]; shown: boolean; outlined: boolean; awake: boolean }

/** Triangles and visible meshes under a root (one mesh is one draw call here: nothing casts a shadow). */
export function macaqueStats(root: T.Object3D) {
  let meshes = 0, triangles = 0;
  const visible = (o: T.Object3D) => { for (let p: T.Object3D | null = o; p; p = p.parent) if (!p.visible) return false; return true; };
  root.traverse(o => {
    if (!(o instanceof T.Mesh) || !visible(o)) return;
    const g = o.geometry as T.BufferGeometry; meshes++; triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  return { meshes, triangles };
}

function releaseModel(model: MacaqueModel) {
  const seen = new Set<unknown>();
  model.scene.traverse(o => {
    if (o instanceof T.SkinnedMesh) o.skeleton.dispose();
    if (!(o instanceof T.Mesh)) return;
    if (!seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    for (const m of [o.material].flat() as T.Material[]) {
      if (seen.has(m)) continue; seen.add(m);
      const map = (m as T.MeshToonMaterial).map; if (map && !seen.has(map)) { seen.add(map); map.dispose(); } // the toon ramp is shared: left alone
      m.dispose();
    }
  });
}

export class MacaqueTroops {
  readonly group = new T.Group();
  private live: LiveTroop[] = [];
  private present = false;
  private model?: MacaqueModel;
  private loading?: Promise<void>;
  private material?: T.Material;
  private disposed = false;
  private random: () => number;
  constructor(readonly troops: readonly MacaqueTroop[], private ports: MacaquePorts) {
    this.group.name = 'Backhill macaques'; this.group.userData.visualOnly = true;
    this.random = ports.random ?? mulberry(0x19c0ffee);
    for (const troop of troops) {
      const group = new T.Group(); group.name = `Macaque troop ${troop.id}`; group.visible = false; this.group.add(group);
      const world: MacaqueWorld = { troop, ground: ports.ground, blocked: ports.blocked, random: this.random };
      this.live.push({ troop, world, group, bodies: [], shown: false, outlined: false, awake: false });
    }
    ports.root.add(this.group);
  }
  /** True while the troops are out (day and sunset). */
  get active() { return this.present; }
  get ready() { return !!this.model; }
  /** Call with the time of day whenever it may have changed (every frame is fine). Returns true on a change. */
  sync(preset: string) {
    const present = preset !== 'night' && this.troops.length > 0 && !this.disposed;
    if (present === this.present) return false;
    this.present = present;
    this.offer();
    for (const t of this.live) {
      if (!present) this.show(t, false);
      // Back from the forest, or gone into it: either way everyone starts from their own spot next time.
      for (const b of t.bodies) { Object.assign(b.state, macaqueStart(b.state.spot, this.random)); this.pose(b, 0); }
    }
    return true;
  }
  /** 觀察獼猴 is offered only while the troops are out and the model is there to be drawn. */
  private offered = false;
  private offer() {
    const want = this.present && !!this.model && !this.disposed;
    if (want === this.offered) return;
    this.offered = want;
    for (const t of this.live) if (want) this.ports.register(macaqueGroupId(t.troop), macaqueAmenityPoints(t.troop)); else this.ports.unregister(macaqueGroupId(t.troop));
  }
  private show(t: LiveTroop, shown: boolean) { t.shown = shown; t.group.visible = shown; }
  private build(t: LiveTroop) {
    const model = this.model; if (!model || t.bodies.length) return;
    for (const spot of t.troop.spots) {
      const copy = cloneSkinned(model.scene);
      // One material for all eight: the model's own toon material with the character coverage patch, so it uses the
      // program that the character warm-up has already compiled for the campus macaques.
      copy.traverse(o => {
        if (!(o instanceof T.Mesh)) return;
        if (!this.material) {
          const source = (Array.isArray(o.material) ? o.material[0] : o.material) as T.Material;
          const material = source.clone(); material.onBeforeCompile = source.onBeforeCompile; material.customProgramCacheKey = source.customProgramCacheKey;
          configureCharacterCoverage(material); material.name = 'Backhill macaque'; this.material = material;
        }
        o.material = this.material; o.castShadow = false; o.receiveShadow = false;
      });
      addOutlines(copy, 'character');
      const hulls: T.Object3D[] = []; copy.traverse(o => { if (o.userData.outlineHull) hulls.push(o); });
      copy.rotation.y = Math.PI; // glTF characters face +Z; headings assume -Z (as Npc does)
      const root = new T.Group(); root.name = `Macaque ${spot.id}`; root.scale.setScalar(spot.scale); root.add(copy);
      const body: Body = { state: macaqueStart(spot, this.random), root, hulls, actions: new Map() };
      if (model.animations.length) {
        body.mixer = new T.AnimationMixer(copy);
        for (const clip of model.animations) body.actions.set(clip.name, body.mixer.clipAction(clip));
        this.play(body, body.state.clip); body.mixer.update(this.random() * 2); // never the bind pose, and not all in step
      }
      this.pose(body, 0); t.group.add(root); t.bodies.push(body);
    }
    for (const b of t.bodies) for (const h of b.hulls) h.visible = t.outlined;
  }
  private play(b: Body, name: string) {
    const a = b.actions.get(name) ?? b.actions.get('Idle'); if (!a || a === b.current) return;
    a.reset().play(); if (b.current) b.current.crossFadeTo(a, .3, false); b.current = a;
  }
  private pose(b: Body, dt: number) {
    const s = b.state; b.root.position.set(s.x, this.ports.ground(s.x, s.z), s.z); b.root.rotation.y = s.heading;
    this.play(b, s.clip);
    if (b.current && s.clip === 'Walk') b.current.timeScale = s.mode === 'flee' ? 1.7 : .8;
    if (dt > 0) b.mixer?.update(dt);
  }
  /** Once per frame. Troops far from the player are neither drawn nor moved. */
  update(dt: number, player: T.Vector3) {
    if (this.disposed) return;
    for (const t of this.live) {
      const d = Math.hypot(player.x - t.troop.centre[0], player.z - t.troop.centre[1]), shown = this.present && d < MACAQUE.show;
      if (shown && !this.model) {
        this.loading ??= this.ports.load().then(model => { if (this.disposed) { releaseModel(model); return; } this.model = model; this.offer(); }).catch(error => { console.warn('macaques', error); });
        continue;
      }
      if (shown) this.build(t);
      if (shown !== t.shown) this.show(t, shown);
      if (!shown) {
        // Out of sight: everyone is back at their spot when the player returns.
        if (t.awake) { t.awake = false; for (const b of t.bodies) { Object.assign(b.state, macaqueStart(b.state.spot, this.random)); this.pose(b, 0); } }
        continue;
      }
      const outlined = d < MACAQUE.outline;
      if (outlined !== t.outlined) { t.outlined = outlined; for (const b of t.bodies) for (const h of b.hulls) h.visible = outlined; }
      if (d >= MACAQUE.active) continue; // drawn, but still: no mixer and no steps
      t.awake = true;
      const states = t.bodies.map(b => b.state);
      for (const b of t.bodies) {
        const level = Math.abs(player.y - b.root.position.y) < 3;
        stepMacaque(b.state, t.world, dt, level ? [player.x, player.z] : undefined, states);
        this.pose(b, dt);
      }
    }
  }
  /** Positions for QA and tests. */
  members() { return this.live.flatMap(t => t.bodies.map(b => ({ troop: t.troop.id, id: b.state.spot.id, x: b.state.x, z: b.state.z, y: b.root.position.y, mode: b.state.mode, clip: b.state.clip, walking: !!b.state.to, home: b.state.spot.home }))); }
  stats() { return { active: this.present, ready: this.ready, troops: this.troops.length, animals: this.troops.reduce((n, t) => n + t.spots.length, 0), shown: this.live.filter(t => t.shown).map(t => t.troop.id), ...macaqueStats(this.group) }; }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.present = false; this.offer();
    for (const t of this.live) for (const b of t.bodies) { b.mixer?.stopAllAction(); if (b.mixer) b.mixer.uncacheRoot(b.mixer.getRoot()); b.root.traverse(o => { if (o instanceof T.SkinnedMesh) o.skeleton.dispose(); }); }
    // The model was loaded for the troops alone: its geometry, materials and textures go with them.
    this.material?.dispose(); this.material = undefined;
    if (this.model) releaseModel(this.model); this.model = undefined;
    this.group.removeFromParent(); this.group.clear(); this.live = [];
  }
}
/** Polylines of the two trails from the outdoor network. `path` is OutdoorRoutes.path before the edges are validated. */
export function backhillTrailLines(path: (from: T.Vector3, to: T.Vector3) => T.Vector3[], ground: (x: number, z: number) => number): TrailLine[] {
  const out: TrailLine[] = [];
  for (const t of BACKHILL_TRAILS) {
    const at = (p: P2) => new T.Vector3(p[0], ground(p[0], p[1]), p[1]);
    const points = path(at(t.from), at(t.to)).map(p => [p.x, p.z] as const).filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-3);
    // The shortest way between the two ends is the trail itself (574 m and 829 m); anything much longer is a detour.
    const direct = Math.hypot(t.to[0] - t.from[0], t.to[1] - t.from[1]);
    if (points.length >= 2 && lengthOf(points) < direct * 1.6) out.push({ id: t.id, name: t.name, points });
  }
  return out;
}
