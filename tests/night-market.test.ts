/** v18 夜間：哈瑪星代天宮廟口夜市與只在夜晚開的路邊攤（九色香雞排）。 */
import fs from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { buildRuntimeWorld } from './world-fixture';
import { RapierController, initPhysics } from '../src/walk/controller';
import { ObstacleField, type Obstacle } from '../src/walk/obstacles';
import { OutdoorRoutes } from '../src/walk/route';
import { PROP_RADIUS, planHamasenStreetProps, streetPropKeepClear } from '../src/walk/hamasen-street-props';
import { Amenities, LifeLog, LIFE_KEY, type AmenityPorts } from '../src/walk/amenities';
import { LIFE_ENTRIES } from '../src/walk/amenity-points';
import { templeForecourt } from '../src/world/hamasen-art';
import { CART, MARKET_ENTRY, MARKET_ID, MARKET_STALLS, MARKET_TITLE, NightMarket, cardDishes, nightGroupId, nightLifeEntries, nightSites, nightStats, planNightShops, type NightCard, type NightSite, type NightStall } from '../src/world/night-market';
import type { CampusStructure, Point2 } from '../src/walk-types';

const read = <V>(path: string) => JSON.parse(fs.readFileSync(path, 'utf8')) as V;
const structure = read<CampusStructure>('public/data/walkthrough/campus-structure.json');
const cards = read<{ buildings: Record<string, NightCard> }>('public/data/campus-info.json').buildings;
const npcs = read<Parameters<typeof streetPropKeepClear>[0]>('public/data/npcs.json');
const buildings = [...structure.context.background, ...structure.context.landmarks];
const forecourt = templeForecourt(structure.context.hamasen!), plaza = forecourt.polygon!;
const TEMPLE = 'hamasen-poi-hamasen-daitian-temple', JIUSE = 'hamasen-poi-jiuse-chicken-steak';
/** Made-up data: the card of a shop that has no night flag, given one. The cart must follow the card. */
const FAKE = 'hamasen-poi-test-night-shop', LIN = cards['hamasen-poi-lin-mama-chicken-steak'];
const fakeShop: NightCard = { ...LIN, name: '測試香雞排', kind: 'shop', openAt: 'night', facts: ['招牌為香雞排、鹽酥雞與甜不辣。'] };
const fakeCards = { ...cards, [FAKE]: fakeShop };
/** The real data plus the made-up shop: the market, 九色香雞排 and the test cart. */
const sites = nightSites({ forecourt, buildings, cards: fakeCards });
const market = sites.find(s => s.kind === 'market')!, shop = sites.find(s => s.id === FAKE)!, jiuse = sites.find(s => s.id === JIUSE)!;

