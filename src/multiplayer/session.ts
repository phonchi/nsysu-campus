import { VERSION, MAX_SAMPLES, AWAY_MS, REMOVE_MS, createResumeToken, normalizeSample, validInviteFormat, type Invite, type Member, type Message, type Profile, type Sample, type Update } from './protocol.ts';
import type { RoomTransport } from './ws-transport.ts';
import { emptyFestival, type FestivalOp, type FestivalState, type Refusal } from '../festival/state.ts';

export interface SessionClock {
  now(): number; // local milliseconds for scheduling and connection health
  every(ms: number, callback: () => void): () => void;
}
const systemClock: SessionClock = {
  now: () => performance.now(),
  every(ms, callback) {
    const timer = setInterval(callback, ms);
    return () => clearInterval(timer);
  },
};

export type RemoteMember = Member & { lastSeen: number; away: boolean };
type Transit = Extract<Update, { kind: 'transit' }>;
type Gesture = Extract<Update, { kind: 'gesture' }>;
type Phase = 'offline' | 'connecting' | 'joined' | 'reconnecting';

export interface SessionEvents {
  changed?(): void;
  /** Ordered, current-epoch updates. The renderer may buffer all accepted pose samples. */
  update?(id: string, update: Update): void;
  /** The room's festival changed (`by`: member id), or a request of this player was refused. */
  festival?(change: { state: FestivalState; by?: string; op?: FestivalOp; refused?: Refusal }): void;
}

export { AWAY_MS, REMOVE_MS } from './protocol.ts';
// Even an immediately rejected attempt keeps retrying past the room's 30 s idle lease.
const RETRY_DELAYS = [500, 1500, 3000, 5000, 8000, 10_000, 12_000];
const MAX_SENDS_PER_SECOND = 8;
type Pending = 'sync' | 'profile' | 'presence' | 'gesture';

/** One member's place in a room, known to its own tab only. */
export interface FormerMember { key: string; token: string; epoch: number; eventSeq: number }

export class RoomSession {
  readonly members = new Map<string, RemoteMember>(); // remote peers only
  phase: Phase = 'offline';
  id?: string;
  selfProfile?: Readonly<Profile>;
  error?: string;
  sendIntervalMs = 200;
  idleIntervalMs = 5_000;
  private makeTransport: () => RoomTransport;
  private clock: SessionClock;
  private events: SessionEvents;
  private invite?: Invite;
  private resumeToken?: string;
  private resumeProof?: string;
  private hasJoined = false;
  private profile?: Profile;
  private dirtyProfile = false;
  private transport?: RoomTransport;
  private cancelTimer?: () => void;
  private hidden = false;
  private hiddenAt = 0;
  private attempt = 0;
  private deadline = 0;
  private retryAt = 0;
  private joinedAt = 0;
  private lastPresence = 0;
  private dirtyPose = false;
  private readonly batch: Sample[] = [];
  private readonly pending = new Set<Pending>();
  private readonly sentAt: number[] = [];
  private latestGesture?: Gesture;
  private lastReceived = 0;
  private lastProbe = 0;
  private needsSync = false;
  /** Who this tab was in the room it left last. Given to `join` it is the same member again, so its wish on the board
   * is still its own. Only the token: an invitation that has run out is not renewed by it. */
  former?: FormerMember;
  private epoch = 0;
  private eventSeq = 0;
  private sample?: Sample;
  private transit?: Transit;
  /** Last festival state of the room; undefined until the first roster. */
  festival?: FestivalState;
  private readonly festivalOps: FestivalOp[] = [];
  private readonly clockSamples: { rtt: number; offset: number }[] = [];
  private clockOffset?: number;

  constructor(makeTransport: () => RoomTransport, events: SessionEvents = {}, clock = systemClock) {
    this.makeTransport = makeTransport;
    this.events = events;
    this.clock = clock;
  }

