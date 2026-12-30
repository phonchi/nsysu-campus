import { describe, expect, it } from 'vitest';
import { Watch } from '../src/festival/watch';
import { hudTemplate } from '../src/walk/hud';

describe('觀賞模式', () => {
  it('a show clears the interface once, and gives it back at the end', () => {
    const w = new Watch();
    expect(w.update(undefined, true, false)).toBe(false); expect(w.update(100, true, false)).toBe(true);
    w.stop(); expect(w.on).toBe(false); expect(w.update(100, true, false)).toBe(false); // the player asked for it back
    expect(w.update(undefined, true, false)).toBe(false); expect(w.update(900, true, false)).toBe(true); // the next show
    expect(w.update(undefined, true, false)).toBe(false);
  });
  it('waits while something needs its controls', () => {
    const w = new Watch(); expect(w.update(100, true, true)).toBe(false); expect(w.update(100, true, false)).toBe(true); expect(w.update(100, true, true)).toBe(false);
  });
  it('by hand: until the player ends it, the show ends or 跨年 is switched off', () => {
    const w = new Watch(); w.start(); expect(w.update(undefined, true, false)).toBe(true); expect(w.update(5, true, false)).toBe(true); expect(w.update(undefined, true, false)).toBe(false);
    w.start(); w.update(undefined, true, false); expect(w.update(undefined, false, false)).toBe(false); expect(w.update(undefined, true, false)).toBe(false);
    w.update(7, true, false); w.stop(); w.start(); expect(w.update(7, true, false)).toBe(true); // asked for again during the same show
  });
  it('one button opens the festival, and both keys are explained', () => {
    const html = hudTemplate(p => p, '/'); expect(html.match(/data-action="festival"/g)).toHaveLength(1); expect(html).toContain('<dt>F</dt>'); expect(html).toContain('<dt>X</dt>');
  });
});
