import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3 } from 'three';
import { prepareParty, type WalkParty } from '../src/multiplayer/party';
import { createInvite, inviteFragment, type Member } from '../src/multiplayer/protocol';
import { FakeTransport } from '../src/multiplayer/ws-transport';
import { loadCampus } from '../src/story/collection';
import { Avatar } from '../src/walk/avatar';
import { LiftPassenger, makeWorldLift, PASSENGER_MARGIN } from '../src/walk/lift-world';
import { normalizeLift } from '../src/walk/lift';

const ui = vi.hoisted(() => ({
  leave: undefined as (() => void) | undefined,
  hidden: new Set<string>(),
  update: vi.fn(), project: vi.fn(), dispose: vi.fn(),
}));

vi.mock('../src/multiplayer/party-ui', async importActual => {
  const api = await importActual<typeof import('../src/multiplayer/party-ui')>();
  return {
    ...api,
    PartyUI: class {
      constructor(_host: HTMLElement, actions: { leave(): void }) { ui.leave = actions.leave; }
      update = ui.update;
      project = ui.project;
      isHidden(id: string) { return ui.hidden.has(id); }
      dispose = ui.dispose;
    },
  };
});

function fixtureStorage() {
  // Whitespace, a prior backup and unrelated journal entries catch silent reserialization.
  const original: Record<string, string> = {
    'nsysu-story-v3': '{ "done": ["c1-gate"], "active":"c2-tunnel", "saveVersion": 1 }',
    'nsysu-campus-v4': '{ "player": {"body":"f","palette":2,"nickname":"小竹"}, "items":["campus-map"], "saveVersion":1 }\n',
    'nsysu-campus-v4:backup': '{"player":{"body":"m","palette":0,"nickname":"舊名稱"}}',
    'nsysu-campus-journal-v5': '{"version":1,"quests":{"gate-lost":{"status":"active","step":0,"choices":{}}},"tracked":"gate-lost","journal":[],"rewards":[],"grants":[], "saveVersion":1}',
    'nsysu-campus-events-v1': '{"version":1,"completed":{"ev-club-fair":1},"rewarded":[], "saveVersion":1}',
    'habbit-sports-v12': '{ "running-course": 62.5 }',
  };
  const data = new Map(Object.entries(original));
  const storage: Storage = {
    get length() { return data.size; },
    key: n => [...data.keys()][n] ?? null,
    getItem: k => data.get(k) ?? null,
    setItem: vi.fn((k, v) => { data.set(k, v); }),
    removeItem: vi.fn(k => { data.delete(k); }),
    clear: vi.fn(() => { data.clear(); }),
  };
  vi.stubGlobal('localStorage', storage);
  return () => {
    expect(Object.fromEntries(data)).toEqual(original);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
  };
}

