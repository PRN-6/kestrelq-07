// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CODE_ALPHABET, CODE_LENGTH, handleRoomRequest, memoryStore } from '../../api/rooms';
import { isValidRoomCode, parseRoomCode } from '@/game/net/invite';
import { encode, MAX_PLAYERS, PROTOCOL, type MechState } from '@/game/net/messages';
import type { PeerLink } from '@/game/net/PeerLink';
import { Room } from '@/game/net/Room';
import { FIRST_ROUND } from '@/game/arena/ArenaMatch';
import { StateTrack } from '@/game/net/StateTrack';

function pairLinks(): [PeerLink, PeerLink] {
  const a: PeerLink = {
    onMessage: null,
    onClose: null,
    send(text) {
      queueMicrotask(() => b.onMessage?.(text));
    },
    close() {
      b.onClose?.();
    },
  };
  const b: PeerLink = {
    onMessage: null,
    onClose: null,
    send(text) {
      queueMicrotask(() => a.onMessage?.(text));
    },
    close() {
      a.onClose?.();
    },
  };
  return [a, b];
}

function makeMechState(x = 0, z = 0, hull = 100): MechState {
  return {
    position: [x, 0, z],
    yaw: 0,
    velocityX: 0,
    velocityZ: 0,
    yawRate: 0,
    grounded: true,
    boosting: false,
    bracing: false,
    hull,
    down: hull <= 0,
    jumpPhase: 'none',
    windup: 0,
    verticalSpeed: 0,
    clearance: 0,
    gaitPhase: 0,
    terrainPitch: 0,
    terrainRoll: 0,
    forwardAccel: 0,
    turnAccel: 0,
    suspension: 0,
    traverse: 0,
    elevation: 0,
    cables: [
      { state: 'ready', anchor: [0, 0, 0] },
      { state: 'ready', anchor: [0, 0, 0] },
    ],
    skid: 0,
    minigun: { traverse: 0, elevation: 0, spin: 0, firing: false },
  };
}

