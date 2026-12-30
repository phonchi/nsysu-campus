import { describe, expect, it } from 'vitest';
import * as F from '../src/festival/state';

const T0 = Date.UTC(2026, 11, 20, 4); // 12:00 in Taipei
const run = (s: F.FestivalState, op: F.FestivalOp, now: number, by = 'a', baseRev = s.rev) => F.applyFestival(s, op, { now, by, baseRev, seed: 7 });
const ok = (s: F.FestivalState, op: F.FestivalOp, now: number, by?: string) => { const r = run(s, op, now, by); if ('refused' in r) throw new Error(r.refused); return r.state; };
const xmas = ok(F.emptyFestival(), { op: 'theme', theme: 'xmas' }, T0), party = ok(F.emptyFestival(), { op: 'theme', theme: 'newyear' }, T0);

describe('節慶 rules', () => {
  it('knows the festival days by the Taipei calendar', () => {
    const at = (iso: string) => F.season(Date.parse(iso));
    expect(at('2026-12-14T15:59:59Z')).toBeUndefined(); expect(at('2026-12-14T16:00:00Z')).toBe('xmas');
    expect(at('2026-12-26T15:59:59Z')).toBe('xmas'); expect(at('2026-12-26T16:00:00Z')).toBe('newyear');
    expect(at('2027-01-02T15:59:59Z')).toBe('newyear'); expect(at('2027-01-02T16:00:00Z')).toBeUndefined();
    expect(F.newYearMidnight(Date.parse('2026-12-31T10:00:00Z'))).toBe(Date.parse('2026-12-31T16:00:00Z'));
    expect(F.newYearMidnight(Date.parse('2026-12-30T15:59:00Z'))).toBeUndefined(); // still 12/30 in Taipei
    expect(F.newYearMidnight(Date.parse('2026-12-31T16:00:00Z'))).toBeUndefined();
  });
  it('switches themes once: a request made on an old state, or too soon after the last switch, is refused', () => {
    expect(xmas).toMatchObject({ rev: 1, theme: 'xmas', sky: 'night', seed: 7 });
    expect(run(xmas, { op: 'theme', theme: 'off' }, T0 + 9000, 'b', 0)).toEqual({ refused: 'stale' });
    expect(run(xmas, { op: 'theme', theme: 'off' }, T0 + 4999)).toEqual({ refused: 'cooldown' });
    expect(run(xmas, { op: 'theme', theme: 'xmas' }, T0 + 9000)).toEqual({ refused: 'done' });
    expect(ok(xmas, { op: 'theme', theme: 'off' }, T0 + 5000)).toMatchObject({ rev: 2, theme: 'off', sky: 'day' });
    expect(run(F.emptyFestival(), { op: 'light' }, T0)).toEqual({ refused: 'theme' });
  });
  it('finding the third gift starts the party; the gifts can be hidden again after it', () => {
    let s = xmas; for (const index of [0, 1]) s = ok(s, { op: 'gift', index }, T0 + index); expect(s.foundAt).toBeUndefined(); s = ok(s, { op: 'gift', index: 2 }, T0 + 5); expect(s.foundAt).toBe(T0 + 1505);
    expect(F.parseFestival(JSON.parse(JSON.stringify(s)))).toEqual(s); expect(run(s, { op: 'hide' }, T0 + 3000)).toEqual({ refused: 'busy' });
    const again = ok(s, { op: 'hide' }, T0 + 20_000); expect(again.gifts).toBe(0); expect(again.foundAt).toBeUndefined(); expect(run(again, { op: 'hide' }, T0 + 21_000)).toEqual({ refused: 'done' });
  });
  it('snowballs and wishes are passed on, not kept, and cannot carry anything odd', () => {
    const ball = { op: 'snowball', x: 1.5, y: 1.3, z: -4, yaw: 2 } as const; expect(F.parseOp({ ...ball, extra: 1 })).toEqual(ball); expect(ok(xmas, ball, T0)).toBe(xmas); expect(ok(xmas, { op: 'wish', index: 1 }, T0)).toBe(xmas); expect(run(party, ball, T0)).toEqual({ refused: 'theme' });
    for (const bad of [{ ...ball, x: 1e9 }, { ...ball, yaw: NaN }, { op: 'wish', index: 10 }, { op: 'wish', index: -1 }]) expect(F.parseOp(bad)).toBeNull(); expect(F.parseOp({ op: 'wish', index: 9 })).toEqual({ op: 'wish', index: 9 });
  });
  it('a friend\'s shot does not make a switch stale; the light changes at most once in 1.5 s; midnight survives a switch', () => {
    const shot = ok(party, { op: 'firework', color: 1, pattern: 'peony', site: 0 }, T0 + 6000);
    expect('state' in run(shot, { op: 'theme', theme: 'xmas' }, T0 + 6010, 'b', 1)).toBe(true);
    const day = ok(xmas, { op: 'sky', sky: 'day' }, T0 + 10); expect(run(day, { op: 'sky', sky: 'night' }, T0 + 1000)).toEqual({ refused: 'cooldown' }); expect(ok(day, { op: 'sky', sky: 'night' }, T0 + 1510).sky).toBe('night');
    const midnight = Date.parse('2026-12-31T16:00:00Z'), set = ok(party, { op: 'countdown', when: 'midnight' }, midnight - 9e5);
    expect(ok(set, { op: 'theme', theme: 'xmas' }, midnight - 8e5).midnightAt).toBe(midnight);
  });
  it('聖誕: the tree is lit once, ornaments fill sixteen places, each gift opens once', () => {
    let s = ok(xmas, { op: 'light' }, T0 + 1);
    expect(s.litAt).toBe(T0 + 1501); expect(run(s, { op: 'light' }, T0 + 2)).toEqual({ refused: 'done' });
    for (let i = 0; i < 18; i++) s = ok(s, { op: 'ornament', color: i % 6, shape: i % 3 }, T0 + 10 + i);
    expect(s.ornaments).toHaveLength(16); expect(s.ornaments.at(-1)).toEqual({ color: 5, shape: 2 });
    s = ok(s, { op: 'gift', index: 2 }, T0 + 50); expect(s.gifts).toBe(4); expect(run(s, { op: 'gift', index: 2 }, T0 + 51)).toEqual({ refused: 'done' });
    expect(run(s, { op: 'countdown', when: 'now' }, T0 + 52)).toEqual({ refused: 'theme' });
  });
  it('跨年: a countdown gives thirteen seconds, locks theme and sky, and ends after the show', () => {
    const s = ok(party, { op: 'countdown', when: 'now' }, T0), zero = T0 + 13_000;
    expect(F.runningShow(s, T0)).toEqual({ zeroAt: zero, phase: 'count' }); expect(F.runningShow(s, zero)).toEqual({ zeroAt: zero, phase: 'show' });
    expect(F.runningShow(s, zero + F.SHOW_MS)).toBeUndefined();
    for (const op of [{ op: 'theme', theme: 'off' }, { op: 'sky', sky: 'day' }, { op: 'countdown', when: 'now' }] as const) expect(run(s, op, zero + 9000)).toEqual({ refused: 'busy' });
    const day = ok(ok(party, { op: 'sky', sky: 'day' }, T0 + 1), { op: 'countdown', when: 'now' }, T0 + 2);
    expect(F.festivalSky(day, T0 + 100)).toBe('night'); expect(F.festivalSky(day, T0 + 200_000)).toBe('day'); expect(F.festivalSky(F.emptyFestival(), T0)).toBeUndefined();
  });
  it('the real midnight survives a rehearsal, and a countdown started just before it is the real one', () => {
    const midnight = Date.parse('2026-12-31T16:00:00Z'), eve = midnight - 3_600_000;
    expect(run(party, { op: 'countdown', when: 'midnight' }, T0)).toEqual({ refused: 'date' });
    let s = ok(party, { op: 'countdown', when: 'midnight' }, eve); expect(s.midnightAt).toBe(midnight); expect(F.runningShow(s, eve)).toBeUndefined();
    s = ok(s, { op: 'countdown', when: 'now' }, eve + 1000); expect(F.runningShow(s, eve + 2000)?.zeroAt).toBe(eve + 14_000);
    expect(run(s, { op: 'countdown', when: 'now' }, midnight - 90_000)).toEqual({ refused: 'done' });
    expect(ok(party, { op: 'countdown', when: 'now' }, midnight - 90_000)).toMatchObject({ midnightAt: midnight }); expect(ok(party, { op: 'countdown', when: 'now' }, midnight - 90_000).zeroAt).toBeUndefined();
    const rehearsing = ok(party, { op: 'countdown', when: 'now' }, midnight - 110_000); expect(ok(rehearsing, { op: 'countdown', when: 'midnight' }, midnight - 60_000).midnightAt).toBe(midnight);
    expect(F.runningShow(s, midnight - 5000)).toEqual({ zeroAt: midnight, phase: 'count' });
    expect(F.runningShow(s, midnight + 1000)).toEqual({ zeroAt: midnight, phase: 'show' });
  });
  it('personal fireworks: one per person in three seconds, six in the air, old ones forgotten', () => {
    const shot = (by: string) => ({ op: 'firework', color: 1, pattern: 'heart', site: 0 }) as F.FestivalOp;
    let s = ok(party, shot('a'), T0, 'a');
    expect(run(s, shot('a'), T0 + 2999, 'a')).toEqual({ refused: 'cooldown' }); expect('state' in run(s, shot('a'), T0 + 3000, 'a')).toBe(true);
    for (const by of ['b', 'c', 'd', 'e', 'f']) s = ok(s, shot(by), T0 + 10, by);
    expect(run(s, shot('g'), T0 + 20, 'g')).toEqual({ refused: 'busy' });
    expect(ok(s, shot('g'), T0 + 7000, 'g').shots).toHaveLength(1);
  });
  it('accepts only well-formed states and requests, and drops unknown fields', () => {
    const s = ok(ok(xmas, { op: 'light' }, T0), { op: 'firework', color: 5, pattern: 'star', site: 2 }, T0 + 5);
    expect(F.parseFestival(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(F.parseFestival({ ...s, secret: 1 })).toEqual(s);
    for (const bad of [null, [], { ...s, theme: 'x' }, { ...s, gifts: 8 }, { ...s, litAt: -1 }, { ...s, shots: Array(9).fill(s.shots[0]) }, { ...s, shots: [{ ...s.shots[0], by: '<b>' }] }, { ...s, ornaments: [{ color: 6, shape: 0 }] }]) expect(F.parseFestival(bad)).toBeNull();
    for (const bad of [{ op: 'theme' }, { op: 'gift', index: 3 }, { op: 'firework', color: 0, pattern: 'x', site: 0 }, { op: 'nope' }, 'light']) expect(F.parseOp(bad)).toBeNull();
    expect(F.parseOp({ op: 'light', x: 1 })).toEqual({ op: 'light' });
  });
  it('cleanWish: one plain line of forty characters, without links, accounts, numbers or abuse', () => {
    expect(F.cleanWish('  願大家\n平安\u200b　<b>喜樂</b> ')).toBe('願大家 平安 b 喜樂 /b'); expect([...F.cleanWish('海'.repeat(60))]).toHaveLength(40);
    expect(F.cleanWish('2027/1/1 一起看煙火，GPA 4.3！🎆')).toBe('2027/1/1 一起看煙火，GPA 4.3！🎆');
    for (const good of ['線上見 online 都好', '2026-12-31 到 2027-01-01 都在', 'GPA 4.3，考 100 分']) expect(F.cleanWish(good)).toBe(good);
    for (const bad of ['', '   ', '\u202e\u200b', 'http://a.b', '看 www.abc', 'my-site.com', '找我 a@b', 'ＩＧ：someone', 'line id: abc', '0912-345-678', '0912–345–678', '0912/345/678', '找我 LINE ID abc', '０９１２３４５６７８', '你 去 死', 'F.u.c.k', 7, null, '字'.repeat(401)]) expect(F.cleanWish(bad), String(bad)).toBe('');
    for (const t of ['願 "引號" & 符號', 'e\u0301\u0301\u0301\u0301 a', '👩‍👩‍👧 家人', '\ud800 半個字', `${'海'.repeat(39)} 風`]) { const once = F.cleanWish(t); expect(once).not.toBe(''); expect(F.cleanWish(once)).toBe(once); expect(F.cleanWish(JSON.parse(JSON.stringify(once)))).toBe(once); }
  });
  it('an own wish is stored once per person, replaced, taken down, and kept through a change of theme', () => {
    const hang = (s: F.FestivalState, by: string, text: string, now: number, name = by) => { const r = F.applyFestival(s, { op: 'wish', index: 2, text }, { now, by, baseRev: s.rev, seed: 1, name }); if ('refused' in r) throw new Error(r.refused); return r.state; };
    let s = hang(xmas, 'a', '看海', T0 + 1, '小<山>'); expect(s.rev).toBe(xmas.rev + 1); expect(s.wishes).toEqual([{ at: T0 + 1, by: 'a', name: '小 山', index: 2, text: '看海' }]);
    expect(run(s, { op: 'wish', index: 1, text: '看山' }, T0 + 8000)).toEqual({ refused: 'cooldown' }); s = hang(s, 'b', '平安', T0 + 5); s = hang(s, 'a', '看山', T0 + 8001);
    expect(s.wishes!.map(w => w.text)).toEqual(['平安', '看山']); s = ok(s, { op: 'theme', theme: 'newyear' }, T0 + 9000); expect(s.wishes).toHaveLength(2);
    expect(run(s, { op: 'wish', index: 3 }, T0 + 9001)).toEqual({ state: s }); // drawing one stores nothing
    expect(run(s, { op: 'wish', index: 0, remove: true }, T0 + 9001, 'c')).toEqual({ refused: 'done' }); const less = ok(s, { op: 'wish', index: 0, remove: true }, T0 + 9002, 'a'); expect(less.wishes!.map(w => w.by)).toEqual(['b']); expect(less.rev).toBe(s.rev + 1);
    for (let i = 0; i < 10; i++) s = hang(s, `m${i}`, `第${i}張`, T0 + 10_000 + i); expect(s.wishes).toHaveLength(F.MAX_WISHES); expect(s.wishes!.at(-1)!.text).toBe('第9張');
  });
  it('wishes on the wire: an odd text or entry is left out and never closes the room; a state without them still reads', () => {
    expect(F.parseOp({ op: 'wish', index: 3, text: ' 看海 ' })).toEqual({ op: 'wish', index: 3, text: '看海' }); expect(F.parseOp({ op: 'wish', index: 3, remove: true, text: 'x' })).toEqual({ op: 'wish', index: 3, remove: true });
    for (const text of ['https://x.y', 5, null, { a: 1 }, '<>']) expect(F.parseOp({ op: 'wish', index: 3, text })).toEqual({ op: 'wish', index: 3 });
    const good = { at: 1, by: 'a', name: 'A', index: 1, text: '看海' }, read = (wishes: unknown) => F.parseFestival({ ...xmas, wishes });
    expect(read([good, { ...good, by: 'a b' }, { ...good, text: '@x' }, { ...good, index: 99 }, null, 'x'])!.wishes).toEqual([good]); expect(read('nonsense')!.wishes).toEqual([]); expect(F.parseFestival(xmas)).toEqual(xmas); expect(F.parseFestival(xmas)).not.toHaveProperty('wishes');
  });
  it('the largest room state fits into one message', async () => {
    const { MAX_BYTES } = await import('../src/multiplayer/protocol'), id = 'f'.repeat(36), t = 1_900_000_000_000;
    const full: F.FestivalState = { rev: 99999, theme: 'newyear', changedAt: t, themeRev: 99998, skyAt: t, sky: 'sunset', seed: 2 ** 32 - 1, litAt: t, foundAt: t, zeroAt: t, midnightAt: t, gifts: 7, ornaments: Array(16).fill({ color: 5, shape: 2 }), shots: Array(8).fill({ at: t, by: id, color: 5, pattern: 'willow', site: 2 }),
      wishes: Array.from({ length: 8 }, () => ({ at: t, by: id, name: '海'.repeat(8), index: 9, text: '🎆'.repeat(40) })) };
    expect(F.parseFestival(full)).toEqual(full); expect(new TextEncoder().encode(JSON.stringify(full)).length).toBeLessThan(MAX_BYTES - 2600); // room for a roster of members beside it
  });
});
