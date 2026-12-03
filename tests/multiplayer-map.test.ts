import { describe, expect, it, vi } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import type { WalkWorld, WorldFloor } from '../src/walk-world';
import { drawFloorMinimap } from '../src/walk/hud';
import { CampusMinimap, pickMarker, type MapMarker } from '../src/walk/minimap';

const mate: MapMarker = {
  kind: 'mate', id: 'mate:one', label: '海龜', color: '#882277',
  x: 8, y: 1.5, z: 12, buildingId: 'SC', floorId: 'SC-1F',
};

function canvas() {
  const fillText = vi.fn();
  const calls: { x: number; y: number; color: string }[] = [];
  const methods = {
    fillText, fillStyle: '',
    measureText: (s: string) => ({ width: s.length * 10 }),
    arc(x: number, y: number) { calls.push({ x, y, color: this.fillStyle }); },
  };
  const ctx = new Proxy(methods, {
    get(target, key) { return Reflect.has(target, key) ? Reflect.get(target, key) : () => {}; },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, fillText };
}

describe('party indicators on walk maps', () => {
  it('draws the same color and nickname initial on the cropped and overview campus maps', () => {
    const map = new CampusMinimap();
    Object.assign(map, { sheet: { width: 100, height: 100 } });
    const { ctx, calls, fillText } = canvas();
    const foot = new Vector3(3, 0, 2);
    map.draw(ctx, foot, 0, undefined, 280, 220, [mate]);
    expect(calls).toContainEqual({ x: 147, y: 124, color: mate.color });
    expect(fillText).toHaveBeenCalledWith('海', 147, 124);

    const frame = { x0: 0, z0: 0, width: 280, height: 220, scale: 1 };
    map.drawOverview(ctx, frame, [mate], undefined, foot, 0);
    expect(calls).toContainEqual({ x: 8, y: 12, color: mate.color });
    expect(pickMarker([mate], frame, 8, 12)).toBeUndefined();
    const bus: MapMarker = { ...mate, kind: 'bus', id: 'bus:stop' };
    expect(pickMarker([bus, mate], frame, 8, 12)).toBe(bus);
  });

  it('plots a world-space mate in the rotated building frame only on the matching floor', () => {
    const frame = new Matrix4().makeRotationY(Math.PI / 2).setPosition(70, 0, 120);
    const world = { frames: new Map([['SC', frame]]) } as WalkWorld;
    const floor = { buildingId: 'SC', data: {
      id: 'SC-1F', label: '1F', bounds: [-10, -10, 10, 10], rooms: [], outline: [],
    } } as unknown as WorldFloor;
    const p = new Vector3(2, 0, 4).applyMatrix4(frame);
    const same = { ...mate, x: p.x, y: p.y, z: p.z };
    const { ctx, calls, fillText } = canvas();
    drawFloorMinimap(ctx, world, floor, new Vector3(), 0, [], frame.clone().invert(), undefined, [
      same,
      { ...same, floorId: 'SC-2F' },
      { ...same, buildingId: 'EN' },
      { ...same, floorId: undefined },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].color).toBe(mate.color);
    expect(calls[0].x).toBeCloseTo(158.5);
    expect(calls[0].y).toBeCloseTo(145);
    expect(fillText.mock.calls.filter(([label]) => label === '海')).toHaveLength(1);
  });
});