describe('Room service, WebRTC Room protocol & StateTrack', () => {
  it('reserves one rival seat and accepts scores only from the arena host', async () => {
    const host = Room.host('Host', 'q07', true);
    const [a, b] = pairLinks();
    host.admit(a);
    const rival = await Room.join(b, 'Rival', 'brawler');
    expect(rival.isArena).toBe(true);
    expect(host.isFull).toBe(true);
    const [c, d] = pairLinks();
    host.admit(c);
    await expect(Room.join(d, 'Third', 'q07')).rejects.toThrow('full');
    const received: string[] = [];
    host.events.on('message', ({ message }) => received.push(message.t));
    rival.send({ t: 'arena', battle: 1, s: { ...FIRST_ROUND, phase: 'finished', score: [0, 3] } });
    rival.send({ t: 'ability', battle: 1 });
    await Promise.resolve();
    expect(received).toEqual(['ability']);
    host.leave();
  });

  it('opens rooms, exchanges offers/answers, validates host keys, renews TTL, and closes cleanly', async () => {
    let nowMs = 1_000_000;
    const store = memoryStore(() => nowMs);

    const open = (await handleRoomRequest({ action: 'open' }, store)) as {
      code: string;
      key: string;
      ice: unknown[];
    };
    expect(open.code).toHaveLength(CODE_LENGTH);
    expect([...open.code].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
    expect(open.key.length).toBeGreaterThanOrEqual(24);
    expect(open.ice.length).toBeGreaterThan(0);

    await expect(
      handleRoomRequest({ action: 'find', code: open.code.toLowerCase() }, store),
    ).resolves.toMatchObject({
      ice: expect.any(Array),
    });

    const ask = (await handleRoomRequest(
      { action: 'ask', code: open.code, name: 'Viper', offer: 'sdp-offer-1' },
      store,
    )) as { id: string };
    expect(ask.id.length).toBeGreaterThan(0);

    await expect(
      handleRoomRequest({ action: 'host', code: open.code, key: 'wrong-key' }, store),
    ).rejects.toMatchObject({ code: 'not-host', status: 403 });

    const polled = (await handleRoomRequest(
      { action: 'host', code: open.code, key: open.key },
      store,
    )) as { requests: { id: string; name: string; offer: string }[] };
    expect(polled.requests).toEqual([{ id: ask.id, name: 'Viper', offer: 'sdp-offer-1' }]);

    await handleRoomRequest(
      { action: 'reply', code: open.code, key: open.key, id: ask.id, answer: 'sdp-answer-1' },
      store,
    );
    await expect(
      handleRoomRequest({ action: 'answer', code: open.code, id: ask.id }, store),
    ).resolves.toEqual({ answer: 'sdp-answer-1' });

    // Advance 500s, renew room via keep: true, advance another 400s -> still alive.
    nowMs += 500_000;
    await handleRoomRequest({ action: 'host', code: open.code, key: open.key, keep: true }, store);
    nowMs += 400_000;
    await expect(
      handleRoomRequest({ action: 'find', code: open.code }, store),
    ).resolves.toBeTruthy();

    await handleRoomRequest({ action: 'close', code: open.code, key: open.key }, store);
    await expect(
      handleRoomRequest({ action: 'find', code: open.code }, store),
    ).rejects.toMatchObject({ code: 'no-room', status: 404 });
  });

  it('admits up to 4 players, deduplicates names, relays state/fire, and blocks HOST_ONLY spoofing', async () => {
    const host = Room.host('Shin', 'q07');
    const guests: Room[] = [];
    const hostMessages: { from: number; t: string }[] = [];
    const guest1Messages: { from: number; t: string }[] = [];
    host.events.on('message', ({ from, message }) => hostMessages.push({ from, t: message.t }));

    for (let i = 1; i < MAX_PLAYERS; i++) {
      const [hostSide, guestSide] = pairLinks();
      host.admit(hostSide);
      const guest = await Room.join(guestSide, 'Shin', 'q07');
      guests.push(guest);
    }
    expect(host.isFull).toBe(true);
    expect(host.players.map((p) => p.name)).toEqual(['Shin', 'Shin 2', 'Shin 3', 'Shin 4']);

    // 5th player is refused with 'full'.
    const [hostSide5, guestSide5] = pairLinks();
    host.admit(hostSide5);
    await expect(Room.join(guestSide5, 'Late', 'q07')).rejects.toThrow('full');

    // Wrong protocol version is refused with 'version'.
    const [hostSideVer, guestSideVer] = pairLinks();
    host.admit(hostSideVer);
    const verClosed = new Promise<string>((resolve) => {
      guestSideVer.onMessage = (raw) => resolve(raw);
    });
    guestSideVer.send(encode({ t: 'hello', protocol: PROTOCOL + 99, name: 'Old', mech: 'q07' }));
    expect(JSON.parse(await verClosed)).toEqual({ t: 'refused', reason: 'version' });

    guests[0]!.events.on('message', ({ from, message }) =>
      guest1Messages.push({ from, t: message.t }),
    );
    // Guest 2 sends 'state' (relayed to guest 1 & host) and spoofed 'hit' (blocked!).
    guests[1]!.send({ t: 'state', battle: 1, at: 100, s: makeMechState(5, 8) }, true);
    guests[1]!.send({
      t: 'hit',
      battle: 1,
      unit: 0,
      by: 0,
      amount: 100,
      remaining: 0,
      push: [0, 0, 1],
      direct: true,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(hostMessages).toEqual([{ from: 2, t: 'state' }]);
    expect(guest1Messages).toEqual([{ from: 2, t: 'state' }]);

    host.leave();
    await new Promise((r) => setTimeout(r, 20));
  });

  it('smoothly blends remote mech states, rejects out-of-order updates, and flags respawn jumps', () => {
    const track = new StateTrack();
    track.push(makeMechState(0, 0, 100), 1000, 2000);
    track.push(makeMechState(0, 0, 100), 900, 2005); // out-of-order ignored
    track.push(makeMechState(4, 0, 100), 1100, 2100);

    const first = track.sample(2160)!;
    expect(first.jumped).toBe(true);
    expect(first.state.position[0]).toBeGreaterThan(1.5);
    expect(first.state.position[0]).toBeLessThan(3);

    const smooth = track.sample(2190)!;
    expect(smooth.jumped).toBe(false);
    expect(smooth.state.position[0]).toBeGreaterThan(first.state.position[0]);

    // Downed -> respawn at another position triggers jumped=true.
    track.push(makeMechState(4, 0, 0), 1200, 2200);
    track.sample(2310);
    track.push(makeMechState(0, 12, 100), 1300, 2300);
    const respawned = track.sample(2410)!;
    expect(respawned.jumped).toBe(true);
    expect(respawned.state.down).toBe(false);
  });

  it('parses room codes from raw text or invite URLs', () => {
    expect(parseRoomCode('https://my-86-app.vercel.app/?room=k7m3p')).toBe('K7M3P');
    expect(parseRoomCode('  k7m3p ')).toBe('K7M3P');
    expect(isValidRoomCode('K7M3P')).toBe(true);
    expect(isValidRoomCode('O1IL0')).toBe(false);
  });
});
