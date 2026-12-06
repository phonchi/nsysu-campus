/** v18 夜間：哈瑪星代天宮廟口夜市，以及只在夜晚開的路邊攤（campus-info 卡片帶 `openAt: "night"` 的店）。
 * 攤位排列為示意。Everything here exists only while the time of day is 'night': the meshes, the collision boxes and
 * the 點餐 points are made on entering the night and released on leaving it, so by day nothing is added to the scene.
 * A site costs four draw calls (carts, lights, signs, people); nothing casts a shadow and nothing has an outline.
 * Positions are planned from the district data (the surveyed forecourt outline, the building outlines, the card's
 * approach): this file holds no coordinates. */
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Obstacle } from '../walk/obstacles';
import type { AmenityPoint, LifeEntry } from '../walk/amenities';

type P2 = readonly [number, number];
interface StallLook { body: string; tarp: string; sign: string; ink: string; food: string; fryer?: boolean }
export interface NightStall { id: string; name: string; items: readonly string[]; x: number; z: number; yaw: number; stand: [number, number]; look: StallLook }
export interface NightPerson { x: number; z: number; yaw: number; role: 'vendor' | 'customer' | 'queue'; seed: number }
export interface NightBanner { title: string; note: string; a: [number, number]; b: [number, number] }
export interface NightSite {
  id: string; kind: 'market' | 'shop'; title: string; entry: LifeEntry;
  /** Row label and sentence of a stall's 點餐 point. */
  label(stall: NightStall): string; text(stall: NightStall): string;
  stalls: NightStall[]; people: NightPerson[]; banner?: NightBanner;
}

/** The six stalls of the temple forecourt. Names are the dishes the sources name for this night market
 * (artifacts/v18/briefs/fable-night-addendum.md); which stall stands where is schematic. */
export const MARKET_ID = 'hamasen-poi-temple-night-market', MARKET_TITLE = '哈瑪星代天宮廟口夜市';
export const MARKET_ENTRY: LifeEntry = { id: `order:${MARKET_ID}`, kind: 'order', title: MARKET_TITLE };
export const MARKET_STALLS: readonly { id: string; name: string; items: readonly string[]; look: StallLook }[] = [
  { id: 'stinky-tofu', name: '哈瑪星臭豆腐', items: ['一份臭豆腐'], look: { body: '#a8492f', tarp: '#c8452f', sign: '#b3261e', ink: '#fff3d0', food: '#c98f3c' } },
  { id: 'noodle-oden', name: '麵線羹・烤黑輪', items: ['一碗麵線羹', '一串烤黑輪'], look: { body: '#8a6a3a', tarp: '#d9a13a', sign: '#f2c230', ink: '#4a1d10', food: '#7a4a2a' } },
  { id: 'fish-ball', name: '黑旗魚丸湯', items: ['一碗黑旗魚丸湯'], look: { body: '#3f6f8a', tarp: '#3d7fa6', sign: '#1f5f8a', ink: '#ffffff', food: '#e9e2d0' } },
  { id: 'shantou-noodle', name: '汕頭麵', items: ['一碗汕頭麵'], look: { body: '#7a3d35', tarp: '#b7483a', sign: '#8f2a22', ink: '#ffe9a8', food: '#e2c27a' } },
  { id: 'seafood', name: '海產熱炒', items: ['一盤海產熱炒'], look: { body: '#2f7a6a', tarp: '#2f9a86', sign: '#1c7a68', ink: '#ffffff', food: '#e07a4a' } },
  { id: 'gua-bao', name: '刈包', items: ['一份刈包'], look: { body: '#8a5a7a', tarp: '#e0e0e0', sign: '#f4efe2', ink: '#a3261e', food: '#f1ead8' } },
];
const SHOP_LOOK: StallLook = { body: '#9a3a2a', tarp: '#d8a02a', sign: '#c8281e', ink: '#fff1c2', food: '#c98a3a', fryer: true };

// ---- plane geometry ---------------------------------------------------------------------------------------
const inside = (p: P2, polygon: readonly P2[]) => {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j];
    if ((az > p[1]) !== (bz > p[1]) && p[0] < (bx - ax) * (p[1] - az) / (bz - az) + ax) hit = !hit;
  }
  return hit;
};
/** Nearest point of segment a–b to p. */
const onSegment = (p: P2, a: P2, b: P2): [number, number] => {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return [a[0] + dx * t, a[1] + dz * t];
};
/** Distance to a polygon's outline, 0 inside it. */
const toPolygon = (p: P2, polygon: readonly P2[]) => {
  if (inside(p, polygon)) return 0;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) { const q = onSegment(p, polygon[i], polygon[(i + 1) % polygon.length]); best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1])); }
  return best;
};
/** Cart frame to world: local +Z is the customer side, +X runs along the counter (same turn as Object3D.rotation.y). */
const place = (x: number, z: number, yaw: number, lx: number, lz: number): [number, number] => [x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw)];

