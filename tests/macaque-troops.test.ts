/** v19 後山步道的獼猴群：位置、退讓、觀察互動與生活圖鑑、預算、不影響既有獼猴 NPC。 */
import fs from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { buildRuntimeWorld } from './world-fixture';
import { RapierController, initPhysics } from '../src/walk/controller';
import { OutdoorRoutes } from '../src/walk/route';
import { Amenities, LifeLog, LIFE_KEY, type AmenityPorts } from '../src/walk/amenities';
import { LIFE_ENTRIES } from '../src/walk/amenity-points';
import { lifePanelHtml } from '../src/walk/amenity-ui';
import { NPC_CAP } from '../src/world/npc';
import { BackhillTrail } from '../src/world/backhill-trail';
import { READING_GROUP, READING_REACH, readingEntries, readingPoints } from '../src/walk/backhill-life';
import type { Obstacle } from '../src/walk/obstacles';
import type { AmenityScreenView } from '../src/walk/amenities';
import {
  BACKHILL_TRAILS, MACAQUE, MACAQUE_ENTRY, MACAQUE_LABEL, MACAQUE_LINES, MacaqueTroops, backhillTrailLines, macaqueAmenityPoints, macaqueGroupId, macaqueStart,
  planMacaqueTroops, stepMacaque, trailDistance, troopPathDistance, type MacaqueModel, type MacaqueState, type MacaqueTroop, type MacaqueWorld, type TrailLine,
} from '../src/world/macaque-troops';

const read = <V>(path: string) => JSON.parse(fs.readFileSync(path, 'utf8')) as V;
type Graph = ConstructorParameters<typeof OutdoorRoutes>[0];
const graph = read<Graph>('public/data/walkthrough/outdoor-graph.json');
const npcData = read<{ npcs: { id: string; model: string; schedule: Record<string, { at: string | [number, number]; offset?: [number, number] } | null> }[] }>('public/data/npcs.json');
const zones = read<{ zones: Record<string, { p: [number, number] }>; npcs: Record<string, { model: string; at: string; offset?: [number, number] }>; ambient?: { monkeys: number } }>('public/data/story-zones.json');
/** Triangles of the shipped model, from the GLB's JSON chunk. */
function glbTriangles(path: string) {
  const file = fs.readFileSync(path), json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString('utf8')) as { meshes: { primitives: { indices: number }[] }[]; accessors: { count: number }[]; animations: { name: string }[] };
  return { triangles: json.meshes.reduce((n, m) => n + m.primitives.reduce((k, p) => k + json.accessors[p.indices].count / 3, 0), 0), meshes: json.meshes.reduce((n, m) => n + m.primitives.length, 0), clips: json.animations.map(a => a.name) };
}
const GLB = glbTriangles('public/models/characters/monkey.glb');
/** A stand-in for the loaded model with the real triangle count (one mesh, as the GLB has). */
function stubModel(): MacaqueModel {
  const geometry = new T.BufferGeometry(), positions = new Float32Array(GLB.triangles * 9).map((_, i) => Math.sin(i) * .3);
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3)); geometry.setIndex([...Array(GLB.triangles * 3).keys()]);
  const scene = new T.Group(); scene.add(new T.Mesh(geometry, new T.MeshToonMaterial()));
  return { scene, animations: [] };
}
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
}

let terrain: ReturnType<typeof buildRuntimeWorld>['terrain'], physics: RapierController, routes: OutdoorRoutes, trails: TrailLine[], troops: MacaqueTroop[], campus: [number, number][], backhill: BackhillTrail, solid: { x: number; z: number; r: number }[];
const y = (x: number, z: number) => terrain.heightAt(x, z);
const pathDistance = (x: number, z: number) => routes.edgeDistance(x, z);
const plan = (extra: Partial<Parameters<typeof planMacaqueTroops>[0]> = {}) => planMacaqueTroops({ trails, ground: y, pathDistance, campus, avoid: solid, ...extra });
/** As the runtime: trunks, signs and the fence are solid for the animals. */
const blocked = (x: number, z: number) => solid.some(o => Math.hypot(o.x - x, o.z - z) < o.r);
const worldOf = (troop: MacaqueTroop, seed = 7): MacaqueWorld => { let s = seed; return { troop, ground: y, blocked, random: () => (s = (s * 16807) % 2147483647) / 2147483647 }; };

beforeAll(async () => {
  const w = buildRuntimeWorld(); await initPhysics();
  terrain = w.terrain; physics = new RapierController(w.world.collision);
  routes = new OutdoorRoutes(graph);
  trails = backhillTrailLines((a, b) => routes.path(a, b), y);
  // What the runtime passes: the named places of the campus network that are west of the tunnel.
  campus = routes.anchorIds.filter(id => /^(campus-|[A-Z]{2,}$)/.test(id)).map(id => { const p = routes.anchor(id)!; return [p.x, p.z]; });
  // As the runtime does: the trail's own signs, fence and trunks, and the campus trees, are kept clear.
  // Only canvas paint calls are stubbed (as tests/backhill-trail.test.ts does); meshes and colliders are real.
  const paint = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, ellipse() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {}, fillRect() {}, fillText() {}, measureText: (t: string) => ({ width: 26 * [...t].length }) };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => paint }) });
  try { backhill = new BackhillTrail(w.structure.context, terrain); } finally { vi.unstubAllGlobals(); }
  const near = (x: number, z: number, r: number) => trails.some(l => l.points.some(q => Math.hypot(q[0] - x, q[1] - z) < r));
  solid = [...((w.world.display.userData.obstacles ?? []) as Obstacle[]), ...backhill.obstacles].filter(o => near(o.center[0], o.center[2], 30)).map(o => ({ x: o.center[0], z: o.center[2], r: Math.max(o.half[0], o.half[2]) + .3 }));
  troops = plan();
}, 180_000);

