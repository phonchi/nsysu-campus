// Node 24. Joins a browser-hosted room and holds selected M3 stages long enough for slow (SwiftShader) screenshots.
// Example: node tools/mp_hold_bot.ts --url ws://127.0.0.1:8791 --invite-file /tmp/x --stages "swim sea-swim,SUP sup-loop" --hold 30
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { parseInviteFragment } from '../src/multiplayer/protocol.ts';
import { WebSocketTransport } from '../src/multiplayer/ws-transport.ts';
import { RoomSession } from '../src/multiplayer/session.ts';
import { M3_STAGES } from './mp_m3_scenario.ts';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'ws://127.0.0.1:8791' }, 'invite-file': { type: 'string' },
  stages: { type: 'string', default: 'swim sea-swim,SUP sup-loop,kayak kayak-loop' }, hold: { type: 'string', default: '30' },
} });
const text = (await readFile(values['invite-file']!, 'utf8')).trim();
const invite = parseInviteFragment(text.slice(text.indexOf('#')));
if (!invite) throw new Error('invite file must contain the copied invitation URL');
const hold = Math.min(90, Math.max(5, Number(values.hold))) * 1000;
const names = values.stages.split(',').map(s => s.trim());
const stages = names.map(n => {
  const s = M3_STAGES.find(x => x.name === n);
  if (!s || !('pose' in s)) throw new Error(`unknown pose stage: ${n}`);
  return s;
});
const session = new RoomSession(() => new WebSocketTransport(values.url));
session.join(invite, { body: 'f', palette: 1, nickname: '海龜' });
const started = performance.now();
while (session.phase !== 'joined') {
  if (session.phase === 'offline' && performance.now() - started > 500) throw new Error(`join failed: ${session.error}`);
  if (performance.now() - started > 10000) throw new Error('join timeout');
  await sleep(50);
}
const log: { t: number; stage: string }[] = [];
for (const stage of stages) {
  log.push({ t: Math.round(performance.now() - started), stage: stage.name });
  const end = performance.now() + hold;
  let first = true;
  while (performance.now() < end) {
    session.setPose({ ...stage.pose, yaw: Math.PI / 2, t: Math.round(performance.now()) }, first && !!stage.cut);
    first = false;
    await sleep(200);
  }
}
session.leave();
console.log(JSON.stringify({ stages: log, heldMs: hold }));
process.exit(0);