/** Cart footprint: the counter is 2.2 m wide and 1 m deep; the vendor stands behind it. */
export const CART = { halfWidth: 1.1, front: .52, back: 1.05, height: 2.9, stand: 1.35, inset: 1.35 } as const;
const stallAt = (spec: { id: string; name: string; items: readonly string[]; look: StallLook }, x: number, z: number, fx: number, fz: number): NightStall => {
  const yaw = Math.atan2(fx, fz);
  return { id: spec.id, name: spec.name, items: spec.items, look: spec.look, x, z, yaw, stand: place(x, z, yaw, 0, CART.stand) };
};
const vendor = (s: NightStall, seed: number): NightPerson => { const [x, z] = place(s.x, s.z, s.yaw, 0, -.8); return { x, z, yaw: s.yaw, role: 'vendor', seed }; };
/** A customer at the counter, beside the spot the player orders from. */
const customer = (s: NightStall, side: number, along: number, seed: number, role: NightPerson['role'] = 'customer'): NightPerson => {
  const [x, z] = place(s.x, s.z, s.yaw, side * along, 1.25); return { x, z, yaw: s.yaw + Math.PI, role, seed };
};

// ---- planning ---------------------------------------------------------------------------------------------
export interface MarketInput {
  /** 廟埕 outline (hamasen-art `templeForecourt`). */
  polygon: readonly P2[];
  /** Lantern poles and anything else a cart must not stand on: [x, z] with a clear radius. */
  avoid?: readonly { x: number; z: number; r: number }[];
  /** Outlines of the buildings around the forecourt; `temple` marks the temple itself. */
  buildings: readonly { polygon: readonly P2[]; temple?: boolean }[];
  /** Where visitors arrive (the temple card's approach): the banner goes over the edge that faces it. */
  approach?: P2;
  title?: string;
}
/** Stalls stand in rows with their backs to the forecourt edges that run along a side wing, facing the middle.
 * The edges in front of the temple and the open edges stay free: the way from the temple door to the street is the
 * middle of the forecourt, and no row is on it. */
