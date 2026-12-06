import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { GESTURES, GestureMenu } from '../src/walk/gestures';
import { GROUND_POSE_SHAPE, GROUND_POSE_TEXT, HEAD_EYE_OFFSET, GroundPoses, groundPoseBlocked, groundPoseSpace, type GroundPoseContext, type PoseSpace } from '../src/walk/ground-pose';
import { Avatar } from '../src/walk/avatar';
import { CLIPS, ONE_SHOT, resolveAvatarClips } from '../src/walk/avatar-clips';
import { CameraRig, EYE, type GroundView } from '../src/walk/camera-rig';
import { RapierController, initPhysics } from '../src/walk/controller';
import { ObstacleField } from '../src/walk/obstacles';
import { decode, encode, normalizeSample, VERSION, type Sample } from '../src/multiplayer/protocol';
import { sampleLocalPresentation } from '../src/multiplayer/local-presence';
import { partyMemberStatus } from '../src/multiplayer/party';
import { RemoteAvatar, RemoteAvatarAssets } from '../src/multiplayer/remote-avatar';
import { hudTemplate } from '../src/walk/hud';
import { loadRideAsset } from '../tools/ride-assets';

const DT = 1 / 60;
afterEach(() => vi.unstubAllGlobals());

describe('gesture menu: 1–6', () => {
  function menu() {
    const element: Record<string, unknown> = { hidden: true, setAttribute() {}, addEventListener() {}, remove() {}, querySelector: () => null };
    vi.stubGlobal('document', { createElement: () => element, activeElement: null });
    const chosen: string[] = [];
    const m = new GestureMenu({ append() {} } as unknown as HTMLElement, id => chosen.push(id), () => {});
    return { m, chosen, element };
  }
  it('lists the four gestures, then 坐下 and 躺下', () => {
    expect(GESTURES.map(g => g.id)).toEqual(['wave', 'bow', 'thumbsUp', 'clap', 'sitGround', 'lie']);
    const { element } = menu();
    expect(element.innerHTML).toContain('5 · 坐下'); expect(element.innerHTML).toContain('6 · 躺下');
    expect(element.innerHTML).toContain('data-gesture="lie"');
  });
  it('keys 1–6 pick and close; 7 and other keys do nothing', () => {
    const { m, chosen } = menu();
    for (const k of ['1', '2', '3', '4', '5', '6']) { m.toggle(); expect(m.open).toBe(true); m.key(k); expect(m.open).toBe(false); }
    expect(chosen).toEqual(GESTURES.map(g => g.id));
    m.toggle(); m.key('7'); m.key('0'); m.key('x'); expect(m.open).toBe(true); expect(chosen).toHaveLength(6);
    m.key('t'); expect(m.open).toBe(false);
  });
});

const context = (o: Partial<GroundPoseContext> = {}): GroundPoseContext => ({ walking: true, onGround: true, ownsMotion: false, riding: false, carried: false, seated: false, activity: false, moving: false, routing: false, position: new T.Vector3(3, 0, 4), heading: 0, ...o });
function poses(start: Partial<GroundPoseContext> = {}, space: PoseSpace = 'ok') {
  const state = { c: context(start), space, applied: [] as (string | undefined)[], said: [] as string[] };
  const p = new GroundPoses({ context: () => state.c, space: () => state.space, apply: id => state.applied.push(id), say: text => state.said.push(text) });
  return { p, state };
}

