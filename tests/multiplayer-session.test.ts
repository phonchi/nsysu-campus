import { describe, expect, it, vi } from 'vitest';
import { VERSION, roomDigest, type Member, type Profile, type Sample } from '../src/multiplayer/protocol';
import { RoomSession, type SessionClock } from '../src/multiplayer/session';
import { emptyFestival } from '../src/festival/state';
import { FakeTransport, WebSocketTransport } from '../src/multiplayer/ws-transport';

const invite = { key: '0123456789abcdef'.repeat(2), issuedAt: 1_000_000 };
const look: Profile = { body: 'f', nickname: '海龜', palette: 1 };
const peer: Member = { id: 'mate', epoch: 0, eventSeq: 0, profile: look };
function sample(t: number, anim = 'walk'): Sample {
  return { t, p: [t / 100, 2, 10], yaw: 0, space: 'campus', anim, mode: 'walk' };
}

function setup(interval = 200) {
  let now = invite.issuedAt;
  const ticks = new Set<() => void>();
  const clock: SessionClock = {
    now: () => now,
    every: (_ms, fn) => { ticks.add(fn); return () => { ticks.delete(fn); }; },
  };
  const wires: FakeTransport[] = [];
  const updates: string[] = [];
  const session = new RoomSession(() => {
    const wire = new FakeTransport();
    wires.push(wire);
    return wire;
  }, { update: (_id, u) => updates.push(u.kind) }, clock);
  session.join(invite, look);
  function welcome(wire: FakeTransport, members: Member[] = []) {
    wire.connected();
    wire.deliver({ kind: 'welcome', id: 'self', sendIntervalMs: interval, idleIntervalMs: 5000 });
    wire.deliver({ kind: 'roster', members: [{ ...peer, id: 'self' }, ...members] });
  }
  return {
    session, wires, updates, ticks, welcome,
    advance: (ms: number) => { now += ms; for (const tick of ticks) tick(); },
  };
}