export function planTempleMarket(input: MarketInput): NightSite | undefined {
  const poly = input.polygon, n = poly.length; if (n < 3) return undefined;
  const centre: [number, number] = [0, 0]; for (const [x, z] of poly) { centre[0] += x / n; centre[1] += z / n; }
  const temple = input.buildings.filter(b => b.temple), wings = input.buildings.filter(b => !b.temple);
  const edges = poly.map((a, i) => {
    const b = poly[(i + 1) % n], length = Math.hypot(b[0] - a[0], b[1] - a[1]), mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let nx = -(b[1] - a[1]) / (length || 1), nz = (b[0] - a[0]) / (length || 1);
    if (!inside([mid[0] + nx * .3, mid[1] + nz * .3], poly)) { nx = -nx; nz = -nz; } // inward
    const sacred = temple.some(t => toPolygon(mid, t.polygon) < 7), row = !sacred && wings.some(w => toPolygon(mid, w.polygon) < 5);
    return { a, b, length, mid, nx, nz, sacred, row };
  });
  // Runs of neighbouring row edges; a run may bend.
  const runs: number[][] = [], start = edges.findIndex((e, i) => e.row && !edges[(i + n - 1) % n].row);
  if (start < 0) return undefined;
  for (let k = 0, run: number[] | undefined; k < n; k++) { const i = (start + k) % n; if (edges[i].row) { if (!run) runs.push(run = []); run.push(i); } else run = undefined; }
  const lengths = runs.map(run => run.reduce((s, i) => s + edges[i].length, 0)), total = lengths.reduce((s, l) => s + l, 0);
  // Largest remainder: the six stalls are shared out by run length.
  const share = lengths.map(l => MARKET_STALLS.length * l / total), counts = share.map(Math.floor);
  for (let left = MARKET_STALLS.length - counts.reduce((s, c) => s + c, 0); left > 0; left--) { let best = 0; for (let i = 1; i < share.length; i++) if (share[i] - counts[i] > share[best] - counts[best]) best = i; counts[best]++; }
  const avoid = input.avoid ?? [], reach = Math.hypot(CART.halfWidth, CART.back);
  const at = (run: number[], s: number) => {
    for (const i of run) { const e = edges[i]; if (s <= e.length || i === run.at(-1)) { const t = Math.max(0, Math.min(1, s / e.length)); return { x: e.a[0] + (e.b[0] - e.a[0]) * t + e.nx * CART.inset, z: e.a[1] + (e.b[1] - e.a[1]) * t + e.nz * CART.inset, e }; } s -= e.length; }
    return undefined;
  };
  const stalls: NightStall[] = [], people: NightPerson[] = [];
  runs.forEach((run, r) => {
    for (let k = 0; k < counts[r]; k++) {
      const spec = MARKET_STALLS[stalls.length], base = (k + .5) * lengths[r] / counts[r];
      // Slide along the row until the cart is clear of the poles and of the people who stand here.
      for (const shift of [0, .6, -.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4]) {
        const p = at(run, base + shift); if (!p) continue;
        const stall = stallAt(spec, p.x, p.z, p.e.nx, p.e.nz);
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => place(stall.x, stall.z, stall.yaw, sx * CART.halfWidth, sz > 0 ? CART.front : -CART.back));
        if (!corners.every(c => inside(c, poly)) || !inside(stall.stand, poly)) continue;
        if (avoid.some(a => Math.hypot(a.x - stall.x, a.z - stall.z) < a.r + reach || Math.hypot(a.x - stall.stand[0], a.z - stall.stand[1]) < a.r + .4)) continue;
        if (stalls.some(o => Math.hypot(o.x - stall.x, o.z - stall.z) < 2 * reach + .6)) continue;
        stalls.push(stall); people.push(vendor(stall, stalls.length * 2), customer(stall, stalls.length % 2 ? 1 : -1, .85, stalls.length * 2 + 1));
        break;
      }
    }
  });
  if (!stalls.length) return undefined;
  // The banner hangs high over the open edge that faces the approach; its two posts stand near the ends of that edge.
  const open = edges.filter(e => !e.row && !e.sacred), gate = open.sort((p, q) => input.approach ? Math.hypot(p.mid[0] - input.approach[0], p.mid[1] - input.approach[1]) - Math.hypot(q.mid[0] - input.approach[0], q.mid[1] - input.approach[1]) : q.length - p.length)[0];
  const title = input.title ?? MARKET_TITLE;
  const post = (e: typeof edges[number], t: number): [number, number] => [e.a[0] + (e.b[0] - e.a[0]) * t + e.nx * .5, e.a[1] + (e.b[1] - e.a[1]) * t + e.nz * .5];
  return {
    id: MARKET_ID, kind: 'market', title, entry: { ...MARKET_ENTRY, title }, stalls, people,
    label: s => `點餐・${s.name}攤（示意）`, text: s => `在廟口夜市的${s.name}攤點了{item}。（示意）`,
    banner: gate && gate.length > 4 ? { title, note: '示意', a: post(gate, .14), b: post(gate, .86) } : undefined,
  };
}