  /** `was`: this tab's `former` membership, to come back as the same member. Without it, a new one. */
  join(invite: Invite, profile: Profile, was?: FormerMember) {
    this.leave();
    if (!validInviteFormat(invite)) {
      this.stop('invalid-invite');
      return;
    }
    this.invite = { key: invite.key, issuedAt: invite.issuedAt };
    const former = was?.key === invite.key ? was : undefined;
    this.former = undefined;
    this.resumeToken = former?.token ?? createResumeToken();
    this.hasJoined = false;
    this.profile = { ...profile };
    // Later than anything the relay may still hold from before a reload.
    this.epoch = former ? former.epoch + 1 : 0;
    this.eventSeq = former?.eventSeq ?? 0;
    this.sample = undefined;
    this.transit = undefined;
    this.dirtyPose = false;
    this.attempt = 0;
    this.error = undefined;
    this.sendIntervalMs = 200;
    this.idleIntervalMs = 5_000;
    this.cancelTimer = this.clock.every(100, () => this.tick());
    if (!this.hidden) this.connect();
    else this.phase = 'reconnecting';
  }

  private connect() {
    const invite = this.invite;
    if (!invite || !this.resumeToken) return;
    this.phase = this.attempt || this.hasJoined ? 'reconnecting' : 'connecting';
    this.sentAt.length = 0;
    this.deadline = this.clock.now() + 10_000;
    this.needsSync = false;
    this.events.changed?.();
    try {
      const transport = this.makeTransport();
      this.transport = transport;
      transport.open(invite, {
        opened: () => {
          if (this.transport !== transport) return;
          this.dirtyProfile = false;
          const result = this.send({ kind: 'hello', v: VERSION, ...invite, profile: this.profile!,
            resumeToken: this.resumeToken!, resumeProof: this.resumeProof });
          if (result === 'invalid') this.stop('protocol');
        },
        message: message => { if (this.transport === transport) this.receive(message); },
        closed: () => { if (this.transport === transport) this.connectionLost(); },
      });
    } catch { this.connectionLost(); }
  }

  private forgetConnection() {
    const transport = this.transport;
    this.transport = undefined;
    transport?.close();
    this.id = undefined;
    this.selfProfile = undefined;
    this.members.clear();
    this.pending.clear();
    this.batch.length = 0;
    this.latestGesture = undefined;
    this.festival = undefined;
    this.festivalOps.length = 0;
    this.clockSamples.length = 0;
    this.clockOffset = undefined;
  }

  private connectionLost() {
    if (!this.invite) return;
    this.forgetConnection();
    if (this.attempt >= RETRY_DELAYS.length) { this.stop('disconnected'); return; }
    this.phase = 'reconnecting';
    this.retryAt = this.clock.now() + RETRY_DELAYS[this.attempt++];
    this.events.changed?.();
  }

  /** This member, for the next page of the same tab. */
  get identity(): FormerMember | undefined {
    return this.invite && this.resumeToken && this.hasJoined ? { key: this.invite.key, token: this.resumeToken, epoch: this.epoch, eventSeq: this.eventSeq } : undefined;
  }

  private stop(error?: string) {
    if (!error || error === 'disconnected') this.former = this.identity ?? this.former;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.invite = undefined;
    this.resumeProof = undefined;
    this.resumeToken = undefined;
    this.hasJoined = false;
    this.profile = undefined;
    this.forgetConnection();
    this.phase = 'offline';
    this.error = error;
    this.sample = undefined;
    this.transit = undefined;
    this.needsSync = false;
    this.events.changed?.();
  }

  leave() {
    if (this.phase === 'joined') this.send({ kind: 'leave' });
    this.stop();
  }

  private send(message: Message): 'sent' | 'invalid' | 'deferred' {
    if (!this.transport) return 'deferred';
    const now = this.clock.now();
    while (this.sentAt.length && this.sentAt[0] <= now - 1000) this.sentAt.shift();
    // Reserve the last slot for the visibility event: a suspended tab may never tick again.
    const limit = message.kind === 'heartbeat' && message.away ? MAX_SENDS_PER_SECOND : MAX_SENDS_PER_SECOND - 1;
    if (this.sentAt.length >= limit) return 'deferred';
    try {
      if (!this.transport.send(message)) return 'invalid';
    } catch {
      this.connectionLost();
      return 'deferred';
    }
    this.sentAt.push(now);
    return 'sent';
  }

  private active() { return this.phase === 'joined' && !this.hidden; }

