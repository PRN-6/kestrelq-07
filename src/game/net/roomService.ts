import type {
  IceServer,
  JoinRequest,
  RoomErrorCode,
  RoomReplies,
  RoomRequest,
} from '../../../api/rooms';
import { answerLink, offerLink } from '@/game/net/PeerLink';
import { Room } from '@/game/net/Room';
import type { MechId } from '@/game/net/messages';

export type RoomProblem =
  RoomErrorCode | 'offline' | 'no-answer' | 'no-connection' | 'full' | 'version' | 'host-left';

/** What went wrong, for the player. */
export class RoomTrouble extends Error {
  constructor(readonly problem: RoomProblem) {
    super(problem);
  }
}

const LOBBY_POLL_MS = 1500;
const BATTLE_POLL_MS = 4000;
const KEEP_MS = 120_000;
const ANSWER_POLL_MS = 900;
/** A host whose tab is in the background only checks now and then. */
const ANSWER_WAIT_MS = 45_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function call<A extends RoomRequest['action']>(
  request: Extract<RoomRequest, { action: A }>,
  keepalive = false,
): Promise<RoomReplies[A]> {
  let response: Response;
  try {
    response = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      keepalive,
    });
  } catch {
    throw new RoomTrouble('offline');
  }
  const body = (await response.json().catch(() => ({ error: 'failed' }))) as {
    error?: RoomErrorCode;
  };
  if (!response.ok || body.error) throw new RoomTrouble(body.error ?? 'failed');
  return body as RoomReplies[A];
}

/** Opens a room and keeps letting people in until it closes. */
export async function openRoom(
  name: string,
  mech: MechId,
  inBattle: () => boolean,
  arena = false,
): Promise<{ room: Room; code: string }> {
  const { code, key, ice } = await call({ action: 'open' });
  const room = Room.host(name, mech, arena);
  room.events.on('closed', () => {
    void call({ action: 'close', code, key }, true).catch(() => undefined);
  });
  void letPeopleIn(room, code, key, ice, inBattle);
  return { room, code };
}

async function letPeopleIn(
  room: Room,
  code: string,
  key: string,
  ice: IceServer[],
  inBattle: () => boolean,
): Promise<void> {
  let renewed = Date.now();
  while (room.isOpen) {
    const keep = Date.now() - renewed > KEEP_MS;
    // Answer extra arena invites promptly so a third pilot sees "full" instead of a timeout.
    if (!room.isFull || room.isArena || keep) {
      try {
        const { requests } = await call({ action: 'host', code, key, keep });
        if (keep) renewed = Date.now();
        for (const request of requests) void answer(room, code, key, ice, request);
      } catch {
        // A hiccup in the connection: everyone already inside plays on.
      }
    }
    await wait(inBattle() ? BATTLE_POLL_MS : LOBBY_POLL_MS);
  }
}

async function answer(
  room: Room,
  code: string,
  key: string,
  ice: IceServer[],
  request: JoinRequest,
): Promise<void> {
  try {
    const pending = await answerLink(ice, request.offer);
    await call({ action: 'reply', code, key, id: request.id, answer: pending.description });
    const link = await pending.ready;
    if (room.isOpen) room.admit(link);
    else link.close();
  } catch {
    // They could not get through and are told so on their side.
  }
}

/** Finds a room by its code and connects to the host. */
export async function enterRoom(
  code: string,
  name: string,
  mech: MechId,
  signal: AbortSignal,
): Promise<Room> {
  const { ice } = await call({ action: 'find', code });
  let link;
  try {
    link = await offerLink(ice, async (offer) => {
      const { id } = await call({ action: 'ask', code, name, offer });
      const deadline = Date.now() + ANSWER_WAIT_MS;
      while (Date.now() < deadline && !signal.aborted) {
        const reply = await call({ action: 'answer', code, id });
        if (reply.answer) return reply.answer;
        await wait(ANSWER_POLL_MS);
      }
      throw new RoomTrouble('no-answer');
    });
  } catch (error) {
    throw error instanceof RoomTrouble ? error : new RoomTrouble('no-connection');
  }
  if (signal.aborted) {
    link.close();
    throw new RoomTrouble('no-answer');
  }
  try {
    return await Room.join(link, name, mech);
  } catch (error) {
    throw new RoomTrouble((error as Error).message as RoomProblem);
  }
}
