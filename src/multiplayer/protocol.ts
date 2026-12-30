import { cleanNickname } from '../story/nickname.ts';
import { WORLD_BOUNDS } from '../world/bounds.ts';
import { parseFestival, parseOp, REFUSALS, type FestivalOp, type FestivalState, type Refusal } from '../festival/state.ts';

// v3 (v14): the sample envelope reaches the open sea (x ≥ -880) and adds the sail mode.
// v4: the envelope reaches 濱海一路 in front of the ferry (z ≤ 764); a v3 tab would close on such a sample.
// v5: 哨船頭 extends the envelope to z = 1004. A v4 tab would disconnect on samples south of z = 764.
// v6: 節慶 state of the room, and the relay's clock in heartbeats and rosters. A v5 tab would close on a festival message.
// The relay rejects other versions, so an older tab gets the friendly version notice.
export const VERSION = 6;
export const MAX_BYTES = 8192;
export const MAX_SAMPLES = 8;
export const AWAY_MS = 12_000;
export const REMOVE_MS = 30_000;
export const INVITE_TTL_MS = 2 * 60 * 60 * 1000;
const INVITE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const utf8 = new TextEncoder();

export type Invite = { key: string; issuedAt: number };
export type Profile = { nickname: string; body: 'm' | 'f'; palette: number };
export interface Sample {
  t: number;
  p: [number, number, number];
  yaw: number;
  anim: string;
  mode: string;
  space: string;
  building?: string;
  floor?: string;
}

export type GestureId = 'wave' | 'bow' | 'thumbsUp' | 'clap';
export type Update =
  | { kind: 'profile'; profile: Profile }
  | { kind: 'pose'; epoch: number; samples: Sample[] }
  | { kind: 'gesture'; epoch: number; eventSeq: number; gestureId: GestureId }
  | { kind: 'transit'; epoch: number; carrier: 'bus' | 'lift'; destination?: string };

export interface Member {
  id: string;
  profile: Profile;
  epoch: number;
  sample?: Sample;
  transit?: Extract<Update, {kind: 'transit'}>;
  eventSeq: number;
  /** Room snapshot only. Age is measured on the relay; device clocks need not agree. */
  away?: boolean;
  idleMs?: number;
}