const inside = (x: number, z: number, poly: readonly (readonly [number, number])[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
  return c;
};
const seg = (x: number, z: number, a: readonly number[], b: readonly number[]) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
const ring = (x: number, z: number, poly: readonly (readonly [number, number])[]) => inside(x, z, poly) ? 0 : Math.min(...poly.map((p, i) => seg(x, z, p, poly[(i + 1) % poly.length])));
const world = (s: NightStall, lx: number, lz: number): [number, number] => [s.x + lx * Math.cos(s.yaw) + lz * Math.sin(s.yaw), s.z - lx * Math.sin(s.yaw) + lz * Math.cos(s.yaw)];
/** Outline of the cart with its vendor, sampled along the edges. */
const footprint = (s: NightStall) => {
  const corners = [[-CART.halfWidth, -CART.back], [CART.halfWidth, -CART.back], [CART.halfWidth, CART.front], [-CART.halfWidth, CART.front]], out: [number, number][] = [];
  corners.forEach((a, i) => { const b = corners[(i + 1) % 4]; for (let k = 0; k < 6; k++) out.push(world(s, a[0] + (b[0] - a[0]) * k / 6, a[1] + (b[1] - a[1]) * k / 6)); });
  return out;
};
/** Distance from a point to the cart's box (0 inside). */
const toCart = (s: NightStall, x: number, z: number) => {
  const dx = x - s.x, dz = z - s.z, lx = dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw), lz = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
  return Math.hypot(Math.max(0, Math.abs(lx) - CART.halfWidth), Math.max(0, -CART.back - lz, lz - CART.front));
};
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
}
/** The runtime's wiring with plain ports: a scene root, an obstacle list and the real Amenities. */
function harness(list: readonly NightSite[] = sites, storage = memory(), ground: (x: number, z: number) => number = () => 0) {
  const root = new T.Group(), obstacles = new Map<string, Obstacle>(), said: string[] = [];
  const ports: AmenityPorts = { say: text => said.push(text), seats: () => undefined, ground, pose: () => undefined, poseTarget: () => undefined };
  const amenities = new Amenities(ports, new LifeLog(storage, () => 4321));
  amenities.declare(Object.values(LIFE_ENTRIES)); amenities.declare(nightLifeEntries(list));
  const night = new NightMarket(list, { root, ground, addObstacles: specs => specs.forEach(o => obstacles.set(o.id, o)), removeObstacles: ids => ids.forEach(id => obstacles.delete(id)),
    register: (group, points) => { amenities.register(group, points); }, unregister: group => { amenities.unregister(group); } });
  const rows = (x: number, z: number) => amenities.candidates(new T.Vector3(x, ground(x, z), z));
  return { root, obstacles, said, amenities, night, rows, storage };
}