/** The runtime's wiring with plain ports and the real Amenities. */
function harness(list = troops, storage = memory()) {
  const root = new T.Group(), said: string[] = [], gestures: string[] = []; let riding = false, loads = 0;
  const ports: AmenityPorts = { say: text => said.push(text), seats: () => undefined, ground: y, pose: () => undefined, poseTarget: () => undefined, riding: () => riding, gesture: id => gestures.push(id) };
  const amenities = new Amenities(ports, new LifeLog(storage, () => 4321));
  amenities.declare(Object.values(LIFE_ENTRIES)); amenities.declare([MACAQUE_ENTRY]);
  const macaques = new MacaqueTroops(list, { root, ground: y, blocked, load: async () => { loads++; return stubModel(); }, register: (g, p) => { amenities.register(g, p); }, unregister: g => { amenities.unregister(g); } });
  const rows = (x: number, z: number) => amenities.candidates(new T.Vector3(x, y(x, z), z));
  const at = (x: number, z: number) => new T.Vector3(x, y(x, z), z);
  /** The model arrives a tick after the troop first comes near. */
  const settle = async (p: T.Vector3) => { macaques.update(.016, p); await Promise.resolve(); await Promise.resolve(); macaques.update(.016, p); };
  return { root, said, gestures, amenities, macaques, rows, at, settle, storage, ride: (on: boolean) => { riding = on; }, loads: () => loads };
}

describe('the trails', () => {
  it('are the two OSM ways of the outdoor network, end to end', () => {
    expect(trails.map(t => t.id)).toEqual(['lovers-lane', 'great-wall']); expect(trails.map(t => t.name)).toEqual(['情人道', '萬里長城']);
    const length = (t: TrailLine) => t.points.reduce((s, p, i) => i ? s + Math.hypot(p[0] - t.points[i - 1][0], p[1] - t.points[i - 1][1]) : 0, 0);
    expect(length(trails[0])).toBeGreaterThan(560); expect(length(trails[0])).toBeLessThan(600);
    expect(length(trails[1])).toBeGreaterThan(810); expect(length(trails[1])).toBeLessThan(850);
    trails.forEach((t, i) => { for (const [end, p] of [[BACKHILL_TRAILS[i].from, t.points[0]], [BACKHILL_TRAILS[i].to, t.points.at(-1)!]] as const) expect(Math.hypot(end[0] - p[0], end[1] - p[1])).toBeLessThan(1); });
  });
});