export interface NightCard { name: string; kind?: string; openAt?: string; facts?: readonly string[]; summary?: string; poi?: { position?: readonly number[]; approach?: readonly number[]; buildingIds?: readonly string[] } }
/** Dishes the card itself names (「招牌為 A、B 與 C」). No prices; nothing is made up when the card names none. */
export function cardDishes(card: NightCard): string[] {
  for (const text of [...(card.facts ?? []), card.summary ?? '']) {
    const hit = /招牌(?:為|是|有)([^，。；（(]+)/.exec(text); if (!hit) continue;
    const items = hit[1].split(/[、與和及]/).map(s => s.trim()).filter(s => s.length > 0 && s.length <= 10);
    if (items.length) return items.slice(0, 4);
  }
  return [];
}
/** One fried-food cart at the door of every shop card that carries `openAt: "night"`. The cart stands beside the
 * card's approach, its back to the shop front, and the queue runs along the front away from the approach. */
export function planNightShops(cards: Readonly<Record<string, NightCard>>, buildings: readonly { id: string; polygon: readonly P2[] }[]): NightSite[] {
  const out: NightSite[] = [];
  for (const [id, card] of Object.entries(cards)) {
    if (card?.openAt !== 'night' || card.kind !== 'shop' || !card.name) continue;
    const raw = card.poi?.approach ?? card.poi?.position; if (!raw || raw.length < 2 || !raw.every(Number.isFinite)) continue;
    const door: [number, number] = [raw[0], raw.length > 2 ? raw[2] : raw[1]];
    // The shop front: the nearest outline edge of the card's own building, else of any building within 15 m.
    const own = buildings.filter(b => card.poi?.buildingIds?.includes(b.id)), pool = own.length ? own : buildings;
    let wall: { q: [number, number]; a: P2; b: P2; d: number; polygon: readonly P2[] } | undefined;
    for (const b of pool) for (let i = 0; i < b.polygon.length; i++) {
      const a = b.polygon[i], c = b.polygon[(i + 1) % b.polygon.length], q = onSegment(door, a, c), d = Math.hypot(q[0] - door[0], q[1] - door[1]);
      if (d < (wall?.d ?? (own.length ? Infinity : 15))) wall = { q, a, b: c, d, polygon: b.polygon };
    }
    let nx = 0, nz = 1, tx = 1, tz = 0, x = door[0], z = door[1], side = 1;
    if (wall) {
      const length = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]) || 1; tx = (wall.b[0] - wall.a[0]) / length; tz = (wall.b[1] - wall.a[1]) / length;
      nx = -tz; nz = tx; if (inside([wall.q[0] + nx * .3, wall.q[1] + nz * .3], wall.polygon)) { nx = -nx; nz = -nz; } // out of the building
      // The side with more shop front left, so the cart stays in front of its own shop.
      const along = (wall.q[0] - wall.a[0]) * tx + (wall.q[1] - wall.a[1]) * tz; side = length - along >= along ? 1 : -1;
      // Clear of the wall by the vendor's depth, and never nearer the street than the approach itself.
      const out = Math.max(CART.back + .15, inside(door, wall.polygon) ? 0 : wall.d);
      x = wall.q[0] + nx * out + tx * side * 2.2; z = wall.q[1] + nz * out + tz * side * 2.2;
    } else {
      const p = card.poi?.position, dx = p ? door[0] - p[0] : 0, dz = p ? door[1] - (p.length > 2 ? p[2] : p[1]) : 0, d = Math.hypot(dx, dz);
      if (d > .5) { nx = dx / d; nz = dz / d; tx = nz; tz = -nx; }
      x = door[0] + tx * 2.2; z = door[1] + tz * 2.2;
    }
    const dishes = cardDishes(card), stall = stallAt({ id: 'cart', name: card.name, items: dishes, look: SHOP_LOOK }, x, z, nx, nz);
    // The queue leaves the counter on the side away from the approach (local X of the cart, either way).
    const lx = (tx * side) * Math.cos(stall.yaw) - (tz * side) * Math.sin(stall.yaw) >= 0 ? 1 : -1;
    out.push({
      id, kind: 'shop', title: card.name, entry: { id: `order:${id}`, kind: 'order', title: card.name }, stalls: [stall],
      label: () => `點餐・${card.name}`, text: () => dishes.length ? `在${card.name}的攤車點了{item}。（示意）` : `在${card.name}的攤車點了一份。（示意）`,
      people: [vendor(stall, 1), ...[0, 1, 2, 3].map(k => customer(stall, lx, .85 + k * .72, k + 2, 'queue'))],
    });
  }
  return out;
}
/** 生活圖鑑 rows of the night sites: listed (greyed) by day too. */
export const nightLifeEntries = (sites: readonly NightSite[]): LifeEntry[] => sites.map(s => s.entry);
export function nightAmenityPoints(site: NightSite): AmenityPoint[] {
  return site.stalls.map(s => ({ id: s.id, kind: 'order', label: site.label(s), position: s.stand, radius: 2.2, entry: site.entry, items: s.items.length ? s.items : undefined, text: site.text(s) }));
}
/** Collision of a site: one box per cart (counter and vendor), a thin cylinder per customer and banner post. */
export function nightObstacles(site: NightSite, ground: (x: number, z: number) => number): Obstacle[] {
  const out: Obstacle[] = [];
  for (const s of site.stalls) {
    const [x, z] = place(s.x, s.z, s.yaw, 0, (CART.front - CART.back) / 2);
    out.push({ id: `night:${site.id}:${s.id}`, shape: 'box', center: [x, ground(s.x, s.z) + CART.height / 2, z], half: [CART.halfWidth, CART.height / 2, (CART.front + CART.back) / 2], yaw: s.yaw });
  }
  site.people.forEach((p, i) => { if (p.role !== 'vendor') out.push({ id: `night:${site.id}:person-${i}`, shape: 'cylinder', center: [p.x, ground(p.x, p.z) + .85, p.z], half: [.26, .85, .26] }); });
  if (site.banner) [site.banner.a, site.banner.b].forEach(([x, z], i) => out.push({ id: `night:${site.id}:post-${i}`, shape: 'cylinder', center: [x, ground(x, z) + 1.85, z], half: [.1, 1.85, .1] }));
  return out;
}

