/**
 * Room service: lets two browsers find each other by a short code and swap the
 * one message each needs to connect directly (WebRTC). Game traffic never
 * passes through here.
 *
 * Runs as a Vercel function at /api/rooms and, unchanged, inside the Vite dev
 * server. It deliberately has no imports, so both can load it as it is.
 */

declare const process: { env: Record<string, string | undefined> };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** A player knocking on the door, waiting for the host's answer. */
export interface JoinRequest {
  id: string;
  name: string;
  offer: string;
}

export type RoomRequest =
  | { action: 'open' }
  | { action: 'host'; code: string; key: string; keep?: boolean }
  | { action: 'reply'; code: string; key: string; id: string; answer: string }
  | { action: 'close'; code: string; key: string }
  | { action: 'find'; code: string }
  | { action: 'ask'; code: string; name: string; offer: string }
  | { action: 'answer'; code: string; id: string };

export interface RoomReplies {
  open: { code: string; key: string; ice: IceServer[] };
  host: { requests: JoinRequest[] };
  reply: { ok: true };
  close: { ok: true };
  find: { ice: IceServer[] };
  ask: { id: string };
  answer: { answer: string | null };
}

export type RoomErrorCode = 'bad-request' | 'no-room' | 'not-host' | 'no-storage' | 'failed';

/** No 0/O, 1/I/L: the code gets read out loud and typed by hand. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
/** An abandoned room disappears by itself; its host keeps renewing it. */
const ROOM_SECONDS = 600;
const HANDSHAKE_SECONDS = 120;
const MAX_BODY = 40_000;

/** The few Redis commands this needs, over REST or in memory. */
type Command = (string | number)[];
type Store = (command: Command) => Promise<unknown>;

class RoomError extends Error {
  readonly code: RoomErrorCode;
  readonly status: number;
  constructor(code: RoomErrorCode, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const redisStore =
  (url: string, token: string): Store =>
  async (command) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    const body = (await response.json()) as { result?: unknown; error?: string };
    if (!response.ok || body.error) throw new Error(body.error ?? `Redis ${response.status}`);
    return body.result ?? null;
  };

/** Same commands in this process, for local play and tests. */
export function memoryStore(now: () => number = Date.now): Store {
  const entries = new Map<string, { value: string | string[]; until: number }>();
  const live = (key: string) => {
    const entry = entries.get(key);
    if (entry && entry.until > now()) return entry;
    entries.delete(key);
    return undefined;
  };
  return (command) => {
    const [name, rawKey, ...rest] = command;
    const key = String(rawKey);
    const entry = live(key);
    switch (name) {
      case 'GET':
        return Promise.resolve(entry?.value ?? null);
      case 'SET': {
        if (rest.includes('NX') && entry) return Promise.resolve(null);
        const seconds = Number(rest[rest.indexOf('EX') + 1]);
        entries.set(key, { value: String(rest[0]), until: now() + seconds * 1000 });
        return Promise.resolve('OK');
      }
      case 'EXPIRE':
        if (entry) entry.until = now() + Number(rest[0]) * 1000;
        return Promise.resolve(entry ? 1 : 0);
      case 'RPUSH': {
        const list = Array.isArray(entry?.value) ? entry.value : [];
        list.push(String(rest[0]));
        entries.set(key, { value: list, until: entry?.until ?? Infinity });
        return Promise.resolve(list.length);
      }
      case 'LPOP': {
        if (!Array.isArray(entry?.value)) return Promise.resolve(null);
        const taken = entry.value.splice(0, Number(rest[0]));
        return Promise.resolve(taken.length ? taken : null);
      }
      case 'DEL':
        return Promise.resolve(entries.delete(key) ? 1 : 0);
      default:
        return Promise.reject(new Error(`Unsupported command ${String(name)}`));
    }
  };
}

let localStore: Store | null = null;

function storeFromEnvironment(): Store {
  const { env } = process;
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisStore(url, token);
  // Two visitors may reach different copies of a deployed function, so memory
  // would lose rooms there. Say what is missing instead.
  if (env.VERCEL) throw new RoomError('no-storage', 503);
  localStore ??= memoryStore();
  return localStore;
}

function iceServers(): IceServer[] {
  const { TURN_URL, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  const servers: IceServer[] = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ];
  // Optional relay for networks that block direct connections.
  if (TURN_URL && TURN_USERNAME && TURN_CREDENTIAL)
    servers.push({
      urls: TURN_URL.split(',').map((url) => url.trim()),
      username: TURN_USERNAME,
      credential: TURN_CREDENTIAL,
    });
  return servers;
}

function randomText(length: number, alphabet = CODE_ALPHABET): string {
  // Discards the uneven tail so every letter is equally likely.
  const limit = 256 - (256 % alphabet.length);
  let text = '';
  while (text.length < length)
    for (const byte of crypto.getRandomValues(new Uint8Array(length)))
      if (byte < limit && text.length < length) text += alphabet[byte % alphabet.length];
  return text;
}

const roomKey = (code: string) => `p86:room:${code}`;
const asksKey = (code: string) => `p86:room:${code}:asks`;
const answerKey = (code: string, id: string) => `p86:room:${code}:answer:${id}`;

function field(source: Record<string, unknown>, name: string, max: number): string {
  const value = source[name];
  if (typeof value !== 'string' || value.length === 0 || value.length > max)
    throw new RoomError('bad-request', 400);
  return value;
}

function codeOf(source: Record<string, unknown>): string {
  const code = field(source, 'code', CODE_LENGTH).toUpperCase();
  if (code.length !== CODE_LENGTH || [...code].some((c) => !CODE_ALPHABET.includes(c)))
    throw new RoomError('no-room', 404);
  return code;
}

export async function handleRoomRequest(body: unknown, store: Store): Promise<unknown> {
  if (typeof body !== 'object' || body === null) throw new RoomError('bad-request', 400);
  const source = body as Record<string, unknown>;

  if (source.action === 'open') {
    const key = randomText(24);
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = randomText(CODE_LENGTH);
      if (await store(['SET', roomKey(code), key, 'NX', 'EX', ROOM_SECONDS]))
        return { code, key, ice: iceServers() } satisfies RoomReplies['open'];
    }
    throw new RoomError('failed', 503);
  }