describe('the plan', () => {
  it('is two troops of four: eight animals, each with its own spot', () => {
    expect(troops.map(t => t.id)).toEqual(['lovers-lane', 'great-wall']);
    expect(troops.map(t => t.spots.length)).toEqual([MACAQUE.size, MACAQUE.size]); expect(troops.flatMap(t => t.spots)).toHaveLength(8);
    expect(new Set(troops.flatMap(t => t.spots.map(s => s.id))).size).toBe(8);
    for (const t of troops) expect(t.spots.map(s => s.role).sort()).toEqual(['groom', 'idle', 'roam', 'sit']);
    expect(plan().map(t => t.spots.map(s => [s.home, s.yaw]))).toEqual(troops.map(t => t.spots.map(s => [s.home, s.yaw]))); // deterministic
    // The planned spots, kept with the report: MACAQUE_DUMP=1 writes artifacts/v19/fable/troops.json.
    if (process.env.MACAQUE_DUMP) fs.mkdirSync('artifacts/v19/fable', { recursive: true });
    if (process.env.MACAQUE_DUMP) fs.writeFileSync('artifacts/v19/fable/troops.json', JSON.stringify(troops.map(t => ({ id: t.id, name: t.name, watch: t.watch.map(v => +v.toFixed(2)), centre: t.centre.map(v => +v.toFixed(2)), out: t.out.map(v => +v.toFixed(3)), groundY: +y(...t.centre).toFixed(2), trailY: +y(...t.watch).toFixed(2), spots: t.spots.map(q => ({ id: q.id, role: q.role, scale: q.scale, home: q.home.map(v => +v.toFixed(2)), y: +y(...q.home).toFixed(2), toPath: +pathDistance(...q.home).toFixed(2) })) })), null, 1) + '\n');
  });

  it('puts every animal beside its trail, never on a path, on ground one can stand on', () => {
    troops.forEach((t, i) => {
      // The watching point is on the trail itself, in its middle part.
      expect(trailDistance(t.watch[0], t.watch[1], [trails[i]])).toBeLessThan(.01); expect(pathDistance(t.watch[0], t.watch[1])).toBeLessThan(.01);
      for (const s of t.spots) {
        const own = trailDistance(s.home[0], s.home[1], [trails[i]]);
        expect(own, `${s.id} beside the trail`).toBeLessThan(9); expect(own, `${s.id} off the trail`).toBeGreaterThanOrEqual(MACAQUE.clear);
        expect(pathDistance(s.home[0], s.home[1]), `${s.id} off every path`).toBeGreaterThanOrEqual(MACAQUE.clear);
        expect(Math.hypot(s.home[0] - t.watch[0], s.home[1] - t.watch[1]), `${s.id} seen from the trail`).toBeLessThan(MACAQUE.reach + 3);
        expect(Math.abs(y(...s.home) - y(...t.watch)), `${s.id} near the trail's height`).toBeLessThan(2.3);
        expect(physics.canStand(new T.Vector3(s.home[0], y(...s.home) + .03, s.home[1])), `${s.id} free ground`).toBe(true);
      }
      // A groomer is within arm's reach of the one it grooms and looks at it.
      const groomer = t.spots.find(s => s.role === 'groom')!, mate = t.spots[groomer.partner!];
      const d = Math.hypot(mate.home[0] - groomer.home[0], mate.home[1] - groomer.home[1]); expect(d).toBeGreaterThan(.4); expect(d).toBeLessThan(.9);
      expect(Math.cos(groomer.yaw - Math.atan2(-(mate.home[0] - groomer.home[0]), -(mate.home[1] - groomer.home[1])))).toBeGreaterThan(.99);
      // The watching stretch is gentle: the 觀察 point is in reach in height from everywhere inside its radius.
      for (const p of trails[i].points) if (Math.hypot(p[0] - t.watch[0], p[1] - t.watch[1]) < MACAQUE.reach) expect(Math.abs(y(p[0], p[1]) - y(...t.watch))).toBeLessThan(2.5);
    });
  });

  it('keeps the troops on the campus side, far from each other and from the campus macaques', () => {
    const nearest = (p: readonly [number, number]) => Math.min(...campus.map(c => Math.hypot(c[0] - p[0], c[1] - p[1])));
    expect(campus.length).toBeGreaterThan(20);
    for (const t of troops) expect(nearest(t.centre), t.id).toBeLessThan(nearest([2 * t.watch[0] - t.centre[0], 2 * t.watch[1] - t.centre[1]]));
    // Only one troop can be within drawing range of the player at a time.
    expect(Math.hypot(troops[0].centre[0] - troops[1].centre[0], troops[0].centre[1] - troops[1].centre[1])).toBeGreaterThan(2 * MACAQUE.show + 20);
    // Every place a macaque NPC is scheduled at (m1, m2-mother, m3-thief, the volunteer, the three ambient ones by the library).
    const anchor = (at: string | [number, number], offset: [number, number] = [0, 0]): [number, number] | undefined => {
      const p = typeof at === 'string' ? zones.zones[at]?.p ?? routes.anchor(at)?.toArray().filter((_, i) => i !== 1) as [number, number] | undefined : at;
      return p && [p[0] + offset[0], p[1] + offset[1]];
    };
    const posts = [...npcData.npcs.filter(n => n.model === 'monkey' || n.id.includes('monkey')).flatMap(n => Object.values(n.schedule).filter(s => !!s).map(s => anchor(s!.at, s!.offset))), anchor('library', [12, -10])].filter(p => !!p) as [number, number][];
    expect(posts.length).toBeGreaterThanOrEqual(8);
    for (const t of troops) for (const p of posts) expect(Math.hypot(p[0] - t.centre[0], p[1] - t.centre[1]), t.id).toBeGreaterThan(100);
  });

  it('follows the side it is told and keeps clear of what stands beside the trail', () => {
    const left = plan({ side: { 'lovers-lane': 1 } })[0], right = plan({ side: { 'lovers-lane': -1 } })[0];
    expect(left?.id).toBe('lovers-lane'); expect(right?.id).toBe('lovers-lane');
    const dir = (t: MacaqueTroop) => { const i = trails[0].points.findIndex((p, k) => k > 0 && Math.hypot(p[0] - t.watch[0], p[1] - t.watch[1]) < 12), a = trails[0].points[i - 1], b = trails[0].points[i]; return (b[0] - a[0]) * (t.centre[1] - t.watch[1]) - (b[1] - a[1]) * (t.centre[0] - t.watch[0]); };
    expect(Math.sign(dir(left))).toBe(-Math.sign(dir(right)));
    // Told to take the fence side of 萬里長城, the troop still never rests on the fence.
    for (const side of [1, -1] as const) for (const t of plan({ side: { 'great-wall': side } }).filter(q => q.id === 'great-wall')) for (const q of t.spots) for (const o of solid) expect(Math.hypot(o.x - q.home[0], o.z - q.home[1])).toBeGreaterThan(o.r + .39);
    // A sign post on the first resting spot moves the troop.
    const post = troops[0].spots[0].home, moved = plan({ avoid: [...solid, { x: post[0], z: post[1], r: 1 }] })[0];
    for (const s of moved.spots) expect(Math.hypot(s.home[0] - post[0], s.home[1] - post[1])).toBeGreaterThan(1.4);
    // A trail with no acceptable ground gets no troop, and the plan does not throw.
    expect(planMacaqueTroops({ trails, ground: (x, z) => Math.sin(x * 3) * 40 + Math.cos(z * 3) * 40 })).toEqual([]);
    expect(planMacaqueTroops({ trails: [], ground: y })).toEqual([]);
  }, 120_000);
});

