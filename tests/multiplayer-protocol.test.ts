import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cleanNickname } from '../src/story/collection';
import {
  createInvite, createResumeToken, decode, encode, inviteFragment, INVITE_TTL_MS, MAX_BYTES, MAX_SAMPLES,
  parseInviteFragment, roomCode, roomDigest, validInvite, validInviteFormat, VERSION, normalizeSample,
  type Message, type Profile, type Sample,
} from '../src/multiplayer/protocol';
import { relayRoomUrl } from '../src/multiplayer/ws-transport';

const look: Profile = { body: 'm', palette: 1, nickname: '海龜' };
const sample: Sample = { t: 100, p: [0, 0, 0], yaw: -1, anim: 'walk', mode: 'walk', space: 'campus' };
const invite = { key: '12'.repeat(16), issuedAt: 123456 };
const resumeToken = '34'.repeat(16);
const resumeProof = 'ab'.repeat(32);

describe('multiplayer wire protocol', () => {
  it('round trips every variant including a transit roster and an ordered sample batch', () => {
    const transit = { kind: 'transit', epoch: 3, carrier: 'bus', destination: 'station' } as const;
    const messages: Message[] = [
      { kind: 'hello', v: VERSION, ...invite, resumeToken, profile: look },
      { kind: 'hello', v: VERSION, ...invite, resumeToken, resumeProof, profile: look },
      { kind: 'welcome', id: 'a', sendIntervalMs: 200, idleIntervalMs: 5000 },
      { kind: 'welcome', id: 'a', sendIntervalMs: 200, idleIntervalMs: 5000, resumeProof },
      { kind: 'roster', members: [
        { id: 'a', epoch: 0, eventSeq: 0, sample, profile: look },
        { id: 'b', epoch: 3, eventSeq: 4, transit, profile: look },
      ] },
      { kind: 'profile', profile: look, from: 'b' },
      { kind: 'pose', epoch: 0, samples: [sample, { ...sample, t: 300, building: 'SC', floor: 'SC-2F' }] },
      { kind: 'gesture', epoch: 2, eventSeq: 3, gestureId: 'thumbsUp', from: 'a' },
      transit, { kind: 'leave', from: 'a' }, { kind: 'sync' }, { kind: 'heartbeat' },
      { kind: 'error', code: 'version' },
    ];
    for (const message of messages) expect(decode(encode(message))).toEqual(message);
  });

  it('requires a private 128-bit token and accepts only an optional HMAC receipt', () => {
    const hello = { kind: 'hello', v: VERSION, ...invite, profile: look };
    const welcome = { kind: 'welcome', id: 'a', sendIntervalMs: 200, idleIntervalMs: 5000 };
    expect(decode(JSON.stringify(hello))).toBeNull();
    expect(decode(JSON.stringify({ ...hello, v: 1 }))).toBeNull();
    expect(decode(JSON.stringify({ ...hello, resumeToken: 'F'.repeat(32) }))).toBeNull();
    for (const bad of ['', 'ab', 'G'.repeat(64), 'a'.repeat(65), null, 3]) {
      expect(decode(JSON.stringify({ ...hello, resumeToken, resumeProof: bad }))).toEqual({ ...hello, resumeToken });
      expect(decode(JSON.stringify({ ...welcome, resumeProof: bad }))).toBeNull();
    }
    expect(decode(JSON.stringify({ ...welcome, resumeToken, ...invite, resumeProof }))).toEqual({ ...welcome, resumeProof });
    const peer = { id: 'p', profile: look, epoch: 0, eventSeq: 0 };
    const privateFields = { ...invite, resumeToken, resumeProof };
    expect(decode(JSON.stringify({ kind: 'roster', ...privateFields, members: [{ ...peer, ...privateFields }] })))
      .toEqual({ kind: 'roster', members: [peer] });
    const update = { kind: 'profile', from: 'p', profile: look };
    expect(decode(JSON.stringify({ ...update, ...privateFields }))).toEqual(update);
  });

  it('normalizes unrecognized poses and looks; forwards only public fields', () => {
    const nickname = ' <{}>學海🐢北門圖書館後門 ';
    const input = { kind: 'profile', profile: { nickname, palette: 9, body: 'invalid', progress: 3 }, ...invite };
    expect(decode(JSON.stringify(input))).toEqual({
      kind: 'profile', profile: { nickname: cleanNickname(nickname), palette: 5, body: 'm' },
    });
    expect(decode(JSON.stringify({ kind: 'pose', epoch: 1, samples: [{
      ...sample, anim: '../../../secret', mode: 'invisible', space: '<invalid>',
    }] }))).toEqual({ kind: 'pose', epoch: 1, samples: [{ ...sample, anim: 'idle' }] });
    expect(decode(JSON.stringify({ kind: 'gesture', epoch: 0, eventSeq: 1, gestureId: 'future' })))
      .toEqual({ kind: 'heartbeat' });
  });

  it('enforces physical bounds including the fitness studio, Hamasen and Shaochuan', () => {
    const withPosition = (p: unknown) => decode(JSON.stringify({ kind: 'pose', epoch: 0, samples: [{ ...sample, p }] }));
    // [420, -0.4, 753]: 濱海一路 in front of the ferry hall, south of PLAY_BOUNDS (protocol v4).
    for (const p of [[-23.8, -30, 189.94], [-700, 0, -1060], [-880, -0.6, 100], [1000, 190, 744], [420, -0.4, 753], [60, 25, 850], [0, 0, 1004]]) expect(withPosition(p)).not.toBeNull();
    for (const p of [[1001, 0, 0], [-881, -0.6, 0], [0, 0, 1005], [0, Infinity, 0], [0, 260, 0], [0, null, 0], [1, 2], '0,0,0']) {
      expect(withPosition(p)).toBeNull();
    }
    expect(decode('{"kind":"pose","epoch":0,"samples":[{"t":0,"p":[1e999,0,0],"yaw":0}]}')).toBeNull();
    expect(normalizeSample({ ...sample, p: [-860, -0.6, 0], mode: 'sail', anim: 'sit' })).toMatchObject({ mode: 'sail', anim: 'sit' });
  });

  it('checks byte length before parsing and caps roster and sample counts', () => {
    const oversized = JSON.stringify({ kind: 'heartbeat', pad: '學'.repeat(MAX_BYTES / 2) });
    expect(oversized.length).toBeLessThan(MAX_BYTES);
    expect(decode(oversized)).toBeNull();
    const peer = { id: 'p', profile: look, epoch: 0, eventSeq: 0 };
    for (const message of [
      { kind: 'roster', members: [peer, peer] },
      { kind: 'roster', members: [{ ...peer, sample, transit: { kind: 'transit', epoch: 0, carrier: 'bus' } }] },
      { kind: 'roster', members: Array.from({ length: 5 }, (_, i) => ({ ...peer, id: String(i) })) },
      { kind: 'pose', epoch: 0, samples: [sample, sample] },
      { kind: 'pose', epoch: 0, samples: Array.from({ length: MAX_SAMPLES + 1 }, (_, t) => ({ ...sample, t })) },
      { kind: 'welcome', id: 'p', sendIntervalMs: 0, idleIntervalMs: 5000 },
      { kind: 'hello', v: VERSION, issuedAt: 0, key: '006001', profile: look },
    ]) expect(decode(JSON.stringify(message))).toBeNull();
    expect(() => encode({ kind: 'pose', epoch: 0, samples: [{ ...sample, yaw: NaN }] })).toThrow();
  });

  it('handles arbitrary JSON, malformed text and corrupt sample fields without throwing', () => {
    fc.assert(fc.property(fc.jsonValue(), fc.string(), (value, text) => {
      expect(decode(text) === null || typeof decode(text)?.kind === 'string').toBe(true);
      for (const raw of [
        JSON.stringify(value), JSON.stringify({ kind: 'pose', epoch: 0, samples: [value] }),
        JSON.stringify({ kind: 'roster', members: [value] }),
      ]) {
        const parsed = decode(raw);
        if (parsed) expect(decode(encode(parsed))).toEqual(parsed);
      }
    }), { numRuns: 160 });
  });
});