// ---- display ----------------------------------------------------------------------------------------------
const UP = new T.Vector3(0, 1, 0);
function painted(geometry: T.BufferGeometry, matrix: T.Matrix4, hex: string) {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix), count = g.getAttribute('position').count;
  const c = new T.Color(hex), colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
  g.setAttribute('color', new T.BufferAttribute(colors, 3));
  return g;
}
const SIGN_TEXTURE = 'night signs';
interface SignRect { u0: number; v0: number; u1: number; v1: number }
const SIGN = { width: 1024, cell: [512, 128], banner: [1024, 160] } as const;
/** One canvas for every sign of a site: stall names two to a row, the banner (if any) underneath. */
function signAtlas(site: NightSite) {
  const rows = Math.ceil(site.stalls.length / 2), height = rows * SIGN.cell[1] + (site.banner ? SIGN.banner[1] : 0);
  const rect = (x: number, y: number, w: number, h: number): SignRect => ({ u0: x / SIGN.width, u1: (x + w) / SIGN.width, v0: 1 - (y + h) / height, v1: 1 - y / height });
  const stalls = site.stalls.map((_, i) => rect((i % 2) * SIGN.cell[0], Math.floor(i / 2) * SIGN.cell[1], SIGN.cell[0], SIGN.cell[1]));
  const banner = site.banner ? rect(0, rows * SIGN.cell[1], SIGN.banner[0], SIGN.banner[1]) : undefined;
  let texture: T.CanvasTexture | undefined;
  const ctx = typeof document === 'undefined' ? null : Object.assign(document.createElement('canvas'), { width: SIGN.width, height }).getContext('2d');
  if (ctx) {
    ctx.textBaseline = 'middle';
    site.stalls.forEach((s, i) => {
      const x = (i % 2) * SIGN.cell[0], y = Math.floor(i / 2) * SIGN.cell[1], [w, h] = SIGN.cell;
      ctx.fillStyle = s.look.sign; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = s.look.ink; ctx.lineWidth = 5; ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
      ctx.fillStyle = s.look.ink; ctx.textAlign = 'center'; ctx.font = 'bold 76px "Noto Sans TC", sans-serif';
      ctx.fillText(s.name, x + w / 2, y + h / 2 + 3, w - 44);
    });
    if (site.banner) {
      const y = rows * SIGN.cell[1], [w, h] = SIGN.banner;
      ctx.fillStyle = '#a81f1a'; ctx.fillRect(0, y, w, h);
      ctx.strokeStyle = '#f6cf5a'; ctx.lineWidth = 8; ctx.strokeRect(10, y + 10, w - 20, h - 20);
      ctx.fillStyle = '#ffe9a8'; ctx.textAlign = 'center'; ctx.font = 'bold 82px "Noto Sans TC", sans-serif';
      ctx.fillText(site.banner.title, 30 + (w - 190) / 2, y + h / 2 + 3, w - 190);
      ctx.fillStyle = '#fff6dc'; ctx.fillRect(w - 148, y + h / 2 - 34, 116, 68);
      ctx.fillStyle = '#a81f1a'; ctx.font = 'bold 44px "Noto Sans TC", sans-serif';
      ctx.fillText(site.banner.note, w - 90, y + h / 2 + 2, 100);
    }
    texture = new T.CanvasTexture(ctx.canvas); texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4; texture.name = `${SIGN_TEXTURE} ${site.id}`;
  }
  return { stalls, banner, texture };
}
/** A sign face of w × h metres, readable from both sides. */
function signFaces(out: T.BufferGeometry[], matrix: T.Matrix4, w: number, h: number, y: number, z: number, thickness: number, r: SignRect) {
  for (const dir of [1, -1]) {
    const plane = new T.PlaneGeometry(w, h), uv = plane.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) > .5 ? r.u1 : r.u0, uv.getY(k) > .5 ? r.v1 : r.v0);
    if (dir < 0) plane.rotateY(Math.PI);
    plane.translate(0, y, z + dir * (thickness / 2 + .012));
    out.push(plane.toNonIndexed().applyMatrix4(matrix)); plane.dispose();
  }
}
const SKIN = ['#e3b996', '#d6a680', '#eac7a8', '#c9956f'], TOPS = ['#c8553d', '#3f6f9a', '#e0b84a', '#5a8a5e', '#8a5a9a', '#d98a5a', '#4a9aa0', '#e8e2d2', '#7a8a9a', '#b84a6a'], LEGS = ['#3b4a59', '#2f3540', '#5a5148', '#46566a'], HAIR = ['#2a2420', '#3a2c22', '#1f1f24', '#5a4a3a'];

