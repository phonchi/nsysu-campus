import * as T from 'three';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {RemoteAvatar, RemoteAvatarAssets} from '../src/multiplayer/remote-avatar';
import type {Profile, Sample} from '../src/multiplayer/protocol';
import {RAMP} from '../src/render/toon';
import type {RemoteVehicleKind} from '../src/multiplayer/remote-avatar';

const profile: Profile = {body: 'm', palette: 0, nickname: '海龜'};
function pose(t: number, x: number, yaw = 0, anim = 'walk'): Sample {
  return {t, p: [x, 0, 0], yaw, anim, space: 'campus', mode: 'walk'};
}

function rig(textured = false) {
  const scene = new T.Group();
  const map = textured ? new T.Texture({width: 256, height: 256} as HTMLCanvasElement) : null;
  const mesh = new T.SkinnedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial({map}));
  mesh.geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Uint16Array(24 * 4), 4));
  mesh.geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(new Float32Array(24 * 4), 4));
  mesh.name = 'Student';
  const hand = new T.Bone();
  hand.name = 'Hand';
  mesh.add(hand);
  mesh.bind(new T.Skeleton([hand]));
  scene.add(mesh);
  const animation = (name: string, end: number) => new T.AnimationClip(name, 1, [
    new T.NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, end]),
  ]);
  return {scene, animations: [animation('Idle', 0), animation('Walk', 0), animation('Wave', 1)], mesh, map};
}

afterEach(() => vi.unstubAllGlobals());

