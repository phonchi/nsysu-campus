import { describe, expect, it } from 'vitest';
import { placeLabel, type LabelBox } from '../src/walk-labels';

// Labels under a HUD element (e.g. the 浪高 status chip, .walk-v12-status) drop below it instead of vanishing.
const rect = (x0: number, y0: number, x1: number, y1: number): LabelBox => ({ x0, y0, x1, y1 });
const H = 844, chip = rect(12, 175, 207, 213);

describe('placeLabel', () => {
  it('keeps a label where it is when nothing is in the way', () => {
    expect(placeLabel(144, 300, 101, 34, [chip], 1, H)).toBe(300);
  });
  it('drops a label under a HUD element to just below it (武嶺二村 under the status chip)', () => {
    const top = placeLabel(144, 153, 101, 34, [chip], 1, H)!;
    expect(top).toBe(chip.y1 + 8);
    expect(top - 4).toBeGreaterThan(chip.y1); // its padded box clears the chip
  });
  it('steps past stacked HUD elements', () => {
    const below = rect(100, 225, 300, 260);
    expect(placeLabel(144, 153, 101, 34, [chip, below], 2, H)).toBe(below.y1 + 8);
  });
  it('still gives way to a label already shown (priority order)', () => {
    // In the way at its natural spot: no nudge around other labels.
    expect(placeLabel(144, 300, 101, 34, [chip, rect(140, 290, 260, 330)], 1, H)).toBeUndefined();
    // Nudged below the chip onto a label that is already shown.
    expect(placeLabel(144, 153, 101, 34, [chip, rect(140, 215, 260, 250)], 1, H)).toBeUndefined();
  });
  it('gives up rather than pushing a label off the bottom of the screen', () => {
    const bar = rect(0, 760, 390, 800);
    expect(placeLabel(144, 755, 101, 34, [bar], 1, H)).toBeUndefined();
  });
});