describe('beside the v19 trail content', () => {
  it('no animal rests on a sign, a tree trunk or the boundary fence, and none is outside the fence', () => {
    expect(backhill.obstacles.length).toBeGreaterThan(100); expect(solid.length).toBeGreaterThan(100);
    for (const t of troops) for (const s of t.spots) {
      for (const o of solid) expect(Math.hypot(o.x - s.home[0], o.z - s.home[1]), `${s.id} clear of a solid thing`).toBeGreaterThan(o.r + .39);
      for (const sign of backhill.signs) { expect(Math.hypot(sign.position[0] - s.home[0], sign.position[2] - s.home[1]), `${s.id} vs ${sign.id} reader`).toBeGreaterThan(2); expect(Math.hypot(sign.face[0] - s.home[0], sign.face[2] - s.home[1]), `${s.id} vs ${sign.id} board`).toBeGreaterThan(1.5); }
    }
    // The fence runs along the far side of 萬里長城: the troop is on the other side of the trail from it.
    const wall = troops[1], fence = backhill.layout.barriers.filter(b => b.kind === 'wall').map(b => [(b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2]).sort((p, q) => Math.hypot(p[0] - wall.watch[0], p[1] - wall.watch[1]) - Math.hypot(q[0] - wall.watch[0], q[1] - wall.watch[1]))[0];
    expect(Math.hypot(fence[0] - wall.watch[0], fence[1] - wall.watch[1])).toBeLessThan(8);
    expect((fence[0] - wall.watch[0]) * wall.out[0] + (fence[1] - wall.watch[1]) * wall.out[1]).toBeLessThan(-2);
    // The watching point is not where a sign is read from, so the two rows do not crowd each other.
    for (const t of troops) for (const sign of backhill.signs) expect(Math.hypot(sign.position[0] - t.watch[0], sign.position[2] - t.watch[1])).toBeGreaterThan(READING_REACH);
  });
});

describe('閱讀解說牌', () => {
  it('offers 閱讀 at each of the eight signs, shows the whole text with every source as a link, and records each once', () => {
    const storage = memory(), said: string[] = [], gestures: string[] = []; let view: AmenityScreenView | undefined;
    const amenities = new Amenities({ say: t => said.push(t), seats: () => undefined, ground: y, pose: () => undefined, poseTarget: () => undefined, gesture: id => gestures.push(id), screen: v => { view = v; } }, new LifeLog(storage, () => 777));
    amenities.declare(Object.values(LIFE_ENTRIES)); amenities.declare(readingEntries(backhill.signs));
    expect(backhill.signs.map(s => s.id)).toEqual(['east-entry', 'west-entry', 'macaque', 'limestone', 'forest', 'boundary', 'no-feeding', 'gate'].sort((a, b) => backhill.signs.findIndex(s => s.id === a) - backhill.signs.findIndex(s => s.id === b)));
    expect(backhill.signs).toHaveLength(8);
    expect(amenities.register(READING_GROUP, readingPoints(backhill.signs))).toBe(8);
    const nature = () => amenities.catalog().find(g => g.kind === 'nature')!;
    expect(nature().entries.map(e => e.at)).toEqual(Array(8).fill(undefined));
    expect(nature().entries.map(e => e.id)).toEqual(backhill.signs.map(s => `nature:sign:${s.id}`));
    for (const sign of backhill.signs) {
      // Standing on the trail in front of the board: the foot height is the terrain's.
      const [x, , z] = sign.position, foot = new T.Vector3(x, y(x, z), z);
      expect(Math.abs(sign.position[1] - y(x, z))).toBeLessThan(.01);
      const rows = amenities.candidates(foot).filter(r => r.id === `amenity:${READING_GROUP}/${sign.id}`);
      expect(rows, sign.id).toHaveLength(1); expect(rows[0].label.startsWith('閱讀・')).toBe(true); expect(rows[0].label.length).toBeLessThanOrEqual(12);
      rows[0].run();
      expect(view, sign.id).toMatchObject({ title: sign.title, lines: [sign.body], sourced: true, seated: false, count: 1 });
      // Every source of the sign, in order, none dropped.
      expect(view!.links).toEqual(sign.sources.map(s => ({ label: s.title, url: s.url }))); expect(view!.links!.length).toBeGreaterThan(0);
      for (const l of view!.links!) expect(l.url).toMatch(/^https:\/\//);
      expect(said.at(-1)).toMatch(/^讀了「.+」。　生活圖鑑＋１：讀解說牌・/);
      rows[0].run(); expect(said.at(-1)).not.toContain('生活圖鑑');
      // Walking on closes it.
      amenities.candidates(new T.Vector3(x + 40, y(x + 40, z), z)); expect(view, `${sign.id} closes`).toBeUndefined();
    }
    expect(gestures).toEqual([]);
    expect(backhill.signs.reduce((n, s) => n + s.sources.length, 0)).toBeGreaterThan(8); // some signs have several
    expect(Object.keys(JSON.parse(storage.data.get(LIFE_KEY)!).done).sort()).toEqual(backhill.signs.map(s => `nature:sign:${s.id}`).sort());
    expect(nature().entries.every(e => e.at === 777)).toBe(true);
    expect(lifePanelHtml(amenities)).toContain('<h3>步道與自然 <b>8／8</b></h3>');
    expect(amenities.points(READING_GROUP).find(p => p.id === 'gate')!.label).toBe('閱讀・校界告示');
  });

  it('is wired into the runtime', () => {
    const runtime = fs.readFileSync('src/walk/runtime.ts', 'utf8');
    for (const part of ['new BackhillTrail(structure.context,terrain)', 'world.display.add(backhill.group)', 'physics.addObstacles(backhill.obstacles);obstacleField.add(backhill.obstacles)', 'amenities.register(READING_GROUP,readingPoints(backhill.signs))', 'macaques.sync(sky.preset);macaques.update(dt,physics.position)', 'macaques?.dispose()', 'amenities?.declare([MACAQUE_ENTRY])']) expect(runtime, part).toContain(part);
    // The fence is in the collision world before the outdoor paths are validated, and the troops are planned before it too.
    expect(runtime.indexOf('physics.addObstacles(backhill.obstacles)')).toBeLessThan(runtime.indexOf('macaques=new MacaqueTroops'));
    expect(runtime.indexOf('macaques=new MacaqueTroops')).toBeLessThan(runtime.indexOf('      validateRoutes();\n      const hamasenWest'));
  });
});

describe('behaviour', () => {
  const start = (t: MacaqueTroop) => { const w = worldOf(t); return { w, all: t.spots.map(s => macaqueStart(s, w.random)) }; };
  let tick = 0;
  const check = (w: MacaqueWorld, all: MacaqueState[], note: string) => {
    for (const m of all) {
      if (!(Number.isFinite(m.x) && Number.isFinite(m.z) && Number.isFinite(m.heading))) throw new Error(`${note} ${m.spot.id} not finite`);
      const own = troopPathDistance(w.troop, m.x, m.z);
      if (own < MACAQUE.edge - 1e-6) throw new Error(`${note} ${m.spot.id} on the path: ${own}`);
      if (Math.hypot(m.x - w.troop.centre[0], m.z - w.troop.centre[1]) > MACAQUE.leash + 1e-6) throw new Error(`${note} ${m.spot.id} past the leash`);
      // The whole network now and then (it is slow): the troop's own pieces of trail are the nearest path everywhere it goes.
      if (tick++ % 97 === 0) { const every = pathDistance(m.x, m.z); expect(every, `${note} ${m.spot.id} off every path`).toBeGreaterThanOrEqual(MACAQUE.edge - 1e-6); expect(Math.abs(every - own), `${note} ${m.spot.id} only its own trail is near`).toBeLessThan(.06); }
    }
  };
  const run = (w: MacaqueWorld, all: MacaqueState[], seconds: number, player: (t: number) => [number, number] | undefined, note: string, each?: (t: number, p: [number, number] | undefined) => void) => {
    for (let t = 0; t < seconds; t += 1 / 30) { const p = player(t); for (const m of all) stepMacaque(m, w, 1 / 30, p, all); check(w, all, note); each?.(t, p); }
  };

  it('left alone they sit, groom and stroll near their spots', () => {
    for (const t of troops) {
      const { w, all } = start(t), clips = new Set<string>(), walked = new Map<string, number>();
      run(w, all, 180, () => undefined, t.id, () => { for (const m of all) { clips.add(`${m.spot.role}:${m.clip}`); walked.set(m.spot.id, Math.max(walked.get(m.spot.id) ?? 0, Math.hypot(m.x - m.spot.home[0], m.z - m.spot.home[1]))); if (troopPathDistance(t, m.x, m.z) < MACAQUE.clear - 1e-6) throw new Error(`${m.spot.id} strolls too near the trail`); } });
      expect([...clips]).toEqual(expect.arrayContaining(['sit:Sit', 'groom:Idle', 'roam:Walk', 'idle:Sit', 'idle:Idle']));
      for (const m of all) { const far = walked.get(m.spot.id)!; if (m.spot.role === 'roam') { expect(far).toBeGreaterThan(.5); expect(far).toBeLessThan(3.2); } else expect(far).toBeLessThan(1e-6); }
    }
  }, 120_000);

  it('do not mind someone who walks by on the trail', () => {
    troops.forEach((t, i) => {
      const { w, all } = start(t), line = trails[i].points.filter(p => Math.hypot(p[0] - t.watch[0], p[1] - t.watch[1]) < 40);
      let fled = false;
      for (let k = 1; k < line.length; k++) for (let s = 0; s < 1; s += .02) {
        const p: [number, number] = [line[k - 1][0] + (line[k][0] - line[k - 1][0]) * s, line[k - 1][1] + (line[k][1] - line[k - 1][1]) * s];
        for (const m of all) { stepMacaque(m, w, .15, p, all); fled ||= m.mode === 'flee'; }
      }
      expect(fled, t.id).toBe(false);
    });
  }, 120_000);

  it('move away when the player comes within 3 m, and come back once the player has left', () => {
    for (const t of troops) for (const target of t.spots) {
      const { w, all } = start(t), me = all.find(m => m.spot === target)!;
      // Walk from the trail straight to this animal's spot at walking pace, then stand there.
      const from = t.watch, d = Math.hypot(target.home[0] - from[0], target.home[1] - from[1]), walk = d / 1.4;
      const player = (s: number): [number, number] => { const k = Math.min(1, s / walk); return [from[0] + (target.home[0] - from[0]) * k, from[1] + (target.home[1] - from[1]) * k]; };
      let fled = false, closest = Infinity;
      run(w, all, walk + 6, player, `${target.id} approach`, (s, p) => { fled ||= me.mode === 'flee'; if (s > walk + 3) closest = Math.min(closest, Math.hypot(me.x - p![0], me.z - p![1])); });
      expect(fled, `${target.id} moves away`).toBe(true);
      // Three seconds after the player stopped on its spot, it is outside the 3 m and stays there.
      expect(closest, `${target.id} keeps its distance`).toBeGreaterThanOrEqual(MACAQUE.alert);
      for (const m of all) expect(Math.hypot(m.x - target.home[0], m.z - target.home[1]), `${m.spot.id} away from the player`).toBeGreaterThanOrEqual(MACAQUE.alert);
      // The player goes back to the trail and on: within a minute everyone is home again, resting.
      run(w, all, 60, s => { const k = Math.min(1, s / walk); return [target.home[0] + (from[0] - target.home[0]) * k - t.out[0] * 0, target.home[1] + (from[1] - target.home[1]) * k]; }, `${target.id} leave`);
      run(w, all, 60, () => undefined, `${target.id} gone`);
      for (const m of all) if (m.spot.role !== 'roam') { expect(Math.hypot(m.x - m.spot.home[0], m.z - m.spot.home[1]), `${m.spot.id} home`).toBeLessThan(.1); expect(m.mode).toBe('rest'); expect(m.heading).toBe(m.spot.yaw); }
        else expect(Math.hypot(m.x - m.spot.home[0], m.z - m.spot.home[1])).toBeLessThan(3.2);
    }
  }, 120_000);

  it('never step onto a path or past the leash, however the player chases them', () => {
    for (const t of troops) {
      const { w, all } = start(t); let seed = 99; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      let p: [number, number] = [t.watch[0], t.watch[1]], chased = 0;
      run(w, all, 240, s => {
        // Run at the nearest animal (5 m/s), sometimes cutting across the trail.
        const prey = all.slice().sort((a, b) => Math.hypot(a.x - p[0], a.z - p[1]) - Math.hypot(b.x - p[0], b.z - p[1]))[Math.floor(s / 20) % 2 ? 0 : all.length - 1];
        const dx = prey.x - p[0] + (rnd() - .5) * 2, dz = prey.z - p[1] + (rnd() - .5) * 2, d = Math.hypot(dx, dz) || 1;
        p = [p[0] + dx / d * 5 / 30, p[1] + dz / d * 5 / 30]; return p;
      }, `${t.id} chase`, () => { chased += all.filter(m => m.mode === 'flee').length; });
      expect(chased).toBeGreaterThan(100);
      // On another level (undefined) nobody reacts.
      const calm = start(t); run(calm.w, calm.all, 5, () => undefined, 'calm'); expect(calm.all.every(m => m.mode !== 'flee')).toBe(true);
    }
  }, 120_000);
});

describe('觀察獼猴 and the 生活圖鑑', () => {
  it('offers the row from the trail by day, says 請勿餵食, and records the first time only', async () => {
    const before = JSON.stringify({ done: { 'sit:bench': 1000, 'order:vending': 2000 } }), storage = memory({ [LIFE_KEY]: before, 'nsysu-campus-v4': 'old' });
    const h = harness(troops, storage); expect(LIFE_KEY).toBe('nsysu-walk-life-v1');
    // Before the first day sync nothing is offered; the row of the 圖鑑 is listed already, greyed.
    expect(h.rows(...troops[0].watch)).toEqual([]);
    const nature = () => h.amenities.catalog().find(g => g.kind === 'nature')!;
    expect(nature().title).toBe('步道與自然'); expect(nature().entries).toEqual([{ ...MACAQUE_ENTRY, at: undefined }]);
    expect(h.macaques.sync('day')).toBe(true); expect(h.macaques.sync('day')).toBe(false); expect(h.macaques.sync('sunset')).toBe(false);
    // Until the animals can be drawn there is nothing to watch: the row comes with the model.
    expect(h.rows(...troops[0].watch)).toEqual([]); expect(h.amenities.counts().nature).toBe(0);
    await h.settle(h.at(...troops[0].watch));
    expect(h.amenities.counts().nature).toBe(2); expect(h.amenities.groupIds()).toEqual(expect.arrayContaining(troops.map(macaqueGroupId)));
    troops.forEach((t, i) => {
      // From the watching point and from the trail a few metres either way (real terrain heights).
      const near = trails[i].points.filter(p => Math.hypot(p[0] - t.watch[0], p[1] - t.watch[1]) < MACAQUE.reach - .5);
      expect(near.length).toBeGreaterThan(0);
      for (const p of [t.watch, ...near]) expect(h.rows(p[0], p[1]).map(r => r.label), t.id).toEqual([MACAQUE_LABEL]);
      // Not from far along the trail.
      const far = trails[i].points.find(p => Math.hypot(p[0] - t.watch[0], p[1] - t.watch[1]) > 30)!; expect(h.rows(far[0], far[1])).toEqual([]);
    });
    const row = h.rows(...troops[0].watch)[0]; expect(row.actionId).toBe('nature'); expect(row.priority).toBeLessThan(44);
    row.run(); expect(h.said.at(-1)).toBe(`${MACAQUE_LINES[0]}　生活圖鑑＋１：觀察臺灣獼猴`);
    row.run(); expect(h.said.at(-1)).toBe(MACAQUE_LINES[1]); row.run(); expect(h.said.at(-1)).toBe(MACAQUE_LINES[2]); row.run(); expect(h.said.at(-1)).toBe(MACAQUE_LINES[0]);
    // The other troop does not add a second row.
    h.rows(...troops[1].watch)[0].run(); expect(h.said.at(-1)).not.toContain('生活圖鑑');
    expect(h.said.every(s => s.includes('請勿餵食'))).toBe(true); expect(h.said.some(s => /餵了|餵給|拿出.*餵/.test(s))).toBe(false);
    expect(h.gestures).toEqual([]); // looking only
    // Same key, same format; nothing else was written.
    expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:bench': 1000, 'order:vending': 2000, 'nature:macaques': 4321 } });
    expect([...storage.data.keys()].sort()).toEqual([LIFE_KEY, 'nsysu-campus-v4'].sort()); expect(storage.data.get('nsysu-campus-v4')).toBe('old');
    expect(nature().entries[0].at).toBe(4321);
    expect(lifePanelHtml(h.amenities)).toContain('<li class="got"><strong>觀察臺灣獼猴</strong>');
    // On the bike nothing is offered (as with every other 生活互動).
    h.ride(true); expect(h.rows(...troops[0].watch)).toEqual([]); h.ride(false);
    // At night the troops are in the forest: no row, and the entry stays done.
    expect(h.macaques.sync('night')).toBe(true); expect(h.rows(...troops[0].watch)).toEqual([]); expect(h.amenities.counts().nature).toBe(0); expect(nature().entries[0].at).toBe(4321);
    expect(h.macaques.sync('day')).toBe(true); expect(h.rows(...troops[0].watch)).toHaveLength(1);
    h.macaques.dispose(); expect(h.rows(...troops[0].watch)).toEqual([]); expect(h.root.children).toHaveLength(0);
  });

  it('adds no feeding action and no text the rules forbid', () => {
    for (const t of troops) { const points = macaqueAmenityPoints(t); expect(points).toHaveLength(1); expect(points[0]).toMatchObject({ kind: 'nature', label: '觀察獼猴', radius: MACAQUE.reach, entry: { id: 'nature:macaques', kind: 'nature', title: '觀察臺灣獼猴' } }); }
    expect(MACAQUE_LINES).toHaveLength(3);
    for (const line of MACAQUE_LINES) { expect(line).toContain('請勿餵食'); expect(line).not.toMatch(/[0-9０-９]|元|罰/); expect(line).not.toMatch(/[,.!?;:()]/); expect(line.length).toBeLessThanOrEqual(28); }
  });

  it('a 圖鑑 without nature rows looks as it did in v17', () => {
    const amenities = new Amenities({ say: () => {}, seats: () => undefined, ground: () => 0, pose: () => {}, poseTarget: () => undefined }, new LifeLog(memory()));
    amenities.declare(Object.values(LIFE_ENTRIES));
    expect(amenities.catalog().map(g => g.title)).toEqual(['坐下', '借書／看書', '用電腦', '點餐／買東西']);
    amenities.declare([MACAQUE_ENTRY]); expect(amenities.catalog().map(g => g.title)).toEqual(['坐下', '借書／看書', '用電腦', '點餐／買東西', '步道與自然']);
  });
});

describe('cost', () => {
  it('draws at most one troop: 8 calls and under 18k triangles, nothing when far or at night', async () => {
    expect(GLB.meshes).toBe(1); expect(GLB.clips).toEqual(expect.arrayContaining(['Idle', 'Walk', 'Sit']));
    const h = harness(); h.macaques.sync('day');
    expect(h.macaques.stats()).toMatchObject({ animals: 8, troops: 2, meshes: 0, triangles: 0, ready: false }); expect(h.loads()).toBe(0);
    // Far from both troops the model is not even asked for.
    h.macaques.update(.016, h.at(80, 60)); expect(h.loads()).toBe(0);
    await h.settle(h.at(...troops[0].watch)); expect(h.loads()).toBe(1);
    const near = h.macaques.stats(); expect(near.shown).toEqual(['lovers-lane']);
    expect(near.meshes).toBe(2 * MACAQUE.size); expect(near.triangles).toBe(2 * MACAQUE.size * GLB.triangles);
    expect(near.meshes).toBeLessThanOrEqual(10); expect(near.triangles).toBeLessThanOrEqual(18_000);
    // Walk both trails end to end: never more than one troop, never over the budget; outlines only close by.
    let most = { meshes: 0, triangles: 0 }; const seen = new Set<string>();
    for (const t of trails) for (const p of t.points) {
      const at = h.at(p[0], p[1]); h.macaques.update(.1, at);
      const s = h.macaques.stats(); expect(s.shown.length).toBeLessThanOrEqual(1); s.shown.forEach(id => seen.add(id));
      most = { meshes: Math.max(most.meshes, s.meshes), triangles: Math.max(most.triangles, s.triangles) };
      const troop = troops.find(q => q.id === s.shown[0]), d = troop ? Math.hypot(p[0] - troop.centre[0], p[1] - troop.centre[1]) : Infinity;
      expect(s.meshes).toBe(!troop ? 0 : d < MACAQUE.outline ? 8 : 4);
    }
    expect([...seen].sort()).toEqual(['great-wall', 'lovers-lane']); expect(most.meshes).toBe(8); expect(most.triangles).toBe(8 * GLB.triangles);
    expect(h.loads()).toBe(1);
    // No shadow pass and no physics body for any of them.
    h.root.traverse(o => { if (o instanceof T.Mesh) { expect(o.castShadow).toBe(false); } });
    expect(new Set(h.macaques.members().map(m => m.id)).size).toBe(8);
    // Night: nothing is drawn even beside the troop.
    h.macaques.sync('night'); h.macaques.update(.1, h.at(...troops[1].watch)); expect(h.macaques.stats()).toMatchObject({ meshes: 0, triangles: 0, shown: [] });
    h.macaques.sync('day'); h.macaques.update(.1, h.at(...troops[1].watch)); expect(h.macaques.stats().meshes).toBe(8);
    h.macaques.dispose();
  });

  it('the displayed animals follow the behaviour: they stand on the terrain and step back from the player', async () => {
    const h = harness(); h.macaques.sync('day');
    const t = troops[1], target = t.spots[3]; await h.settle(h.at(...t.watch));
    for (const m of h.macaques.members().filter(m => m.troop === t.id)) { expect(m.y).toBeCloseTo(y(m.x, m.z), 5); expect(Math.hypot(m.x - m.home[0], m.z - m.home[1])).toBeLessThan(1e-6); }
    for (let k = 0; k < 150; k++) h.macaques.update(1 / 30, h.at(...target.home));
    const moved = h.macaques.members().find(m => m.id === target.id)!;
    expect(Math.hypot(moved.x - target.home[0], moved.z - target.home[1])).toBeGreaterThanOrEqual(MACAQUE.alert); expect(moved.y).toBeCloseTo(y(moved.x, moved.z), 5);
    // Someone on another level (a camera far above) does not disturb them; out of sight they are back at their spots.
    h.macaques.update(.1, h.at(80, 60)); await h.settle(h.at(...t.watch));
    const rested = () => { for (const m of h.macaques.members().filter(m => m.troop === t.id)) { expect(Math.hypot(m.x - m.home[0], m.z - m.home[1])).toBeLessThan(1e-6); expect(m.walking, `${m.id} has no leftover target`).toBe(false); expect(m.clip).not.toBe('Walk'); expect(m.mode).toBe('rest'); } };
    rested();
    // A few frames on they are still resting: nobody walks on the spot.
    for (let k = 0; k < 30; k++) h.macaques.update(1 / 30, h.at(...t.watch));
    for (const m of h.macaques.members().filter(m => m.troop === t.id && m.id !== t.spots[2].id)) expect(m.clip).not.toBe('Walk');
    // The same after a night: chase them, let night fall, and by day they rest at their spots.
    for (let k = 0; k < 15; k++) h.macaques.update(1 / 30, h.at(...t.spots[0].home));
    expect(h.macaques.members().some(m => m.walking)).toBe(true);
    h.macaques.sync('night'); h.macaques.sync('day'); rested();
    h.macaques.dispose();
  });
});

describe('the campus macaques are untouched', () => {
  it('the troops are outside the NPC system and its data', () => {
    const source = fs.readFileSync('src/world/macaque-troops.ts', 'utf8');
    expect(source).not.toMatch(/import[^;]*from '[^']*\/(npc|obstacles|controller)'|localStorage/);
    // npcs.json and story-zones.json keep their macaques, and the visible cap is as it was.
    expect(npcData.npcs.filter(n => n.model === 'monkey').map(n => n.id).sort()).toEqual(['m1', 'm2-mother', 'm3-thief']);
    expect(npcData.npcs.some(n => n.id === 'monkey-volunteer-man')).toBe(true);
    expect(zones.npcs.m1).toMatchObject({ model: 'monkey', at: 'arcade' }); expect(zones.ambient?.monkeys).toBe(3);
    expect(NPC_CAP).toEqual({ A: { day: 12, night: 8, monkeys: 4 }, B: { day: 8, night: 6, monkeys: 3 }, C: { day: 5, night: 4, monkeys: 2 } });
    const ids = new Set([...npcData.npcs.map(n => n.id), ...Object.keys(zones.npcs), 'mk0', 'mk1', 'mk2']);
    for (const s of troops.flatMap(t => t.spots)) expect(ids.has(s.id)).toBe(false);
  });
});
