import { decode, encode, roomDigest, type Invite, type Message } from './protocol.ts';

export interface RoomEvents {
  opened(): void;
  message(message: Message): void;
  closed(): void;
}

/** Each connection attempt gets its own transport. The invite travels in hello. */
export interface RoomTransport {
  open(invite: Invite, events: RoomEvents): void;
  /** False discards an unencodable local message. Socket failures throw. */
  send(message: Message): boolean;
  close(): void;
}

function outboundFrame(message: Message): string | undefined {
  try { return encode(message); } catch { return undefined; }
}

export function relayRoomUrl(endpoint: string, digest: string): URL {
  const url = new URL(endpoint);
  // URL parses and canonicalizes numeric IP literals before exposing hostname.
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if ((url.protocol !== 'wss:' && !(url.protocol === 'ws:' && loopback)) ||
      url.username || url.password || url.href.includes('?') || url.href.includes('#') ||
      !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid relay endpoint');
  url.pathname = url.pathname.replace(/\/$/, '') + '/room/' + digest;
  return url;
}

export class WebSocketTransport implements RoomTransport {
  private socket?: WebSocket;
  private stopped = false;
  private endpoint: string;

  constructor(endpoint: string) { this.endpoint = endpoint; }

  open(invite: Invite, events: RoomEvents) {
    void roomDigest(invite).then(digest => {
      if (this.stopped) return;
      const socket = new WebSocket(relayRoomUrl(this.endpoint, digest));
      this.socket = socket;
      socket.onopen = () => events.opened();
      socket.onmessage = event => {
        const message = decode(event.data);
        if (message) events.message(message);
        else socket.close(4002, 'Invalid message');
      };
      socket.onclose = () => { if (!this.stopped) events.closed(); };
      // Both failed handshakes and network errors deliver close after error.
    }).catch(() => { if (!this.stopped) events.closed(); });
  }

  send(message: Message) {
    const frame = outboundFrame(message);
    if (frame === undefined) return false;
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error('Relay disconnected');
    // A slow socket must not keep seconds of stale coordinates queued.
    if (this.socket.bufferedAmount > 32_768) throw new Error('Relay congested');
    this.socket.send(frame);
    return true;
  }

  close() {
    this.stopped = true;
    this.socket?.close();
  }
}

/** Manually driven wire peer for deterministic tests, including delayed welcomes. */
export class FakeTransport implements RoomTransport {
  readonly sent: Message[] = [];
  private events?: RoomEvents;

  open(_invite: Invite, events: RoomEvents) { this.events = events; }
  connected() { this.events?.opened(); }
  deliver(message: Message) { this.events?.message(message); }
  disconnect() { const events = this.events; this.close(); events?.closed(); }
  send(message: Message) {
    if (outboundFrame(message) === undefined) return false;
    this.sent.push(message);
    return true;
  }
  close() { this.events = undefined; }
}
