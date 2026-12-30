/** v22 節慶: the one set of rules. Alone it runs in the page; in a party the relay runs the same code and everybody
 * receives the result, so all browsers show the same tree, countdown and fireworks. No rendering, no DOM, no clock here. */
export const THEMES = ['off', 'xmas', 'newyear'] as const;
export type Theme = typeof THEMES[number];
export const FESTIVAL_SKIES = ['day', 'sunset', 'night'] as const;
export type FestivalSky = typeof FESTIVAL_SKIES[number];
export const PATTERNS = ['peony', 'star', 'heart', 'willow'] as const;
export type Pattern = typeof PATTERNS[number];
/** The bursts round the tree once all gifts are found; after them the gifts can be hidden again. */
export const PARTY_MS = 12_000, SNOWBALL_COOLDOWN_MS = 700;
export const COLORS = 6, SITES = 3, GIFTS = 3, MAX_ORNAMENTS = 16, WISH_COUNT = 10, MAX_SHOTS = 8;
/** Personal fireworks: the fuse gives every browser the shot before it rises. */
export const SHOT_FUSE_MS = 700, SHOT_LIFE_MS = 6000, SHOT_COOLDOWN_MS = 3000, MAX_FLYING = 6;
export const THEME_COOLDOWN_MS = 5000;
/** One change of the light for everybody at a time: four people pressing N must not make the sky flicker. */
export const SKY_COOLDOWN_MS = 1500;
/** 「倒數」: three seconds to reach every browser and ten to count; then the show over the sea. */
export const COUNT_MS = 10_000, LEAD_MS = 3000, SHOW_MS = 75_000;
/** Warning before the room turns to night: at night the boats and swimmers are called back. */
export const DUSK_MS = 5000;

export interface Ornament { color: number; shape: number }
export interface Shot { at: number; by: string; color: number; pattern: Pattern; site: number }
/** 自己寫的願望: one per person, shown to the room. `index` is the picture. */
export interface Wish { at: number; by: string; name: string; index: number; text: string }
export const MAX_WISHES = 8, WISH_LENGTH = 40, WISH_COOLDOWN_MS = 8000, WISH_PICTURES = 5;
export interface FestivalState {
  rev: number;
  theme: Theme;
  changedAt: number;
  /** `rev` of the last switch: a request to switch made on an older theme is refused. */
  themeRev: number;
  /** Last change of the time of day in a festival. */
  skyAt: number;
  sky: FestivalSky;
  seed: number;
  litAt?: number;
  ornaments: Ornament[];
  /** Bit i: gift box i is open. */
  gifts: number;
  /** The three gifts have been found: the party at the tree begins. */
  foundAt?: number;
  /** Second zero of the last countdown started by hand, and of the real new year. They are kept apart: a rehearsal
   * on the evening of 12/31 must not cancel midnight. */
  zeroAt?: number;
  midnightAt?: number;
  shots: Shot[];
  /** Oldest first. Kept through a change of theme. Absent in rooms and pages from before v22.1. */
  wishes?: Wish[];
}
export type FestivalOp =
  | { op: 'theme'; theme: Theme }
  | { op: 'sky'; sky: FestivalSky }
  | { op: 'light' }
  | { op: 'ornament'; color: number; shape: number }
  | { op: 'gift'; index: number }
  /** All three found: wrap and hide them again. */
  | { op: 'hide' }
  /** A card drawn at the wishing board, for everybody to read. */
  | { op: 'wish'; index: number; text?: undefined; remove?: undefined }
  /** With `text`: the player's own wish, hung up for the room (`index` is its picture). With `remove`: taken down.
   * They are fields of 'wish' and not ops of their own: pages and relays from before v22.1 drop a field they do not
   * know, but close the connection on an op they do not know. */
  | { op: 'wish'; index: number; text: string; remove?: undefined }
  | { op: 'wish'; index: number; remove: true; text?: undefined }
  /** Where it leaves the hand and the way it flies. It is passed on and not kept: every browser draws the same arc. */
  | { op: 'snowball'; x: number; y: number; z: number; yaw: number }
  | { op: 'countdown'; when: 'now' | 'midnight' }
  | { op: 'firework'; color: number; pattern: Pattern; site: number };
