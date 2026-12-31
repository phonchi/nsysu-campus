import { describe, expect, it } from 'vitest';
import { cleanWish, parseOp, WISH_COUNT, WISH_LENGTH, WISH_PICTURES } from '../src/festival/state';
import { WISH_ART } from '../src/festival/wish-art';
import { firstPicture, LOOKS, lookOf, picture } from '../src/festival/wish-looks';

describe('v22.2 the two dresses of the wishing board', () => {
  it('each festival has its own ten sentences, all showable, with a picture that is never of the other festival', () => {
    for (const [name, look] of Object.entries(LOOKS)) {
      expect(new Set(look.wishes).size).toBe(WISH_COUNT); expect(look.art).toHaveLength(WISH_COUNT);
      for (const text of look.wishes) { expect([...text].length).toBeLessThanOrEqual(26); expect(cleanWish(text)).toBe(text); }
      for (const other of ['xmas', 'newyear'] as const) for (const i of [...look.art, ...look.own]) expect(lookOf(i, name as typeof other)).toBe(name);
      expect(look.example.length).toBeLessThanOrEqual(WISH_LENGTH);
    }
    expect(LOOKS.xmas.wishes.filter(t => LOOKS.newyear.wishes.includes(t))).toEqual([]);
  });
  it('seals: 聖誕祝福, and the year at 跨年', () => { expect(LOOKS.xmas.seal(2027)).toBe('聖誕\n祝福'); expect(LOOKS.newyear.seal(2027)).toBe('2027\n祈願'); });
  it('a wish hung before v22.2 keeps its picture; every index the relay lets through has one, and new ones pass it', () => {
    for (let i = 0; i < WISH_PICTURES; i++) for (const now of ['xmas', 'newyear'] as const) { expect(picture(i)).toBe(WISH_ART[i]); expect(lookOf(i, now)).toBe(now); }
    for (let i = 0; i < WISH_COUNT; i++) expect(picture(i).draw()).toMatch(/^<svg /);
    for (const i of [...LOOKS.xmas.own, ...LOOKS.newyear.own]) expect(parseOp({ op: 'wish', index: i, text: '平安' })).toEqual({ op: 'wish', index: i, text: '平安' });
  });
  it('festival pictures keep their dress through a change of theme; rewriting offers one of the festival that is on', () => {
    expect(lookOf(5, 'newyear')).toBe('xmas'); expect(lookOf(7, 'xmas')).toBe('newyear');
    expect(firstPicture('newyear')).toBe(7); expect(firstPicture('newyear', 5)).toBe(7); expect(firstPicture('newyear', 3)).toBe(3); expect(firstPicture('xmas', 6)).toBe(6);
  });
  it('pictures are well-formed numbers', () => { for (const a of WISH_ART) expect(a.draw()).not.toMatch(/NaN|undefined|Infinity/); });
});