/** Build the four meshes of one site. World-space geometry: the group itself stays at the origin. */
export function buildNightSite(site: NightSite, ground: (x: number, z: number) => number): T.Group {
  const group = new T.Group(); group.name = `Night market ${site.id}`; group.userData.visualOnly = true;
  const box = new T.BoxGeometry(1, 1, 1), wheel = new T.CylinderGeometry(.24, .24, .08, 8).rotateZ(Math.PI / 2), pot = new T.CylinderGeometry(1, 1, 1, 8), bulb = new T.IcosahedronGeometry(.07, 0);
  const torso = new T.CylinderGeometry(.17, .2, .62, 6), head = new T.IcosahedronGeometry(.15, 1), hair = new T.IcosahedronGeometry(.158, 0);
  const body: T.BufferGeometry[] = [], glow: T.BufferGeometry[] = [], faces: T.BufferGeometry[] = [], crowd: T.BufferGeometry[] = [];
  const atlas = signAtlas(site), m = new T.Matrix4(), local = new T.Matrix4(), q = new T.Quaternion(), tilt = new T.Quaternion();
  site.stalls.forEach((s, i) => {
    const frame = new T.Matrix4().compose(new T.Vector3(s.x, ground(s.x, s.z), s.z), q.setFromAxisAngle(UP, s.yaw), new T.Vector3(1, 1, 1));
    const part = (to: T.BufferGeometry[], geometry: T.BufferGeometry, hex: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, turn?: T.Quaternion) =>
      to.push(painted(geometry, m.multiplyMatrices(frame, local.compose(new T.Vector3(x, y, z), turn ?? tilt.identity(), new T.Vector3(sx, sy, sz))), hex));
    part(body, box, s.look.body, 0, .62, 0, 2, .8, .86);                    // cart body
    part(body, box, s.look.tarp, 0, .9, .44, 2.02, .14, .02);               // front stripe
    part(body, box, '#c9c5ba', 0, 1.045, 0, 2.14, .05, 1);                  // counter
    for (const side of [-1, 1]) part(body, wheel, '#2c2f33', side * 1.04, .24, -.05);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) part(body, box, '#6a6f73', sx * 1, 1.69, sz * .45, .05, 1.24, .05);
    // Striped tarp, sloping down to the customer side; the valance hangs from its front edge.
    for (let k = 0; k < 5; k++) part(body, box, k % 2 ? '#f4efe2' : s.look.tarp, (k - 2) * .52, 2.33, .1, .52, .05, 1.9, tilt.setFromAxisAngle(new T.Vector3(1, 0, 0), .1));
    part(body, box, s.look.tarp, 0, 2.13, 1.04, 2.6, .2, .03);
    part(body, box, '#3a2a22', 0, 2.62, 1, 2.06, .54, .05);                 // sign board
    part(body, pot, '#8d8f92', -.5, 1.18, -.05, .2, .22, .2);               // pot
    part(body, pot, '#c9a66b', .1, 1.14, .05, .22, .14, .22);               // steamer basket
    part(body, box, s.look.food, .62, 1.1, 0, .5, .06, .36);                // tray
    for (let k = 0; k < 5; k++) part(glow, bulb, k % 2 ? '#ffb056' : '#ffd27a', (k - 2) * .5, 2.02, 1.09);
    part(glow, box, '#fff0c4', 0, 1.98, .15, .16, .2, .16);                 // lamp under the tarp
    if (s.look.fryer) part(glow, box, '#ffcf8a', -.45, 1.3, .2, .7, .4, .4); // lit display case of fried food
    signFaces(faces, frame, 1.96, .49, 2.62, 1, .05, atlas.stalls[i]);
  });
  if (site.banner && atlas.banner) {
    const { a, b } = site.banner, span = Math.hypot(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const base = Math.max(ground(a[0], a[1]), ground(b[0], b[1])), yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]), width = Math.min(5, span - .6);
    for (const [x, z] of [a, b]) body.push(painted(box, m.compose(new T.Vector3(x, ground(x, z) + 1.85, z), q.identity(), new T.Vector3(.14, 3.7, .14)), '#7a2a22'));
    const frame = new T.Matrix4().compose(new T.Vector3(mx, base, mz), q.setFromAxisAngle(UP, yaw), new T.Vector3(1, 1, 1));
    body.push(painted(box, m.multiplyMatrices(frame, local.compose(new T.Vector3(0, 3.62, 0), tilt.identity(), new T.Vector3(span, .07, .07))), '#7a2a22'));
    body.push(painted(box, m.multiplyMatrices(frame, local.compose(new T.Vector3(0, 3.16, 0), tilt.identity(), new T.Vector3(width + .1, .88, .06))), '#5a1a16'));
    signFaces(faces, frame, width, width * SIGN.banner[1] / SIGN.banner[0], 3.16, 0, .06, atlas.banner);
    for (let k = 0; k < 7; k++) glow.push(painted(bulb, m.multiplyMatrices(frame, local.compose(new T.Vector3((k - 3) * span / 7, 3.5, 0), tilt.identity(), new T.Vector3(1.3, 1.3, 1.3))), k % 2 ? '#ff8652' : '#ffd076'));
  }
  for (const p of site.people) {
    const tall = .94 + (p.seed * 37 % 11) / 100, frame = new T.Matrix4().compose(new T.Vector3(p.x, ground(p.x, p.z), p.z), q.setFromAxisAngle(UP, p.yaw), new T.Vector3(tall, tall, tall));
    const part = (geometry: T.BufferGeometry, hex: string, y: number, z = 0, sx = 1, sy = 1, sz = 1) => crowd.push(painted(geometry, m.multiplyMatrices(frame, local.compose(new T.Vector3(0, y, z), tilt.identity(), new T.Vector3(sx, sy, sz))), hex));
    part(box, LEGS[p.seed % LEGS.length], .4, 0, .3, .8, .2);
    part(torso, p.role === 'vendor' ? '#f1ead8' : TOPS[(p.seed * 7 + 3) % TOPS.length], 1.11, 0, 1, 1, .7);
    part(head, SKIN[p.seed % SKIN.length], 1.58);
    part(hair, HAIR[(p.seed * 5 + 1) % HAIR.length], 1.62, -.035);
  }
  for (const g of [box, wheel, pot, bulb, torso, head, hair]) g.dispose();
  const add = (name: string, parts: T.BufferGeometry[], material: T.Material) => {
    const geometry = parts.length ? mergeGeometries(parts, false) : null; parts.forEach(g => g.dispose());
    if (!geometry) { material.dispose(); return; }
    const mesh = new T.Mesh(geometry, material); mesh.name = `${group.name} ${name}`; mesh.castShadow = false; mesh.receiveShadow = false; group.add(mesh);
  };
  add('carts', body, new T.MeshStandardMaterial({ name: 'Night market carts', vertexColors: true, roughness: .82, emissive: '#4a2e16' }) /* lit by their own bulbs */);
  add('lights', glow, new T.MeshStandardMaterial({ name: 'Night market lights', vertexColors: true, emissive: '#ffc37a', emissiveIntensity: 1.6, roughness: .45 }));
  add('signs', faces, new T.MeshStandardMaterial({ name: 'Night market signs', color: atlas.texture ? '#ffffff' : '#b3261e', map: atlas.texture ?? null, emissiveMap: atlas.texture ?? null, emissive: atlas.texture ? '#ffffff' : '#5a130f', emissiveIntensity: .85, roughness: .6 }));
  add('people', crowd, new T.MeshStandardMaterial({ name: 'Night market people', vertexColors: true, roughness: .85, emissive: '#2e1c0e' }));
  group.userData.people = site.people.length; group.userData.stalls = site.stalls.length;
  return group;
}
/** Visible meshes and triangles under a root, instances counted. */
export function nightStats(root: T.Object3D) {
  let meshes = 0, triangles = 0;
  root.traverse(o => {
    if (!(o instanceof T.Mesh) || !o.visible) return;
    const g = o.geometry as T.BufferGeometry, count = (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    meshes++; triangles += count * (o instanceof T.InstancedMesh ? o.count : 1);
  });
  return { meshes, triangles };
}

// ---- runtime ----------------------------------------------------------------------------------------------
export interface NightMarketPorts {
  /** The scene; the night group is added to it and removed from it. */
  root: T.Object3D;
  ground(x: number, z: number): number;
  addObstacles(specs: readonly Obstacle[]): void;
  removeObstacles(ids: readonly string[]): void;
  register(group: string, points: readonly AmenityPoint[]): void;
  unregister(group: string): void;
  /** Material conversion of the game (toon); no outlines and no shadows are added. */
  prepare?(group: T.Object3D): void;
}
export const nightGroupId = (site: NightSite) => `night:${site.id}`;
/** Call `sync` with the current time of day whenever it may have changed (every frame is fine: it only compares). */
export class NightMarket {
  private live?: { group: T.Group; obstacles: Obstacle[] };
  constructor(readonly sites: readonly NightSite[], private ports: NightMarketPorts) {}
  get active() { return !!this.live; }
  get group() { return this.live?.group; }
  get obstacles(): readonly Obstacle[] { return this.live?.obstacles ?? []; }
  /** Returns true when the night sites were just made or just released. */
  sync(preset: string) {
    const night = preset === 'night' && this.sites.length > 0;
    if (night === !!this.live) return false;
    if (night) this.open(); else this.close();
    return true;
  }
  private open() {
    const group = new T.Group(); group.name = 'Night market'; group.userData.visualOnly = true;
    const obstacles: Obstacle[] = [];
    for (const site of this.sites) { group.add(buildNightSite(site, this.ports.ground)); obstacles.push(...nightObstacles(site, this.ports.ground)); }
    this.ports.prepare?.(group);
    this.ports.root.add(group); this.ports.addObstacles(obstacles);
    for (const site of this.sites) this.ports.register(nightGroupId(site), nightAmenityPoints(site));
    this.live = { group, obstacles };
  }
  private close() {
    const live = this.live; if (!live) return;
    this.live = undefined;
    for (const site of this.sites) this.ports.unregister(nightGroupId(site));
    this.ports.removeObstacles(live.obstacles.map(o => o.id));
    live.group.removeFromParent();
    live.group.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      o.geometry.dispose();
      // Only the sign canvas is this site's own texture; a converted material also holds shared ones (the toon ramp).
      for (const material of Array.isArray(o.material) ? o.material : [o.material]) { const map = (material as T.MeshStandardMaterial).map; if (map?.name.startsWith(SIGN_TEXTURE)) map.dispose(); material.dispose(); }
    });
  }
  /** Someone standing where a cart or a customer has just appeared: the free spot in front of that stall. */
  blockedAt(x: number, z: number, pad = .4): [number, number] | undefined {
    for (const site of this.live ? this.sites : []) for (const s of site.stalls) {
      const dx = x - s.x, dz = z - s.z, lx = dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw), lz = dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw);
      if (Math.abs(lx) < CART.halfWidth + pad && lz > -CART.back - pad && lz < CART.front + pad) return s.stand;
      if (site.people.some(p => p.role !== 'vendor' && Math.hypot(p.x - x, p.z - z) < .26 + pad) && Math.hypot(s.stand[0] - x, s.stand[1] - z) < 5) return s.stand;
    }
    return undefined;
  }
  stats() { return { active: this.active, sites: this.sites.length, stalls: this.sites.reduce((n, s) => n + s.stalls.length, 0), people: this.sites.reduce((n, s) => n + s.people.length, 0), ...(this.live ? nightStats(this.live.group) : { meshes: 0, triangles: 0 }) }; }
  dispose() { this.close(); }
}