export type Message =
  | (Update & { from?: string })
  | ({ kind: 'hello'; v: number; profile: Profile; resumeToken: string; resumeProof?: string } & Invite)
  | { kind: 'welcome'; id: string; sendIntervalMs: number; idleIntervalMs: number; resumeProof?: string }
  | { kind: 'roster'; members: Member[]; festival?: FestivalState; now?: number }
  /** Up: one request. Down: the room's state after it, the relay's clock, who asked, and why a request was refused. */
  | { kind: 'festival'; baseRev: number; op: FestivalOp }
  | { kind: 'festival'; state: FestivalState; now: number; from?: string; op?: FestivalOp; refused?: Refusal }
  | { kind: 'sync' }
  | { kind: 'leave'; from?: string }
  /** `t` is the sender's own clock, returned to the sender only together with the relay's `now`. */
  | { kind: 'heartbeat'; from?: string; away?: boolean; t?: number; now?: number }
  | { kind: 'error'; code: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function counter(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function identifier(v: unknown): v is string {
  return typeof v === 'string' && /^[\w.:-]{1,64}$/.test(v);
}
function isKey(v: unknown): v is string {
  return typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
}
function validOptionalProof(v: unknown): v is string | undefined {
  return v === undefined || (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v));
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomSecret(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

export function createInvite(now = Date.now()): Invite {
  return { key: randomSecret(), issuedAt: now };
}

export function createResumeToken(): string { return randomSecret(); }

export function validInviteFormat(invite: unknown): invite is Invite {
  return isRecord(invite) && isKey(invite.key) && counter(invite.issuedAt);
}

/** New entrants are admitted using the relay's clock. */
export function inviteError(invite: Invite, now = Date.now()): 'clock' | 'invite' | undefined {
  if (!validInviteFormat(invite)) return 'invite';
  const age = now - invite.issuedAt;
  if (age < -INVITE_CLOCK_SKEW_MS) return 'clock';
  if (age >= INVITE_TTL_MS + INVITE_CLOCK_SKEW_MS) return 'invite';
}

export function validInvite(invite: Invite, now = Date.now()): boolean {
  return inviteError(invite, now) === undefined;
}

export function inviteFragment(invite: Invite): string {
  return '#mp=' + invite.key + '.' + invite.issuedAt;
}

export function parseInviteFragment(fragment: string): Invite | null {
  const match = /^#mp=([a-f0-9]{32})\.([0-9]{1,16})$/.exec(fragment);
  if (!match) return null;
  const invite = { key: match[1], issuedAt: Number(match[2]) };
  return validInviteFormat(invite) ? invite : null;
}

/** Routing identifier, not a credential. The relay verifies the key in hello. */
export async function roomDigest(invite: Invite): Promise<string> {
  const payload = utf8.encode('habbit-mp-v1/' + invite.issuedAt + '/' + invite.key);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', payload)));
}

export async function roomCode(invite: Invite): Promise<string> {
  const digest = await roomDigest(invite);
  return (parseInt(digest.slice(0, 8), 16) % 1_000_000).toString().padStart(6, '0');
}

const animations = new Set(['idle', 'walk', 'run', 'jump', 'fall', 'land', 'wave', 'bow', 'thumbsUp',
  'clap', 'talk', 'ride', 'sit', 'swim', 'tread', 'paddleStand', 'paddleSit',
  // v20 lasting poses. A relay or tab from before reads them as 'idle'; the version stays.
  'sitGround', 'lie']);
const modes = new Set(['walk', 'bike', 'swim', 'sup', 'kayak', 'sail', 'watercraft', 'exercise', 'rescue']);
function profile(v: unknown): Profile | null {
  if (!isRecord(v)) return null;
  return {
    nickname: cleanNickname(v.nickname).trimEnd(),
    body: v.body === 'f' ? 'f' : 'm',
    palette: finite(v.palette) ? Math.max(0, Math.min(5, Math.trunc(v.palette))) : 0,
  };
}

export function normalizeSample(v: unknown): Sample | null {
  if (!isRecord(v) || !Array.isArray(v.p) || v.p.length !== 3 ||
      !finite(v.t) || v.t < 0 || v.t > Number.MAX_SAFE_INTEGER || !finite(v.yaw)) return null;
  const [x, y, z] = v.p;
  // x/z: WORLD_BOUNDS = land PLAY_BOUNDS plus the v14 sea (world/bounds.ts). The vertical
  // envelope includes the fitness scene at -30 m and terrain up to 189.054 m.
  const [x0, z0, x1, z1] = WORLD_BOUNDS;
  if (!finite(x) || x < x0 || x > x1 || !finite(z) || z < z0 || z > z1 ||
      !finite(y) || y < -64 || y > 256) return null;
  const yaw = Math.abs(v.yaw) <= Math.PI ? v.yaw : Math.atan2(Math.sin(v.yaw), Math.cos(v.yaw));
  return {
    t: v.t, p: [x, y, z], yaw,
    anim: typeof v.anim === 'string' && animations.has(v.anim) ? v.anim : 'idle',
    mode: typeof v.mode === 'string' && modes.has(v.mode) ? v.mode : 'walk',
    space: identifier(v.space) ? v.space : 'campus',
    ...(identifier(v.building) && { building: v.building }),
    ...(identifier(v.floor) && { floor: v.floor }),
  };
}

function transit(v: unknown): Member['transit'] {
  if (!isRecord(v) || v.kind !== 'transit' || !counter(v.epoch) ||
      (v.carrier !== 'bus' && v.carrier !== 'lift')) return;
  return {
    kind: 'transit', epoch: v.epoch, carrier: v.carrier,
    ...(identifier(v.destination) && { destination: v.destination }),
  };
}

function member(v: unknown): Member | null {
  if (!isRecord(v) || !identifier(v.id) || !counter(v.epoch) || !counter(v.eventSeq)) return null;
  if (v.sample !== undefined && v.transit !== undefined) return null;
  const look = profile(v.profile);
  const last = v.sample === undefined ? undefined : normalizeSample(v.sample);
  const ride = transit(v.transit);
  if (!look || last === null || (v.transit !== undefined && (!ride || ride.epoch !== v.epoch))) return null;
  return { id: v.id, profile: look, epoch: v.epoch, eventSeq: v.eventSeq,
    ...(v.away === true && {away:true}), ...(counter(v.idleMs) && {idleMs:Math.min(REMOVE_MS,v.idleMs)}),
    ...(last && { sample: last }), ...(ride && { transit: ride }) };
}

// Project each variant onto its public fields. In particular, roster and
// forwarded updates can never carry an invite or a player's saved progress.
function validate(v: unknown): Message | null {
  if (!isRecord(v)) return null;
  if (v.from !== undefined && !identifier(v.from)) return null;
  const origin = typeof v.from === 'string' ? { from: v.from } : {};
  switch (v.kind) {
    case 'hello': {
      const look = profile(v.profile);
      const { v: version, resumeToken, resumeProof } = v;
      if (!look || !counter(version) || !validInviteFormat(v) || !isKey(resumeToken)) return null;
      return { kind: 'hello', v: version, key: v.key, issuedAt: v.issuedAt, profile: look,
        resumeToken, ...(validOptionalProof(resumeProof) && resumeProof && { resumeProof }) };
    }
    case 'welcome':
      if (!identifier(v.id) || !counter(v.sendIntervalMs) || v.sendIntervalMs < 200 ||
          v.sendIntervalMs > 5000 || !counter(v.idleIntervalMs) ||
          v.idleIntervalMs < v.sendIntervalMs || v.idleIntervalMs > 10_000 ||
          !validOptionalProof(v.resumeProof)) return null;
      return { kind: 'welcome', id: v.id, sendIntervalMs: v.sendIntervalMs, idleIntervalMs: v.idleIntervalMs,
        ...(v.resumeProof && { resumeProof: v.resumeProof }) };
    case 'roster': {
      if (!Array.isArray(v.members) || v.members.length > 4) return null;
      const members: Member[] = [];
      for (const item of v.members) {
        const peer = member(item);
        if (!peer || members.some(other => other.id === peer.id)) return null;
        members.push(peer);
      }
      const festival = v.festival === undefined ? undefined : parseFestival(v.festival);
      if (festival === null) return null;
      return { kind: 'roster', members, ...(festival && { festival }), ...(counter(v.now) && { now: v.now }) };
    }
    case 'profile': {
      const look = profile(v.profile);
      return look && { kind: 'profile', profile: look, ...origin };
    }
    case 'pose': {
      if (!counter(v.epoch) || !Array.isArray(v.samples) ||
          v.samples.length === 0 || v.samples.length > MAX_SAMPLES) return null;
      const samples: Sample[] = [];
      for (const item of v.samples) {
        const next = normalizeSample(item);
        if (!next || (samples.length && samples[samples.length - 1].t >= next.t)) return null;
        samples.push(next);
      }
      return { kind: 'pose', epoch: v.epoch, samples, ...origin };
    }
    case 'transit': {
      // A future carrier still proves liveness, but cannot move an older client.
      if (counter(v.epoch) && typeof v.carrier === 'string' && v.carrier !== 'bus' && v.carrier !== 'lift') {
        return { kind: 'heartbeat', ...origin };
      }
      const ride = transit(v);
      return ride ? { ...ride, ...origin } : null;
    }
    case 'gesture':
      if (!counter(v.epoch) || !counter(v.eventSeq) || typeof v.gestureId !== 'string') return null;
      if (v.gestureId !== 'wave' && v.gestureId !== 'bow' && v.gestureId !== 'thumbsUp' && v.gestureId !== 'clap') {
        return { kind: 'heartbeat', ...origin };
      }
      return { kind: 'gesture', epoch: v.epoch, eventSeq: v.eventSeq, gestureId: v.gestureId, ...origin };
    case 'leave':
      return { kind: v.kind, ...origin };
    case 'heartbeat':
      return { kind: v.kind, ...origin, ...(v.away === true && {away:true}),
        ...(finite(v.t) && v.t >= 0 && { t: v.t }), ...(counter(v.now) && { now: v.now }) };
    case 'festival': {
      const op = v.op === undefined ? undefined : parseOp(v.op);
      if (op === null) return null;
      if (v.state === undefined) return op && counter(v.baseRev) ? { kind: 'festival', baseRev: v.baseRev, op } : null;
      const state = parseFestival(v.state);
      if (!state || !counter(v.now)) return null;
      return { kind: 'festival', state, now: v.now, ...origin, ...(op && { op }),
        ...(REFUSALS.includes(v.refused as Refusal) && { refused: v.refused as Refusal }) };
    }
    case 'sync':
      return { kind: 'sync' };
    case 'error':
      return identifier(v.code) ? { kind: 'error', code: v.code } : null;
    default:
      return null;
  }
}

export function decode(raw: unknown): Message | null {
  if (typeof raw !== 'string' || raw.length > MAX_BYTES || utf8.encode(raw).length > MAX_BYTES) return null;
  try { return validate(JSON.parse(raw)); } catch { return null; }
}

export function encode(message: Message): string {
  const normalized = validate(message);
  if (!normalized) throw new TypeError('Invalid multiplayer message');
  const wire = JSON.stringify(normalized);
  if (utf8.encode(wire).length > MAX_BYTES) throw new RangeError('Multiplayer message too large');
  return wire;
}
