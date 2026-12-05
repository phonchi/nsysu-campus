import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { BusData } from '../src/walk/bus-types';
import { BusService, BUS_RIDE_SECONDS } from '../src/walk/bus-call';
import { inside } from '../src/walk/v12-geometry';
import type { CampusStructure } from '../src/walk-types';
import { M3_STAGES } from '../tools/mp_m3_scenario';
import { PLAY_BOUNDS } from '../src/world/bounds';
import { FERRY_FRONT_POCKET } from '../src/world/ferry-front';
import { landmarkTransforms, type Box, type Placement } from '../src/world/landmarks';
import { loadTerrain } from './terrain-fixture';

const data = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL('../public/data/' + file, import.meta.url), 'utf8'));
function pose(name: string) {
  const stage = M3_STAGES.find(s => s.name === name);
  if (!stage || !('pose' in stage)) throw new Error(name);
  return stage.pose;
}
function transit(name: string) {
  const stage = M3_STAGES.find(s => s.name === name);
  if (!stage || !('carrier' in stage)) throw new Error(name);
  return stage;
}

describe('M3 bot trajectory against campus data', () => {
  it('uses the true sea surface and places the visible rig on its SUP or kayak', () => {
    const sea = data<{
      waterBodies: {id: string; surfaceY: number; polygon: [number,number][]}[];
      waterRoutes: {id: string; waypoints: [number,number][]}[];
    }>('sea.json');
    const seaSwim = sea.waterBodies.find(w => w.id === 'sea-swim')!;
    const [x,y,z] = pose('swim sea-swim').p;
    expect(inside([x,z], seaSwim.polygon)).toBe(true);
    expect(y).toBe(seaSwim.surfaceY);
    for (const [name, id, height] of [['SUP sup-loop','sup-loop',.13],['kayak kayak-loop','kayak-loop',.22]] as const) {
      const [x,y,z] = pose(name).p;
      expect([x,z]).toEqual(sea.waterRoutes.find(r => r.id === id)!.waypoints[0]);
      expect(y).toBeCloseTo(seaSwim.surfaceY + height);
    }
  });

  it('sails the v14 offshore corridor beyond the v13 envelope', () => {
    const sea = data<{seaV14: {routes: {craft: string; corridor: [number,number][]}[]}}>('sea.json');
    const sail = sea.seaV14.routes.find(r => r.craft === 'sail')!;
    const stage = M3_STAGES.find(s => s.name === 'sail offshore')!;
    expect('pose' in stage && stage.pose.mode).toBe('sail');
    const [x,,z] = pose('sail offshore').p;
    expect(x).toBeLessThan(-700);
    expect(inside([x,z], sail.corridor)).toBe(true);
  });

  it('walks 濱海一路 in front of the ferry hall, south of PLAY_BOUNDS (protocol v4)', () => {
    const [x,,z] = pose('walk ferry front').p;
    expect(z).toBeGreaterThan(PLAY_BOUNDS[3]);
    expect(inside([x,z], FERRY_FRONT_POCKET)).toBe(true);
  });

  it('walks the front arcade above 哨船頭 between the ferry and the bus stop', () => {
    const index = M3_STAGES.findIndex(stage => stage.name === 'walk ferry front');
    expect(M3_STAGES.slice(index + 1, index + 3)).toMatchObject([
      { name: 'walk Shaochuan arcade', epoch: 6, cut: true, pose: {mode: 'walk', space: 'campus'} },
      { name: 'board at gate-in', epoch: 7 },
    ]);
    const id = 'hamasen-consulate-residence';
    const placement = JSON.parse(readFileSync('public/models/landmarks/placements.json', 'utf8'))[id] as Placement;
    const { boxes } = JSON.parse(readFileSync(`public/models/landmarks/${id}.collision.json`, 'utf8')) as { boxes: (Box & {tag?: string})[] };
    const floor = boxes.find(box => box.tag === 'veranda-front' && box.walkable)!;
    const terrain = loadTerrain();
    const [matrix] = landmarkTransforms(id, placement, (x, z) => terrain.heightAt(x, z));
    const local = new Vector3(...pose('walk Shaochuan arcade').p).applyMatrix4(matrix.invert())
      .sub(new Vector3(...floor.center)).applyAxisAngle(new Vector3(0, 1, 0), -floor.yaw);
    expect(Math.abs(local.x)).toBeLessThan(floor.size[0] / 2);
    expect(Math.abs(local.z)).toBeLessThan(floor.size[2] / 2);
    expect(local.y).toBeCloseTo(floor.size[1] / 2, 1);
  });

  it('replays an authored trip that stays onboard at a blocked exit and safely alights at the destination', () => {
    const d = data<BusData>('bus-routes.json');
    const bus = new BusService(d.routes, d.stops);
    const origin = d.stops.find(s => s.id === 'gate-in')!;
    const ride = transit('ride campus-bus'), blocked = transit('alight blocked');
    const target = d.stops.find(s => s.id === ride.destination)!;
    expect(pose('board at gate-in').p).toEqual(origin.boardingPoint);
    expect(bus.qaPark(origin.id)).toBe(true);
    expect(bus.board()).toBe(true);
    expect(bus.choose(target.name)).toBe(true);
    expect(bus.trip?.stopId).toBe(ride.destination);
    for (let i = 0; i < BUS_RIDE_SECONDS * 4; i++) bus.update(.25, origin.boardingPoint, () => undefined);
    expect(bus.onBoard).toBe(true);
    expect(bus.stop?.id).toBe(blocked.destination);
    expect(blocked.epoch).toBe(ride.epoch);
    expect(bus.alightHere(stop => stop.alightingPoints[0])).toEqual(pose('alight admin-up').p);
    expect(bus.onBoard).toBe(false);
  });

  it('uses the SC lift stops in world metres and the separate fitness room spawn', () => {
    const structure = data<CampusStructure>('walkthrough/campus-structure.json');
    const sc = structure.placements.SC;
    const lift = structure.lifts.SC.find(l => l.id === 'SC-lift-1')!;
    expect(transit('ride SC-lift-1').destination).toBe('SC-2F');
    for (const name of ['approach SC-lift-1', 'leave lift on SC-2F']) {
      const sample = pose(name);
      const stop = lift.stops.find(s => s.floorId === sample.floor)!;
      const [lx,lz] = stop.approach!;
      expect(sample.building).toBe('SC');
      expect(sample.p[0]).toBeCloseTo(sc.x + sc.scale * (lx * Math.cos(sc.rotation) + lz * Math.sin(sc.rotation)), 4);
      expect(sample.p[2]).toBeCloseTo(sc.z + sc.scale * (-lx * Math.sin(sc.rotation) + lz * Math.cos(sc.rotation)), 4);
      expect(sample.p[1]).toBeCloseTo((stop.storey - 1) * 3.7 + .08);
    }
    const sports = data<{portals: { id: string; exteriorTrigger: number[]; interiorSceneId: string; interiorSpawn: number[] }[]}>('sports.json');
    const portal = sports.portals.find(p => p.id === 'fitness-portal-gym')!;
    expect(pose('walk to fitness-portal-gym').p).toEqual(portal.exteriorTrigger);
    expect(pose('enter fitness-center-1')).toMatchObject({space: portal.interiorSceneId, p: portal.interiorSpawn});
  });
});
