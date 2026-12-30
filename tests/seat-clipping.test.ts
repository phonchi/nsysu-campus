import { beforeAll, describe, expect, it } from 'vitest';
import * as T from 'three';
import { Avatar } from '../src/walk/avatar';
import { RemoteAvatar, RemoteAvatarAssets } from '../src/multiplayer/remote-avatar';
import { SeatRegistry } from '../src/world/seats';
import { loadRideAsset } from '../tools/ride-assets';
import { bodyPoints, clipping, seatFixtures, sitOn, type SeatFixture } from './seat-fixtures';

let fixtures: SeatFixture[];
beforeAll(async () => { fixtures = await seatFixtures(); });

describe.each(['m', 'f'] as const)('v22 seated body %s', body => {
  it('stays out of every kind of seat, its backrest and the furniture in front', async () => {
    const asset = await loadRideAsset(`public/models/characters/student-${body}.glb`); asset.scene.rotation.y = Math.PI;
    const avatar = new Avatar(); avatar.setModel(asset.scene, asset.animations);
    for (const f of fixtures) {
      sitOn(avatar, f); const c = clipping(avatar, f), points = bodyPoints(avatar), name = `${body} ${f.name}`;
      expect(c.torso.depth, `${name} torso`).toBeLessThan(.005);
      const skirt = body === 'f' ? .04 : 0; // the hem spreads into the cushion
      expect(c.hips.depth, `${name} hips`).toBeLessThan(.01 + skirt);
      expect(c.foot.depth, `${name} foot`).toBeLessThan(.01);
      expect(c.arm.depth, `${name} arm`).toBeLessThan(.02);
      expect(c.thigh.depth, `${name} thigh`).toBeLessThan(.015 + skirt); expect(c.thigh.share, `${name} thigh`).toBeLessThan(body === 'f' ? .3 : .06);
      expect(c.shin.depth, `${name} shin`).toBeLessThan(.025); expect(c.shin.share, `${name} shin`).toBeLessThan(.04);
      // The seat carries the pelvis. Short legs: the soles never sink, and hang a hand's breadth above the floor at most.
      const low = (p: T.Vector3[]) => Math.min(...p.map(v => v.y));
      expect(low(points.hips) - f.seat.foot.y, `${name} pelvis`).toBeCloseTo(f.seat.spec.surfaceHeight - skirt, 2);
      expect(low(points.foot) - f.floor, `${name} soles`).toBeGreaterThan(-.01);
      expect(low(points.foot) - f.floor, `${name} soles`).toBeLessThan(.13);
      // Sitting, not leaning: the thighs are nearer to level than to upright.
      const bone = (n: string) => { let p = new T.Vector3(); avatar.root.traverse(o => { if (o instanceof T.Bone && o.name.replace(/\./g, '') === n) p = o.getWorldPosition(new T.Vector3()); }); return p; };
      const hip = bone('UpperLegL'), knee = bone('LowerLegL'); expect((hip.y - knee.y) / hip.distanceTo(knee), `${name} thigh slope`).toBeLessThan(.36);
    }
    avatar.dispose();
  });

  it('a teammate sits exactly like the local player, and stands up clean', async () => {
    const load = async () => { const a = await loadRideAsset(`public/models/characters/student-${body}.glb`); return { scene: a.scene, animations: a.animations }; };
    const asset = await load(); asset.scene.rotation.y = Math.PI;
    const avatar = new Avatar(); avatar.setModel(asset.scene, asset.animations);
    for (const f of fixtures.filter(f => ['bench', 'sofa-back', 'eatery-table', 'umbrella_set'].includes(f.name))) {
      const seats = new SeatRegistry({}, () => 0, () => 0); seats.add('s', { ...f.seat.spec, y: f.floor });
      const remote = new RemoteAvatar(new RemoteAvatarAssets(load), undefined, undefined, p => seats.at(p));
      await remote.setProfile({ nickname: '', body, palette: 0 });
      const p = f.seat.foot.toArray() as [number, number, number], sample = (t: number, anim: string) => ({ t, p, yaw: f.seat.spec.yaw, anim, mode: 'walk', space: 'campus' });
      remote.root.visible = true;
      remote.push(1, [sample(0, 'sit')], 0); for (let i = 1; i <= 20; i++) remote.render(i * 50, .05, 400);
      const low = (o: { root: T.Object3D }, k: 'hips' | 'foot') => Math.min(...bodyPoints(o)[k].map(v => v.y));
      expect(low(remote, 'hips') - f.floor, f.name).toBeCloseTo(f.seat.spec.surfaceHeight - (body === 'f' ? .04 : 0), 2);
      expect((remote as unknown as { held?: { kept?: boolean } }).held?.kept, 'solved once, then held').toBe(true);
      const c = clipping(remote, f); expect(c.torso.depth, f.name).toBeLessThan(.005); expect(c.shin.depth, f.name).toBeLessThan(.025);
      // Standing up restores the untouched skeleton: every hip and foot vertex is where it is on a teammate who never sat.
      const other = new RemoteAvatar(new RemoteAvatarAssets(load), undefined, undefined, q => seats.at(q));
      await other.setProfile({ nickname: '', body, palette: 0 }); other.root.visible = true; other.push(1, [sample(0, 'idle')], 0);
      for (let i = 1; i <= 20; i++) other.render(i * 50, .05, 400);
      remote.push(1, [sample(1200, 'idle')], 1200); other.push(1, [sample(1200, 'idle')], 1200);
      for (let i = 1; i <= 30; i++) { remote.render(1200 + i * 50, .05, 400); other.render(1200 + i * 50, .05, 400); }
      const stood = bodyPoints(remote), fresh = bodyPoints(other);
      expect(Math.abs(low(remote, 'foot') - f.floor), f.name).toBeLessThan(.03);
      // The idle clips started at different times, so allow the breathing sway but no leftover seat offset.
      for (const k of ['hips', 'foot'] as const) expect(Math.max(...stood[k].map((v, i) => v.distanceTo(fresh[k][i]))), `${f.name} ${k}`).toBeLessThan(.04);
      other.dispose();
      remote.dispose();
    }
    avatar.dispose();
  });
});