export const REFUSALS = ['stale', 'cooldown', 'busy', 'theme', 'date', 'done'] as const;
export type Refusal = typeof REFUSALS[number];

export const emptyFestival = (): FestivalState => ({ rev: 0, theme: 'off', changedAt: 0, themeRev: 0, skyAt: 0, sky: 'day', seed: 0, ornaments: [], gifts: 0, shots: [] });

const HOUR = 3_600_000, TAIPEI = 8 * HOUR;
/** Calendar date in Taipei (UTC+8, no daylight saving), whatever the device's zone is. */
export function taipeiDate(now: number) {
  const d = new Date(now + TAIPEI);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
/** The festival whose days these are; undefined for the rest of the year. */
export function season(now: number): Exclude<Theme, 'off'> | undefined {
  const { month, day } = taipeiDate(now);
  if (month === 12 && day >= 15) return day <= 26 ? 'xmas' : 'newyear';
  if (month === 1 && day <= 2) return 'newyear';
}
/** Taipei midnight between 12/31 and 1/1. Only known on 12/31 itself. */
export function newYearMidnight(now: number): number | undefined {
  const { year, month, day } = taipeiDate(now);
  return month === 12 && day === 31 ? Date.UTC(year + 1, 0, 1) - TAIPEI : undefined;
}

/** The countdown or show on at this moment: second zero and what is on. `lead` = seconds zero is announced ahead. */
export function runningShow(s: FestivalState, now: number, lead = COUNT_MS + LEAD_MS): { zeroAt: number; phase: 'count' | 'show' } | undefined {
  if (s.theme !== 'newyear') return;
  for (const zeroAt of [s.midnightAt, s.zeroAt]) {
    if (zeroAt !== undefined && now >= zeroAt - lead && now < zeroAt + SHOW_MS) return { zeroAt, phase: now < zeroAt ? 'count' : 'show' };
  }
}
/** During a countdown and its show it is night for everybody. */
export const festivalSky = (s: FestivalState, now: number): FestivalSky | undefined =>
  s.theme === 'off' ? undefined : runningShow(s, now) ? 'night' : s.sky;

export interface OpContext { now: number; by: string; baseRev: number; seed: number; /** Nickname under an own wish. */ name?: string }
export function applyFestival(s: FestivalState, op: FestivalOp, c: OpContext): { state: FestivalState } | { refused: Refusal } {
  const { now } = c, show = runningShow(s, now), next = (patch: Partial<FestivalState>) =>
    ({ state: { ...s, shots: s.shots.filter(x => now < x.at + SHOT_LIFE_MS), ...patch, rev: s.rev + 1 } });
  if (op.op === 'theme') {
    if (op.theme === s.theme) return { refused: 'done' };
    if (c.baseRev < s.themeRev) return { refused: 'stale' };
    if (show) return { refused: 'busy' };
    if (s.changedAt && now - s.changedAt < THEME_COOLDOWN_MS) return { refused: 'cooldown' };
    const fresh = emptyFestival();
    return { state: { ...fresh, rev: s.rev + 1, theme: op.theme, changedAt: now, themeRev: s.rev + 1, ...(s.midnightAt !== undefined && s.midnightAt > now && { midnightAt: s.midnightAt }), sky: op.theme === 'off' ? 'day' : 'night', seed: c.seed >>> 0, ...(s.wishes && { wishes: s.wishes }) } };
  }
  if (s.theme === 'off') return { refused: 'theme' };
  switch (op.op) {
    case 'sky':
      if (show) return { refused: 'busy' };
      if (op.sky === s.sky) return { refused: 'done' };
      return now - s.skyAt < SKY_COOLDOWN_MS ? { refused: 'cooldown' } : next({ sky: op.sky, skyAt: now });
    case 'light':
      if (s.theme !== 'xmas') return { refused: 'theme' };
      return s.litAt !== undefined ? { refused: 'done' } : next({ litAt: now + 1500 });
    case 'ornament':
      if (s.theme !== 'xmas') return { refused: 'theme' };
      return next({ ornaments: [...s.ornaments, { color: op.color, shape: op.shape }].slice(-MAX_ORNAMENTS) });
    case 'gift':
      if (s.theme !== 'xmas') return { refused: 'theme' };
      return s.gifts & 1 << op.index ? { refused: 'done' } : next({ gifts: s.gifts | 1 << op.index, ...((s.gifts | 1 << op.index) === (1 << GIFTS) - 1 && { foundAt: now + 1500 }) });
    case 'hide':
      if (s.theme !== 'xmas') return { refused: 'theme' };
      if (s.foundAt === undefined) return { refused: 'done' };
      return now < s.foundAt + PARTY_MS ? { refused: 'busy' } : next({ gifts: 0, foundAt: undefined });
    case 'wish': {
      const own = s.wishes?.find(w => w.by === c.by), rest = (s.wishes ?? []).filter(w => w !== own);
      if (op.remove) return own ? next({ wishes: rest }) : { refused: 'done' };
      // A drawn one is passed on, not kept: the revision counts only what is stored, or a woken relay would be behind its members.
      if (op.text === undefined) return { state: s };
      if (own && now - own.at < WISH_COOLDOWN_MS) return { refused: 'cooldown' };
      return next({ wishes: [...rest, { at: now, by: c.by, name: cleanName(c.name), index: op.index, text: op.text }].slice(-MAX_WISHES) });
    }
    case 'snowball': return s.theme === 'xmas' ? { state: s } : { refused: 'theme' };
    case 'countdown': {
      if (s.theme !== 'newyear') return { refused: 'theme' };
      const midnightAt = newYearMidnight(now), before = midnightAt === undefined ? Infinity : midnightAt - COUNT_MS - LEAD_MS;
      const real = () => midnightAt === undefined ? { refused: 'date' as const } : s.midnightAt === midnightAt ? { refused: 'done' as const } : next({ midnightAt });
      // The real one may be set while a rehearsal is still on.
      if (op.when === 'midnight') return real();
      if (show) return { refused: 'busy' };
      const zeroAt = now + LEAD_MS + COUNT_MS;
      // A rehearsal must be over before the real one begins to count: in the last minute and a half this is the real one.
      return zeroAt + SHOW_MS > before ? real() : next({ zeroAt });
    }
    case 'firework': {
      const flying = s.shots.filter(x => now < x.at + SHOT_LIFE_MS);
      if (flying.length >= MAX_FLYING) return { refused: 'busy' };
      if (flying.some(x => x.by === c.by && now + SHOT_FUSE_MS - x.at < SHOT_COOLDOWN_MS)) return { refused: 'cooldown' };
      return next({ shots: [...flying, { at: now + SHOT_FUSE_MS, by: c.by, color: op.color, pattern: op.pattern, site: op.site }] });
    }
  }
}

// ---- wire and storage: unknown input becomes a valid value or null --------------------------------------------
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const below = (v: unknown, n: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n;
const time = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const one = <X extends string>(list: readonly X[], v: unknown): v is X => (list as readonly unknown[]).includes(v);
const metre = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 5000;
const SHAPES = 3, ID = /^[\w.:-]{1,64}$/;
const line = (v: string, max: number) => [...v.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}<>`{}\\]/gu, ' ').replace(/\s+/g, ' ').replace(/(\p{M}{2})\p{M}+/gu, '$1').trim()].slice(0, max).join('').trim();
const cleanName = (v: unknown) => typeof v === 'string' ? line(v, 8) : '';
const CONTACT = /@|https?:|www\.|[a-z0-9-]\.(?:com|net|org|edu|gov|tw|io|me|cc|gg|ly|app|link|info|xyz|co|tv|site|shop|online)(?![a-z])|\b(?:line|ig|wechat|telegram|discord)\s*(?:id\b|[:=])/i;
const RUDE = /幹你|操你|肏|[雞機]掰|婊子|賤人|賤貨|去死|他媽的|你媽的|白痴|智障|腦殘|fuck|shit|bitch|nigg/i;
/** A wish as everybody may see it: one line of at most 40 characters, or '' when it cannot be shown (nothing left,
 * a link, an account, a telephone number, abuse). The same text gives the same result again. */
export function cleanWish(v: unknown): string {
  if (typeof v !== 'string' || v.length > 400) return '';
  const text = line(v, WISH_LENGTH), flat = text.normalize('NFKC').replace(/20\d\d[-./ ]\d{1,2}[-./ ]\d{1,2}(?!\d)/g, '日');
  return CONTACT.test(flat) || /\d{7}/.test(flat.replace(/[\s\p{P}\p{S}]/gu, '')) || RUDE.test(flat.replace(/[\s\p{P}]/gu, '')) ? '' : text;
}

export function parseOp(v: unknown): FestivalOp | null {
  if (!record(v)) return null;
  switch (v.op) {
    case 'theme': return one(THEMES, v.theme) ? { op: 'theme', theme: v.theme } : null;
    case 'sky': return one(FESTIVAL_SKIES, v.sky) ? { op: 'sky', sky: v.sky } : null;
    case 'light': return { op: 'light' };
    case 'ornament': return below(v.color, COLORS) && below(v.shape, SHAPES) ? { op: 'ornament', color: v.color, shape: v.shape } : null;
    case 'gift': return below(v.index, GIFTS) ? { op: 'gift', index: v.index } : null;
    case 'hide': return { op: 'hide' };
    case 'wish': {
      if (!below(v.index, WISH_COUNT)) return null;
      if (v.remove === true) return { op: 'wish', index: v.index, remove: true };
      const text = cleanWish(v.text); return text ? { op: 'wish', index: v.index, text } : { op: 'wish', index: v.index };
    }
    case 'snowball': return metre(v.x) && metre(v.y) && metre(v.z) && metre(v.yaw) ? { op: 'snowball', x: v.x, y: v.y, z: v.z, yaw: v.yaw } : null;
    case 'countdown': return v.when === 'now' || v.when === 'midnight' ? { op: 'countdown', when: v.when } : null;
    case 'firework': return below(v.color, COLORS) && one(PATTERNS, v.pattern) && below(v.site, SITES) ? { op: 'firework', color: v.color, pattern: v.pattern, site: v.site } : null;
    default: return null;
  }
}
export function parseFestival(v: unknown): FestivalState | null {
  if (!record(v) || !time(v.rev) || !one(THEMES, v.theme) || !time(v.changedAt) || !time(v.themeRev) || !time(v.skyAt) || !one(FESTIVAL_SKIES, v.sky) || !below(v.seed, 2 ** 32) ||
      !below(v.gifts, 1 << GIFTS) || !Array.isArray(v.ornaments) || v.ornaments.length > MAX_ORNAMENTS || !Array.isArray(v.shots) || v.shots.length > MAX_SHOTS) return null;
  for (const k of ['litAt', 'foundAt', 'zeroAt', 'midnightAt']) if (v[k] !== undefined && !time(v[k])) return null;
  const ornaments: Ornament[] = [], shots: Shot[] = [];
  for (const o of v.ornaments) { if (!record(o) || !below(o.color, COLORS) || !below(o.shape, SHAPES)) return null; ornaments.push({ color: o.color, shape: o.shape }); }
  for (const x of v.shots) {
    if (!record(x) || !time(x.at) || typeof x.by !== 'string' || !ID.test(x.by) || !below(x.color, COLORS) || !one(PATTERNS, x.pattern) || !below(x.site, SITES)) return null;
    shots.push({ at: x.at, by: x.by, color: x.color, pattern: x.pattern, site: x.site });
  }
  // An odd wish is left out; it is never a reason to lose the room's festival.
  const wishes: Wish[] = [];
  if (Array.isArray(v.wishes)) for (const w of v.wishes.slice(-MAX_WISHES)) {
    if (!record(w) || !time(w.at) || typeof w.by !== 'string' || !ID.test(w.by) || !below(w.index, WISH_COUNT)) continue;
    const text = cleanWish(w.text); if (text) wishes.push({ at: w.at, by: w.by, name: cleanName(w.name), index: w.index, text });
  }
  return { rev: v.rev, theme: v.theme, changedAt: v.changedAt, themeRev: v.themeRev, skyAt: v.skyAt, sky: v.sky, seed: v.seed, ornaments, gifts: v.gifts, shots,
    ...(time(v.litAt) && { litAt: v.litAt }), ...(time(v.foundAt) && { foundAt: v.foundAt }), ...(time(v.zeroAt) && { zeroAt: v.zeroAt }), ...(time(v.midnightAt) && { midnightAt: v.midnightAt }), ...(v.wishes !== undefined && { wishes }) };
}