describe('RoomSession', () => {
  it('comes back to the same room as the same member, later than its old poses; a refusal or another room starts anew', () => {
    const h = setup(); h.welcome(h.wires[0]); const hello = (n: number) => h.wires[n].sent[0] as { resumeToken: string; resumeProof?: string };
    const token = hello(0).resumeToken, was = h.session.identity!; expect(was).toMatchObject({ key: invite.key, token });
    h.session.leave(); expect(h.session.identity).toBeUndefined(); expect(h.session.former).toEqual(was);
    h.session.join(invite, look, h.session.former); h.welcome(h.wires[1]); expect(hello(1).resumeToken).toBe(token); expect(hello(1).resumeProof).toBeUndefined(); expect(h.session.identity!.epoch).toBeGreaterThan(was.epoch);
    h.session.leave(); h.session.join({ ...invite, key: 'f'.repeat(32) }, look, h.session.former); h.welcome(h.wires[2]); expect(hello(2).resumeToken).not.toBe(token);
    h.wires[2].deliver({ kind: 'error', code: 'invite' }); expect(h.session.former).toBeUndefined();
  });
  it('節慶: takes the room state from the roster, measures the relay clock and sends requests on the state it knows', () => {
    const { session, wires, welcome, advance } = setup(), wire = wires[0], seen: unknown[] = [];
    (session as unknown as { events: { festival: (c: unknown) => void } }).events.festival = c => seen.push(c);
    expect(session.sendFestival({ op: 'light' })).toBe(false);
    welcome(wire);
    expect(session.festival).toBeUndefined(); expect(session.serverNow).toBeUndefined(); // a relay that tells no time
    const xmas = { ...emptyFestival(), rev: 3, theme: 'xmas' as const, changedAt: 5 }, local = invite.issuedAt;
    wire.deliver({ kind: 'roster', members: [{ ...peer, id: 'self' }], festival: xmas, now: local + 900_000 });
    expect(session.festival).toEqual(xmas); expect(seen).toEqual([{ state: xmas }]); expect(session.serverNow).toBe(local + 900_000);
    // The echo of a probe with an 80 ms round trip replaces the one-way estimate; a slower one does not.
    wire.sent.length = 0; advance(1000); const probe = wire.sent.find(m => m.kind === 'heartbeat')!; expect(probe).toMatchObject({ t: local + 1000 });
    advance(80); wire.deliver({ kind: 'heartbeat', from: 'self', t: local + 1000, now: local + 1000 + 40 + 900_100 });
    expect(session.serverNow).toBe(local + 1080 + 900_100);
    advance(1000); const slow = wire.sent.filter(m => m.kind === 'heartbeat').at(-1) as { t: number };
    advance(700); wire.deliver({ kind: 'heartbeat', from: 'self', t: slow.t, now: local + 2680 + 900_100 }); expect(session.serverNow).toBe(local + 2780 + 900_100);
    expect(session.sendFestival({ op: 'light' })).toBe(true); expect(wire.sent.at(-1)).toEqual({ kind: 'festival', baseRev: 3, op: { op: 'light' } });
    const lit = { ...xmas, rev: 4, litAt: 9 };
    wire.deliver({ kind: 'festival', state: lit, now: 1, from: 'mate', op: { op: 'light' } }); expect(session.festival).toEqual(lit);
    wire.deliver({ kind: 'festival', state: lit, now: 1, from: 'self', op: { op: 'light' }, refused: 'done' });
    expect(session.festival).toEqual(lit); expect(seen.at(-1)).toMatchObject({ refused: 'done', state: lit });
    wire.deliver({ kind: 'roster', members: [{ ...peer, id: 'self' }], now: 1 }); // the relay has forgotten the room
    expect(session.festival).toEqual(emptyFestival());
    // The phone slept for a minute with its clock standing still: the first time stamp after waking counts.
    session.setHidden(true); session.setHidden(false); wire.deliver({ kind: 'roster', members: [{ ...peer, id: 'self' }], now: local + 2780 + 960_100 });
    expect(session.serverNow).toBe(local + 2780 + 960_100);
    session.leave(); expect(session.festival).toBeUndefined(); expect(session.serverNow).toBeUndefined();
  });

  it('sends credentials only in hello and waits for welcome before sharing presentation', () => {
    const { session, wires, welcome } = setup();
    const wire = wires[0];
    session.setPose(sample(100));
    expect(wire.sent).toEqual([]);
    welcome(wire, [peer]);
    expect(wire.sent[0]).toMatchObject({ resumeToken: expect.stringMatching(/^[a-f0-9]{32}$/), kind: 'hello', ...invite, profile: look, v: VERSION });
    expect(wire.sent.slice(1)).toContainEqual({ kind: 'sync' });
    expect(wire.sent.at(-1)).toEqual({ kind: 'pose', epoch: 0, samples: [sample(100)] });
    expect([...session.members.keys()]).toEqual(['mate']);
  });

  it('uses the welcome interval, batches movement, flushes stop immediately and heartbeats without animation', () => {
    const { session, wires, welcome, advance } = setup(400);
    const wire = wires[0];
    welcome(wire);
    wire.sent.length = 0;
    session.setPose(sample(0));
    advance(100);
    session.setPose(sample(100));
    advance(200);
    session.setPose(sample(300));
    expect(wire.sent).toHaveLength(1);
    advance(100);
    expect(wire.sent.at(-1)).toMatchObject({ samples: [sample(100), sample(300)] });
    session.setPose(sample(401, 'idle'));
    expect(wire.sent).toHaveLength(3);
    wire.deliver({ kind: 'heartbeat', from: 'self' });
    advance(4999);
    expect(wire.sent).toHaveLength(3);
    advance(1);
    expect(wire.sent.at(-1)).toEqual({ kind: 'heartbeat', t: expect.any(Number) });
    session.setProfile({ ...look, palette: 3 });
    session.gesture('wave');
    session.gesture('wave');
    expect(wire.sent.slice(-3)).toEqual([
      { kind: 'profile', profile: { ...look, palette: 3 } },
      { kind: 'gesture', epoch: 0, gestureId: 'wave', eventSeq: 1 },
      { kind: 'gesture', epoch: 0, gestureId: 'wave', eventSeq: 2 },
    ]);
  });

  it('discards bad local samples before changing the batch, epoch, or reconnect snapshot', () => {
    const { session, wires, advance, welcome } = setup(400);
    const wire = wires[0];
    session.setPose({ ...sample(0), yaw: NaN }, true);
    welcome(wire);
    expect(wire.sent.some(m => m.kind === 'pose')).toBe(false);
    session.setPose(sample(1));
    session.setPose(sample(2));
    session.setPose({ ...sample(3), p: [1001, 0, 0] }, true);
    advance(400);
    expect(wire.sent.at(-1)).toEqual({ kind: 'pose', epoch: 0, samples: [sample(2)] });
    session.setPose({ ...sample(4), p: [0, Infinity, 0] });
    wire.disconnect();
    advance(500);
    welcome(wires[1]);
    expect(wires[1].sent.at(-1)).toEqual({ kind: 'pose', epoch: 0, samples: [sample(2)] });
    session.setTransit('bus');
    const count = wires[1].sent.length;
    session.setPose({ ...sample(5), t: -1 }, true);
    expect(wires[1].sent).toHaveLength(count);
    session.setPose(sample(6));
    expect(wires[1].sent.at(-1)).toMatchObject({ kind: 'pose', epoch: 2, samples: [sample(6)] });
    expect(session.phase).toBe('joined');
  });

  it('drops an unencodable local event once without interrupting later messages', () => {
    const { session, wires, welcome, advance } = setup();
    const wire = wires[0];
    welcome(wire);
    const send = vi.spyOn(wire, 'send');
    // Simulate a JS caller passing a value outside the typed gesture contract.
    session.gesture(undefined as never);
    advance(1000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(wire.sent.some(m => m.kind === 'gesture')).toBe(false);
    session.gesture('wave');
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'gesture', gestureId: 'wave' });
    expect(session.phase).toBe('joined');
    expect(wires).toHaveLength(1);
  });

  it('drops stale epochs and duplicate gesture events and retains only newer timed samples', () => {
    const { session, wires, updates, welcome } = setup();
    const wire = wires[0];
    welcome(wire, [peer]);
    wire.deliver({ kind: 'pose', from: 'mate', epoch: 1, samples: [sample(10), sample(20)] });
    wire.deliver({ kind: 'gesture', from: 'mate', epoch: 1, eventSeq: 1, gestureId: 'wave' });
    wire.deliver({ kind: 'gesture', from: 'mate', epoch: 1, eventSeq: 1, gestureId: 'wave' });
    wire.deliver({ kind: 'transit', from: 'mate', epoch: 2, carrier: 'bus' });
    wire.deliver({ kind: 'pose', from: 'mate', epoch: 1, samples: [sample(100)] });
    wire.deliver({ kind: 'pose', from: 'mate', epoch: 2, samples: [sample(101)] });
    expect(session.members.get('mate')?.sample).toBeUndefined();
    wire.deliver({ kind: 'pose', from: 'mate', epoch: 3, samples: [sample(3)] });
    wire.deliver({ kind: 'pose', from: 'mate', epoch: 3, samples: [sample(2)] });
    expect(session.members.get('mate')?.sample).toEqual(sample(3));
    expect(updates).toEqual(['pose', 'gesture', 'transit', 'pose']);
  });

  it('increments epoch on a discontinuity and a successful exit from transit', () => {
    const { session, wires, welcome } = setup();
    const wire = wires[0];
    welcome(wire);
    wire.sent.length = 0;
    session.setPose(sample(1));
    session.setTransit('lift', 'SC-2F');
    session.setTransit('lift', 'SC-2F');
    session.setPose(sample(3));
    session.setPose(sample(4), true);
    expect(wire.sent.map(m => 'epoch' in m && m.epoch)).toEqual([0, 1, 2, 3]);
  });

  it('marks peers away after 12 seconds and removes them after 30, even without any movement', () => {
    const { session, wires, welcome, advance } = setup();
    const wire = wires[0];
    welcome(wire, [peer]);
    advance(11_999);
    expect(session.members.get('mate')?.away).toBe(false);
    advance(1);
    expect(session.members.get('mate')?.away).toBe(true);
    wire.deliver({ kind: 'heartbeat', from: 'mate' });
    expect(session.members.get('mate')?.away).toBe(false);
    for (let i = 0; i < 6; i++) {
      advance(5000);
      wire.deliver({ kind: 'heartbeat', from: 'self' });
    }
    expect(session.phase).toBe('joined');
    expect(session.members.size).toBe(0);
    wire.deliver({ kind: 'heartbeat', from: 'mate' });
    expect(wire.sent.at(-1)?.kind).toBe('sync');
  });

  it('suppresses traffic while hidden and rejoins with a snapshot after a long absence', () => {
    const { session, wires, welcome, advance } = setup();
    welcome(wires[0], [peer]);
    wires[0].sent.length = 0;
    session.setHidden(true);
    session.setPose(sample(123, 'run'));
    session.setProfile({ ...look, palette: 4 });
    session.gesture('bow');
    advance(10_000);
    expect(wires[0].sent).toEqual([{kind:'heartbeat', away:true}]);
    session.setHidden(false);
    expect(wires[0].sent.map(m => m.kind)).toEqual(['heartbeat', 'sync', 'profile', 'pose']);
    session.setHidden(true);
    advance(30_000);
    session.setHidden(false);
    expect(wires).toHaveLength(2);
    welcome(wires[1]);
    expect(wires[1].sent.map(m => m.kind)).toContain('sync');
    expect(wires[1].sent.at(-1)).toMatchObject({ samples: [sample(123, 'run')] });
  });

  it('cancels a pending handshake on hide; foreground reconnects before sharing the invite', () => {
    const { session, wires, advance, welcome } = setup();
    session.setHidden(true);
    wires[0].connected();
    advance(20_000);
    expect(wires[0].sent).toEqual([]);
    session.setHidden(false);
    welcome(wires[1]);
    expect(session.phase).toBe('joined');
  });

  it('restores a 20-second-old away rider from a full snapshot, including the same transit epoch on return', () => {
    const {session, wires, welcome} = setup();
    const wire = wires[0];
    const transit = {kind:'transit', carrier:'bus', destination:'admin-up', epoch:4} as const;
    welcome(wire, [{...peer, transit, epoch:4, idleMs:20_000, away:true}]);
    expect(session.members.get('mate')).toMatchObject({away:true, transit});
    wire.deliver({kind:'heartbeat', from:'mate'});
    expect(session.members.get('mate')).toMatchObject({away:false, transit});
    wire.deliver({kind:'pose', from:'mate', epoch:4, samples:[sample(30)]});
    expect(session.members.get('mate')?.sample).toBeUndefined();
    wire.deliver({kind:'roster', members:[{...peer, epoch:4, sample:sample(30)}]});
    expect(session.members.get('mate')).toMatchObject({transit, epoch:4});
    expect(session.members.get('mate')?.sample).toBeUndefined();
    wire.deliver({kind:'pose', from:'mate', epoch:5, samples:[sample(31)]});
    expect(session.members.get('mate')?.transit).toBeUndefined();
    expect(session.members.get('mate')?.sample).toEqual(sample(31));
  });

  it('discards previous connection members, requests a full snapshot and releases the timer on leave', () => {
    const { session, wires, welcome, advance, ticks } = setup();
    welcome(wires[0], [peer]);
    session.setTransit('bus');
    wires[0].disconnect();
    expect(session.phase).toBe('reconnecting');
    expect(session.members.size).toBe(0);
    advance(500);
    welcome(wires[1], [{ ...peer, epoch: 4, sample: sample(50) }]);
    expect(session.phase).toBe('joined');
    expect(wires[1].sent.at(-1)).toMatchObject({ kind: 'transit', epoch: 1 });
    expect(session.members.get('mate')?.sample).toEqual(sample(50));
    session.leave();
    expect(wires[1].sent.at(-1)).toEqual({ kind: 'leave' });
    expect(ticks.size).toBe(0);
    expect(session.phase).toBe('offline');
  });

  it('retries full for longer than the idle lease, keeping the original resume identity and proof', () => {
    const { session, wires, advance } = setup();
    const first = wires[0];
    first.connected();
    const resumeProof = 'a7'.repeat(32);
    first.deliver({ kind: 'welcome', id: 'original', sendIntervalMs: 200, idleIntervalMs: 5000, resumeProof });
    const hello = first.sent[0];
    if (hello.kind !== 'hello') throw new Error('missing hello');
    first.disconnect();
    let elapsed = 0;
    for (const delay of [500, 1500, 3000, 5000, 8000, 10_000, 12_000]) {
      elapsed += delay;
      advance(delay);
      const wire = wires.at(-1)!;
      wire.connected();
      expect(wire.sent[0]).toMatchObject({ resumeToken: hello.resumeToken, resumeProof });
      if (elapsed <= 30_000) wire.deliver({ kind: 'error', code: 'full' });
      else wire.deliver({ kind: 'welcome', id: 'original', sendIntervalMs: 200, idleIntervalMs: 5000, resumeProof });
    }
    expect(elapsed).toBe(40_000);
    expect(session.phase).toBe('joined');
    expect(session.id).toBe('original');
    session.leave();
    session.join(invite, look);
    wires.at(-1)!.connected();
    expect(wires.at(-1)!.sent[0]).not.toMatchObject({ resumeToken: hello.resumeToken });
    expect(wires.at(-1)!.sent[0]).not.toMatchObject({ resumeProof });
  });

  it('lets the relay evaluate a well-formed invite regardless of the client clock', () => {
    const { session, wires, advance } = setup();
    session.leave();
    advance(24 * 3600_000);
    session.join(invite, look);
    wires.at(-1)!.connected();
    expect(wires.at(-1)!.sent[0]).toMatchObject({ kind: 'hello', ...invite });
  });

  it.each([false, true])('detects a silent connection even when sending poses: moving=%s', moving => {
    const { session, wires, advance, welcome } = setup();
    welcome(wires[0]);
    for (let i = 0; i < 125; i++) {
      if (moving) session.setPose(sample(i * 100));
      advance(100);
    }
    expect(session.phase).toBe('joined');
    expect(wires[0].sent.filter(m => m.kind === 'heartbeat').length).toBeGreaterThanOrEqual(2);
    advance(100);
    expect(session.phase).toBe('reconnecting');
    advance(500);
    expect(wires).toHaveLength(2);
  });

  it('keeps a solo player connected when heartbeat echoes are the only inbound traffic', () => {
    const { session, wires, advance, welcome } = setup();
    welcome(wires[0]);
    for (let i = 0; i < 7; i++) {
      advance(5000);
      expect(wires[0].sent.at(-1)?.kind).toBe('heartbeat');
      wires[0].deliver({ kind: 'heartbeat', from: 'self' });
    }
    expect(session.phase).toBe('joined');
    expect(session.members.size).toBe(0);
  });

  it('bounds every rolling second during rapid state changes, then emits the final profile, pose and gesture', () => {
    const { session, wires, advance, welcome } = setup();
    const wire = wires[0];
    welcome(wire);
    const times: number[] = wire.sent.map(() => 0);
    for (let i = 1; i <= 150; i++) {
      advance(10);
      session.setProfile({ ...look, palette: i % 6 });
      session.setPose(sample(i, i % 2 ? 'fall' : 'walk'));
      session.gesture(i % 2 ? 'clap' : 'wave');
      while (times.length < wire.sent.length) times.push(i * 10);
    }
    advance(1000);
    while (times.length < wire.sent.length) times.push(2500);
    times.forEach(t => expect(times.filter(x => x <= t && x > t - 1000).length).toBeLessThanOrEqual(8));
    expect(wire.sent.filter(m => m.kind === 'pose').at(-1)).toMatchObject({ samples: [sample(150)] });
    expect(wire.sent.filter(m => m.kind === 'profile').at(-1)).toMatchObject({ profile: { palette: 0 } });
    expect(wire.sent.filter(m => m.kind === 'gesture').at(-1)).toMatchObject({ gestureId: 'wave', eventSeq: 150 });
  });

  it('caps batches at eight ordered samples across the interval and isolates discontinuities', () => {
    const { session, wires, advance, welcome } = setup(1000);
    const wire = wires[0];
    welcome(wire);
    session.setPose(sample(0));
    for (let i = 1; i <= 49; i++) { advance(20); session.setPose(sample(i * 20)); }
    advance(20);
    const batch = wire.sent.at(-1);
    if (batch?.kind !== 'pose') throw new Error('missing pose batch');
    const stamps = batch.samples.map(s => s.t);
    expect(stamps).toHaveLength(8);
    expect(stamps[0]).toBe(20);
    expect(stamps.at(-1)).toBe(980);
    expect(stamps).toEqual([...new Set(stamps)].sort((a, b) => a - b));
    session.setPose(sample(1001));
    session.setPose(sample(1002), true);
    expect(wire.sent.at(-1)).toEqual({ kind: 'pose', epoch: 1, samples: [sample(1002)] });
  });

  it('ends cleanly on room refusal or repeated failed connections', () => {
    const { session, wires, advance, ticks } = setup();
    wires[0].deliver({ kind: 'error', code: 'full' });
    expect(session.error).toBe('full');
    expect(ticks.size).toBe(0);
    session.join(invite, look);
    for (const delay of [500, 1500, 3000, 5000, 8000, 10_000, 12_000]) { wires.at(-1)!.disconnect(); advance(delay); }
    wires.at(-1)!.disconnect();
    expect(session.phase).toBe('offline');
    expect(session.error).toBe('disconnected');
    expect(ticks.size).toBe(0);
  });

  it('exposes relay clock errors for the join screen', () => {
    const { session, wires, ticks } = setup();
    wires[0].deliver({ kind: 'error', code: 'clock' });
    expect(session.error).toBe('clock');
    expect(session.phase).toBe('offline');
    expect(ticks.size).toBe(0);
  });

  it('exhausts the retry budget if every welcome is immediately followed by a disconnect', () => {
    const { session, wires, advance, welcome, ticks } = setup();
    for (const delay of [500, 1500, 3000, 5000, 8000, 10_000, 12_000]) {
      welcome(wires.at(-1)!);
      wires.at(-1)!.disconnect();
      advance(delay);
    }
    welcome(wires.at(-1)!);
    wires.at(-1)!.disconnect();
    expect(session.error).toBe('disconnected');
    expect(ticks.size).toBe(0);
  });
});