  const code = codeOf(source);
  const owner = await store(['GET', roomKey(code)]);
  const asHost = () => {
    if (owner !== field(source, 'key', 64)) throw new RoomError('not-host', 403);
  };
  if (!owner) throw new RoomError('no-room', 404);

  switch (source.action) {
    case 'host': {
      asHost();
      if (source.keep) await store(['EXPIRE', roomKey(code), ROOM_SECONDS]);
      const waiting = (await store(['LPOP', asksKey(code), 4])) as string[] | null;
      const requests = (waiting ?? []).map((text) => JSON.parse(text) as JoinRequest);
      return { requests } satisfies RoomReplies['host'];
    }
    case 'reply': {
      asHost();
      const answer = field(source, 'answer', MAX_BODY);
      const id = field(source, 'id', 32);
      await store(['SET', answerKey(code, id), answer, 'EX', HANDSHAKE_SECONDS]);
      return { ok: true } satisfies RoomReplies['reply'];
    }
    case 'close':
      asHost();
      await store(['DEL', roomKey(code)]);
      await store(['DEL', asksKey(code)]);
      return { ok: true } satisfies RoomReplies['close'];
    case 'find':
      return { ice: iceServers() } satisfies RoomReplies['find'];
    case 'ask': {
      const ask: JoinRequest = {
        id: randomText(16),
        name: field(source, 'name', 64),
        offer: field(source, 'offer', MAX_BODY),
      };
      await store(['RPUSH', asksKey(code), JSON.stringify(ask)]);
      await store(['EXPIRE', asksKey(code), HANDSHAKE_SECONDS]);
      return { id: ask.id } satisfies RoomReplies['ask'];
    }
    case 'answer': {
      const answer = await store(['GET', answerKey(code, field(source, 'id', 32))]);
      return { answer: typeof answer === 'string' ? answer : null } satisfies RoomReplies['answer'];
    }
    default:
      throw new RoomError('bad-request', 400);
  }
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export async function POST(request: Request): Promise<Response> {
  try {
    const text = await request.text();
    if (text.length > MAX_BODY + 1000) throw new RoomError('bad-request', 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new RoomError('bad-request', 400);
    }
    return json(await handleRoomRequest(body, storeFromEnvironment()));
  } catch (error) {
    if (error instanceof RoomError) return json({ error: error.code }, error.status);
    console.error('Room service failed', error);
    return json({ error: 'failed' satisfies RoomErrorCode }, 500);
  }
}