  setHidden(hidden: boolean) {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    // The clock may have stood still in the background: measure it again at once.
    if (!hidden) { this.clockSamples.length = 0; this.lastProbe = -Infinity; }
    if (hidden) {
      if (this.phase === 'joined') this.send({kind:'heartbeat', away:true});
      this.hiddenAt = this.clock.now();
      this.pending.clear();
      this.batch.length = 0;
      this.latestGesture = undefined;
      // Do not finish an in-flight handshake (which would disclose the invite) in background.
      if (this.transport && this.phase !== 'joined') {
        this.forgetConnection();
        this.phase = 'reconnecting';
      }
      return;
    }
    if (!this.invite) return;
    const now = this.clock.now();
    if (this.transport && (now - this.hiddenAt >= REMOVE_MS ||
        (this.phase === 'joined' && now - this.lastReceived > 2.5 * this.idleIntervalMs))) {
      this.forgetConnection();
      this.connect();
      return;
    }
    if (this.phase === 'joined') {
      // The snapshot request also probes the connection on returning to the foreground.
      this.lastProbe = now;
      this.needsSync = false;
      this.requestSnapshot();
      if (this.dirtyProfile) this.pending.add('profile');
      if (this.sample || this.transit) this.pending.add('presence');
      this.flush();
    } else if (!this.transport) this.connect();
  }

  private requestSnapshot() {
    if (this.needsSync || !this.active()) return;
    this.pending.add('sync');
    this.flush();
  }

  setProfile(profile: Profile) {
    if (!this.invite) return;
    if (profile.body === this.profile?.body && profile.palette === this.profile.palette &&
        profile.nickname === this.profile.nickname) return;
    this.profile = { ...profile };
    this.dirtyProfile = true;
    if (this.active()) {
      this.pending.add('profile');
      this.flush();
    }
  }

  /** Call with a settled local render pose. An ordinary carry frame keeps the same epoch. */
  setPose(input: Sample, discontinuity = false) {
    if (!this.invite) return;
    const sample = normalizeSample(input);
    if (!sample) return;
    const old = this.sample;
    if (discontinuity || this.transit || (old && old.space !== sample.space)) this.nextEpoch();
    const instant = !!this.transit || discontinuity || !old || old.anim !== sample.anim ||
      old.mode !== sample.mode || old.space !== sample.space || old.floor !== sample.floor || old.building !== sample.building;
    this.transit = undefined;
    const changed = instant || !old || old.yaw !== sample.yaw || old.p.some((x, i) => x !== sample.p[i]);
    this.sample = sample;
    if (!changed) return;
    this.dirtyPose = true;
    if (!this.active()) return;
    if (this.sendIntervalMs > 200) this.collectSample(this.sample);
    if (instant || this.clock.now() - this.lastPresence >= this.sendIntervalMs) this.pending.add('presence');
    this.flush();
  }

  private nextEpoch() {
    this.epoch++;
    this.batch.length = 0;
    this.latestGesture = undefined;
    this.pending.delete('gesture');
  }

  private collectSample(sample: Sample) {
    const last = this.batch.at(-1);
    if (last && last.t >= sample.t) {
      if (last.t === sample.t) this.batch[this.batch.length - 1] = sample;
      return;
    }
    this.batch.push(sample);
    if (this.batch.length <= MAX_SAMPLES) return;
    // Keep the two endpoints and retain coverage over the whole interval at high frame rates.
    let closest = 1;
    for (let i = 2; i < this.batch.length - 1; i++) {
      if (this.batch[i + 1].t - this.batch[i - 1].t < this.batch[closest + 1].t - this.batch[closest - 1].t) closest = i;
    }
    this.batch.splice(closest, 1);
  }

  setTransit(carrier: Transit['carrier'], destination?: string, discontinuity = false) {
    if (!this.invite || (!discontinuity && this.transit?.carrier === carrier && this.transit.destination === destination)) return;
    if (discontinuity || this.transit?.carrier !== carrier) this.nextEpoch();
    this.transit = { kind: 'transit', carrier, destination, epoch: this.epoch };
    this.sample = undefined;
    this.dirtyPose = false;
    if (this.active()) {
      this.pending.add('presence');
      this.flush();
    }
  }

  gesture(gestureId: Gesture['gestureId']) {
    if (!this.active()) return;
    this.latestGesture = { kind: 'gesture', gestureId, epoch: this.epoch, eventSeq: ++this.eventSeq };
    this.pending.add('gesture');
    this.flush();
  }