describe('lasting ground poses: entering and standing up', () => {
  it('enters, holds while nothing changes, and the same pick again stands up', () => {
    const { p, state } = poses();
    expect(p.choose('sitGround')).toBe(true); expect(p.current).toBe('sitGround');
    for (let i = 0; i < 600; i++) p.tick();
    expect(p.current).toBe('sitGround'); expect(state.applied).toEqual(['sitGround']);
    expect(state.said).toEqual([GROUND_POSE_TEXT.sitGround.entered]);
    p.choose('sitGround'); expect(p.current).toBeUndefined(); expect(state.applied).toEqual(['sitGround', undefined]);
  });
  it('switches straight between sitting and lying, both ways', () => {
    const { p, state } = poses();
    p.choose('sitGround'); p.choose('lie'); expect(p.current).toBe('lie');
    p.choose('sitGround'); expect(p.current).toBe('sitGround');
    expect(state.applied).toEqual(['sitGround', 'lie', 'sitGround']);
  });
  it.each<[string, Partial<GroundPoseContext>]>([
    ['movement input (WASD / stick)', { moving: true }],
    ['a jump or a drop (off the ground)', { onGround: false }],
    ['the bike', { riding: true }],
    ['a route starting (帶路)', { routing: true }],
    ['a lift or its car', { carried: true }],
    ['water, bus or fitness equipment', { ownsMotion: true }],
    ['a bench or activity seat', { seated: true }],
    ['a campus activity', { activity: true }],
    ['leaving walking mode', { walking: false }],
    ['a teleport', { position: new T.Vector3(40, 0, 4) }],
    ['being moved to another floor', { position: new T.Vector3(3, 3.2, 4) }],
  ])('stands up on %s', (_name, change) => {
    for (const id of ['sitGround', 'lie'] as const) {
      const { p, state } = poses();
      p.choose(id); p.tick(); expect(p.current).toBe(id);
      state.c = context(change); p.tick();
      expect(p.current).toBeUndefined(); expect(state.applied.at(-1)).toBeUndefined();
    }
  });
  it('stand() is what the runtime calls for an interaction, a gesture, the bike key and the jump button', () => {
    const { p, state } = poses();
    expect(p.stand()).toBe(false); expect(state.applied).toEqual([]);
    p.choose('lie'); expect(p.stand()).toBe(true); expect(p.current).toBeUndefined();
    const runtime = readFileSync('src/walk/runtime.ts', 'utf8');
    for (const hook of ['groundPoses.stand(); current.run();', 'groundPoses.stand();bike.toggle(', 'moveStarted() { avatar.cancelGesture();groundPoses.stand();',
      "case 'jump': avatar.cancelGesture();groundPoses.stand();", 'clearAuto(true);groundPoses.stand();}', 'groundPoses.tick();', 'if(isGroundPose(id)){groundPoses.choose(id);return;}\n    groundPoses.stand();'])
      expect(runtime).toContain(hook);
  });
  it('small settling of the footpoint is not a move', () => {
    const { p, state } = poses();
    p.choose('lie'); state.c = context({ position: new T.Vector3(3.05, .04, 4.03) }); p.tick();
    expect(p.current).toBe('lie');
  });
});

describe('where a pose is refused', () => {
  it.each<[string, Partial<GroundPoseContext>]>([
    ['in the air', { onGround: false }], ['in water / on the bus', { ownsMotion: true }], ['on the bike', { riding: true }],
    ['in a lift', { carried: true }], ['on an activity seat', { seated: true }], ['in an activity', { activity: true }],
    ['in the overview', { walking: false }], ['while being guided', { routing: true }],
  ])('%s: says one sentence and stays standing', (_name, c) => {
    for (const id of ['sitGround', 'lie'] as const) {
      const { p, state } = poses(c);
      expect(p.choose(id)).toBe(false); expect(p.current).toBeUndefined(); expect(state.applied).toEqual([]);
      expect(state.said).toEqual([GROUND_POSE_TEXT[id].unavailable]);
    }
    expect(GROUND_POSE_TEXT.sitGround.unavailable).toBe('這裡不能坐下');
  });
  it('groundPoseBlocked names the first reason and is silent on open ground', () => {
    expect(groundPoseBlocked(context())).toBeUndefined();
    expect(groundPoseBlocked(context({ riding: true, onGround: false }))).toBe('riding');
    expect(groundPoseBlocked(context({ onGround: false }))).toBe('air');
  });
  it('lying is refused where the body does not fit; sitting there is still allowed, and a sitter stays sitting', () => {
    const { p, state } = poses({}, 'narrow');
    expect(p.choose('lie')).toBe(false); expect(state.said).toEqual(['這裡太窄，躺不下']);
    expect(p.choose('sitGround')).toBe(true);
    expect(p.choose('lie')).toBe(false); expect(p.current).toBe('sitGround');
    state.space = 'uneven'; p.choose('lie'); expect(state.said.at(-1)).toBe('這裡不夠平，躺不下'); expect(p.current).toBe('sitGround');
  });
});