describe('廟口夜市 plan', () => {
  it('has the six stalls of the addendum, a banner with 示意, and no character the font lacks', () => {
    expect(market.stalls.map(s => s.name)).toEqual(['哈瑪星臭豆腐', '麵線羹・烤黑輪', '黑旗魚丸湯', '汕頭麵', '海產熱炒', '刈包']);
    expect(MARKET_STALLS).toHaveLength(6);
    expect(market.title).toBe('哈瑪星代天宮廟口夜市'); expect(MARKET_TITLE).toBe(market.title);
    expect(market.banner).toMatchObject({ title: '哈瑪星代天宮廟口夜市', note: '示意' });
    const text = JSON.stringify([market.stalls, market.banner, market.stalls.map(s => [market.label(s), market.text(s)])]);
    expect(text).not.toContain('焿');
    for (const s of market.stalls) { expect(market.label(s)).toBe(`點餐・${s.name}攤（示意）`); expect(market.text(s)).toContain('（示意）'); expect(market.text(s)).not.toMatch(/\d|元/); }
    expect(market.people.length).toBeGreaterThanOrEqual(8); expect(market.people.length).toBeLessThanOrEqual(12);
    expect(nightSites({ forecourt, buildings, cards: fakeCards }).map(s => s.stalls.map(c => [c.x, c.z, c.yaw]))).toEqual(sites.map(s => s.stalls.map(c => [c.x, c.z, c.yaw])));
  });

  it('keeps every cart on the forecourt, off the temple, its wings, the lantern poles and the people who stand there', () => {
    const near = buildings.filter(b => b.polygon.some(([x, z]) => ring(x, z, plaza) < 15));
    expect(near.some(b => b.facade === 'temple')).toBe(true);
    const posts = streetPropKeepClear(npcs).keep.filter(k => ring(k.x, k.z, plaza) < 6);
    expect(posts.length).toBeGreaterThan(0); // 廟埕的阿姨
    for (const s of market.stalls) {
      for (const [x, z] of footprint(s)) {
        expect(inside(x, z, plaza), `${s.id} inside the plaza`).toBe(true);
        for (const b of near) expect(ring(x, z, b.polygon), `${s.id} vs ${b.id}`).toBeGreaterThan(.8);
      }
      expect(inside(s.stand[0], s.stand[1], plaza)).toBe(true);
      for (const [px, pz] of forecourt.poles) { expect(toCart(s, px, pz), `${s.id} pole`).toBeGreaterThan(.6); expect(Math.hypot(px - s.stand[0], pz - s.stand[1])).toBeGreaterThan(.9); }
      for (const k of posts) expect(toCart(s, k.x, k.z), `${s.id} NPC post`).toBeGreaterThan(k.r);
      for (const o of market.stalls) if (o !== s) expect(Math.min(...footprint(o).map(([x, z]) => toCart(s, x, z))), `${s.id} vs ${o.id}`).toBeGreaterThan(1.2);
    }
    // People stand at a stall, never on the spot the player orders from, and never in front of the temple.
    for (const p of market.people) {
      expect(inside(p.x, p.z, plaza)).toBe(true);
      expect(Math.min(...market.stalls.map(s => Math.hypot(s.stand[0] - p.x, s.stand[1] - p.z)))).toBeGreaterThan(.7);
      for (const k of posts) expect(Math.hypot(k.x - p.x, k.z - p.z)).toBeGreaterThan(k.r);
    }
    // Both cards of the forecourt can still be walked up to: nothing stands on their approach.
    for (const id of [TEMPLE, MARKET_ID]) { const at = cards[id].poi!.approach!; for (const s of market.stalls) expect(toCart(s, at[0], at[2]), id).toBeGreaterThan(1.5); for (const p of market.people) expect(Math.hypot(p.x - at[0], p.z - at[2])).toBeGreaterThan(1.5); }
    // Under the lantern strings (lowest bulb 4.23 m) and the banner clear of heads.
    expect(CART.height).toBeLessThan(4);
    for (const post of [market.banner!.a, market.banner!.b]) { expect(inside(post[0], post[1], plaza)).toBe(true); for (const [px, pz] of forecourt.poles) expect(Math.hypot(px - post[0], pz - post[1])).toBeGreaterThan(.6); }
  });

  it('does not stand on the street furniture that is already there', () => {
    const graph = new OutdoorRoutes(read('public/data/walkthrough/outdoor-graph.json'));
    const bus = read<{ stops: Parameters<typeof streetPropKeepClear>[1] }>('public/data/bus-routes.json');
    const info = cards as unknown as Record<string, { kind?: string; poi?: { position: Point2; approach: number[]; street: string } }>;
    const views = Object.values(info).flatMap(b => b.poi?.approach?.length === 3 ? [{ x: b.poi.position[0], z: b.poi.position[1], vx: b.poi.approach[0], vz: b.poi.approach[2], street: b.kind === 'landmark' ? b.poi.street : undefined }] : []);
    const plan = planHamasenStreetProps({ context: structure.context, ...streetPropKeepClear(npcs, bus.stops), pathDistance: (x, z) => graph.edgeDistance(x, z), views });
    expect(plan.props.length).toBeGreaterThan(500);
    for (const s of sites.flatMap(site => site.stalls)) for (const p of plan.props) expect(toCart(s, p.x, p.z), `${s.name} vs ${p.kind} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeGreaterThan(PROP_RADIUS[p.kind]);
  });
});

describe('what is already in the data', () => {
  it('no quest spot, story, collectible, encounter, seat, NPC post or walker route is under a cart or its people', () => {
    // The sites of the real data; the made-up shop borrows another shop's door and proves nothing here.
    const real = [market, jiuse], all = real.flatMap(site => site.stalls), standing = real.flatMap(site => site.people.filter(p => p.role !== 'vendor'));
    let scanned = 0, close = 0;
    const check = (x: number, z: number, where: string) => {
      scanned++;
      if (!all.some(s => Math.hypot(s.x - x, s.z - z) < 6)) return;
      close++;
      for (const s of all) expect(toCart(s, x, z), `${where} vs ${s.name}`).toBeGreaterThan(1);
      for (const p of standing) expect(Math.hypot(p.x - x, p.z - z), `${where} vs a customer`).toBeGreaterThan(.6);
    };
    // Every [x, z] and [x, y, z] in the content files, whatever field it is in.
    const walk = (value: unknown, where: string) => {
      if (Array.isArray(value)) {
        if ((value.length === 2 || value.length === 3) && value.every(v => typeof v === 'number')) check(value[0], value[value.length - 1], where);
        else value.forEach((v, i) => walk(v, `${where}/${i}`));
      } else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${where}/${k}`);
    };
    for (const file of ['quests', 'collection', 'campus-info', 'encounters', 'npcs', 'story-zones', 'chapters', 'water-events']) walk(read(`public/data/${file}.json`), file);
    // Walkers: the whole line of a route, not only its corners.
    for (const route of streetPropKeepClear(npcs).paths) for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / .5));
      for (let k = 0; k <= steps; k++) check(a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps, 'walker route');
    }
    expect(scanned).toBeGreaterThan(1000); expect(close).toBeGreaterThan(0);
  });
});

