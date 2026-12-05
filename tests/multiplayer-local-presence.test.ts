import { expect, it } from 'vitest';
import { Group, Matrix4, Vector3 } from 'three';
import { canSeePartyPlace, finalMotion, floorLookup, LocalPresence, sampleLocalPresentation } from '../src/multiplayer/local-presence';
import type { WorldFloor } from '../src/walk-world';
import type { MotionMode } from '../src/world/v12-types';
import type { Point2 } from '../src/walk-types';
import { Avatar } from '../src/walk/avatar';

it('locates the physical foot on a transformed floor and excludes courtyards and outdoor points', () => {
  const square = (a: number, b: number): [number,number][] => [[a,a], [b,a], [b,b], [a,b]];
  const floor = (id: string, y: number): WorldFloor => ({
    data: { id, bounds: [0,0,10,10], outline: square(0,10), holes: [square(4,6)] } as WorldFloor['data'],
    buildingId: 'SC', y, group: new Group(),
  });
  const frame = new Matrix4().makeRotationY(Math.PI / 2).setPosition(50,0,20);
  const lookup = floorLookup([floor('SC-1F', 0), floor('SC-2F', 3.7)], new Map([['SC', frame.clone().invert()]]));
  const point = (x: number, y: number, z: number) => new Vector3(x,y,z).applyMatrix4(frame);
  expect(lookup(point(2,0,2))).toEqual({space:'campus', building:'SC', floor:'SC-1F'});
  expect(lookup(point(2,3.72,2)).floor).toBe('SC-2F');
  expect(lookup(point(5,0,5))).toEqual({space:'campus'});
  expect(lookup(point(11,0,2))).toEqual({space:'campus'});
});

it('samples the settled render root and consumes a teleport only once', () => {
  const avatar = new Avatar(), local = new LocalPresence();
  avatar.face(1.5);
  avatar.root.position.set(8,3.4,12);
  const sample = sampleLocalPresentation(100, avatar, {kind:'walk'}, {space:'campus', floor:'SC-2F', building:'SC'}, true);
  expect(sample).toMatchObject({p:[8,3.4,12], yaw:1.5, anim:'talk', floor:'SC-2F'});
  expect(local.takeDiscontinuity()).toBe(false);
  local.markDiscontinuity();
  expect(local.takeDiscontinuity()).toBe(true);
  expect(local.takeDiscontinuity()).toBe(false);
});

it('uses the final V12 takeover, lift passenger, and settled bike state in that order', () => {
  const lift: MotionMode = {kind:'carried', carrier:'lift', id:'lift', localAnchor:[0,0,0]};
  const bus: MotionMode = {kind:'carried', carrier:'bus', id:'bus', localAnchor:[0,0,0]};
  const sup: MotionMode = {kind:'watercraft', craftId:'r', type:'sup'};
  for (const mode of [bus, sup, {kind:'swim', waterId:'pool'} as const]) expect(finalMotion({mode}, lift, true)).toEqual(mode);
  expect(finalMotion({mode:{kind:'walk'}}, lift, true)).toEqual(lift);
  expect(finalMotion(undefined, {kind:'walk'}, true)).toEqual({kind:'bike'});
  expect(finalMotion(undefined, {kind:'walk'}, false)).toEqual({kind:'walk'});
});

it('tracks a stair flight through an opening, keeps a landing through jitter, and resets after relocation', () => {
  const square = (lo:number, hi:number):Point2[] => [[lo,lo],[hi,lo],[hi,hi],[lo,hi]];
  const levels = [{floorId:'lobby',level:1,storey:1,basis:'schematic' as const},
    {floorId:'classrooms',level:2,storey:2,basis:'schematic' as const}];
  const floors = levels.map(({floorId,level}) => ({
    data:{id:floorId, label:floorId, level, sourceId:'fixture', page:1, crop:null, imageUrl:'', rooms:[], stairs:[],
      bounds:[0,0,9,9], outline:square(0,9), access:{entry:[1,1], portals:[], primaryPortalByRoom:{}, walkOutline:square(0,10)}, holes:[square(4,6)]} satisfies WorldFloor['data'],
    buildingId:'SC', y:(level-1)*3.7, group:new Group(),
  }));
  const lookup = floorLookup(floors, new Map([['SC',new Matrix4()]]), {
    SC:[{id:'stairs', center:[5,5], angle:Math.PI/2, length:1.5, width:1, apron:0, levels, basis:'schematic'}],
  });
  const at = (x:number, y:number, z:number) => lookup(new Vector3(x,y,z)).floor;
  expect(at(5,0,5)).toBe('lobby');
  expect(at(5,2,5)).toBe('lobby');
  expect(at(5,3.6,5)).toBe('classrooms');
  expect(at(5,3.35,5)).toBe('classrooms');
  expect(at(5,3.1,5)).toBe('lobby');
  expect(at(5.91,0,5.91)).toBeUndefined(); // atrium outside the actual flight
  expect(at(9.9,0,2)).toBe('lobby'); // walkable gallery extends beyond source bounds
  expect(at(10.1,0,2)).toBe('lobby'); // 10 cm of edge jitter
  lookup.reset();
  expect(at(10.1,0,2)).toBeUndefined();

  const outdoor = {space:'campus'}, lobby = {...outdoor, building:'SC', floor:'lobby'};
  const upstairs = {...lobby, floor:'classrooms'}, gym = {space:'fitness-center-1'};
  expect(canSeePartyPlace(lobby, outdoor, 8, lookup.isFirstFloor)).toBe(true);
  expect(canSeePartyPlace(outdoor, lobby, 7, lookup.isFirstFloor)).toBe(true);
  expect(canSeePartyPlace(lobby, outdoor, 8.01, lookup.isFirstFloor)).toBe(false);
  expect(canSeePartyPlace(outdoor, upstairs, 1, lookup.isFirstFloor)).toBe(false);
  expect(canSeePartyPlace(lobby, upstairs, 1, lookup.isFirstFloor)).toBe(false);
  expect(canSeePartyPlace(lobby, {...lobby, building:'BI'}, 1, lookup.isFirstFloor)).toBe(false);
  expect(canSeePartyPlace(gym, outdoor, 1, lookup.isFirstFloor)).toBe(false);
  expect(canSeePartyPlace(gym, gym, 1, lookup.isFirstFloor)).toBe(true);
});

// v17 W3 review: a seated player's model is moved onto the seat while the render root stays at the standing spot.
it('samples a seated player at the seat, with the same p and sit fields', () => {
  const avatar = new Avatar(), seat = new Vector3(10.5, 3.9, 14.2);
  avatar.root.position.set(8, 3.4, 12); avatar.state = 'sit';
  const seated = sampleLocalPresentation(100, avatar, {kind:'walk'}, {space:'campus'}, false, seat);
  expect(seated).toMatchObject({p:[10.5,3.9,14.2], anim:'sit', mode:'walk', space:'campus'});
  expect(Object.keys(seated).sort()).toEqual(Object.keys(sampleLocalPresentation(100, avatar, {kind:'walk'}, {space:'campus'}, false)).sort());
  expect(sampleLocalPresentation(100, avatar, {kind:'walk'}, {space:'campus'}, false).p).toEqual([8,3.4,12]);
  // Standing up again (or a seat left over for a frame) samples the root.
  avatar.state = 'idle'; expect(sampleLocalPresentation(100, avatar, {kind:'walk'}, {space:'campus'}, false, seat).p).toEqual([8,3.4,12]);
});