describe('lying space check against the collision world', () => {
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial()); m.position.set(x, y, z); return m; };
  beforeAll(async () => { await initPhysics(); });
  function world(extra: (r: T.Group) => void = () => {}) {
    const r = new T.Group(); r.add(box(60, 1, 60, 0, -.5, 0)); extra(r);
    const p = new RapierController(r); p.teleport(new T.Vector3(0, .1, 0)); for (let i = 0; i < 20; i++) p.step(new T.Vector3(), DT, false);
    const field = new ObstacleField();
    const fits = (heading: number, at = p.position) => groundPoseSpace(GROUND_POSE_SHAPE.lie, at, heading, { sweep: (a, b, r) => p.sweep(a, b, r), supportAt: (x, z, y) => p.supportAt(x, z, y), fieldClear: (a, b, r) => field.clear(a, b, r) });
    return { p, field, fits };
  }
  it('open flat ground fits in every direction', () => {
    const { fits } = world();
    for (let k = 0; k < 8; k++) expect(fits(k * Math.PI / 4)).toBe('ok');
  });
  // Heading 0 faces -Z: the feet point to -Z, the head lies toward +Z.
  it('a wall in front of the feet refuses; lying along the same wall fits', () => {
    const { fits } = world(r => r.add(box(6, 3, .3, 0, 1.5, -.6)));
    expect(fits(0)).toBe('narrow');
    expect(fits(Math.PI / 2)).toBe('ok');
  });
  it('a wall behind, on the head side, refuses too (the first-person eye is there)', () => {
    const { fits } = world(r => r.add(box(6, 3, .3, 0, 1.5, .6)));
    expect(fits(0)).toBe('narrow');
    expect(fits(Math.PI)).toBe('narrow'); // turned round: now the feet meet it
    expect(fits(Math.PI / 2)).toBe('ok');
  });
  it('low furniture counts, a prop of the obstacle field counts, and both are fine when out of reach', () => {
    const a = world(r => r.add(box(1, .45, .5, 0, .225, .75)));
    expect(a.fits(0)).not.toBe('ok'); // a solid one is a step under the body (不夠平), a thin one a wall (太窄)
    const b = world(); b.field.add([{ id: 'trunk', shape: 'cylinder', center: [0, .8, -.7], half: [.2, .8, .2] }]);
    expect(b.fits(0)).toBe('narrow'); expect(b.fits(Math.PI / 2)).toBe('ok');
    const c = world(r => r.add(box(6, 3, .3, 0, 1.5, -1.6)));
    expect(c.fits(0)).toBe('ok');
  });
  it('an edge or a step under the body is not flat enough', () => {
    const r = new T.Group(); r.add(box(4, 1, 4, 0, -.5, 0));
    const p = new RapierController(r); p.teleport(new T.Vector3(0, .1, 1.5)); for (let i = 0; i < 20; i++) p.step(new T.Vector3(), DT, false);
    const ports = { sweep: (a: T.Vector3, b: T.Vector3, rad: number) => p.sweep(a, b, rad), supportAt: (x: number, z: number, y: number) => p.supportAt(x, z, y) };
    expect(groundPoseSpace(GROUND_POSE_SHAPE.lie, p.position, 0, ports)).toBe('uneven'); // the head would hang over the edge
    const flat = (x: number, z: number) => z < -.5 ? .4 : 0;
    expect(groundPoseSpace(GROUND_POSE_SHAPE.lie, new T.Vector3(), 0, { sweep: (a, b) => a.distanceTo(b), supportAt: (x, z) => flat(x, z) })).toBe('uneven');
  });
});

