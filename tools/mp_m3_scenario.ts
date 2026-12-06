// Visible player roots in world metres. The source data and the SC frame
// transform are checked by tests/multiplayer-bot-m3.test.ts.
import type { Sample } from '../src/multiplayer/protocol.ts';

type Location = Omit<Sample, 't' | 'yaw'>;
export type ReplayStage =
  | { name: string; epoch: number; pose: Location; cut?: boolean }
  | { name: string; epoch: number; carrier: 'bus' | 'lift'; destination: string; blocked?: boolean };

const outdoors = (p: Sample['p'], anim = 'idle', mode = 'walk'): Location => ({ p, anim, mode, space: 'campus' });
const liftLanding = (floor: string, y: number): Location => ({
  ...outdoors([-28.29257, y, 93.32628]), building: 'SC', floor,
});

export const M3_STAGES: ReplayStage[] = [
  { name: 'bike at arcade', epoch: 0, pose: outdoors([-69, 0.2, 119], 'ride', 'bike') },
  { name: 'swim sea-swim', epoch: 1, cut: true, pose: outdoors([-334, -0.6, 115], 'swim', 'swim') },
  { name: 'tread sea-swim', epoch: 1, pose: outdoors([-334, -0.6, 115], 'tread', 'swim') },
  { name: 'SUP sup-loop', epoch: 2, cut: true, pose: outdoors([-332, -0.47, 62], 'paddleStand', 'sup') },
  { name: 'kayak kayak-loop', epoch: 3, cut: true, pose: outdoors([-332, -0.38, 72], 'paddleSit', 'kayak') },
  // v14 open sea: a sailed Laser west of the v13 envelope (x < -700). Root = helm anchor lowered by the seated pelvis.
  { name: 'sail offshore', epoch: 4, cut: true, pose: outdoors([-859, -0.48, 105], 'sit', 'sail') },
  // Protocol v4: 濱海一路 in front of the ferry hall, south of PLAY_BOUNDS (z > 744; world/ferry-front.ts).
  { name: 'walk ferry front', epoch: 5, cut: true, pose: outdoors([445, -0.34, 750], 'walk') },
  // Protocol v5: the ground-floor arcade of the consular residence above 哨船頭.
  { name: 'walk Shaochuan arcade', epoch: 6, cut: true, pose: outdoors([48.02, 26.75, 859.68], 'walk') },
  { name: 'board at gate-in', epoch: 7, cut: true, pose: outdoors([-81.83, -0.097, 592.07]) },
  { name: 'ride campus-bus', epoch: 8, carrier: 'bus', destination: 'admin-up' },
  { name: 'alight blocked', epoch: 8, carrier: 'bus', destination: 'admin-up', blocked: true },
  { name: 'alight admin-up', epoch: 9, pose: outdoors([-56.46, -0.14, 147.84]) },
  // v20: the lasting ground poses (old relays read them as idle, so the m3 check proves a v20 relay).
  { name: 'sit on the ground admin-up', epoch: 9, pose: outdoors([-56.46, -0.14, 147.84], 'sitGround') },
  { name: 'lie on the ground admin-up', epoch: 9, pose: outdoors([-56.46, -0.14, 147.84], 'lie') },
  { name: 'approach SC-lift-1', epoch: 10, cut: true, pose: liftLanding('SC-1F', 0.08) },
  { name: 'ride SC-lift-1', epoch: 11, carrier: 'lift', destination: 'SC-2F' },
  { name: 'leave lift on SC-2F', epoch: 12, pose: liftLanding('SC-2F', 3.78) },
  { name: 'walk to fitness-portal-gym', epoch: 13, cut: true, pose: outdoors([-29.8, -0.172, 161.34]) },
  { name: 'enter fitness-center-1', epoch: 14, pose: {
    ...outdoors([-23.8, -30, 193.14]), space: 'fitness-center-1',
  } },
];