describe('remote avatar playback', () => {
  it('interpolates a batched pose on the sender timeline, turns on the short arc and holds the last sample', () => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    const angle = 179 * Math.PI / 180;
    avatar.push(0, [pose(0, 0, angle), pose(200, 2, -angle)], 10_200);
    avatar.render(10_350, 0, 200);
    expect(avatar.root.position.x).toBeCloseTo(1);
    expect(Math.abs(avatar.root.rotation.y)).toBeCloseTo(Math.PI);
    avatar.render(10_800, 0, 200);
    expect(avatar.root.position.x).toBe(2);
    avatar.render(11_000, 0, 200);
    expect(avatar.root.position.x).toBe(2);
    avatar.dispose();
  });

  it('scales buffer delay with the negotiated interval and ignores duplicate timestamps', () => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    avatar.push(0, [pose(100, 0), pose(500, 4)], 500);
    avatar.push(0, [pose(500, 99)], 510);
    avatar.render(800, 0, 400);
    expect(avatar.root.position.x).toBe(2);
  });

  it('snaps on a new epoch, excess speed or a long gap, and discards late epochs', () => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    avatar.push(0, [pose(100, 0)], 100);
    avatar.push(1, [pose(110, 1)], 110);
    avatar.push(0, [pose(200, -9)], 130);
    avatar.render(130, 0, 200);
    expect(avatar.root.position.x).toBe(1);
    avatar.push(1, [pose(210, 6)], 210);
    avatar.render(220, 0, 200);
    expect(avatar.root.position.x).toBe(6);
    avatar.push(1, [pose(1220, 7)], 1220);
    avatar.render(1225, 0, 200);
    expect(avatar.root.position.x).toBe(7);
  });

  it('plays a gesture once per event even if poses repeat the same gesture', async () => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    await avatar.setProfile(profile);
    const hand = avatar.root.getObjectByName('Hand')!;
    avatar.push(0, [pose(100, 0, 0, 'wave')], 100);
    avatar.render(100, .2, 200);
    expect(hand.position.x).toBe(0);
    expect(avatar.gesture(0, 1, 'wave')).toBe(true);
    avatar.render(300, .25, 200);
    expect(hand.position.x).toBeCloseTo(.25);
    expect(avatar.gesture(0, 1, 'wave')).toBe(false);
    avatar.render(500, .25, 200);
    expect(hand.position.x).toBeCloseTo(.5);
    avatar.push(1, [pose(600, 0)], 600);
    expect(avatar.gesture(0, 2, 'wave')).toBe(false);
    expect(avatar.gesture(1, 2, 'wave')).toBe(true);
    avatar.dispose();
  });

  it.each([
    ['event then pose', false], ['event then pose', true],
    ['pose then event', false], ['pose then event', true],
  ] as const)('finishes one wave after two idle seconds (%s, frame between packets: %s)', async (order, betweenFrames) => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    try {
      await avatar.setProfile(profile);
      const hand = avatar.root.getObjectByName('Hand')!;
      avatar.push(0, [pose(0, 0, 0, 'idle')], 0);
      avatar.render(0, 0, 200);
      let now = 2000;
      avatar.render(now, 2, 200);

      const frame = () => {
        now += 250;
        avatar.render(now, .25, 200);
        return hand.position.x;
      };
      const event = () => expect(avatar.gesture(0, 1, 'wave')).toBe(true);
      const snapshot = () => avatar.push(0, [pose(2000, 0, 0, 'wave')], now);
      const eventFirst = order === 'event then pose';
      const trace: number[] = [];
      if (eventFirst) event(); else snapshot();
      if (betweenFrames) {
        if (eventFirst) trace.push(frame()); else expect(frame()).toBe(0);
      }
      if (eventFirst) snapshot(); else event();
      expect(avatar.gesture(0, 1, 'wave')).toBe(false);
      while (trace.length < 4) trace.push(frame());
      for (const [i, x] of trace.entries()) expect(x).toBeCloseTo((i + 1) / 4);
      // The pose still says "wave"; only a new event may start it again.
      expect(frame()).toBeCloseTo(0);
      expect(frame()).toBeCloseTo(0);
    } finally { avatar.dispose(); }
  });

  it.each(['epoch', 'transit'])('clears playing and pending gestures across a %s boundary', async boundary => {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => rig()));
    try {
      await avatar.setProfile(profile);
      const hand = avatar.root.getObjectByName('Hand')!;
      avatar.push(0, [pose(0, 0, 0, 'idle')], 0);
      expect(avatar.gesture(0, 1, 'wave')).toBe(true);
      avatar.render(250, .25, 200);
      expect(hand.position.x).toBeCloseTo(.25);
      expect(avatar.gesture(0, 2, 'wave')).toBe(true);
      if (boundary === 'transit') {
        avatar.enterTransit(1);
        expect(avatar.gesture(1, 3, 'wave')).toBe(false);
        avatar.root.visible = true;
      }
      const epoch = boundary === 'transit' ? 2 : 1;
      avatar.push(epoch, [pose(300, 0, 0, 'wave')], 300);
      avatar.render(500, .25, 200);
      expect(hand.position.x).toBeCloseTo(0);
      expect(avatar.gesture(0, 3, 'wave')).toBe(false);
    } finally { avatar.dispose(); }
  });
});

