// Node 24, no renderer. Example: node tools/mp_bot.ts --bots 4 --seconds 12
// For a 3D walkthrough, save its copied invite link to a private file and pass --invite-file <path>.
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  createInvite, createResumeToken, decode, encode, normalizeSample, parseInviteFragment, roomDigest, VERSION,
  type Invite, type Member, type Message, type Profile, type Sample,
} from '../src/multiplayer/protocol.ts';
import { relayRoomUrl, WebSocketTransport, type RoomTransport } from '../src/multiplayer/ws-transport.ts';
import { RoomSession } from '../src/multiplayer/session.ts';
import type { FestivalState } from '../src/festival/state.ts';
import { shellsAt } from '../src/festival/show.ts';
import { M3_STAGES, type ReplayStage } from './mp_m3_scenario.ts';

type Counts = Record<string, number>;
const sent: Counts = {}, received: Counts = {};
const checkpoints: { name: string; peers: number }[] = [];
const trajectory: { bot: number; action: string; epoch: number; t: number; p?: Sample['p'] }[] = [];
const started = performance.now();
const time = () => Math.round(performance.now() - started);
let failure: Error | undefined;

const { values } = parseArgs({ options: {
  bots: { type: 'string' }, seconds: { type: 'string' },
  m3: { type: 'boolean', default: false },
  /** 節慶: two switches at once, activities, a countdown, someone joining mid-show, and a room left empty for a moment. */
  festival: { type: 'boolean', default: false },
  'invite-file': { type: 'string' },
  url: { type: 'string', default: 'ws://127.0.0.1:8787' },
} });
function integer(value: string, min: number, max: number, name: string) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be ${min}–${max}`);
  return n;
}
async function until(check: () => boolean, description: string) {
  const deadline = performance.now() + 2000;
  while (!check()) {
    if (failure) throw failure;
    if (performance.now() >= deadline) throw new Error(`Timeout: ${description}`);
    await sleep(10);
  }
  if (failure) throw failure;
}
function count(counts: Counts, key: string) { counts[key] = (counts[key] ?? 0) + 1; }

class Bot {
  readonly number: number;
  readonly profile: Profile;
  readonly resumeToken = createResumeToken();
  resumeProof?: Extract<Message, { kind: 'welcome' }>['resumeProof'];
  heartbeatEchoes = 0;
  socket?: WebSocket;
  id = '';
  epoch = 0;
  eventSeq = 0;
  sendIntervalMs = 200;
  idleIntervalMs = 5000;
  lastSent = 0;
  nextX = 0;
  heading = 1;
  seen = new Map<string, Member>();
  rosterCount = 0;
  firstRoster?: Member[];
  gestures = new Set<string>();
  duplicateGestures = 0;
  lastPose?: Sample;
  lastTransit?: 'lift' | 'bus';
  constructor(number: number, nickname = `bot-${number}`) {
    this.number = number;
    this.profile = { nickname, body: number % 2 ? 'f' : 'm', palette: number % 6 };
  }

  send(message: Message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error(`Offline: bot-${this.number}`);
    this.socket.send(encode(message));
    count(sent, message.kind);
    this.lastSent = time();
  }

  async join(url: URL, invite: Invite) {
    this.id = '';
    this.firstRoster = undefined;
    this.seen.clear();
    this.gestures.clear();
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => this.send({
      kind: 'hello', v: VERSION, ...invite, profile: this.profile,
      resumeToken: this.resumeToken, resumeProof: this.resumeProof,
    });
    socket.onclose = () => {
      if (this.socket === socket) failure ??= new Error(`Unexpected disconnect: bot-${this.number}`);
    };
    socket.onerror = () => {
      if (this.socket === socket) failure ??= new Error(`WebSocket failed: bot-${this.number}`);
    };
    socket.onmessage = event => {
      if (this.socket !== socket) return;
      const msg = decode(event.data);
      if (!msg) { failure ??= new Error('Unrecognised relay message'); return; }
      count(received, msg.kind);
      switch (msg.kind) {
        case 'error': failure ??= new Error(`Relay rejected bot-${this.number}: ${msg.code}`); break;
        case 'welcome':
          this.id = msg.id;
          if (msg.resumeProof !== undefined) this.resumeProof = msg.resumeProof;
          this.sendIntervalMs = msg.sendIntervalMs;
          this.idleIntervalMs = msg.idleIntervalMs;
          break;
        case 'roster':
          this.firstRoster ??= msg.members;
          this.seen = new Map(msg.members.map(m => [m.id, { ...m }]));
          this.rosterCount++;
          break;
        case 'leave': if (msg.from) this.seen.delete(msg.from); break;
        case 'pose': {
          const member = msg.from && this.seen.get(msg.from);
          if (member) { member.sample = msg.samples.at(-1); member.transit = undefined; }
          break;
        }
        case 'transit': {
          const member = msg.from && this.seen.get(msg.from);
          if (member) { member.sample = undefined; member.transit = msg; }
          break;
        }
        case 'heartbeat':
          if (msg.from === this.id) this.heartbeatEchoes++;
          break;
        case 'gesture': {
          const key = `${msg.from}/${msg.epoch}/${msg.eventSeq}`;
          if (this.gestures.has(key)) this.duplicateGestures++;
          this.gestures.add(key);
          break;
        }
      }
    };
    await until(() => !!this.id && !!this.firstRoster, `bot-${this.number} welcome and initial roster`);
  }

  pose(anim: string, mode: string, upstairs = false) {
    // public/data/terrain/terrain.json locates the level spawn pad at (-69, 119).
    this.sendPose({
      t: time(), p: [-69 + this.nextX, upstairs ? 4.2 : 0.2, 119 + this.number],
      yaw: -this.heading * Math.PI / 2, anim, mode, space: 'campus',
      ...(upstairs ? { building: 'SC', floor: 'SC-2F' } : {}),
    });
  }

  sendPose(sample: Sample) {
    this.lastPose = sample;
    this.lastTransit = undefined;
    this.send({ kind: 'pose', epoch: this.epoch, samples: [this.lastPose] });
  }

  transit(carrier: 'bus' | 'lift') {
    this.epoch++;
    this.lastTransit = carrier;
    this.send({ kind: 'transit', epoch: this.epoch, carrier });
  }

  disconnect() {
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }
}

function verifySnapshot(name: string, members: Member[], existing: Bot[], joining: Bot) {
  if (members.length !== existing.length + 1 || !members.some(m => m.id === joining.id))
    throw new Error(`${name}: incomplete initial roster`);
  for (const peer of existing) {
    const m = members.find(member => member.id === peer.id);
    if (!m || m.profile.nickname !== peer.profile.nickname || m.profile.palette !== peer.profile.palette ||
        m.profile.body !== peer.profile.body || m.epoch !== peer.epoch || m.eventSeq !== peer.eventSeq)
      throw new Error(`${name}: missing peer profile or epoch`);
    if (peer.lastTransit) {
      if (m.transit?.carrier !== peer.lastTransit) throw new Error(`${name}: missing transit`);
    } else {
      const p = peer.lastPose;
      if (!p || !m.sample || m.sample.t !== p.t || m.sample.anim !== p.anim ||
          m.sample.mode !== p.mode || m.sample.p.some((n, i) => Math.abs(n - p.p[i]) > .011))
        throw new Error(`${name}: missing peer pose`);
    }
  }
  checkpoints.push({ name, peers: existing.length });
}

// A sync reply on the same ordered stream confirms this bot's last update reached the relay.
async function flush(bot: Bot) {
  const before = bot.rosterCount;
  bot.send({ kind: 'sync' });
  await until(() => bot.rosterCount > before, `snapshot after update by bot-${bot.number}`);
}
async function checkRosters(bots: Bot[], allowVisitors = false) {
  await Promise.all(bots.map(flush));
  if (bots.some(b => (!allowVisitors && b.seen.size !== bots.length) || bots.some(peer => !b.seen.has(peer.id))))
    throw new Error('Final member lists disagree');
}

async function readInviteFile(path: string): Promise<Invite> {
  const text = (await readFile(path, 'utf8')).trim();
  const hash = text.indexOf('#');
  const invite = hash >= 0 ? parseInviteFragment(text.slice(hash)) : null;
  if (!invite) throw new Error('The invite file must contain a copied invitation URL or its #mp= fragment');
  return invite;
}

// Keep the three walkers in view of the initial visitor. Their paths are fixed
// in world coordinates so walking away from the group remains testable.
async function accompanyVisitor(bots: Bot[], seconds: number) {
  const ids = new Set(bots.map(b => b.id));
  let anchor: Sample = { p: [-69, 0.2, 119], t: 0, anim: 'idle', mode: 'walk', space: 'campus', yaw: 0 };
  let foundVisitor = false;
  let lastLeg = -1;
  const start = time();
  while (time() - start < seconds * 1000) {
    if (failure) throw failure;
    if (!foundVisitor) {
      const human = [...bots[0].seen.values()].find(m => !ids.has(m.id) && m.sample && !m.transit);
      if (human?.sample) {
        anchor = human.sample;
        foundVisitor = true;
        lastLeg = -1;
        for (const bot of bots) bot.epoch++;
      }
    }
    const progress = ((time() - start) % 12000) / 1000;
    const leg = progress < 4 ? 0 : progress < 6 ? 1 : progress < 10 ? 2 : 3;
    const moving = leg === 0 || leg === 2;
    const travel = [progress / 2, 2, 2 - (progress - 6) / 2, 0][leg];
    const rightX = Math.cos(anchor.yaw), rightZ = -Math.sin(anchor.yaw);
    for (const bot of bots) {
      if (leg === lastLeg && (!moving || time() - bot.lastSent < bot.sendIntervalMs)) {
        if (time() - bot.lastSent >= bot.idleIntervalMs) bot.send({ kind: 'heartbeat' });
        continue;
      }
      const lateral = (bot.number - (bots.length + 1) / 2) * 3.2;
      const forward = 4 + travel + bot.number * 0.4;
      const x = anchor.p[0] + lateral * rightX + forward * rightZ;
      const z = anchor.p[2] + lateral * rightZ - forward * rightX;
      const sample: Sample = { ...anchor, t: time(), p: [x, anchor.p[1], z], anim: moving ? 'walk' : 'idle',
        mode: 'walk', yaw: leg === 0 ? anchor.yaw : anchor.yaw + Math.PI };
      bot.sendPose(normalizeSample(sample) ?? { ...sample, p: [...anchor.p] });
      if (leg !== lastLeg) {
        trajectory.push({
          bot: bot.number, action: moving ? 'walk' : 'stop', epoch: bot.epoch,
          t: sample.t, p: bot.lastPose!.p,
        });
        if (!moving) bot.send({ kind: 'gesture', epoch: bot.epoch, gestureId: 'wave', eventSeq: ++bot.eventSeq });
      }
    }
    lastLeg = leg;
    await sleep(25);
  }
  await checkRosters(bots, true);
}

// The M3 observers use the same receiver, inactivity timer and reconnect
// handshake as an actual walkthrough. Only the transport is instrumented.
function m3Peer(endpoint: string, index: number) {
  const trace = { blackholed: false, framesSent: 0, welcomes: 0, initial: undefined as Member[] | undefined };
  const makeTransport = (): RoomTransport => {
    const wire = new WebSocketTransport(endpoint);
    return {
      open(invite, events) {
        wire.open(invite, { ...events, message(msg) {
          count(received, msg.kind);
          if (trace.blackholed) return;
          if (msg.kind === 'welcome') { trace.welcomes++; trace.initial = undefined; }
          if (msg.kind === 'roster') trace.initial ??= msg.members;
          events.message(msg);
        } });
      },
      send(msg) {
        if (trace.blackholed) return true; // Simulate a buffered write that never reaches the wire.
        const sentFrame = wire.send(msg);
        if (sentFrame) { trace.framesSent++; count(sent, msg.kind); }
        return sentFrame;
      },
      close: () => wire.close(),
    };
  };
  const session: RoomSession = new RoomSession(makeTransport, { changed() {
    if (session.phase === 'offline' && session.error)
      failure ??= new Error(`bot-${index}: ${session.error}`);
  } });
  return { session, trace, index, profile: {
    body: index % 2 ? 'f' : 'm', palette: index, nickname: ['海龜', '山羌', '白鷺', '水鹿'][index - 1],
  } satisfies Profile };
}

function matchesStage(member: Member | undefined, step: ReplayStage) {
  if (!member || member.epoch !== step.epoch) return false;
  if ('carrier' in step) return !member.sample && member.transit?.carrier === step.carrier &&
    member.transit.destination === step.destination;
  const pose = member.sample;
  return !member.transit && !!pose && pose.mode === step.pose.mode && pose.anim === step.pose.anim &&
    pose.space === step.pose.space && pose.building === step.pose.building && pose.floor === step.pose.floor &&
    pose.p.every((value, i) => Math.abs(value - step.pose.p[i]) < .001);
}

async function runM3(invite: Invite, size: number, seconds: number, external: boolean) {
  const peers = Array.from({length: size}, (_, i) => m3Peer(values.url, i + 1));
  const [actor, ...observers] = peers;
  const phases: object[] = [];
  const deadline = AbortSignal.timeout(57_000);
  const abort = () => { failure ??= new Error('M3 exceeded the 57-second smoke budget'); };
  deadline.addEventListener('abort', abort, {once: true});
  const hold = (ms: number) => sleep(ms, undefined, {signal: deadline});
  const report = { rosterConsistent: false, snapshots: { complete: false, peers: 0 }, sameIdentity: false,
    silentMs: 0, framesDuringSilence: 0 };
  try {
    for (const peer of peers) {
      peer.session.join(invite, peer.profile);
      await until(() => peer.session.phase === 'joined' && !!peer.trace.initial, `M3 join bot-${peer.index}`);
    }
    const actorId = actor.session.id!;
    const observerSamples = observers.map(peer => {
      const sample: Sample = { t: time(), p: [-69 + peer.index, .2, 119], yaw: 0, mode: 'walk', anim: 'idle', space: 'campus' };
      peer.session.setPose(sample);
      return sample;
    });
    const blockedMs = 3500; // Longer than the bus's nominal three-second trip.
    const holdMs = Math.floor((seconds * 1000 - 20_000 - blockedMs - 1200) / (M3_STAGES.length - 1));
    for (const stage of M3_STAGES) {
      if ('pose' in stage) actor.session.setPose({...stage.pose, yaw: 0, t: time()}, stage.cut);
      else if (!stage.blocked) actor.session.setTransit(stage.carrier, stage.destination);
      const duration = 'blocked' in stage && stage.blocked ? blockedMs : holdMs;
      const seenByAll = () => observers.every(o => matchesStage(o.session.members.get(actorId), stage));
      await until(seenByAll, `all observers see ${stage.name} epoch ${stage.epoch}`);
      phases.push({ t: time(), ...stage, holdMs: duration, observed: observers.map(o => {
        const m = o.session.members.get(actorId)!;
        return { bot: o.index, epoch: m.epoch, sample: m.sample, transit: m.transit };
      }) });
      await hold(duration);
      if (!seenByAll()) throw new Error(`Peers did not hold ${stage.name}`);
    }

    // Keep the old socket open but stop its application traffic for twenty real seconds.
    // The other sessions still exchange their five-second heartbeats with the relay.
    const silentStart = time(), framesAtPause = actor.trace.framesSent;
    actor.trace.blackholed = true;
    actor.session.setHidden(true);
    while (!observers.every(o => o.session.members.get(actorId)?.away)) {
      if (failure) throw failure;
      if (time() - silentStart > 14_000) throw new Error('Quiet rider never became away on all observers');
      await hold(50);
    }
    phases.push({ t: time(), name: 'away', observers: observers.length,
      ageMs: observers.map(o => Math.round(performance.now() - o.session.members.get(actorId)!.lastSeen)) });
    await hold(Math.max(0, 20_000 - (time() - silentStart)));
    report.silentMs = time() - silentStart;
    report.framesDuringSilence = actor.trace.framesSent - framesAtPause;
    if (report.framesDuringSilence || !observers.every(o => o.session.members.get(actorId)?.away))
      throw new Error('The rider sent traffic or lost its member slot during the quiet period');
    actor.trace.blackholed = false;
    actor.session.setHidden(false);
    await until(() => actor.trace.welcomes === 2 && !!actor.trace.initial, 'resumed welcome and first full snapshot');
    report.sameIdentity = actor.session.id === actorId;
    if (!report.sameIdentity) throw new Error('Resuming changed the rider identity');
    const snapshot = actor.trace.initial!;
    if (!snapshot.some(peer => peer.id === actorId) || (!external && snapshot.length !== size))
      throw new Error('Resumed snapshot is missing members');
    observers.forEach((o, index) => {
      const m = snapshot.find(peer => peer.id === o.session.id);
      if (!m || m.profile.nickname !== o.profile.nickname || m.profile.body !== o.profile.body ||
          m.profile.palette !== o.profile.palette || !m.sample || m.sample.t !== observerSamples[index].t ||
          !matchesStage(m, { name: 'observer', epoch: 0, pose: observerSamples[index] }))
        throw new Error(`Missing snapshot for bot-${o.index}`);
    });
    report.snapshots = {complete: true, peers: snapshot.length - 1};

    const last = M3_STAGES.at(-1)!;
    if (!('pose' in last)) throw new Error('Missing final location in replay');
    const returned: ReplayStage = { ...last, name: 'resume inside fitness-center-1', pose: {
      ...last.pose, p: [last.pose.p[0] + .1, last.pose.p[1], last.pose.p[2]], anim: 'walk',
    } };
    actor.session.setPose({...returned.pose, yaw: 0, t: time()});
    await until(() => observers.every(o => {
      const m = o.session.members.get(actorId);
      return matchesStage(m, returned) && !m?.away;
    }), 'all observers see same rider return at fitness');
    phases.push({ t: time(), ...returned, observers: observers.length });
    report.rosterConsistent = peers.every(p => (external || p.session.members.size === size - 1) &&
      peers.every(other => other === p || p.session.members.has(other.session.id!)));
    if (!report.rosterConsistent) throw new Error('M3 final bot rosters disagree');
  } finally {
    deadline.removeEventListener('abort', abort);
    for (const peer of peers) peer.session.leave();
    console.log(JSON.stringify({ mode: 'm3', bots: size, elapsedMs: time(), sent, received,
      framesSent: Object.values(sent).reduce((n, x) => n + x, 0), phases, ...report }));
  }
}

async function runFestival(invite: Invite) {
  const refusals: string[] = [], steps: object[] = [], within = 2000;
  const peers = [1, 2, 3, 4].map(index => {
    const session: RoomSession = new RoomSession(() => new WebSocketTransport(values.url), {
      changed() { if (session.phase === 'offline' && session.error) failure ??= new Error(`bot-${index}: ${session.error}`); },
      festival(change) { if (change.refused) refusals.push(`${index}:${change.refused}`); },
    });
    return { index, session, profile: { body: index % 2 ? 'f' : 'm', palette: index, nickname: ['海龜', '山羌', '白鷺', '水鹿'][index - 1] } satisfies Profile };
  });
  const [a, b, c, late] = peers, on = (list: typeof peers) => list.map(p => p.session.festival);
  const enter = async (p: (typeof peers)[number]) => { p.session.join(invite, p.profile); await until(() => p.session.phase === 'joined' && !!p.session.festival, `bot-${p.index} joins and has the festival state`); };
  const same = async (list: typeof peers, name: string, check: (s: FestivalState) => boolean) => {
    const from = time();
    await until(() => on(list).every(s => !!s && check(s)) && new Set(on(list).map(s => JSON.stringify(s))).size === 1, name);
    steps.push({ name, ms: time() - from, rev: a.session.festival!.rev });
  };
  try {
    for (const p of [a, b, c]) await enter(p);
    a.session.sendFestival({ op: 'theme', theme: 'xmas' }); b.session.sendFestival({ op: 'theme', theme: 'newyear' });
    await same([a, b, c], 'two switches at once give one theme', s => s.rev === 1 && s.theme !== 'off');
    await until(() => refusals.length === 1, 'the later switch is refused, to its sender only');
    if (a.session.festival!.theme !== 'xmas') { await sleep(5100); a.session.sendFestival({ op: 'theme', theme: 'xmas' }); await same([a, b, c], 'xmas', s => s.theme === 'xmas'); }
    a.session.sendFestival({ op: 'light' }); [a, b, c].forEach((p, i) => p.session.sendFestival({ op: 'ornament', color: i, shape: i })); c.session.sendFestival({ op: 'gift', index: 2 });
    await same([a, b, c], 'lit, three ornaments, one gift', s => s.litAt !== undefined && s.ornaments.length === 3 && s.gifts === 4);
    await sleep(5100); // the pause between two themes; meanwhile the clocks are measured
    const clocks = [a, b, c].map(p => p.session.serverNow!), spreadMs = Math.round(Math.max(...clocks) - Math.min(...clocks));
    if (spreadMs > 250) throw new Error(`Clocks disagree by ${spreadMs} ms`);
    b.session.sendFestival({ op: 'theme', theme: 'newyear' }); await same([a, b, c], 'newyear', s => s.theme === 'newyear');
    b.session.sendFestival({ op: 'wish', index: 1, text: '大家新年快樂' }); await same([a, b, c], 'own wish hung', s => s.wishes?.length === 1 && s.wishes[0].text === '大家新年快樂');
    b.session.sendFestival({ op: 'wish', index: 1, remove: true }); await same([a, b, c], 'own wish taken down', s => !s.wishes?.length);
    c.session.sendFestival({ op: 'countdown', when: 'now' }); await same([a, b, c], 'countdown', s => s.zeroAt !== undefined);
    const lead = a.session.festival!.zeroAt! - a.session.serverNow!; if (lead < 11_000 || lead > 13_500) throw new Error(`Zero is ${lead} ms ahead`);
    a.session.sendFestival({ op: 'theme', theme: 'off' }); await until(() => refusals.at(-1) === '1:busy', 'no switch during the countdown');
    [a, b, c].forEach((p, i) => p.session.sendFestival({ op: 'firework', color: i, pattern: 'heart', site: i })); await same([a, b, c], 'three shots', s => s.shots.length === 3);
    await sleep(Math.max(0, a.session.festival!.zeroAt! - a.session.serverNow! + 1500));
    await enter(late); await same(peers, 'joining during the show', s => s.zeroAt === a.session.festival!.zeroAt);
    const shells = peers.map(p => shellsAt(p.session.festival!, a.session.serverNow! ).map(x => x.id).join()); if (!shells[0] || new Set(shells).size !== 1) throw new Error('The sky differs');
    const before = JSON.stringify(a.session.festival); for (const p of peers) p.session.leave();
    await sleep(within); await enter(a); if (JSON.stringify(a.session.festival) !== before) throw new Error('An empty room forgot its festival at once');
    steps.push({ name: 'state kept while the room was empty' });
    console.log(JSON.stringify({ mode: 'festival', passed: true, elapsedMs: time(), clockSpreadMs: spreadMs, refusals, steps }));
  } finally { for (const p of peers) p.session.leave(); }
}

async function main() {
  const inviteFile = values['invite-file'];
  const size = integer(values.bots ?? (inviteFile ? '3' : '4'), values.m3 ? 2 : 1, inviteFile ? 3 : 4, '--bots');
  const invite = inviteFile ? await readInviteFile(inviteFile) : createInvite();
  if (values.festival) return runFestival(invite);
  if (values.m3) {
    const seconds = integer(values.seconds ?? '38', 30, 50, '--seconds');
    return runM3(invite, size, seconds, !!inviteFile);
  }
  const seconds = integer(values.seconds ?? '12', 6, inviteFile ? 180 : 600, '--seconds');
  const url = relayRoomUrl(values.url, await roomDigest(invite));
  const aliases = ['山羌', '海龜', '白鷺'];
  const bots = Array.from({ length: size }, (_, i) => new Bot(i + 1, inviteFile ? aliases[i] : undefined));
  let consistent = false;
  try {
    if (inviteFile) {
      for (const bot of bots) await bot.join(url, invite);
      await accompanyVisitor(bots, seconds);
      consistent = true;
      return;
    }
    for (const bot of bots) {
      await bot.join(url, invite);
      if (bot === bots.at(-1) && size > 1)
        verifySnapshot('late join', bot.firstRoster!, bots.slice(0, -1), bot);
      bot.pose('walk', 'walk');
      await flush(bot);
    }
    await checkRosters(bots);
    for (const bot of bots) bot.send({ kind: 'heartbeat' });
    await until(() => bots.every(b => b.heartbeatEchoes > 0), 'own heartbeat echo');
    const runStarted = time();
    let previousPhase = -1;
    while (time() - runStarted < seconds * 1000) {
      if (failure) throw failure;
      const elapsed = time() - runStarted;
      // Fixed 6 s exercise, then continue gently walking for the requested soak duration.
      const phase = Math.min(8, Math.floor(elapsed / 650));
      const changed = phase !== previousPhase;
      if (changed && phase === 5) {
        // All other members are still on the bus; the new connection must learn that from its first roster.
        for (const b of bots) await flush(b);
        const reconnect = bots.at(-1)!;
        const previousId = reconnect.id;
        const others = bots.slice(0, -1);
        const oldSocket = reconnect.socket!;
        if (oldSocket.readyState !== WebSocket.OPEN || !reconnect.resumeProof)
          throw new Error('Cannot verify takeover without an active socket and a resume proof');
        try {
          await reconnect.join(url, invite);
          if (reconnect.id !== previousId) throw new Error('Takeover changed member identity');
          await until(() => oldSocket.readyState === WebSocket.CLOSED, 'retire replaced socket');
          verifySnapshot('takeover', reconnect.firstRoster!, others, reconnect);
          const self = reconnect.firstRoster!.find(m => m.id === previousId);
          if (self?.transit?.carrier !== 'bus' || self.epoch !== reconnect.epoch || self.eventSeq !== reconnect.eventSeq)
            throw new Error('Takeover lost the rider state');
        } finally {
          oldSocket.close();
        }
        reconnect.disconnect();
        if (others.length) await until(() => others.every(b => !b.seen.has(previousId)), 'remove old connection');
        else await sleep(30);
        await reconnect.join(url, invite);
        if (reconnect.id !== previousId) throw new Error('Reconnect changed member identity');
        verifySnapshot('rejoin', reconnect.firstRoster!, others, reconnect);
      }
      for (const b of bots) {
        if (changed) {
          const action = ['walk', 'stop and wave', 'bike', 'swim', 'bus', 'alight', 'lift', 'upstairs', 'walk'][phase];
          trajectory.push({ bot: b.number, action, epoch: b.epoch + (phase >= 2 && phase <= 7 ? 1 : 0), t: time() });
        }
        if (phase === 1) {
          if (changed) {
            b.pose('idle', 'walk');
            b.send({ kind: 'gesture', epoch: b.epoch, gestureId: 'wave', eventSeq: ++b.eventSeq });
          } else if (time() - b.lastSent >= b.idleIntervalMs) b.send({ kind: 'heartbeat' });
        } else if (phase === 4 || phase === 6) {
          if (changed) b.transit(phase === 4 ? 'bus' : 'lift');
        } else if (changed || time() - b.lastSent >= b.sendIntervalMs) {
          if (changed && phase >= 2 && phase <= 7) b.epoch++;
          if (b.nextX >= 12 || b.nextX <= 0) b.heading = b.nextX <= 0 ? 1 : -1;
          b.nextX += 0.5 * b.heading;
          b.pose(phase === 2 ? 'ride' : phase === 3 ? 'swim' : 'walk',
            phase === 2 ? 'bike' : phase === 3 ? 'swim' : 'walk', phase >= 7);
        }
      }
      if (phase === 1 && changed && bots.length > 1) {
        await until(() => bots.every(b => bots.every(peer => peer === b ||
          b.gestures.has(`${peer.id}/${peer.epoch}/${peer.eventSeq}`))), 'gesture fan-out');
      }
      previousPhase = phase;
      await sleep(15);
    }
    if (previousPhase !== 8 || bots.some(b => b.duplicateGestures)) throw new Error('Incomplete replay or duplicate gesture');
    await checkRosters(bots);
    consistent = true;
  } finally {
    for (const b of bots) b.disconnect();
    console.log(JSON.stringify({
      bots: size, elapsedMs: time(), rosterConsistent: consistent, snapshots: checkpoints,
      framesSent: Object.values(sent).reduce((a, b) => a + b, 0), sent, received, trajectory,
      duplicateGestures: bots.reduce((n, b) => n + b.duplicateGestures, 0),
      heartbeatEchoes: bots.reduce((n, b) => n + b.heartbeatEchoes, 0),
      ...(inviteFile && { finalPoses: bots.map(b => ({ nickname: b.profile.nickname, sample: b.lastPose })) }),
    }));
  }
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
