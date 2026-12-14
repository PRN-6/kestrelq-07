import type { IceServer } from '../../../api/rooms';

/** A direct line to one other player's browser. */
export interface PeerLink {
  /** `fast` messages may get lost or overtaken; the rest arrive, in order. */
  send(text: string, fast?: boolean): void;
  close(): void;
  onMessage: ((text: string) => void) | null;
  /** Fires once, when the line is gone for good. */
  onClose: (() => void) | null;
}

const GATHER_MS = 2500;
const CONNECT_MS = 25_000;
/** A dropped Wi-Fi connection often comes back; give it this long. */
const RECONNECT_MS = 9000;
/** Skip fast updates while this much is still waiting to be sent. */
const MAX_BACKLOG = 48_000;

class RtcLink implements PeerLink {
  onMessage: ((text: string) => void) | null = null;
  onClose: (() => void) | null = null;
  readonly opened: Promise<void>;
  readonly pc: RTCPeerConnection;
  private readonly sure: RTCDataChannel;
  private readonly fast: RTCDataChannel;
  private closed = false;
  private lostTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(ice: IceServer[]) {
    this.pc = new RTCPeerConnection({ iceServers: ice });
    // Both ends declare the same two channels, so neither waits for the other.
    this.sure = this.pc.createDataChannel('sure', { negotiated: true, id: 0 });
    this.fast = this.pc.createDataChannel('fast', {
      negotiated: true,
      id: 1,
      ordered: false,
      maxRetransmits: 0,
    });
    const receive = (event: MessageEvent) => {
      if (!this.closed && typeof event.data === 'string') this.onMessage?.(event.data);
    };
    this.sure.onmessage = receive;
    this.fast.onmessage = receive;
    this.sure.onclose = () => this.end();

    this.opened = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), CONNECT_MS);
      const check = () => {
        if (this.sure.readyState !== 'open' || this.fast.readyState !== 'open') return;
        clearTimeout(timer);
        resolve();
      };
      this.sure.onopen = check;
      this.fast.onopen = check;
      this.pc.onconnectionstatechange = () => {
        clearTimeout(this.lostTimer);
        const { connectionState } = this.pc;
        if (connectionState === 'disconnected')
          this.lostTimer = setTimeout(() => this.end(), RECONNECT_MS);
        if (connectionState === 'failed' || connectionState === 'closed') {
          clearTimeout(timer);
          reject(new Error('failed'));
          this.end();
        }
      };
    });
    // Whoever awaits the promise sees the failure; nobody else needs a warning.
    this.opened.catch(() => undefined);
  }

  send(text: string, fast = false): void {
    const channel = fast ? this.fast : this.sure;
    if (this.closed || channel.readyState !== 'open') return;
    if (fast && channel.bufferedAmount > MAX_BACKLOG) return;
    try {
      channel.send(text);
    } catch {
      this.end();
    }
  }

  close(): void {
    this.onClose = null;
    this.end();
  }

  /** Our half of the handshake, complete with every address we can be reached at. */
  async describe(): Promise<string> {
    const { pc } = this;
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== 'complete')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, GATHER_MS);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState !== 'complete') return;
          clearTimeout(timer);
          resolve();
        });
      });
    return pc.localDescription!.sdp;
  }

  private end(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.lostTimer);
    this.pc.close();
    this.onClose?.();
  }
}

export interface PendingLink {
  /** What the other side needs to receive from us. */
  readonly description: string;
  /** Resolves with the working line, rejects if none can be made. */
  readonly ready: Promise<PeerLink>;
  cancel(): void;
}

const settle = (link: RtcLink): Promise<PeerLink> =>
  link.opened.then(
    () => link,
    (error: unknown) => {
      link.close();
      throw error;
    },
  );

/** The joining side: makes the offer and completes it once the host answers. */
export async function offerLink(
  ice: IceServer[],
  getAnswer: (offer: string) => Promise<string>,
): Promise<PeerLink> {
  const link = new RtcLink(ice);
  try {
    const answer = await getAnswer(await link.describe());
    await link.pc.setRemoteDescription({ type: 'answer', sdp: answer });
    return await settle(link);
  } catch (error) {
    link.close();
    throw error;
  }
}

/** The hosting side: answers one offer. */
export async function answerLink(ice: IceServer[], offer: string): Promise<PendingLink> {
  const link = new RtcLink(ice);
  try {
    await link.pc.setRemoteDescription({ type: 'offer', sdp: offer });
    const description = await link.describe();
    return { description, ready: settle(link), cancel: () => link.close() };
  } catch (error) {
    link.close();
    throw error;
  }
}