describe('private room invitations', () => {
  it('parses the fragment without checking the phone clock and uses the relay clock for admission', async () => {
    const now = 1_000_000;
    const fresh = createInvite(now);
    expect(fresh.key).toMatch(/^[a-f0-9]{32}$/);
    expect(createInvite(now).key).not.toBe(fresh.key);
    expect(createResumeToken()).toMatch(/^[a-f0-9]{32}$/);
    expect(createResumeToken()).not.toBe(fresh.key);
    const fragment = inviteFragment(fresh);
    expect(parseInviteFragment(fragment)).toEqual(fresh);
    expect(validInviteFormat(fresh)).toBe(true);
    expect(validInviteFormat({ key: fresh.key, issuedAt: -1 })).toBe(false);
    const grace = 5 * 60_000;
    expect(validInvite(fresh, now - grace - 1)).toBe(false);
    expect(validInvite(fresh, now - grace)).toBe(true);
    expect(validInvite(fresh, now + INVITE_TTL_MS + grace - 1)).toBe(true);
    expect(validInvite(fresh, now + INVITE_TTL_MS + grace)).toBe(false);
    const code = await roomCode(fresh);
    expect(code).toMatch(/^\d{6}$/);
    expect(parseInviteFragment('#mp=' + code)).toBeNull();
    expect(parseInviteFragment('#mp=' + fresh.key + '.9999999999999999')).toBeNull();
    expect(await roomDigest(fresh)).toMatch(/^[a-f0-9]{64}$/);
    expect(await roomDigest({ ...fresh, issuedAt: now + 1 })).not.toBe(await roomDigest(fresh));
  });
});

describe('relay endpoints', () => {
  const digest = 'a2'.repeat(32);
  it('allows TLS or a loopback-only plaintext relay', () => {
    for (const endpoint of ['wss://campus.example/path', 'ws://localhost:8080/path',
      'ws://127.0.0.1:8787/path', 'ws://127.123.45.99/path', 'ws://[::1]/path']) {
      expect(relayRoomUrl(endpoint, digest).pathname).toBe('/path/room/' + digest);
    }
  });
  it('rejects non-loopback plaintext, credentials and URL parameters', () => {
    for (const endpoint of ['ws://campus.example', 'ws://192.168.0.1', 'ws://localhost.example',
      'ws://127.0.0.1.example', 'ws://[::2]', 'wss://me:pass@campus.example',
      'ws://name@localhost', 'wss://campus.example/?key=x', 'wss://campus.example/#',
      'wss://campus.example/?', 'https://campus.example']) {
      expect(() => relayRoomUrl(endpoint, digest)).toThrow();
    }
    expect(() => relayRoomUrl('wss://campus.example', '../bad')).toThrow();
  });
});