describe('remote travel and activity poses', () => {
  function student() {
    const raw = rig();
    const hips = new T.Object3D();
    hips.name = 'Hips';
    hips.position.set(0, 1, .05);
    raw.scene.add(hips);
    const left = new T.Object3D(), right = new T.Object3D();
    left.name = 'PalmL'; right.name = 'Palm_R';
    left.position.set(.25, 1.25, 0); right.position.set(-.25, .9, 0);
    raw.scene.add(left);
    raw.scene.getObjectByName('Hand')!.add(right);
    // Like both campus student GLBs, this fixture has Sit and no Ride.
    for (const [index, name] of ['Sit','Swim','Tread','PaddleStand','PaddleSit','Run'].entries()) {
      raw.animations.push(new T.AnimationClip(name, 1, [
        new T.NumberKeyframeTrack('Hand.position[x]', [0, 1], [index + 1, index + 1]),
      ]));
    }
    return raw;
  }

  it('mounts late props once, aligns the seated pelvis, and detaches shared assets without disposing them', async () => {
    const source = new T.Group(), map = new T.Texture();
    const prop = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({map}));
    prop.castShadow = true;
    const saddle = new T.Object3D();
    saddle.name = 'saddle';
    saddle.position.set(0, .745, .02);
    source.add(prop, saddle);
    const freeGeometry = vi.spyOn(prop.geometry, 'dispose');
    const freeMaterial = vi.spyOn(prop.material, 'dispose');
    const freeTexture = vi.spyOn(map, 'dispose');
    let ready = false;
    const clone = vi.fn((kind: RemoteVehicleKind) => {
      if (!ready) return;
      const copy = source.clone(true);
      copy.name = kind;
      return copy;
    });
    const peer = new RemoteAvatar(new RemoteAvatarAssets(async () => student()), clone);
    await peer.setProfile(profile);
    const hip = peer.root.getObjectByName('Hips')!;
    peer.push(0, [{...pose(0, 4, 1), p:[4,2,-2], mode:'bike', anim:'ride'}], 0);
    peer.render(0, .1, 200);
    expect(peer.root.getObjectByName('Hand')!.position.x).toBeCloseTo(1);
    expect(clone).toHaveBeenCalledTimes(1);
    ready = true;
    peer.render(100, .1, 200);
    expect(clone).toHaveBeenCalledTimes(1);
    peer.render(500, .1, 200);
    peer.render(550, .1, 200);
    expect(clone).toHaveBeenCalledTimes(2);
    const bike = peer.root.getObjectByName('bike')!;
    const seat = bike.getObjectByName('saddle')!.getWorldPosition(new T.Vector3());
    expect(hip.getWorldPosition(new T.Vector3()).distanceTo(seat.add(new T.Vector3(0,.07,0)))).toBeCloseTo(0);
    expect(bike.getWorldQuaternion(new T.Quaternion()).angleTo(peer.root.quaternion)).toBeCloseTo(0);
    expect(source.parent).toBeNull();
    expect(prop.castShadow).toBe(true);

    peer.enterTransit(1);
    expect(peer.root.visible).toBe(false);
    expect(peer.root.getObjectByName('bike')).toBeUndefined();
    expect(bike.parent).toBeNull();
    peer.push(1, [pose(700, -9)], 700);
    peer.push(0, [pose(800, -20)], 800);
    peer.render(800, .1, 200);
    expect(peer.root.position.toArray()).toEqual([4,2,-2]);
    peer.push(2, [pose(900, 10)], 900);
    peer.root.visible = true; // the receiving viewport allows this floor again
    peer.enterTransit(1);
    peer.render(900, .1, 200);
    expect(peer.root.position.toArray()).toEqual([10,0,0]);
    expect(hip.getWorldPosition(new T.Vector3()).y).toBeCloseTo(1);
    expect(peer.root.getObjectByName('Hand')!.position.x).toBeCloseTo(0);
    peer.dispose();
    expect(freeGeometry).not.toHaveBeenCalled();
    expect(freeMaterial).not.toHaveBeenCalled();
    expect(freeTexture).not.toHaveBeenCalled();
    prop.geometry.dispose(); prop.material.dispose(); map.dispose();
  });

  it('keeps the riding pose when a gesture and a same-epoch mount overlap', async () => {
    const peer = new RemoteAvatar(new RemoteAvatarAssets(async () => student()));
    try {
      await peer.setProfile(profile);
      peer.push(0, [pose(0, 0, 0, 'idle')], 0);
      peer.gesture(0, 1, 'wave');
      peer.push(0, [{...pose(100, 0, 0, 'ride'), mode:'bike'}], 100);
      peer.render(100, .25, 200);
      const hand = peer.root.getObjectByName('Hand')!;
      expect(hand.position.x).toBeCloseTo(1); // student Sit clip
      peer.push(0, [pose(350, 0, 0, 'idle')], 350);
      peer.render(350, .25, 200);
      expect(hand.position.x).toBeCloseTo(.5); // elapsed wave, without a new event
    } finally { peer.dispose(); }
  });

  it('uses the visible water root and correct craft pose, never the carried capsule offset', async () => {
    const clone = vi.fn((kind: RemoteVehicleKind) => {
      const copy = new T.Group(); copy.name = kind;
      return copy;
    });
    const peer = new RemoteAvatar(new RemoteAvatarAssets(async () => student()), clone);
    await peer.setProfile(profile);
    const frame = (epoch: number, mode: string, anim: string, y: number) => {
      peer.push(epoch, [{...pose(epoch * 200, 1, .7, anim), mode, p:[1,y,2]}], epoch * 200);
      peer.render(epoch * 200, .2, 200);
      expect(peer.root.position.y).toBe(y);
      return peer.root.getObjectByName('Hand')!.position.x;
    };
    expect(frame(0, 'swim', 'swim', -.6)).toBeCloseTo(2);
    expect(frame(1, 'swim', 'tread', -.6)).toBeCloseTo(3);
    expect(frame(2, 'rescue', 'swim', -.6)).toBeCloseTo(3);
    expect(clone).not.toHaveBeenCalled();
    expect(frame(3, 'sup', 'paddleStand', -.6+.13)).toBeCloseTo(4);
    const sup = peer.root.getObjectByName('sup')!;
    expect(sup.getWorldPosition(new T.Vector3()).y).toBeCloseTo(-.6);
    const bow = new T.Vector3(0,0,1).applyQuaternion(sup.getWorldQuaternion(new T.Quaternion()));
    expect(bow.dot(new T.Vector3(-Math.sin(.7),0,-Math.cos(.7)))).toBeCloseTo(1);
    expect(frame(4, 'kayak', 'paddleSit', -.6+.22)).toBeCloseTo(5);
    expect(peer.root.getObjectByName('sup')).toBeUndefined();
    expect(peer.root.getObjectByName('kayak')!.getWorldPosition(new T.Vector3()).y).toBeCloseTo(-.6);
    expect(frame(5, 'exercise', 'ride', -30)).toBeCloseTo(1);
    expect(peer.root.getObjectByName('kayak')).toBeUndefined();
    expect(peer.root.getObjectByName('Hips')!.getWorldPosition(new T.Vector3()).y).toBeCloseTo(-29);
    expect(frame(6, 'exercise', 'run', -30)).toBeCloseTo(6);
    expect(frame(7, 'exercise', 'idle', 0)).toBeCloseTo(0);
    expect(clone.mock.calls.map(([kind]) => kind)).toEqual(['sup','kayak']);
    peer.dispose();
  });

  it('fits late paddle clones to animated hands, discarding stale craft props when the next asset fails', async () => {
    const originalPaddle = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial());
    const freeGeometry = vi.spyOn(originalPaddle.geometry, 'dispose');
    const freeMaterial = vi.spyOn(originalPaddle.material, 'dispose');
    let loaded = false;
    const clonePaddle = vi.fn((kind: 'sup' | 'kayak') => {
      if (!loaded) return;
      const copy = originalPaddle.clone(); copy.name = kind + '-paddle';
      return copy;
    });
    const peer = new RemoteAvatar(new RemoteAvatarAssets(async () => student()), kind => {
      if (kind === 'kayak') throw new Error('unavailable');
      const vessel = new T.Group(); vessel.name = kind;
      return vessel;
    }, clonePaddle);
    await peer.setProfile(profile);
    const palm = (name: string) => peer.root.getObjectByName(name)!.getWorldPosition(new T.Vector3());
    peer.push(0, [{ ...pose(0, 9, -.8), mode: 'sup', anim: 'paddleStand' }], 0);
    peer.render(0, .1, 200);
    expect(clonePaddle).toHaveBeenCalledTimes(1);
    loaded = true;
    peer.render(550, .1, 200);
    const sup = peer.root.getObjectByName('sup-paddle')!;
    const grip = sup.localToWorld(new T.Vector3(0, 1.05, 0));
    expect(grip.distanceTo(palm('Palm_R'))).toBeCloseTo(0);
    const axis = new T.Vector3(0,1,0).applyQuaternion(sup.getWorldQuaternion(new T.Quaternion()));
    expect(axis.dot(palm('PalmL').sub(palm('Palm_R')).normalize())).toBeCloseTo(1);
    peer.push(1, [{ ...pose(700, 10, -.4), mode:'kayak', anim:'paddleSit' }], 700);
    peer.render(700, .1, 200);
    expect(sup.parent).toBeNull();
    expect(peer.root.getObjectByName('sup')).toBeUndefined();
    expect(peer.root.getObjectByName('kayak')).toBeUndefined();
    const kayak = peer.root.getObjectByName('kayak-paddle')!;
    const midpoint = palm('PalmL').add(palm('Palm_R')).multiplyScalar(.5);
    expect(kayak.getWorldPosition(new T.Vector3()).distanceTo(midpoint)).toBeCloseTo(0);
    const shaft = new T.Vector3(1,0,0).applyQuaternion(kayak.getWorldQuaternion(new T.Quaternion()));
    expect(shaft.dot(palm('PalmL').sub(palm('Palm_R')).normalize())).toBeCloseTo(1);
    peer.enterTransit(2);
    expect(kayak.parent).toBeNull();
    peer.dispose();
    expect(freeGeometry).not.toHaveBeenCalled();
    expect(freeMaterial).not.toHaveBeenCalled();
    originalPaddle.geometry.dispose(); originalPaddle.material.dispose();
  });
});

