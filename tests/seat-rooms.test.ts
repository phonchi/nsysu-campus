/** v22: every sofa, chair and lecture seat of the science college in its real room, next to its real neighbours. */
import { expect, it } from 'vitest';
import fs from 'node:fs';
import * as T from 'three';
import { Avatar } from '../src/walk/avatar';
import { interiorPoints } from '../src/walk/amenity-points';
import { effectiveRooms } from '../src/walk-world';
import type { CampusStructure, WalkBuilding } from '../src/walk-types';
import { furnishScienceItem } from '../src/world/science-interior-models';
import { isDecoratedOffice, planScienceInterior } from '../src/world/science-interiors';
import { loadRideAsset } from '../tools/ride-assets';
import { clipping, sitOn, type Region, type SeatFixture } from './seat-fixtures';

const read = (p: string) => JSON.parse(fs.readFileSync(`public/data/walkthrough/${p}.json`, 'utf8'));
const building = read('SC') as WalkBuilding, structure = read('campus-structure') as CampusStructure, access = read('access-plan');
const layouts = building.floors.flatMap(f => { f.access = access.floors[f.id]; return effectiveRooms(f, structure).map(r => planScienceInterior(r, f, structure.placements.SC.scale)); });
const LIMIT: Partial<Record<Region, number>> = { torso: .005, hips: .01, foot: .01, arm: .02, head: .005, thigh: .02, shin: .015 };

it('nobody sits inside the furniture of the room', async () => {
  const bad: string[] = [], seen = new Set<string>(); let seats = 0;
  for (const body of ['m', 'f'] as const) {
    const asset = await loadRideAsset(`public/models/characters/student-${body}.glb`); asset.scene.rotation.y = Math.PI;
    const avatar = new Avatar(); avatar.setModel(asset.scene, asset.animations);
    for (const layout of layouts) for (const p of interiorPoints([{ layout, floorY: 0 }], new T.Matrix4(), 1)) {
      if (!p.seat) continue;
      const [x, z] = p.seat.foot, c = Math.cos(p.seat.yaw), s = Math.sin(p.seat.yaw);
      const near = layout.items.filter(i => Math.hypot(i.x - x, i.z - z) < 1.6 + Math.hypot(i.w, i.d) / 2);
      // The same furniture around the same seat needs one look.
      const key = body + near.map(i => { const dx = i.x - x, dz = i.z - z; return [i.kind, i.w, i.d, i.h, i.y - p.seat!.y!, dx * c - dz * s, dx * s + dz * c, i.turn - p.seat!.yaw / (Math.PI / 2)].map(v => typeof v === 'number' ? Math.round(v * 50) : v).join(); }).sort().join('|');
      if (seen.has(key)) continue; seen.add(key); seats++;
      const furniture = new T.Group(); for (const i of near) furnishScienceItem(i, furniture, isDecoratedOffice(layout.code), layout.code === 'SC2002-4'); furniture.updateMatrixWorld(true);
      const f: SeatFixture = { name: `${layout.code || layout.roomId} ${p.id}`, floor: p.seat.y!, furniture, seat: { id: p.id, spec: p.seat, foot: new T.Vector3(x, p.seat.y!, z) } };
      sitOn(avatar, f); const hit = clipping(avatar, f);
      // A skirt's hem spreads 4 cm into the cushion (SKIRT_SINK).
      if (body === 'f') { hit.hips.depth -= .04; hit.thigh.depth -= .04; }
      const over = Object.entries(LIMIT).filter(([r, max]) => hit[r as Region].depth > max!).map(([r]) => `${r} ${(hit[r as Region].depth * 100).toFixed(1)}cm/${(hit[r as Region].share * 100).toFixed(0)}%`);
      if (over.length) bad.push(`${body} ${f.name}: ${over.join(', ')}`);
    }
    avatar.dispose();
  }
  expect(seats).toBeGreaterThan(20); if (process.env.SEAT_LOG) fs.writeFileSync(process.env.SEAT_LOG, `${seats}\n${bad.join('\n')}`);
  expect(bad).toEqual([]);
}, 120_000);