describe('night only', () => {
  it('adds nothing by day; at night six stalls, the crowd and the 點餐 points; back to day everything is gone', () => {
    const h = harness();
    expect(h.night.sync('day')).toBe(false); expect(h.night.sync('sunset')).toBe(false);
    expect(h.root.children).toHaveLength(0); expect(h.obstacles.size).toBe(0); expect(h.amenities.groupIds()).toEqual([]);
    expect(nightStats(h.root)).toEqual({ meshes: 0, triangles: 0 });
    for (const s of market.stalls) expect(h.rows(...s.stand)).toEqual([]);

    expect(h.night.sync('night')).toBe(true); expect(h.night.sync('night')).toBe(false);
    expect(h.root.children).toHaveLength(1);
    const marketGroup = h.root.getObjectByName(`Night market ${MARKET_ID}`)!;
    expect(marketGroup.userData).toMatchObject({ stalls: 6, people: market.people.length });
    expect(marketGroup.children.map(c => c.name.split(' ').at(-1))).toEqual(['carts', 'lights', 'signs', 'people']);
    expect(h.amenities.points(nightGroupId(market))).toHaveLength(6);
    expect(h.amenities.points(nightGroupId(market)).every(p => p.kind === 'order' && p.entry.id === MARKET_ENTRY.id)).toBe(true);
    expect([...h.obstacles.keys()].filter(id => id.startsWith(`night:${MARKET_ID}:`) && !/person|post/.test(id))).toHaveLength(6);
    market.stalls.forEach(s => { const rows = h.rows(...s.stand); expect(rows.map(r => r.label)).toEqual([`點餐・${s.name}攤（示意）`]); expect(rows[0].actionId).toBe('order'); });
    // Lights glow by themselves; nothing casts a shadow.
    h.root.traverse(o => { if (o instanceof T.Mesh) { expect(o.castShadow).toBe(false); if (/lights$/.test(o.name)) expect((o.material as T.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1); } });

    const disposed: string[] = []; h.root.traverse(o => { if (o instanceof T.Mesh) o.geometry.addEventListener('dispose', () => disposed.push(o.name)); });
    expect(h.night.sync('day')).toBe(true);
    expect(h.root.children).toHaveLength(0); expect(h.obstacles.size).toBe(0); expect(h.amenities.groupIds()).toEqual([]);
    expect(disposed).toHaveLength(4 * sites.length);
    for (const s of market.stalls) expect(h.rows(...s.stand)).toEqual([]);
    // The time of day goes round again: the same ids can be added a second time.
    h.night.sync('sunset'); h.night.sync('night');
    expect(h.obstacles.size).toBeGreaterThan(6); expect(h.root.children).toHaveLength(1);
    h.night.dispose(); expect(h.root.children).toHaveLength(0); expect(h.obstacles.size).toBe(0);
  });

  it('stays inside the budget: at most 20 draw calls and 25k triangles for the market and the night cart together', () => {
    const h = harness(); h.night.sync('night');
    const stats = nightStats(h.root);
    expect(stats.meshes).toBe(12); // 4 per site (carts, lights, signs, people): the market, 九色香雞排 and the test cart
    const real = harness(nightSites({ forecourt, buildings, cards })); real.night.sync('night');
    expect(nightStats(real.root).meshes).toBe(8); expect(nightStats(real.root).triangles).toBeLessThanOrEqual(25_000);
    expect(stats.meshes).toBeLessThanOrEqual(20); expect(stats.triangles).toBeLessThanOrEqual(25_000);
    expect(stats.triangles).toBeGreaterThan(2_000); // the meshes are really there without a canvas (only the texture is left out)
    expect(h.night.stats()).toMatchObject({ active: true, sites: 3, stalls: 8, people: market.people.length + shop.people.length + jiuse.people.length, ...stats });
    // Materials: one each, so one draw call per mesh.
    h.root.traverse(o => { if (o instanceof T.Mesh) expect(Array.isArray(o.material)).toBe(false); });
    // Four night shops beside the market would still fit.
    const more = harness([market, shop, shop, shop, shop].map((s, i) => ({ ...s, id: `${s.id}-${i}` }))); more.night.sync('night');
    expect(nightStats(more.root).meshes).toBe(20); expect(nightStats(more.root).triangles).toBeLessThanOrEqual(25_000);
  });
});

describe('九色香雞排: any shop card with openAt night', () => {
  it('is driven by the card, not by coordinates', () => {
    expect(sites.map(s => s.id)).toEqual([MARKET_ID, JIUSE, FAKE]);
    expect(shop.title).toBe('測試香雞排'); expect(shop.entry).toEqual({ id: `order:${FAKE}`, kind: 'order', title: '測試香雞排' });
    expect(shop.stalls).toHaveLength(1); expect(shop.stalls[0].name).toBe('測試香雞排'); expect(shop.label(shop.stalls[0])).toBe('點餐・測試香雞排');
    expect(shop.people.filter(p => p.role === 'queue')).toHaveLength(4);
    // The real card (public/data/campus-info.json, Astra's data): same rule, nothing about it is written in the code.
    expect(cards[JIUSE]).toMatchObject({ name: '九色香雞排', kind: 'shop', openAt: 'night' });
    expect(jiuse.title).toBe('九色香雞排'); expect(jiuse.entry).toEqual({ id: `order:${JIUSE}`, kind: 'order', title: '九色香雞排' });
    expect(jiuse.label(jiuse.stalls[0])).toBe('點餐・九色香雞排'); expect(jiuse.stalls[0].name).toBe('九色香雞排');
    const queue = jiuse.people.filter(p => p.role === 'queue').length; expect(queue).toBeGreaterThanOrEqual(3); expect(queue).toBeLessThanOrEqual(4);
    expect(fs.readFileSync('src/world/night-market.ts', 'utf8')).not.toMatch(/九色|jiuse/);
    expect(cardDishes(fakeShop)).toEqual(['香雞排', '鹽酥雞', '甜不辣']);
    expect(cardDishes({ name: 'x', facts: ['沒有寫菜色。'] })).toEqual([]);
    // No flag, a flag on something that is not a shop (the night market's own card), or no position: no cart.
    expect(planNightShops({ a: { ...fakeShop, openAt: undefined }, b: { ...fakeShop, kind: 'landmark' }, c: { ...fakeShop, poi: {} }, d: { ...fakeShop, openAt: 'day' } }, buildings)).toEqual([]);
    // Moves with the card: the same card 30 m away gives a cart 30 m away.
    const poi = fakeShop.poi!, moved = planNightShops({ x: { ...fakeShop, poi: { approach: [poi.approach![0] + 30, 0, poi.approach![2]] } } }, [])[0];
    expect(Math.hypot(moved.stalls[0].x - poi.approach![0] - 30, moved.stalls[0].z - poi.approach![2])).toBeLessThan(3);
    // The night market's own card carries the flag too, and is a landmark: it names the market and gets no cart.
    expect(cards[MARKET_ID]).toMatchObject({ kind: 'landmark', openAt: 'night', name: market.title });
    expect(nightSites({ forecourt, buildings, cards }).map(s => s.id)).toEqual([MARKET_ID, JIUSE]);
  });

  it.each([[FAKE, fakeShop], [JIUSE, cards[JIUSE]]] as const)('%s stands beside the approach with its back to the shop, the queue along the front', (id, card) => {
    const site = sites.find(x => x.id === id)!, s = site.stalls[0], at = card.poi!.approach!, own = buildings.filter(b => card.poi!.buildingIds!.includes(b.id));
    expect(own).toHaveLength(1);
    expect(toCart(s, at[0], at[2])).toBeGreaterThan(.6);            // the card's approach stays free
    expect(Math.hypot(s.x - at[0], s.z - at[2])).toBeLessThan(4.5); // and the cart is at this shop's door
    for (const [x, z] of footprint(s)) expect(ring(x, z, own[0].polygon)).toBeGreaterThan(.05);
    expect(ring(s.stand[0], s.stand[1], own[0].polygon)).toBeGreaterThan(ring(s.x, s.z, own[0].polygon)); // customers on the street side
    for (const p of site.people.filter(q => q.role === 'queue')) { expect(Math.hypot(p.x - at[0], p.z - at[2])).toBeGreaterThan(.7); expect(Math.hypot(p.x - s.stand[0], p.z - s.stand[1])).toBeGreaterThan(.7); }
    // The way in from the street to the door (straight out from the approach) passes the cart and the queue.
    const q = own[0].polygon.map((a, i) => { const b = own[0].polygon[(i + 1) % own[0].polygon.length], l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, t = Math.max(0, Math.min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[2] - a[1]) * (b[1] - a[1])) / l)); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }).sort((a, b) => Math.hypot(a[0] - at[0], a[1] - at[2]) - Math.hypot(b[0] - at[0], b[1] - at[2]))[0];
    const d = Math.hypot(Math.sin(s.yaw), Math.cos(s.yaw));
    for (let k = 0; k <= 8; k++) { const x = q[0] + Math.sin(s.yaw) / d * k * .5, z = q[1] + Math.cos(s.yaw) / d * k * .5; expect(toCart(s, x, z), `door axis ${k}`).toBeGreaterThan(.6); for (const p of site.people) expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(.7); }
  });

  it('by day nothing, at night the cart and 點餐・九色香雞排', () => {
    const h = harness([jiuse]), s = jiuse.stalls[0];
    h.night.sync('day'); expect(h.root.children).toHaveLength(0); expect(h.rows(...s.stand)).toEqual([]);
    h.night.sync('night');
    expect(nightStats(h.root).meshes).toBe(4);
    const row = h.rows(...s.stand); expect(row.map(r => r.label)).toEqual(['點餐・九色香雞排']);
    row[0].run(); expect(h.said.at(-1)).toBe('在九色香雞排的攤車點了香雞排。（示意）　生活圖鑑＋１：九色香雞排');
    const t = harness([shop]); t.night.sync('night'); t.rows(...shop.stalls[0].stand)[0].run(); expect(t.said.at(-1)).toBe('在測試香雞排的攤車點了香雞排。（示意）　生活圖鑑＋１：測試香雞排');
    h.night.sync('sunset'); expect(h.root.children).toHaveLength(0); expect(h.rows(...s.stand)).toEqual([]); expect(h.obstacles.size).toBe(0);
  });
});

