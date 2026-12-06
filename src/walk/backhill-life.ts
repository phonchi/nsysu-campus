/** v19 後山步道的生活互動：解說牌的「閱讀〇〇」。The signs, their text and their sources come from
 * `BackhillTrail.signs` (public/data/backhill-trail.json); nothing here writes text or coordinates of its own. */
import type { AmenityPoint, LifeEntry } from './amenities';

export interface TrailReading { id: string; title: string; body: string; sources: readonly { title: string; url: string }[]; position: readonly [number, number, number] }
/** Reach of a sign's reading point. The point lies on the trail centreline, about 2.5 m from the board. */
export const READING_REACH = 2.8;
/** The notice on the gate has a long title; rows and the 生活圖鑑 use this short one. */
const SHORT: Readonly<Record<string, string>> = { gate: '校界告示' };
const shortTitle = (s: TrailReading) => SHORT[s.id] ?? s.title;
export const readingEntry = (s: TrailReading): LifeEntry => ({ id: `nature:sign:${s.id}`, kind: 'nature', title: `讀解說牌・${shortTitle(s)}` });
export const readingEntries = (signs: readonly TrailReading[]) => signs.map(readingEntry);
export const READING_GROUP = 'backhill-signs';
/** One 閱讀 point per sign: the whole text of the board and every one of its sources as a link. */
export function readingPoints(signs: readonly TrailReading[]): AmenityPoint[] {
  return signs.map(s => ({
    id: s.id, kind: 'nature', label: `閱讀・${shortTitle(s)}`, position: s.position, radius: READING_REACH, entry: readingEntry(s),
    text: `讀了「${shortTitle(s)}」。`,
    screen: { title: s.title, sourced: true, pages: [{ title: s.id === 'gate' ? '告示內容' : '解說牌內容', lines: [s.body], links: s.sources.map(x => ({ label: x.title, url: x.url })) }] },
  }));
}