export interface NightSitesInput {
  /** hamasen-art `templeForecourt(context.hamasen)`. */
  forecourt?: { polygon?: readonly P2[]; poles: readonly P2[] };
  /** District buildings (structure.context.background and landmarks). */
  buildings: readonly { id: string; polygon: readonly P2[]; facade?: string }[];
  /** campus-info `buildings`. */
  cards: Readonly<Record<string, NightCard>>;
  /** Places where a character stands (NPC posts): kept clear by r. */
  keep?: readonly { x: number; z: number; r: number }[];
}
/** Every night site of the district: the temple forecourt market and one cart per `openAt: "night"` shop card. */
export function nightSites(input: NightSitesInput): NightSite[] {
  const out: NightSite[] = [], polygon = input.forecourt?.polygon;
  if (polygon) {
    const near = input.buildings.filter(b => b.polygon.some(p => toPolygon(p, polygon) < 12) || polygon.some(p => toPolygon(p, b.polygon) < 12));
    const temple = near.filter(b => b.facade === 'temple').map(b => b.id);
    const card = Object.values(input.cards).find(c => c.kind === 'landmark' && c.poi?.buildingIds?.some(id => temple.includes(id))), at = card?.poi?.approach;
    const site = planTempleMarket({
      polygon, buildings: near.map(b => ({ polygon: b.polygon, temple: temple.includes(b.id) })), title: input.cards[MARKET_ID]?.name,
      avoid: [...(input.forecourt?.poles ?? []).map(([x, z]) => ({ x, z, r: .5 })), ...(input.keep ?? [])],
      approach: at && at.length > 2 ? [at[0], at[2]] : undefined,
    });
    if (site) out.push(site);
  }
  out.push(...planNightShops(input.cards, input.buildings));
  return out;
}