  /** The relay's clock (epoch ms), from the round trip with the least delay. Undefined until the relay has told the time. */
  get serverNow() { return this.clockOffset === undefined ? undefined : this.clock.now() + this.clockOffset; }

  /** `rtt` undefined: a roster's time stamp, late by an unknown one-way delay. It serves until the first echo. */
  private syncClock(now: number, rtt?: number) {
    const local = this.clock.now();
    if (rtt === undefined) { if (!this.clockSamples.length) this.clockOffset = now - local; return; }
    // A phone that slept: its clock stood still, so the old samples are wrong by more than any delay explains.
    if (this.clockOffset !== undefined && this.clockSamples.length && Math.abs(now + rtt / 2 - local - this.clockOffset) > rtt + 1000) this.clockSamples.length = 0;
    this.clockSamples.push({ rtt, offset: now + rtt / 2 - local });
    if (this.clockSamples.length > 8) this.clockSamples.shift();
    this.clockOffset = this.clockSamples.reduce((a, b) => b.rtt < a.rtt ? b : a).offset;
  }

  /** Ask the room for a festival change. The answer arrives through `events.festival`. */
  sendFestival(op: FestivalOp) {
    if (!this.active() || !this.festival || this.festivalOps.length >= 4) return false;
    this.festivalOps.push(op);
    this.flush();
    return true;
  }

  /** One coalescing slot per kind, in request order. A saturated sender retains the final state. */
  private flush() {
    if (!this.active()) return;
    const now = this.clock.now();
    // A moving solo player also needs a response, even while transmitting poses continuously.
    // The first few also measure the relay's clock; later ones keep it measured.
    if (now - this.lastProbe >= (this.clockOffset === undefined ? Infinity : this.clockSamples.length < 3 ? 1000 : 30_000) || (now - this.lastProbe >= this.idleIntervalMs &&
        (now - this.lastPresence >= this.idleIntervalMs || now - this.lastReceived >= this.idleIntervalMs))) {
      if (this.send({ kind: 'heartbeat', t: now }) !== 'sent') return;
      this.lastProbe = this.lastPresence = now;
    }
    while (this.festivalOps.length) {
      if (this.send({ kind: 'festival', baseRev: this.festival?.rev ?? 0, op: this.festivalOps[0] }) === 'deferred') return;
      this.festivalOps.shift();
    }
    for (const kind of this.pending) {
      let message: Message;
      switch (kind) {
        case 'sync': message = { kind: 'sync' }; break;
        case 'profile': message = { kind, profile: this.profile! }; break;
        case 'gesture': message = this.latestGesture!; break;
        case 'presence':
          message = this.transit ?? { kind: 'pose', epoch: this.epoch,
            samples: this.batch.length ? [...this.batch] : [this.sample!] };
          break;
      }
      const result = this.send(message);
      if (result === 'deferred') return;
      this.pending.delete(kind);
      if (kind === 'profile') this.dirtyProfile = false;
      if (kind === 'sync') this.needsSync = result === 'sent';
      if (kind === 'presence') {
        if (result === 'sent') this.lastPresence = now;
        this.dirtyPose = false;
        this.batch.length = 0;
      }
    }
  }

  private tick() {
    if (this.hidden || !this.invite) return;
    const now = this.clock.now();
    if (this.phase !== 'joined') {
      if (!this.transport && now >= this.retryAt) this.connect();
      else if (this.transport && now >= this.deadline) this.connectionLost();
      return;
    }
    if (now - this.lastReceived > 2.5 * this.idleIntervalMs) { this.connectionLost(); return; }
    if (this.dirtyPose && now - this.lastPresence >= this.sendIntervalMs) this.pending.add('presence');
    this.flush();
    let changed = false;
    for (const [id, member] of this.members) {
      const age = now - member.lastSeen;
      if (age >= REMOVE_MS) { this.members.delete(id); changed = true; }
      else if (age >= AWAY_MS && !member.away) { member.away = true; changed = true; }
    }
    if (changed) this.events.changed?.();
  }