describe('生活圖鑑', () => {
  it('gains the two rows; the key and the format stay as they were', () => {
    const before = JSON.stringify({ done: { 'sit:bench': 1000, 'order:vending': 2000 } }), storage = memory({ [LIFE_KEY]: before, 'nsysu-campus-v4': 'old' });
    const h = harness([market, jiuse], storage);
    expect(LIFE_KEY).toBe('nsysu-walk-life-v1');
    // Listed by day already, greyed.
    const order = () => h.amenities.catalog().find(c => c.kind === 'order')!.entries;
    expect(order().filter(e => [MARKET_ENTRY.id, `order:${JIUSE}`].includes(e.id)).map(e => [e.title, e.at])).toEqual([['哈瑪星代天宮廟口夜市', undefined], ['九色香雞排', undefined]]);
    expect(order().find(e => e.id === 'order:vending')!.at).toBe(2000);
    h.night.sync('night');
    // Any stall unlocks the one market row; a second stall does not add another.
    h.rows(...market.stalls[2].stand)[0].run();
    expect(h.said.at(-1)).toBe('在廟口夜市的黑旗魚丸湯攤點了一碗黑旗魚丸湯。（示意）　生活圖鑑＋１：哈瑪星代天宮廟口夜市');
    h.rows(...market.stalls[0].stand)[0].run(); expect(h.said.at(-1)).toBe('在廟口夜市的哈瑪星臭豆腐攤點了一份臭豆腐。（示意）');
    h.rows(...jiuse.stalls[0].stand)[0].run();
    expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:bench': 1000, 'order:vending': 2000, [MARKET_ENTRY.id]: 4321, [`order:${JIUSE}`]: 4321 } });
    expect([...storage.data.keys()].sort()).toEqual([LIFE_KEY, 'nsysu-campus-v4'].sort()); expect(storage.data.get('nsysu-campus-v4')).toBe('old');
    // By day the rows stay, done.
    h.night.sync('day');
    expect(order().filter(e => e.id === MARKET_ENTRY.id || e.id === `order:${JIUSE}`).map(e => e.at)).toEqual([4321, 4321]);
  });
});