describe('local avatar', () => {
  const clip = (name: string, len = .6) => new T.AnimationClip(name, len, [new T.NumberKeyframeTrack('.position[y]', [0, len], [0, 0])]);
  const make = (names = ['Idle', 'Walk', 'Run', 'Jump', 'Fall', 'Wave', 'Sit', 'SitGround', 'Lie']) => { const a = new Avatar(); a.setModel(new T.Group(), names.map(n => clip(n))); return a; };
  const frame = (o: Partial<Parameters<Avatar['update']>[1]> = {}) => ({ foot: new T.Vector3(), onGround: true, airborneFor: 0, speed: 0, intendedSpeed: 0, jumped: false, runSpeed: 7.2, ...o });
  const playing = (a: Avatar) => (a as unknown as { current?: T.AnimationAction }).current?.getClip().name;

  it('the clip names are fixed, loop, and are not one-shot gestures', () => {
    expect(CLIPS.sitGround).toEqual(['SitGround']); expect(CLIPS.lie).toEqual(['Lie']);
    expect(ONE_SHOT).not.toContain('sitGround'); expect(ONE_SHOT).not.toContain('lie');
    const found = resolveAvatarClips(['Idle', 'Sit', 'SitGround', 'Lie'].map(name => ({ name })));
    expect(found.get('sitGround')?.name).toBe('SitGround'); expect(found.get('lie')?.name).toBe('Lie'); expect(found.get('sit')?.name).toBe('Sit');
  });
  it('holds the pose for as long as it lasts, at the footpoint, and returns to Idle', () => {
    const a = make(); a.update(DT, frame());
    expect(a.setGroundPose('lie')).toBe(true);
    for (let i = 0; i < 300; i++) a.update(DT, frame());
    expect(a.state).toBe('lie'); expect(playing(a)).toBe('Lie'); expect(a.root.position.toArray()).toEqual([0, 0, 0]);
    a.setGroundPose('sitGround'); a.update(DT, frame()); expect(a.state).toBe('sitGround'); expect(playing(a)).toBe('SitGround');
    a.setGroundPose(undefined); for (let i = 0; i < 30; i++) a.update(DT, frame());
    expect(a.state).toBe('idle'); expect(playing(a)).toBe('Idle'); expect(a.groundPose).toBeUndefined();
  });
  it('is apart from the bench seat: a bench ends it, and it cannot start on a bench or the bike', () => {
    const a = make(); a.setGroundPose('sitGround'); a.setSeated(true, 0);
    expect(a.groundPose).toBeUndefined(); expect(a.state).toBe('sit');
    expect(a.setGroundPose('lie')).toBe(false); expect(a.state).toBe('sit');
    const b = make(); b.riding = true; expect(b.setGroundPose('lie')).toBe(false);
  });
  it('a jump, a fall or a gesture ends it without the runtime', () => {
    const a = make(); a.setGroundPose('lie'); a.update(DT, frame());
    a.update(DT, frame({ jumped: true, onGround: false })); expect(a.groundPose).toBeUndefined(); expect(a.state).toBe('jump');
    const b = make(); b.setGroundPose('sitGround'); b.update(DT, frame({ onGround: false, airborneFor: .3 })); expect(b.groundPose).toBeUndefined(); expect(b.state).toBe('fall');
    const c = make(); c.setGroundPose('sitGround'); c.gesture('wave'); expect(c.groundPose).toBeUndefined(); expect(c.state).toBe('wave');
  });
  it('a model without the clips shows Idle and never throws (the state is still sent)', () => {
    const a = make(['Idle', 'Walk', 'Run']);
    for (let i = 0; i < 20; i++) a.update(DT, frame({ speed: 3.6, intendedSpeed: 3.6, heading: new T.Vector3(0, 0, -1) }));
    expect(playing(a)).toBe('Walk');
    for (const id of ['sitGround', 'lie'] as const) {
      expect(a.setGroundPose(id)).toBe(true);
      for (let i = 0; i < 30; i++) a.update(DT, frame());
      expect(a.state).toBe(id); expect(playing(a)).toBe('Idle');
    }
    a.setGroundPose(undefined); a.update(DT, frame()); expect(a.state).toBe('idle');
    const bare = new Avatar(); bare.setModel(new T.Group()); // static fallback figure, no clips at all
    expect(() => { bare.setGroundPose('lie'); bare.update(DT, frame()); bare.setGroundPose(undefined); bare.update(DT, frame()); }).not.toThrow();
  });
  // The numbers of GROUND_POSE_SHAPE are in the runtime's frame only if the shipped model, loaded the way the
  // runtime loads it (turned half round), really lies with its head behind the root and its feet in front.
  it.each(['f', 'm'])('student-%s: the real Lie and SitGround clips put the head and feet where the shape says', async body => {
    const g = await loadRideAsset(`public/models/characters/student-${body}.glb`);
    if (!g.animations.some((c: T.AnimationClip) => c.name === 'Lie')) return; // clips not generated yet: nothing to compare
    g.scene.rotation.y = Math.PI;
    for (const heading of [0, 1.1, -2.4]) {
      const a = new Avatar(); a.setModel(g.scene, g.animations); a.face(heading);
      const back = new T.Vector3(Math.sin(heading), 0, Math.cos(heading));
      const along = (name: string) => { let bone: T.Object3D | undefined; g.scene.traverse((o: T.Object3D) => { if (o.name.replace(/[._]/g, '') === name) bone = o; }); expect(bone, name).toBeDefined(); return bone!.getWorldPosition(new T.Vector3()).sub(a.root.position); };
      a.setGroundPose('lie'); for (let i = 0; i < 60; i++) a.update(DT, frame());
      a.root.updateMatrixWorld(true);
      const head = along('Head'), footL = along('FootL');
      expect(head.dot(back)).toBeGreaterThan(.5); expect(head.dot(back)).toBeLessThan(GROUND_POSE_SHAPE.lie.back);
      expect(head.y).toBeLessThan(.4); expect(Math.abs(head.dot(back) - GROUND_POSE_SHAPE.lie.eyeBack)).toBeLessThan(.12);
      expect(footL.dot(back)).toBeLessThan(-.3); expect(-footL.dot(back)).toBeLessThan(GROUND_POSE_SHAPE.lie.front);
      a.setGroundPose('sitGround'); for (let i = 0; i < 60; i++) a.update(DT, frame());
      a.root.updateMatrixWorld(true);
      const sitHead = along('Head');
      expect(sitHead.dot(back)).toBeGreaterThan(.2); expect(sitHead.y).toBeGreaterThan(.5); expect(sitHead.y).toBeLessThan(GROUND_POSE_SHAPE.sitGround.eyeHeight + .05);
      a.setGroundPose(undefined);
    }
  });
  it('the sample a teammate receives carries the pose', () => {
    const a = make(); a.setGroundPose('lie'); a.update(DT, frame());
    expect(sampleLocalPresentation(5, a, { kind: 'walk' }, { space: 'campus' }, false)).toMatchObject({ anim: 'lie', mode: 'walk', p: [0, 0, 0] });
    expect(sampleLocalPresentation(5, a, { kind: 'walk' }, { space: 'campus' }, true).anim).toBe('lie'); // an open dialogue does not turn it into 'talk'
  });
});