  private receive(message: Message) {
    this.lastReceived = this.clock.now();
    if (message.kind === 'error') {
      if (message.code === 'timeout' || (message.code === 'full' && this.phase === 'reconnecting')) this.connectionLost();
      else this.stop(message.code);
      return;
    }
    const now = this.clock.now();
    if (message.kind === 'welcome' && this.phase !== 'joined') {
      this.phase = 'joined';
      this.hasJoined = true;
      this.resumeProof = message.resumeProof ?? this.resumeProof;
      this.id = message.id;
      this.joinedAt = now;
      this.sendIntervalMs = message.sendIntervalMs;
      this.idleIntervalMs = message.idleIntervalMs;
      this.lastProbe = this.lastPresence = now;
      this.requestSnapshot();
      if (this.dirtyProfile) this.pending.add('profile');
      if (this.sample || this.transit) this.pending.add('presence');
      this.flush();
      this.events.changed?.();
      return;
    }
    if (this.phase !== 'joined') return;
    // A welcome alone cannot reset backoff: a broken connection may close immediately after it.
    if (now - this.joinedAt >= REMOVE_MS) this.attempt = 0;
    if (message.kind === 'heartbeat' && message.now !== undefined) {
      if (message.t !== undefined && message.t <= now) this.syncClock(message.now, now - message.t);
      return;
    }
    if (message.kind === 'festival') {
      if (!('state' in message)) return;
      this.syncClock(message.now);
      this.festival = message.state; // the socket keeps the relay's order, so the last one is the current one
      this.events.festival?.({ state: message.state, by: message.from, op: message.op, refused: message.refused });
      return;
    }
    if (message.kind === 'roster') {
      if (message.now !== undefined) {
        this.syncClock(message.now);
        const known = this.festival, state = message.festival ?? emptyFestival();
        // After a reconnect too, whatever this tab still held.
        if (!known || state.rev !== known.rev) { this.festival = state; this.events.festival?.({ state }); }
      }
      this.needsSync = false;
      const roster = new Set(message.members.map(member => member.id));
      for (const id of this.members.keys()) if (!roster.has(id)) this.members.delete(id);
      for (const member of message.members) {
        if (member.id === this.id) { this.selfProfile = member.profile; continue; }
        const old = this.members.get(member.id);
        // A snapshot must obey the same epoch boundary as a streamed pose. In
        // particular, only a *newer* pose can release an already-hidden rider.
        const stale = old && (member.epoch < old.epoch || (member.epoch === old.epoch && (
          (old.transit && !member.transit) || (old.sample && (!member.sample || member.sample.t < old.sample.t))
        )));
        this.members.set(member.id, {
          ...member, ...(stale && {epoch:old.epoch, sample:old.sample, transit:old.transit}),
          eventSeq: Math.max(old?.eventSeq ?? 0, member.eventSeq),
          lastSeen: now - (member.idleMs ?? 0), away: !!member.away,
        });
      }
      this.events.changed?.();
      return;
    }
    if (!('from' in message) || !message.from || message.from === this.id) return;
    const id = message.from;
    if (message.kind === 'leave') {
      this.members.delete(id);
      this.events.changed?.();
      return;
    }
    const member = this.members.get(id);
    if (!member) { this.requestSnapshot(); return; }
    const wasAway = member.away;
    if ('epoch' in message && message.epoch < member.epoch) return;
    member.lastSeen = now;
    member.away = message.kind === 'heartbeat' && message.away === true;
    if (message.kind === 'heartbeat') {
      if (wasAway !== member.away) this.events.changed?.();
      return;
    }
    switch (message.kind) {
      case 'profile': member.profile = message.profile; break;
      case 'pose': {
        const lastT = message.epoch === member.epoch ? member.sample?.t ?? -1 : -1;
        if (message.epoch === member.epoch && member.transit) return;
        const samples = message.samples.filter(s => s.t > lastT);
        if (!samples.length) return;
        member.epoch = message.epoch;
        member.sample = samples[samples.length - 1];
        delete member.transit;
        message = { ...message, samples };
        break;
      }
      case 'transit':
        if (member.sample && message.epoch === member.epoch) return;
        member.transit = message;
        member.epoch = message.epoch;
        delete member.sample;
        break;
      case 'gesture':
        if (message.epoch !== member.epoch || message.eventSeq <= member.eventSeq) return;
        member.eventSeq = message.eventSeq;
        break;
      default: return;
    }
    this.events.update?.(id, message);
    this.events.changed?.();
  }
}
