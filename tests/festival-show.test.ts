import { describe, expect, it } from 'vitest';
import { emptyFestival, SHOW_MS, type FestivalState } from '../src/festival/state';
import { BURST_S, RISE_S, shellsAt, showPlan, SLOTS } from '../src/festival/show';
import { buildPlace, buildTree, festivalObstacles, festiveYear, PLACES, SEA_BENCHES, seaSeats, TREE } from '../src/festival/scenery';
import * as T from 'three';
import { Festival } from '../src/festival/festival';
import { Costume } from '../src/festival/costume';
import { LAUNCH } from '../src/festival/show';
import zones from '../public/data/story-zones.json';
import { Fireworks } from '../src/festival/effects';

const zero = 1_800_000_000_000, state: FestivalState = { ...emptyFestival(), rev: 3, theme: 'newyear', seed: 99, zeroAt: zero };
describe('節慶 fireworks and scenery', () => {
  it('the same seed and time give the same shells everywhere, another seed another show', () => {
    expect(shellsAt(state, zero + 30_000)).toEqual(shellsAt(structuredClone(state), zero + 30_000));
    expect(shellsAt({ ...state, seed: 100 }, zero + 30_000)).not.toEqual(shellsAt(state, zero + 30_000));
  });
  it('fills the 75 seconds without an empty sky or more shells than slots, and ends in time', () => {
    const plan = showPlan(99); expect(plan.at(-1)!.at + RISE_S + BURST_S).toBeLessThanOrEqual(SHOW_MS / 1000);
    let peak = 0; for (const seed of [1, 2, 3, 99]) for (let t = 2500; t < SHOW_MS - 6000; t += 100) { const all = shellsAt({ ...state, seed }, zero + t), n = all.length; peak = Math.max(peak, n); if (t > 3000) expect(all.filter(s => s.kind > 3 || s.age > RISE_S && s.age < RISE_S + 2.6).length, `seed ${seed} at ${t}`).toBeGreaterThan(0); }
    expect(peak).toBeGreaterThan(7); expect(peak).toBeLessThanOrEqual(SLOTS);
    expect(shellsAt(state, zero - 1)).toEqual([]); expect(shellsAt(state, zero + SHOW_MS)).toEqual([]);
  });
  it('a player\'s shot keeps its place in a full sky; reduced motion halves the show', () => {
    const t = zero + 66_000, shot = { at: t - 2000, by: 'me', color: 1, pattern: 'heart', site: 0 } as const;
    expect(shellsAt({ ...state, shots: [shot] }, t)[0]).toMatchObject({ own: 'me', kind: 2 });
    expect(shellsAt(state, t, true).length).toBeLessThan(shellsAt(state, t).length);
  });
  it('a shell keeps its slot when an earlier one ends, and one without a slot never appears half-way', () => {
    const f = new Fireworks('C'), shell = (i: number, age: number) => ({ id: `s${i}`, x: i, y: 90, z: 0, age, kind: 0, size: 30, color: 0, second: 1, seed: .5 }), slots = () => (f.points.material.uniforms.uShell.value as T.Vector4[]).map(v => v.w < 0 ? -1 : v.x);
    f.update([shell(1, 1), shell(2, .5)], 600, false); const at = slots().indexOf(2); f.update([shell(2, .6)], 600, false); expect(slots().indexOf(2)).toBe(at); expect(slots()).not.toContain(1);
    const many = Array.from({ length: SLOTS + 1 }, (_, i) => shell(i + 2, 1)); f.update(many, 600, false); expect(slots()).not.toContain(SLOTS + 2); f.update(many.slice(1), 600, false); expect(slots()).not.toContain(SLOTS + 2);
  });
  it('two people with the same pattern within five seconds make one large joint firework', () => {
    const a = { at: zero, by: 'a', color: 1, pattern: 'heart', site: 0 } as const, idle = { ...state, zeroAt: undefined }, at = (shots: FestivalState['shots']) => shellsAt({ ...idle, shots }, zero + 4000);
    expect(at([a, { ...a, by: 'b', at: zero + 2000 }]).map(s => s.size)).toEqual([38, 58, 54, 34]);
    for (const other of [{ ...a, at: zero + 2000 }, { ...a, by: 'b', pattern: 'star' as const, at: zero + 2000 }]) expect(at([a, other])).toHaveLength(2);
  });
  it('a snowball flies in an arc, strikes the first other person in its way and never its thrower', () => {
    const c = new Costume('xmas'), head = (id: string, z: number) => { const bone = new T.Object3D(); bone.position.set(0, 1.3, z); return { id, name: id, bone, shown: true }; }, heads = [head('a', 0), head('b', -5), head('c', -7)];
    const run = (by: string, yaw: number) => { c.throw(by, 0, 1.35, 0, yaw); const hits = []; for (let i = 0; i < 90; i++) hits.push(...c.fly(1 / 30, heads, () => 0)); return hits; };
    expect(run('a', 0).map(h => h.head?.id)).toEqual(['b']); const miss = run('a', Math.PI); expect(miss).toHaveLength(1); expect(miss[0].head).toBeUndefined(); expect(miss[0].point.z).toBeGreaterThan(6); expect(c.balls.visible).toBe(false);
    c.dress(heads); expect(c.hats.count).toBe(3); c.dispose();
  });
  it('stays inside its budget: two calls for the tree, two for a place, under 10k triangles', () => {
    let worst = 0;
    for (const theme of ['xmas', 'newyear'] as const) { const tree = buildTree(theme, 0); for (const p of PLACES) { const b = buildPlace(p, theme, 0, 2027, () => 0); worst = Math.max(worst, [tree.mesh, b.mesh].reduce((n, m) => n + (m ? (m.geometry as T.BufferGeometry).getAttribute('position').count / 3 : 0), 0)); } }
    expect(worst).toBeLessThan(9000);
  });
  it('welcomes the coming year, and closes nothing off', () => {
    expect(festiveYear(Date.parse('2026-12-31T15:59:59Z'))).toBe(2027); expect(festiveYear(Date.parse('2026-12-31T16:00:00Z'))).toBe(2027);
    expect(festivalObstacles('off', () => 0)).toEqual([]);
    const ids = festivalObstacles('xmas', () => 0).map(o => o.id); expect(new Set(ids).size).toBe(ids.length); expect(ids).toContain('festival:tree');
    // A person fits between the tree and the gift beside it.
    const [gx, gz] = PLACES[0].gift; expect(Math.hypot(gx - TREE.x, gz - TREE.z) - 1.95 - .43 * Math.SQRT2).toBeGreaterThan(.7);
  });
  it('nothing of 跨年 stands between a seat on the sea wall and the fireworks', () => {
    // The lawn is level to z 479 and falls 0.9 m to z 482 (artifacts/v22/qa/shore.py).
    const ground = (_x: number, z: number) => z < 479 ? -.35 : z > 482 ? -1.25 : -.35 - (z - 479) * .3;
    const old = Object.entries(zones.seats).filter(([id]) => id.startsWith('seawall-')).map(([, s]) => s.foot), seats = seaSeats();
    expect(old).toHaveLength(3); expect(seats).toHaveLength(4);
    const things = festivalObstacles('newyear', ground).filter(o => o.id.startsWith('festival:seawall:') && !o.id.includes(':bench'));
    expect(things.length).toBeGreaterThan(5);
    for (const [x, z] of [...old, ...seats.map(s => s.seat.foot), [-324.6, 475.4]] as [number, number][]) {
      const eye = ground(x, z) + 1.15, az = Math.atan2(LAUNCH[0].z - z, LAUNCH[0].x - x);
      for (const o of things) {
        const dx = o.center[0] - x, dz = o.center[2] - z, d = Math.hypot(dx, dz) - o.half[0], up = Math.atan2(o.center[1] + o.half[1] - eye, d) * 180 / Math.PI;
let off = Math.abs(Math.atan2(dz, dx) - az); if (off > Math.PI) off = 2 * Math.PI - off;
        const own = x < -324; // the new seats, and where the way to them ends
        if (!own) expect(up, `${o.id} from ${x},${z}`).toBeLessThan(10); // the old seats look over all of it
        else expect(off, `${o.id} from ${x},${z}`).toBeGreaterThan(Math.PI / 6); // the new ones have it beside them
      }
    }
    // The four seats look at the main launch and leave room for four people.
    for (const { seat } of seats) { const f = [-Math.sin(seat.yaw), -Math.cos(seat.yaw)], d = [LAUNCH[0].x - seat.foot[0], LAUNCH[0].z - seat.foot[1]]; expect((f[0] * d[0] + f[1] * d[1]) / Math.hypot(...d)).toBeGreaterThan(.99); }
    for (const a of seats) for (const b of seats) if (a !== b) expect(Math.hypot(a.seat.foot[0] - b.seat.foot[0], a.seat.foot[1] - b.seat.foot[1])).toBeGreaterThan(.9);
    expect(SEA_BENCHES).toHaveLength(2);
  });
  it('moves someone away from a bench that appears on them, and only from there', () => {
    const f = Object.create(Festival.prototype) as Festival; Object.assign(f, { live: { theme: 'newyear' } });
    const [x, z] = f.blockedAt(-326.6, 475.85)!; expect(f.blockedAt(x, z)).toBeUndefined(); expect(z).toBeLessThan(479);
    for (const { seat } of seaSeats()) { const out = f.blockedAt(...seat.foot) ?? seat.foot; expect(f.blockedAt(...(out as [number, number]))).toBeUndefined(); }
    expect(f.blockedAt(-324.6, 475.4)).toBeUndefined(); // where the way to the sea wall ends
  });
});
