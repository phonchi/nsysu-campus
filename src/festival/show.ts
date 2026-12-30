/** The fireworks as a function of the room's state and the shared clock: every browser computes the same shells. No rendering. */
import { runningShow, PARTY_MS, SHOW_MS, SHOT_LIFE_MS, type FestivalState, type Pattern, type Shot } from './state.ts';

/** Drawn at once; the players' own shots come first. */
export const SLOTS = 36;
export const RISE_S = 1.5, BURST_S = 3.4;
/** `age`: seconds since launch. `kind` indexes the shader's shapes; 4 is confetti over a gift box, 5 a fountain on the water, 6 a
 * snowball that hit something. */
export interface Shell { id: string; x: number; y: number; z: number; age: number; kind: number; size: number; color: number; second: number; seed: number; own?: string }
export const KIND: Record<Pattern, number> = { peony: 0, star: 1, heart: 2, willow: 3 };
export const CONFETTI = 4, FOUNTAIN = 5, SPLAT = 6;
export const TREE = { x: -49, z: 107, height: 9, radius: 2.4 } as const;
/** Two people, the same pattern within this time: the second shot becomes a joint one. */
export const JOINT_MS = 5000;
/** Over the strait, off the sea wall, the beach road and the beach (schematic). */
export const LAUNCH: readonly { name: string; x: number; z: number }[] = [
  { name: '海堤外海', x: -455, z: 560 }, { name: '西子灣外海', x: -500, z: 330 }, { name: '沙灘外海', x: -480, z: 130 },
];

export function random(seed: number) {
  let a = seed >>> 0;
  return () => { a = a + 0x6d2b79f5 >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
interface Cue { at: number; site: number; kind: number; color: number; second: number; dx: number; y: number; size: number; seed: number }
const plans = new Map<number, Cue[]>();
/** 75 s without a dark moment: volleys in turn (a pair, a fan along the shore, a ring in a ring, shapes, fountains on the
 * water) and a last quarter in which they overlap. `at` is the launch, in seconds after zero. */
export function showPlan(seed: number): readonly Cue[] {
  const known = plans.get(seed); if (known) return known;
  const r = random(seed), out: Cue[] = [], end = SHOW_MS / 1000 - RISE_S - BURST_S, colour = () => Math.floor(r() * 6);
  const cue = (at: number, kind: number, dx: number, y: number, size: number, color: number, second = colour(), site = 0) => { if (at < end) out.push({ at, site, kind, color, second, dx, y, size, seed: r() }); };
  for (let at = 0, i = 0; at < end; i++) {
    const finale = at > end * .76, site = i % 4 === 3 ? 1 + Math.floor(r() * 2) : 0, volley = i === 0 ? 1 : finale ? [1, 2, 0, 1, 4][i % 5] : [0, 2, 1, 3, 4, 0, 2, 5][i % 8], c = colour(), dx = (r() - .5) * 80, y = 84 + r() * 34;
    if (volley === 0) { cue(at, 0, dx - 26, y, 34 + r() * 8, c, c, site); cue(at + .35, r() < .5 ? 0 : 3, dx + 26, y + 14, 36 + r() * 8, colour(), 1, site); }
    else if (volley === 1) for (let k = -2; k <= 2; k++) cue(at + Math.abs(k) * .16, 0, k * 36, 104 - Math.abs(k) * 12, 26, (c + Math.abs(k)) % 5, (c + 1) % 5);
    else if (volley === 2) { cue(at, 0, dx, y + 8, 46, c, c, site); cue(at + .12, 0, dx, y + 8, 24, (c + 2) % 5, 1, site); }
    else if (volley === 3) { const kind = r() < .5 ? 1 : 2; cue(at, kind, dx - 34, y + 4, 32, c); cue(at + .5, kind, dx + 34, y + 12, 32, (c + 1) % 6); }
    else if (volley === 4) { for (let k = -2; k <= 2; k++) cue(at, FOUNTAIN, k * 30, 1, 30 - Math.abs(k) * 5, c, 5); cue(at + .5, 3, dx, 122, 44, 1, 5); }
    else for (let k = 0; k < 3; k++) cue(at + k * .4, 3, dx + (k - 1) * 48, y + k * 10, 42, 1, 5, site);
    at += finale ? .8 : at < 8 ? 1.4 : 1.05 + r() * .4;
  }
  out.sort((p, q) => p.at - q.at);
  if (plans.size > 8) plans.clear();
  plans.set(seed, out);
  return out;
}

/** The earlier shot of another person that makes `x` a joint one. */
export const jointWith = (shots: readonly Shot[], x: Shot) => shots.find(o => o.by !== x.by && o.pattern === x.pattern && (o.at < x.at || o.at === x.at && o.by < x.by) && x.at - o.at <= JOINT_MS);
/** Shells in the air at `now`. `calm` (reduced motion): the show at half density. */
export function shellsAt(s: FestivalState, now: number, calm = false): Shell[] {
  const out: Shell[] = [];
  if (s.theme === 'xmas' && s.foundAt !== undefined && now >= s.foundAt && now < s.foundAt + PARTY_MS) {
    const t = (now - s.foundAt) / 1000;
    for (let i = 0; i < 20; i++) { const age = t - (i < 10 ? i * .09 : 1.4 + (i - 10) * .75), a = i * 2.4; if (age >= 0 && age < 2.6) out.push({ id: `party:${s.foundAt}:${i}`, x: TREE.x + Math.cos(a) * 3.4, y: 2.4 + i % 4 * 1.9, z: TREE.z + Math.sin(a) * 3.4, age, kind: CONFETTI, size: 6, color: i % 6, second: 1, seed: .5 }); }
  }
  for (const x of s.shots) {
    const age = (now - x.at) / 1000; if (age < 0 || age * 1000 >= SHOT_LIFE_MS || age > RISE_S + BURST_S) continue;
    const place = LAUNCH[x.site], r = random(x.at % 4294967296 ^ x.color * 7919), dx = (r() - .5) * 60;
    out.push({ id: `shot:${x.by}:${x.at}`, x: place.x, y: 78 + r() * 26, z: place.z + dx, age, kind: KIND[x.pattern], size: 38, color: x.color, second: (x.color + 2) % 6, seed: r(), own: x.by });
    if (jointWith(s.shots, x)) {
      // Larger, with a golden ring of willow behind it, for whoever fired second.
      const own = out[out.length - 1]; own.size = 58; own.y += 16;
      out.push({ ...own, id: `${own.id}:joint`, kind: 3, size: 54, color: 1, second: 5, own: undefined }, { ...own, id: `${own.id}:base`, y: 1, kind: FOUNTAIN, size: 34, second: 5, own: undefined });
    }
  }
  const show = runningShow(s, now);
  if (show?.phase === 'show') {
    const t = (now - show.zeroAt) / 1000;
    showPlan(s.seed ^ show.zeroAt % 4294967296).forEach((c, i) => {
      const age = t - c.at; if (age < 0 || age > RISE_S + BURST_S || calm && i % 2) return;
      out.push({ id: `show:${show.zeroAt}:${i}`, x: LAUNCH[c.site].x, y: c.y, z: LAUNCH[c.site].z + c.dx, age, kind: c.kind, size: c.size, color: c.color, second: c.second, seed: c.seed });
    });
  }
  return out;
}