describe('remote character resources', () => {
  const empty = { mixers: 0, skeletons: 0, paletteTextures: 0, sourceLeases: 0 };
  it('shares GLB geometry and cached colour atlas while skeletons and materials belong to each peer', async () => {
    const draw = vi.fn();
    vi.stubGlobal('document', {createElement: () => ({getContext: () => ({drawImage: draw, fillRect() {}})})});
    const raw = rig(true), load = vi.fn(async () => raw);
    const freeGeometry = vi.spyOn(raw.mesh.geometry, 'dispose');
    const freeOriginalMap = vi.spyOn(raw.map!, 'dispose');
    const freeRamp = vi.spyOn(RAMP, 'dispose');
    const assets = new RemoteAvatarAssets(load);
    const inspect = assets.resources;
    expect(inspect()).toEqual(empty);
    const a = new RemoteAvatar(assets), b = new RemoteAvatar(assets);
    const firstLoad = a.setProfile(profile), sharedLoad = b.setProfile({...profile, nickname: '山羌'});
    expect(inspect()).toEqual({...empty, sourceLeases: 2});
    await Promise.all([firstLoad, sharedLoad]);
    expect(inspect()).toEqual({mixers: 2, skeletons: 2, paletteTextures: 1, sourceLeases: 2});
    const first = a.root.getObjectByName('Student') as T.SkinnedMesh;
    const second = b.root.getObjectByName('Student') as T.SkinnedMesh;
    const firstMat = first.material as T.MeshToonMaterial, secondMat = second.material as T.MeshToonMaterial;
    expect(a.root.children[0].rotation.y).toBe(Math.PI);
    expect(load).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(first.geometry).toBe(second.geometry);
    expect(first.skeleton).not.toBe(second.skeleton);
    expect(first.skeleton.bones[0]).not.toBe(second.skeleton.bones[0]);
    expect(firstMat).not.toBe(secondMat);
    expect(firstMat.map).toBe(secondMat.map);
    const hull = first.getObjectByName('outline') as T.SkinnedMesh;
    expect(hull.skeleton).toBe(first.skeleton);
    const freeHull = vi.spyOn(hull.material as T.Material, 'dispose');
    const freeSkeleton = vi.spyOn(first.skeleton, 'dispose');
    const freeAtlas = vi.spyOn(firstMat.map!, 'dispose');
    await a.setProfile({...profile, palette: 1});
    expect(inspect()).toEqual({mixers: 2, skeletons: 2, paletteTextures: 2, sourceLeases: 2});
    expect(draw).toHaveBeenCalledTimes(2);
    expect(freeSkeleton).toHaveBeenCalledTimes(1);
    expect(freeAtlas).not.toHaveBeenCalled();
    b.dispose();
    expect(inspect()).toEqual({mixers: 1, skeletons: 1, paletteTextures: 1, sourceLeases: 1});
    expect(freeAtlas).toHaveBeenCalledTimes(1);
    expect(freeGeometry).not.toHaveBeenCalled();
    a.dispose();
    expect(inspect()).toEqual(empty);
    assets.dispose();
    await Promise.resolve();
    expect(freeGeometry).toHaveBeenCalledTimes(1);
    expect(freeOriginalMap).toHaveBeenCalledTimes(1);
    expect(freeHull).not.toHaveBeenCalled();
    expect(freeRamp).not.toHaveBeenCalled();
    expect(inspect()).toEqual(empty);
    freeHull.mockRestore();
    freeRamp.mockRestore();
  });

  it('ignores obsolete body loads and releases models arriving after the party is closed', async () => {
    const m = rig(), f = rig();
    const releaseM = vi.spyOn(m.mesh.geometry, 'dispose'), releaseF = vi.spyOn(f.mesh.geometry, 'dispose');
    let finish!: (asset: ReturnType<typeof rig>) => void;
    const pending = new Promise<ReturnType<typeof rig>>(resolve => { finish = resolve; });
    const assets = new RemoteAvatarAssets(body => body === 'm' ? pending : Promise.resolve(f));
    const avatar = new RemoteAvatar(assets);
    const early = avatar.setProfile(profile);
    await avatar.setProfile({...profile, body: 'f'});
    const model = avatar.root.children[0];
    finish(m);
    await early;
    expect(releaseM).toHaveBeenCalledTimes(1);
    expect(avatar.root.children).toEqual([model]);
    avatar.dispose();
    assets.dispose();
    await Promise.resolve();
    expect(releaseF).toHaveBeenCalledTimes(1);

    const late = rig(), freeLate = vi.spyOn(late.mesh.geometry, 'dispose');
    let arrive!: (asset: ReturnType<typeof rig>) => void;
    const party = new RemoteAvatarAssets(() => new Promise(resolve => { arrive = resolve; }));
    const inspect = party.resources;
    const gone = new RemoteAvatar(party);
    const ready = gone.setProfile(profile);
    expect(inspect()).toEqual({...empty, sourceLeases: 1});
    // Closing assets must release even a lease held by a still-pending peer.
    party.dispose();
    expect(inspect()).toEqual(empty);
    gone.dispose();
    arrive(late);
    await ready;
    expect(gone.root.children).toHaveLength(0);
    expect(freeLate).toHaveBeenCalledTimes(1);
    expect(inspect()).toEqual(empty);
  });

  it('drops a rejected GLB lease and leaves the fallback independent of asset counters', async () => {
    const assets = new RemoteAvatarAssets(async () => { throw new Error('missing GLB'); });
    const inspect = assets.resources;
    const peer = new RemoteAvatar(assets);
    const ready = peer.setProfile(profile);
    expect(inspect()).toEqual({...empty, sourceLeases: 1});
    await ready;
    expect(inspect()).toEqual(empty);
    expect(peer.root.children[0]).toBeInstanceOf(T.Mesh);
    peer.dispose();
    assets.dispose();
    expect(peer.root.children).toHaveLength(0);
    expect(inspect()).toEqual(empty);
  });
});