describe('in the walk world', () => {
  let physics: RapierController, terrain: ReturnType<typeof buildRuntimeWorld>['terrain'], field: ObstacleField, night: NightMarket;
  const y = (x: number, z: number) => terrain.heightAt(x, z), foot = (x: number, z: number) => new T.Vector3(x, y(x, z) + .03, z);
  beforeAll(async () => {
    const w = buildRuntimeWorld(); await initPhysics();
    physics = new RapierController(w.world.collision); terrain = w.terrain; field = new ObstacleField();
    night = new NightMarket(sites, { root: new T.Group(), ground: y, addObstacles: specs => { physics.addObstacles(specs); field.add(specs); }, removeObstacles: ids => { physics.removeObstacles(ids); field.remove(ids); }, register: vi.fn(), unregister: vi.fn() });
  }, 180_000);

  const way = () => {
    // From the temple side of the forecourt, through its middle, out under the banner, to the temple card's approach.
    const centre = plaza.reduce((s, [x, z]) => [s[0] + x / plaza.length, s[1] + z / plaza.length], [0, 0]), b = market.banner!, at = cards[TEMPLE].poi!.approach!;
    const templeSide = plaza.map((p, i) => [(p[0] + plaza[(i + 1) % plaza.length][0]) / 2, (p[1] + plaza[(i + 1) % plaza.length][1]) / 2]).sort((p, q) => Math.hypot(p[0] - cards[TEMPLE].poi!.position![0], p[1] - cards[TEMPLE].poi!.position![1]) - Math.hypot(q[0] - cards[TEMPLE].poi!.position![0], q[1] - cards[TEMPLE].poi!.position![1]))[0];
    const start = [templeSide[0] + (centre[0] - templeSide[0]) * .15, templeSide[1] + (centre[1] - templeSide[1]) * .15];
    return [start, centre, [(b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2], [at[0], at[2]]].map(([x, z]) => foot(x, z));
  };
  const walkable = (points: T.Vector3[], radius: number) => points.slice(1).every((p, i) => {
    const a = points[i].clone().setY(points[i].y + 1), b = p.clone().setY(p.y + 1);
    return field.clear(points[i], p, radius) && physics.sweep(a, b, radius) >= a.distanceTo(b) - .05;
  });

  it('by day the forecourt is open ground where the carts will be', () => {
    for (const s of sites.flatMap(site => site.stalls)) { expect(physics.canStand(foot(s.x, s.z)), s.id).toBe(true); expect(physics.canStand(foot(...s.stand)), s.id).toBe(true); }
    expect(walkable(way(), .34)).toBe(true);
  });

  it('at night the carts block, every stall has a free spot in front, and the way to the temple stays open', () => {
    expect(night.sync('night')).toBe(true);
    for (const site of sites) for (const s of site.stalls) {
      expect(physics.canStand(foot(s.x, s.z)), `${s.id} is solid`).toBe(false);
      expect(physics.canStand(foot(...s.stand)), `${s.id} can be stood at`).toBe(true);
      // Someone caught where a cart appears is sent to that free spot.
      expect(night.blockedAt(s.x, s.z)).toEqual(s.stand); expect(night.blockedAt(...s.stand)).toBeUndefined();
      // The spot is reached from the open side, not only stood on.
      const out = world(s, 0, CART.stand + 2.2);
      expect(walkable([foot(...out), foot(...s.stand)], .3), `${s.id} reached from the front`).toBe(true);
    }
    for (const p of sites.flatMap(site => site.people).filter(q => q.role !== 'vendor')) expect(physics.canStand(foot(p.x, p.z))).toBe(false);
    // 1 m wide: a generous walker, not a squeeze between two carts.
    expect(walkable(way(), .5)).toBe(true);
    // Every edge of the forecourt without a row of stalls is still reached from the middle (the temple front, the
    // street side and the corner towards the lane), walking 1.2 m inside the edge.
    const centre = way()[1], rows = market.stalls.map(s => world(s, 0, -CART.back));
    let open = 0;
    plaza.forEach((a, i) => {
      const b = plaza[(i + 1) % plaza.length], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (rows.some(r => seg(r[0], r[1], a, b) < 1.5)) return; // a stall has its back to this edge
      const d = Math.hypot(centre.x - mid[0], centre.z - mid[1]), to = foot(mid[0] + (centre.x - mid[0]) / d * 1.2, mid[1] + (centre.z - mid[1]) / d * 1.2);
      open++; expect(walkable([centre, to], .34), `edge ${i}`).toBe(true);
    });
    expect(open).toBeGreaterThanOrEqual(3);
  });

  it('the game\'s own routes (walking graph, then the obstacle repair) still reach the cards at night', () => {
    const graph = new OutdoorRoutes(read('public/data/walkthrough/outdoor-graph.json'));
    const clear = (a: T.Vector3, b: T.Vector3) => { const from = a.clone().setY(a.y + 1), to = b.clone().setY(b.y + 1); return physics.sweep(from, to, .3) >= from.distanceTo(to) - .05; };
    const at = (id: string) => { const p = cards[id].poi!.approach!; return foot(p[0], p[2]); };
    const route = (from: string, to: string) => field.route(graph.path(at(from), at(to)), .30, clear, (x, z, ref) => physics.supportAt(x, z, ref));
    const pairs = ['hamasen-poi-shunhe-pork-rib', 'hamasen-poi-yudian-tea', 'hamasen-poi-axue-eatery', 'hamasen-poi-lin-mama-chicken-steak'].flatMap(from => [TEMPLE, MARKET_ID, JIUSE].map(to => [from, to] as const));
    expect(night.active).toBe(true);
    const atNight = pairs.map(([from, to]) => route(from, to).length);
    night.sync('day');
    const byDay = pairs.map(([from, to]) => route(from, to).length);
    night.sync('night');
    expect(byDay.filter(n => n > 1).length).toBeGreaterThanOrEqual(9); // the routes exist at all
    pairs.forEach(([from, to], i) => { if (byDay[i] > 1) expect(atNight[i], `${from} → ${to}`).toBeGreaterThan(1); });
    // Arriving: the last point of each night route is at the card, not pushed away by a cart.
    for (const [from, to] of pairs) { const r = route(from, to); if (r.length > 1) expect(r.at(-1)!.distanceTo(at(to)), `${from} → ${to}`).toBeLessThan(1.5); }
  });

  it('back to day the collision is gone', () => {
    expect(night.sync('day')).toBe(true);
    for (const s of sites.flatMap(site => site.stalls)) expect(physics.canStand(foot(s.x, s.z)), s.id).toBe(true);
    expect(field.obstacles).toHaveLength(0);
    expect(walkable(way(), .34)).toBe(true);
  });
});