describe('camera on the ground', () => {
  const view = (id: 'sitGround' | 'lie', heading = 0): GroundView => ({ ...GROUND_POSE_SHAPE[id], heading });
  const free = (a: T.Vector3, b: T.Vector3) => a.distanceTo(b);
  function rig(mode: 'firstPerson' | 'follow') { const cam = new T.PerspectiveCamera(); const r = new CameraRig(cam, free, undefined, () => 1e6); r.setMode(mode); r.snap(new T.Vector3()); return { cam, r }; }
  const run = (r: CameraRig, n = 240, foot = new T.Vector3()) => { for (let i = 0; i < n; i++) r.update(DT, { foot, running: false, moving: false }); };
  const up = (cam: T.PerspectiveCamera) => cam.getWorldDirection(new T.Vector3());

  it('first person, sitting: the eye comes down to the head (leaning back on the hands), and the view stays level', () => {
    const { cam, r } = rig('firstPerson'); run(r, 5); const pitch = r.pitch;
    expect(cam.position.y).toBeCloseTo(EYE, 1); // the rig's own sweep keeps 1 cm back
    r.setGroundView(view('sitGround')); run(r);
    expect(cam.position.y).toBeCloseTo(GROUND_POSE_SHAPE.sitGround.eyeHeight, 1);
    expect(cam.position.z).toBeCloseTo(GROUND_POSE_SHAPE.sitGround.eyeBack, 1); expect(cam.position.z).toBeGreaterThan(.15); // heading 0 faces -Z, so behind the root is +Z
    expect(cam.position.x).toBeCloseTo(0, 5); expect(r.pitch).toBe(pitch);
  });
  it('the body extents are the measured union of the two players (astra-report.md)', () => {
    const { sitGround, lie } = GROUND_POSE_SHAPE;
    expect([lie.back, lie.front, lie.halfWidth]).toEqual([.9, .65, .31]);
    expect(sitGround.back).toBeGreaterThanOrEqual(.691); expect(sitGround.front).toBeGreaterThanOrEqual(.643); expect(sitGround.halfWidth).toBeGreaterThanOrEqual(.285);
  });
  // Root-space eye of the first frame of each clip, from astra-report.md: [height, metres behind the root].
  const MEASURED = { f: { sitGround: [.755, .205], lie: [.336, .684] }, m: { sitGround: [.665, .298], lie: [.286, .710] } } as const;
  it.each(['f', 'm'] as const)('student-%s first person: the eye is this body\'s own head, frame by frame, not a shared number', async body => {
    const g = await loadRideAsset(`public/models/characters/student-${body}.glb`);
    expect(g.animations.map((c: T.AnimationClip) => c.name)).toEqual(expect.arrayContaining(['SitGround', 'Lie']));
    g.scene.rotation.y = Math.PI;
    const heading = 1.1, back = new T.Vector3(Math.sin(heading), 0, Math.cos(heading)), foot = new T.Vector3(12, 3, -7);
    const a = new Avatar(); a.eyeOffset = new T.Vector3(...HEAD_EYE_OFFSET[body]); a.setModel(g.scene, g.animations); a.face(heading);
    const at = { foot, onGround: true, airborneFor: 0, speed: 0, intendedSpeed: 0, jumped: false, runSpeed: 7.2 };
    const cam = new T.PerspectiveCamera(), r = new CameraRig(cam, free, undefined, () => 1e6); r.setMode('firstPerson'); r.snap(foot);
    const step = () => { a.update(DT, at); r.update(DT, { foot, running: false, moving: false }); };
    for (let i = 0; i < 10; i++) step();
    for (const id of ['lie', 'sitGround'] as const) {
      a.setGroundPose(id); r.setGroundView({ ...GROUND_POSE_SHAPE[id], heading, eye: () => a.eyePoint() });
      let jump = 0, last = cam.position.clone();
      for (let i = 0; i < 240; i++) { step(); jump = Math.max(jump, cam.position.distanceTo(last)); last = cam.position.clone(); }
      expect(jump).toBeLessThan(.16); // lying down and sitting up are eased
      // Over a whole 4 s breathing loop the camera sits on the eyes of that frame (the rig's sweep keeps 1 cm back).
      let worst = 0, low = Infinity, high = -Infinity;
      for (let i = 0; i < 240; i++) { step(); const eye = a.eyePoint()!; worst = Math.max(worst, cam.position.distanceTo(eye)); low = Math.min(low, eye.y - foot.y); high = Math.max(high, eye.y - foot.y); }
      expect(worst).toBeLessThan(.012);
      const [height, behind] = MEASURED[body][id];
      expect(low).toBeGreaterThan(height - .004); expect(high).toBeLessThan(height + .014); expect(high - low).toBeGreaterThan(.0005); // it breathes
      const eye = a.eyePoint()!.sub(foot);
      expect(eye.dot(back)).toBeGreaterThan(behind - .012); expect(eye.dot(back)).toBeLessThan(behind + .004);
      expect(Math.abs(eye.clone().cross(back).y)).toBeLessThan(.002); // on the body's centre line
    }
    expect(MEASURED.f.lie[0] - MEASURED.m.lie[0]).toBeCloseTo(.05, 3); // why a shared eye height was wrong
    a.setGroundPose(undefined); r.setGroundView(undefined);
    for (let i = 0; i < 240; i++) step();
    expect(cam.position.y - foot.y).toBeCloseTo(EYE, 1); expect(Math.hypot(cam.position.x - foot.x, cam.position.z - foot.z)).toBeLessThan(1e-6);
  });
  it('a figure without a Head bone (the capsule before the model loads) uses the stand-in numbers', () => {
    const a = new Avatar(); a.eyeOffset = new T.Vector3(0, .002, .004); a.setModel(new T.Group());
    expect(a.eyePoint()).toBeUndefined();
    const { cam, r } = rig('firstPerson'); r.setGroundView({ ...view('lie'), eye: () => a.eyePoint() }); run(r);
    expect(cam.position.y).toBeCloseTo(GROUND_POSE_SHAPE.lie.eyeHeight, 1); expect(cam.position.z).toBeCloseTo(GROUND_POSE_SHAPE.lie.eyeBack, 1);
  });
  it('first person, lying: the eye is at the head behind the root, low but above the ground, looking at the sky', () => {
    for (const heading of [0, Math.PI / 2, -2.2]) {
      const { cam, r } = rig('firstPerson'); run(r, 5);
      r.setGroundView(view('lie', heading)); run(r);
      const s = GROUND_POSE_SHAPE.lie;
      expect(cam.position.y).toBeCloseTo(s.eyeHeight, 2); expect(cam.position.y).toBeGreaterThan(.2);
      expect(cam.position.x).toBeCloseTo(Math.sin(heading) * s.eyeBack, 1); expect(cam.position.z).toBeCloseTo(Math.cos(heading) * s.eyeBack, 1);
      expect(Math.hypot(cam.position.x, cam.position.z)).toBeGreaterThan(.6);
      expect(r.pitch).toBeCloseTo(Math.PI / 3, 2); expect(up(cam).y).toBeCloseTo(Math.sin(Math.PI / 3), 2);
    }
  });
  it('lying: may look nearly straight up, still turns left and right and down toward the feet; standing keeps the old limit', () => {
    const { cam, r } = rig('firstPerson'); run(r, 5);
    r.rotate(0, -2000); expect(r.pitch).toBe(.5);
    r.setGroundView(view('lie')); run(r);
    r.rotate(0, -2000); expect(r.pitch).toBeCloseTo(1.45, 5); run(r, 2); expect(up(cam).y).toBeGreaterThan(.99);
    const yaw = r.yaw; r.rotate(300, 0); expect(r.yaw).not.toBe(yaw);
    r.rotate(0, 2000); expect(r.pitch).toBe(-.75); run(r, 30); expect(r.pitch).toBe(-.75); // a manual view is not pulled back up
  });
  it('never jumps: every frame of lying down and of getting up moves the eye a little', () => {
    const { cam, r } = rig('firstPerson'); run(r, 5);
    let last = cam.position.clone(), step = 0;
    const track = (n: number) => { for (let i = 0; i < n; i++) { r.update(DT, { foot: new T.Vector3(), running: false, moving: false }); step = Math.max(step, cam.position.distanceTo(last)); last = cam.position.clone(); } };
    r.setGroundView(view('lie')); track(240); r.setGroundView(view('sitGround')); track(240); r.setGroundView(undefined); track(240);
    expect(step).toBeLessThan(.16);
  });
  it('getting up restores the standing eye, the standing pitch range and the earlier pitch', () => {
    const { cam, r } = rig('firstPerson'); run(r, 5); const before = r.pitch, standing = cam.position.toArray();
    r.setGroundView(view('lie')); run(r); r.setGroundView(undefined); run(r);
    expect(cam.position.toArray()).toEqual(standing); expect(r.pitch).toBeCloseTo(before, 5); expect(r.groundView).toBeUndefined();
    r.rotate(0, -2000); expect(r.pitch).toBe(.5);
    // Lying → sitting returns to the level view as well.
    r.rotate(0, 150); const level = r.pitch; r.setGroundView(view('lie')); run(r); r.setGroundView(view('sitGround')); run(r);
    expect(r.pitch).toBeCloseTo(level, 5);
  });
  it('the eye never goes through a wall behind the head: the sweep stops it', () => {
    const cam = new T.PerspectiveCamera(); const r = new CameraRig(cam, (a, b) => Math.min(a.distanceTo(b), .3), undefined, () => 1e6);
    r.setMode('firstPerson'); r.snap(new T.Vector3()); r.setGroundView(view('lie'));
    for (let i = 0; i < 240; i++) r.update(DT, { foot: new T.Vector3(), running: false, moving: false });
    const s = GROUND_POSE_SHAPE.lie, anchor = new T.Vector3(0, s.pivotHeight, s.pivotBack);
    expect(cam.position.distanceTo(anchor)).toBeLessThanOrEqual(.3);
  });
  it('follow camera: the pivot lowers, the camera stays above the ground, the pitch is left alone, and it comes back', () => {
    const { cam, r } = rig('follow'); run(r); const standing = cam.position.clone(), pitch = r.pitch;
    r.setGroundView(view('lie')); run(r);
    expect(cam.position.y).toBeLessThan(standing.y - .5); expect(cam.position.y).toBeGreaterThanOrEqual(.5); expect(r.pitch).toBe(pitch);
    r.rotate(0, -2000); expect(r.pitch).toBe(.5); // the sky range is first person only
    r.rotate(0, 2000 * (.5 - pitch) / (.003 * 2000)); run(r);
    r.setGroundView(undefined); run(r);
    expect(cam.position.distanceTo(standing)).toBeLessThan(1e-3);
  });
  it('switching to first person while lying looks at the sky; leaving first person comes back under the limit', () => {
    const { r } = rig('follow'); r.setGroundView(view('lie')); run(r);
    r.setMode('firstPerson'); run(r); expect(r.pitch).toBeCloseTo(Math.PI / 3, 2);
    r.setMode('follow'); run(r); expect(r.pitch).toBeCloseTo(.5, 3);
  });
});

