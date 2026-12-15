import { EventBus } from '@/game/core/EventBus';
import type { PeerLink } from '@/game/net/PeerLink';
import {
  cleanName,
  decode,
  encode,
  MAX_PLAYERS,
  PROTOCOL,
  type GameMessage,
  type MechId,
  type Message,
  type RoomPlayer,
} from '@/game/net/messages';

export type RoomEnd = 'left' | 'host-left' | 'full' | 'version';

export interface RoomEvents {
  players: { players: readonly RoomPlayer[]; joined: RoomPlayer[]; left: RoomPlayer[] };
  message: { from: number; message: GameMessage };
  closed: { reason: RoomEnd };
}

const ROOM_ONLY = new Set<Message['t']>(['hello', 'welcome', 'players', 'refused', 'bye']);
/** Only the host decides about the battle itself. */
const HOST_ONLY = new Set<Message['t']>([
  ...([
    'start',
    'reset',
    'tide',
    'pulse',
    'hit',
    'hurt',
    'siege',
    'shell',
    'hunt',
    'arena',
  ] as const),
]);

/**
 * The people playing together. Everyone is connected to the host, who passes
 * messages on, so a room of four needs three connections instead of six.
 */
export class Room {
  readonly events = new EventBus<RoomEvents>();
  players: readonly RoomPlayer[] = [];
  /** Own seat. A guest has none (-1) until the host answers the hello. */
  selfId: number;
  private readonly links = new Map<number, PeerLink>();
  private ended = false;

  private constructor(
    readonly isHost: boolean,
    private readonly self: { name: string; mech: MechId },
    private arena = false,
  ) {
    this.selfId = isHost ? 0 : -1;
    if (isHost) this.players = [{ id: 0, ...self }];
  }

  static host(name: string, mech: MechId, arena = false): Room {
    return new Room(true, { name: cleanName(name), mech }, arena);
  }

  /** Resolves once the host has let us in. */
  static join(link: PeerLink, name: string, mech: MechId): Promise<Room> {
    const room = new Room(false, { name: cleanName(name), mech });
    return new Promise((resolve, reject) => {
      const stopClosed = room.events.on('closed', ({ reason }) => reject(new Error(reason)));
      const stopPlayers = room.events.on('players', () => {
        stopClosed();
        stopPlayers();
        resolve(room);
      });
      room.links.set(0, link);
      link.onMessage = (text) => room.fromHost(text);
      link.onClose = () => room.end('host-left');
      link.send(encode({ t: 'hello', protocol: PROTOCOL, ...room.self }));
    });
  }

  get isArena(): boolean {
    return this.arena;
  }

  get capacity(): number {
    return this.arena ? 2 : MAX_PLAYERS;
  }

  get isFull(): boolean {
    return this.players.length >= this.capacity;
  }

  get isOpen(): boolean {
    return !this.ended;
  }

  /** Host: a new player's line. They take a seat once they say hello. */
  admit(link: PeerLink): void {
    link.onMessage = (text) => {
      const message = this.parse(text)?.message;
      if (message?.t !== 'hello') return;
      const taken = new Set(this.players.map((p) => p.id));
      const id = [...Array(this.capacity).keys()].find((seat) => !taken.has(seat));
      const reason = message.protocol !== PROTOCOL ? 'version' : id === undefined ? 'full' : null;
      if (reason || id === undefined || this.ended) {
        link.send(encode({ t: 'refused', reason: reason ?? 'full' }));
        // Long enough for the notice to arrive.
        setTimeout(() => link.close(), 1000);
        return;
      }
      const player: RoomPlayer = { id, name: this.uniqueName(message.name), mech: message.mech };
      this.links.set(id, link);
      link.onMessage = (next) => this.fromGuest(id, next);
      link.onClose = () => this.drop(id);
      const players = [...this.players, player].sort((a, b) => a.id - b.id);
      link.send(encode({ t: 'welcome', you: id, players, arena: this.arena }));
      this.setPlayers(players);
      this.announce(id);
    };
  }

  /** Sends to everyone else. `fast` messages may get lost. */
  send(message: GameMessage, fast = false): void {
    const text = this.wrap(this.selfId, encode(message));
    for (const link of this.links.values()) link.send(text, fast);
  }

  /** Host: sends to one player. */
  sendTo(id: number, message: GameMessage): void {
    this.links.get(id)?.send(this.wrap(this.selfId, encode(message)));
  }

  leave(): void {
    for (const link of this.links.values()) link.send(encode({ t: 'bye' }));
    this.end('left');
  }

  private wrap(from: number, body: string): string {
    return `{"f":${from},"m":${body}}`;
  }

  /** Accepts both a bare room message and one passed on with its sender. */
  private parse(text: string): { from: number | null; message: Message } | null {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
    if (typeof raw !== 'object' || raw === null) return null;
    const { f, m } = raw as { f?: unknown; m?: unknown };
    const message = decode(m ?? raw);
    return message && { from: typeof f === 'number' ? f : null, message };
  }

  private fromGuest(id: number, text: string): void {
    const message = this.parse(text)?.message;
    if (!message || this.ended) return;
    if (message.t === 'bye') return this.drop(id);
    if (ROOM_ONLY.has(message.t) || HOST_ONLY.has(message.t)) return;
    // The seat comes from the line it arrived on, never from the message.
    if (message.t === 'state' || message.t === 'fire') {
      const passed = this.wrap(id, encode(message));
      for (const [other, link] of this.links)
        if (other !== id) link.send(passed, message.t === 'state');
    }
    this.events.emit('message', { from: id, message: message as GameMessage });
  }

  private fromHost(text: string): void {
    const parsed = this.parse(text);
    if (!parsed || this.ended) return;
    const { from, message } = parsed;
    switch (message.t) {
      case 'welcome':
        this.arena = message.arena;
        this.selfId = message.you;
        return this.setPlayers(message.players);
      case 'players':
        return this.setPlayers(message.players);
      case 'refused':
        return this.end(message.reason);
      case 'bye':
        return this.end('host-left');
      case 'hello':
        return;
      default:
        if (from === null || from === this.selfId || !this.players.some((p) => p.id === from))
          return;
        if (HOST_ONLY.has(message.t) && from !== 0) return;
        this.events.emit('message', { from, message });
    }
  }

  private drop(id: number): void {
    const link = this.links.get(id);
    if (!link || this.ended) return;
    this.links.delete(id);
    link.close();
    this.setPlayers(this.players.filter((p) => p.id !== id));
    this.announce();
  }

  /** Host: tells everyone (but a newcomer, who was just told) who is here. */
  private announce(except?: number): void {
    const text = encode({ t: 'players', players: [...this.players] });
    for (const [id, link] of this.links) if (id !== except) link.send(text);
  }

  private setPlayers(players: readonly RoomPlayer[]): void {
    const before = this.players;
    this.players = players;
    this.events.emit('players', {
      players,
      joined: players.filter((p) => !before.some((b) => b.id === p.id)),
      left: before.filter((b) => !players.some((p) => p.id === b.id)),
    });
  }

  private uniqueName(wanted: string): string {
    const taken = new Set(this.players.map((p) => p.name));
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted.slice(0, 13)} ${n}`;
    return name;
  }

  private end(reason: RoomEnd): void {
    if (this.ended) return;
    this.ended = true;
    for (const link of this.links.values()) {
      link.onClose = null;
      // Lets the goodbye out before the line goes.
      if (reason === 'left') setTimeout(() => link.close(), 250);
      else link.close();
    }
    this.links.clear();
    this.events.emit('closed', { reason });
    this.events.clear();
  }
}