let party: WalkParty | undefined;
afterEach(() => {
  party?.dispose();
  party = undefined;
  ui.leave = undefined;
  ui.hidden.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function walkthrough(hosting = false) {
  const expectUnchanged = fixtureStorage();
  const reload = vi.fn();
  vi.stubGlobal('location', { href: 'https://example.test/campus/?view=walk', reload });
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('innerHeight', 480);
  const scene = new Scene(), local = new Avatar(), camera = new PerspectiveCamera(60, 4/3, .1, 100);
  local.root.position.set(1, 0, -2);
  scene.add(local.root);
  camera.position.set(1, 2, 5);

  const wire = new FakeTransport(), makeTransport = vi.fn(() => wire);
  const profile = loadCampus().player;
  const finished = vi.fn((_message?: string) => { party?.dispose(); });
  const hosted = vi.fn();
  const invite = createInvite();
  party = await prepareParty({
    host: {} as HTMLElement, scene, finished, hosted, makeTransport,
    locate: Object.assign(() => ({space:'campus'}), {
      reset: vi.fn(), isFirstFloor: (building?:string, floor?:string) => building === 'SC' && floor === 'SC-1F',
    }),
    destinationLabel: (carrier,id) => carrier === 'lift' && id === 'SC-2F' ? '理學院 2F' :
      carrier === 'bus' && id === 'admin-up' ? '行政大樓' : undefined,
    cloneVehicle: kind => { const model = new Group(); model.name = 'borrowed-' + kind; return model; },
    loadCharacter: async () => {
      const model = new Group();
      const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
      mesh.name = 'party-test-rig';
      model.add(mesh);
      return { scene: model, animations: [] };
    },
  }, { relay: 'ws://127.0.0.1:8787', fragment: hosting ? '#mp' : inviteFragment(invite) }, profile);
  // The existing controls can prepare the room without publishing the saved name before confirmation.
  expect(makeTransport).not.toHaveBeenCalled();
  party.join();
  wire.connected();
  expect(wire.sent[0]).toMatchObject({ kind: 'hello', ...(hosting ? {} : invite), profile: { nickname: '小竹', body: 'f', palette: 2 } });
  expect(hosted).not.toHaveBeenCalled();
  const self: Member = { id: 'self', profile, epoch: 0, eventSeq: 0 };
  const other: Member = {
    id: 'mate', profile: { body: 'm', nickname: '海龜', palette: 1 }, epoch: 4, eventSeq: 2,
    sample: { t: 500, p: [1, 0, -7], yaw: .5, mode: 'walk', anim: 'walk', space: 'campus' },
  };
  wire.deliver({ kind: 'welcome', id: 'self', sendIntervalMs: 200, idleIntervalMs: 5000 });
  wire.deliver({ kind: 'roster', members: [self, other] });
  party.present(600, local, local.root.position, { kind: 'walk' });
  party.render(600, .016, camera, true);
  return { room: party, wire, local, scene, camera, finished, hosted, expectUnchanged, reload };
}

describe('confirmed walkthrough party', () => {
  it.each([.75,1.5])('sends one entry and exit epoch across a jittering lift sill at building scale %s', async scale => {
    vi.useFakeTimers();
    try {
      const {room, wire, local} = await walkthrough();
      const frame = new Matrix4().makeScale(scale,1,scale);
      const building = new Group();
      building.applyMatrix4(frame);
      const geometry = normalizeLift({id:'party-lift', center:[0,0], angle:0, size:2, basis:'schematic',
        stops:[{floorId:'F1',level:1,storey:1},{floorId:'F2',level:2,storey:2}]}, 'SC');
      const lift = makeWorldLift(geometry, frame, new Map(), building);
      const passenger = new LiftPassenger(), world = {lifts:[lift]};
      let t = 600;
      function stand(worldMetresInside: number) {
        vi.advanceTimersByTime(200);
        t += 200;
        const foot = lift.car.localToWorld(new Vector3(-geometry.cabinSize[0]/2 + worldMetresInside/scale, 0, 0));
        passenger.update(world, foot);
        const {mode, destination} = passenger.presentation(world, foot, true);
        local.root.position.copy(foot);
        room.present(t, local, foot, mode, {liftDestination:destination, riding:false, talking:false});
      }
      const packets = () => wire.sent.flatMap(m => m.kind === 'pose' || m.kind === 'transit' ? [m.kind + '/' + m.epoch] : []);
      const transitions = () => packets().filter((p,i,all) => p !== all[i-1]);
      const band = PASSENGER_MARGIN - .02, crossing = PASSENGER_MARGIN + .02;
      for (const x of [-crossing,.03,-.03,band,-.02,band]) stand(x);
      expect(transitions()).toEqual(['pose/0']);
      stand(crossing);
      for (const x of [band,.03,-.03,-band,.02,-band]) stand(x);
      expect(transitions()).toEqual(['pose/0','transit/1']);
      stand(-crossing);
      for (const x of [-band,.03,-.03,band]) stand(x);
      expect(transitions()).toEqual(['pose/0','transit/1','pose/2']);
      expect(packets().filter(p => p.startsWith('transit'))).toEqual(['transit/1']);
      expect(passenger.carried).toBe(false);
      room.dispose();
    } finally { vi.useRealTimers(); }
  });

  it('publishes the host invitation once on successful admission, never on prepare or hello', async () => {
    const { room, hosted, wire } = await walkthrough(true);
    expect(hosted).toHaveBeenCalledExactlyOnceWith(new URL(room.inviteLink).hash);
    wire.deliver({kind: 'roster', members: []});
    expect(hosted).toHaveBeenCalledTimes(1);
  });

  it('exposes live remote resources and the same registry after leaving', async () => {
    const { room, hosted, scene } = await walkthrough();
    expect(hosted).not.toHaveBeenCalled(); // Guest invites are already stored at entry.
    const afterLeaving = room.resources;
    await vi.waitFor(() => expect(scene.getObjectByName('party-test-rig')).toBeDefined());
    expect(room.qa().resources).toEqual({mixers:1, skeletons:0, paletteTextures:0, sourceLeases:1});
    expect(Object.isFrozen(room.qa().resources)).toBe(true);
    ui.leave!();
    expect(afterLeaving()).toEqual({mixers:0, skeletons:0, paletteTextures:0, sourceLeases:0});
    expect(room.qa().resources).toEqual(afterLeaving());
  });

  it('uses the shared walking, riding, water, and fitness status words in the roster and QA', async () => {
    const {room, wire, camera} = await walkthrough();
    let time = 900;
    for (const [mode, space, status] of [
      ['walk', 'campus', '步行中'], ['bike', 'campus', '騎車中'], ['sup', 'campus', '水域中'],
      ['exercise', 'campus', '活動中'], ['walk', 'fitness-center-1', '在體適能中心'],
    ]) {
      wire.deliver({kind:'pose', from:'mate', epoch:5, samples:[
        {mode, space, anim:'walk', t:time, p:[1,0,-3], yaw:0},
      ]});
      room.render(time, .016, camera, true);
      expect(room.qa().members[0].status).toBe(status);
      expect(ui.update.mock.lastCall?.[3][0].status).toBe(status);
      time += 200;
    }
  });
  it('materializes a late-join roster pose, removes a departing peer and preserves the local player and saves on exit', async () => {
    const { room, wire, scene, local, camera, finished, expectUnchanged, reload } = await walkthrough();
    // No additional pose message has been delivered. The figure comes from the roster alone.
    await vi.waitFor(() => expect(scene.getObjectByName('party-test-rig')).toBeDefined());
    expect(room.qa()).toMatchObject({ phase: 'joined', members: [
      { id: 'mate', name: '海龜', position: [1, 0, -7], visible: true },
    ] });
    expect(room.markers()).toEqual([expect.objectContaining({ id: 'mate:mate', kind: 'mate', x: 1, z: -7 })]);
    expect(ui.update).toHaveBeenCalledWith('joined', '小竹', expect.stringMatching(/^\d{6}$/),
      [expect.objectContaining({ id: 'mate', name: '海龜' })]);
    expect(wire.sent).toContainEqual(expect.objectContaining({ kind: 'pose', samples: [
      expect.objectContaining({ p: [1, 0, -2] }),
    ] }));

    wire.deliver({ kind: 'leave', from: 'mate' });
    room.render(800, .016, camera, true);
    expect(room.qa().members).toEqual([]);
    expect(room.markers()).toEqual([]);
    expect(scene.getObjectByName('party-test-rig')).toBeUndefined();
    ui.leave!();
    expect(finished).toHaveBeenCalledOnce();
    expect(wire.sent).toContainEqual({ kind: 'leave' });
    expect(scene.children).toEqual([local.root]);
    expect(local.root.position.toArray()).toEqual([1, 0, -2]);
    expect(reload).not.toHaveBeenCalled();
    expectUnchanged();
  });

  it('suppresses other floors, transport and individually hidden peers without moving the local player', async () => {
    const { room, wire, local, camera, scene } = await walkthrough();
    await vi.waitFor(() => expect(scene.getObjectByName('party-test-rig')).toBeDefined());
    const pose = {t: 700, p: [1, 0, -7] as [number,number,number], yaw: 0, anim: 'idle', mode: 'walk', space: 'campus'};
    ui.hidden.add('mate');
    room.render(740, .016, camera, true);
    expect(room.qa().members[0].visible).toBe(false);
    expect(room.markers()).toEqual([]);
    ui.hidden.delete('mate');
    wire.deliver({kind:'pose', from:'mate', epoch:4, samples:[{...pose, building:'SC', floor:'SC-2F'}]});
    room.render(900, .016, camera, true);
    expect(room.qa().members[0]).toMatchObject({visible:false, status:'在其他樓層'});
    expect(ui.project).toHaveBeenLastCalledWith('mate', 0, 0, false);
    wire.deliver({kind:'transit', from:'mate', epoch:5, carrier:'lift'});
    room.render(1100, .016, camera, true);
    expect(room.qa().members[0]).toMatchObject({visible:false, position:null, status:'搭電梯中'});
    expect(room.markers()).toEqual([]);
    wire.deliver({kind:'pose', from:'mate', epoch:6, samples:[pose]});
    room.render(1300, .016, camera, true);
    expect(room.qa().members[0].visible).toBe(true);
    expect(local.root.position.toArray()).toEqual([1, 0, -2]);
  });

  it('returns to the same scene on a relay error without resetting the avatar or writing a save', async () => {
    const { room, wire, scene, local, finished, expectUnchanged, reload } = await walkthrough();
    wire.deliver({ kind: 'error', code: 'quota' });
    expect(finished).toHaveBeenCalledWith(expect.stringContaining('單人'));
    expect(room.qa()).toMatchObject({ phase: 'offline', members: [] });
    expect(scene.children).toEqual([local.root]);
    expect(local.root.position.equals(new Vector3(1, 0, -2))).toBe(true);
    expect(ui.dispose).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expectUnchanged();
  });

  it('draws riding and water poses, keeps blocked bus/lift riders hidden, and scopes gym avatars to their scene', async () => {
    const {room, wire, scene, local, camera} = await walkthrough();
    await vi.waitFor(() => expect(scene.getObjectByName('party-test-rig')).toBeDefined());
    let t = 700;
    const show = () => { t += 200; room.render(t, .016, camera, true); return room.qa().members[0]; };
    const pose = (epoch:number, mode:string, anim:string, space='campus', floor?:string, x=1) => {
      wire.deliver({kind:'pose', from:'mate', epoch, samples:[
        {t, p:[x,0,-6], yaw:0, mode, anim, space, ...(floor && {floor, building:'SC'})},
      ]});
      return show();
    };
    for (const [i, [mode, anim, status]] of [
      ['bike','ride','騎車中'], ['swim','swim','水域中'], ['swim','tread','水域中'],
      ['sup','paddleStand','水域中'], ['kayak','paddleSit','水域中'],
    ].entries()) {
      expect(pose(5+i, mode, anim)).toMatchObject({visible:true, mode, anim, status});
      if (['bike','sup','kayak'].includes(mode)) expect(scene.getObjectByName('borrowed-'+mode)).toBeDefined();
    }
    wire.deliver({kind:'transit',from:'mate',epoch:10,carrier:'bus',destination:'admin-up'});
    expect(show()).toMatchObject({visible:false, position:null, status:'搭車中（行政大樓）'});
    t += 3500;
    expect(pose(10,'walk','idle').visible).toBe(false); // Still onboard after a blocked alight.
    expect(scene.getObjectByName('borrowed-kayak')).toBeUndefined();
    expect(pose(11,'walk','idle').visible).toBe(true);
    wire.deliver({kind:'transit',from:'mate',epoch:12,carrier:'lift',destination:'SC-2F'});
    expect(show()).toMatchObject({visible:false, status:'搭電梯中（理學院 2F）'});
    expect(pose(11,'walk','idle').visible).toBe(false);
    expect(pose(13,'walk','idle','campus','SC-2F').visible).toBe(false);
    expect(pose(14,'walk','idle','campus','SC-1F').visible).toBe(true); // Observer outdoors nearby.
    expect(pose(14,'walk','walk','campus','SC-1F',15).visible).toBe(false);
    expect(pose(15,'exercise','run','fitness-center-1')).toMatchObject({visible:false, status:'活動中 · 在體適能中心'});
    const presentIn = (interiorSceneId:string) => room.present(t, local, local.root.position, {kind:'walk'}, {
      riding:false, talking:false, v12:{mode:{kind:'walk'}, interiorSceneId},
    });
    presentIn('another-gym');
    expect(show().visible).toBe(false);
    presentIn('fitness-center-1');
    expect(show().visible).toBe(true);
    wire.deliver({kind:'heartbeat',from:'mate',away:true});
    expect(show()).toMatchObject({visible:false,status:'暫離'});
    wire.deliver({kind:'heartbeat',from:'mate'});
    expect(show()).toMatchObject({visible:true,mode:'exercise'});
  });

  it('publishes a settled water root, keeps transit through a blocked stop, and cuts only on successful relocation', async () => {
    vi.useFakeTimers();
    try {
      const {room, wire, local} = await walkthrough();
      const foot = new Vector3(-334,.2,115), walk = {kind:'walk'} as const;
      const lift = {kind:'carried',carrier:'lift',id:'SC-lift-1',localAnchor:[0,0,0] as [number,number,number]} as const;
      const swim = {mode:{kind:'swim',waterId:'sea-swim'}} as const;
      room.markDiscontinuity();
      local.root.position.set(-334,-.6,115); local.state = 'swim';
      room.present(800, local, foot, lift, {v12:swim,riding:true,talking:false});
      expect(wire.sent.at(-1)).toMatchObject({kind:'pose',epoch:1,samples:[{p:[-334,-.6,115],mode:'swim'}]});
      vi.advanceTimersByTime(200);
      foot.x++; local.root.position.x++;
      room.present(1000, local, foot, lift, {v12:swim,riding:true,talking:false});
      expect(wire.sent.at(-1)).toMatchObject({kind:'pose',epoch:1});
      room.markDiscontinuity();
      const bus = {kind:'carried',carrier:'bus',id:'campus-bus',localAnchor:[0,0,0] as [number,number,number]} as const;
      room.present(1100, local, foot, walk, {v12:{mode:bus,busPhase:'onboard'},riding:false,talking:false});
      expect(wire.sent.at(-1)).toMatchObject({kind:'transit',carrier:'bus',epoch:2});
      room.present(1200, local, foot, walk, {v12:{mode:bus,busPhase:'riding',busDestination:'admin-up'},riding:false,talking:false});
      expect(wire.sent.at(-1)).toMatchObject({kind:'transit',destination:'admin-up',epoch:2});
      vi.advanceTimersByTime(3500);
      const count = wire.sent.length;
      room.present(4700, local, foot, walk, {v12:{mode:bus,busPhase:'onboard',busDestination:'admin-up'},riding:false,talking:false});
      expect(wire.sent).toHaveLength(count);
      room.markDiscontinuity();
      local.root.position.set(-56.46,-.14,147.84); local.state='idle';
      room.present(4800, local, local.root.position, walk, {v12:{mode:walk,busPhase:'leaving'},riding:false,talking:false});
      expect(wire.sent.at(-1)).toMatchObject({kind:'pose',epoch:3,samples:[{mode:'walk',p:[-56.46,-.14,147.84]}]});
      room.dispose();
    } finally { vi.useRealTimers(); }
  });
});