describe('multiplayer', () => {
  const sample = (anim: string): Sample => ({ t: 10, p: [1, 0, -6], yaw: 0, anim, mode: 'walk', space: 'campus' });
  it('the two poses survive an encode/decode round trip, and the protocol version did not change', () => {
    for (const anim of ['sitGround', 'lie']) {
      const back = decode(encode({ kind: 'pose', epoch: 1, samples: [sample(anim)] }));
      expect(back).toMatchObject({ kind: 'pose', samples: [{ anim }] });
    }
    expect(VERSION).toBe(5);
  });
  it('a reader from before (its animation list lacks them) falls back to idle, exactly like any unknown word', () => {
    // The old relay and old tabs run the same normalizeSample with the shorter list.
    expect(normalizeSample(sample('sitGroundV99'))?.anim).toBe('idle');
    expect(normalizeSample(sample('lie'))?.anim).toBe('lie');
    const old = readFileSync('src/multiplayer/protocol.ts', 'utf8');
    expect(old).toContain("animations.has(v.anim) ? v.anim : 'idle'");
  });
  it('they are not gestures: a gesture event with a pose id is only a heartbeat', () => {
    expect(decode(JSON.stringify({ kind: 'gesture', epoch: 1, eventSeq: 1, gestureId: 'lie', from: 'mate' }))).toEqual({ kind: 'heartbeat', from: 'mate' });
  });
  it('roster and name-tag words', () => {
    const member = (anim: string, space = 'campus') => ({ id: 'mate', profile: { nickname: '海龜', body: 'm' as const, palette: 0 }, epoch: 1, eventSeq: 0, sample: { ...sample(anim), space } });
    expect(partyMemberStatus(member('sitGround') as never)).toBe('坐在地上');
    expect(partyMemberStatus(member('lie') as never)).toBe('躺著');
    expect(partyMemberStatus(member('sit') as never)).toBe('坐著');
    expect(partyMemberStatus(member('idle') as never)).toBe('停留中');
  });

  function figure(names: string[]) {
    const scene = new T.Group(), mesh = new T.SkinnedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
    mesh.geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Uint16Array(24 * 4), 4));
    mesh.geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(new Float32Array(24 * 4), 4));
    const hand = new T.Bone(); hand.name = 'Hand'; mesh.add(hand); mesh.bind(new T.Skeleton([hand])); scene.add(mesh);
    return { scene, animations: names.map(name => new T.AnimationClip(name, 1, [new T.NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 1])])) };
  }
  async function remote(names: string[]) {
    const avatar = new RemoteAvatar(new RemoteAvatarAssets(async () => figure(names)));
    avatar.setProfile({ body: 'm', palette: 0, nickname: '海龜' });
    await vi.waitFor(() => expect((avatar as unknown as { figure?: unknown }).figure).toBeDefined());
    const show = (t: number, anim: string) => { avatar.push(0, [{ ...sample(anim), t }], t); avatar.render(t + 600, .2, 200); return (avatar as unknown as { current?: T.AnimationAction }).current; };
    return { avatar, show };
  }
  it('a teammate plays the looping clip for as long as the samples say so', async () => {
    const { avatar, show } = await remote(['Idle', 'Walk', 'SitGround', 'Lie']);
    let action = show(100, 'lie');
    expect(action?.getClip().name).toBe('Lie'); expect(action?.loop).toBe(T.LoopRepeat);
    for (let t = 300; t < 4000; t += 200) action = show(t, 'lie');
    expect(action?.getClip().name).toBe('Lie'); expect(action?.isRunning()).toBe(true);
    expect(show(4200, 'sitGround')?.getClip().name).toBe('SitGround');
    expect(show(4400, 'idle')?.getClip().name).toBe('Idle');
    avatar.dispose();
  });
  it('a teammate model without the clips stands idle and does not throw', async () => {
    const { avatar, show } = await remote(['Idle', 'Walk']);
    expect(show(100, 'walk')?.getClip().name).toBe('Walk');
    expect(show(300, 'lie')?.getClip().name).toBe('Idle');
    expect(show(500, 'sitGround')?.getClip().name).toBe('Idle');
    avatar.dispose();
  });
});

describe('help text', () => {
  it('names 坐下 and 躺下 for keyboard and touch, and in the menu help', () => {
    const help = readFileSync('src/walk/help.ts', 'utf8');
    expect(help).toContain('也能隨地坐下、躺下'); expect(help).toContain('或隨地坐下、躺下，拍照中也能使用');
    expect(hudTemplate(p => p, '/')).toContain('「坐下」「躺下」（5、6）');
  });
});