it('WebSocketTransport opens only the routing digest and encodes hello in a frame', async () => {
  let opened!: (socket: SimulatedSocket) => void;
  class SimulatedSocket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    frames: string[] = [];
    url: URL;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor(url: URL) { this.url = url; opened(this); }
    send(text: string) { this.frames.push(text); }
    close() { this.readyState = 3; }
  }
  const connected = new Promise<SimulatedSocket>(resolve => { opened = resolve; });
  vi.stubGlobal('WebSocket', SimulatedSocket);
  const transport = new WebSocketTransport('wss://relay.example');
  const message = vi.fn();
  try {
    transport.open(invite, {
      opened: () => transport.send({ kind: 'hello', v: VERSION, ...invite, profile: look, resumeToken: 'ab'.repeat(16) }),
      message, closed: () => {},
    });
    const socket = await connected;
    expect(socket.url.href).toBe('wss://relay.example/room/' + await roomDigest(invite));
    expect(socket.url.href).not.toContain(invite.key);
    socket.onopen!();
    expect(JSON.parse(socket.frames[0])).toMatchObject({ key: invite.key, kind: 'hello' });
    expect(transport.send({ kind: 'pose', epoch: 0, samples: [{ ...sample(0), yaw: NaN }] })).toBe(false);
    expect(socket.frames).toHaveLength(1);
    expect(socket.readyState).toBe(SimulatedSocket.OPEN);
    socket.onmessage!({ data: '{"kind":"heartbeat","from":"mate"}' });
    expect(message).toHaveBeenCalledWith({ kind: 'heartbeat', from: 'mate' });
    socket.onmessage!({ data: 'invalid' });
    expect(socket.readyState).toBe(3);
  } finally {
    transport.close();
    vi.unstubAllGlobals();
  }
});
