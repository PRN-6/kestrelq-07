import { CODE_ALPHABET, CODE_LENGTH } from '../../../api/rooms';

const VALID_CHARS = new Set(CODE_ALPHABET);
const CALLSIGN_KEY = 'p86:callsign';

/** Extracts a 5-character room code from raw text or an invite URL. */
export function parseRoomCode(raw: string): string {
  const trimmed = raw.trim();
  const match = /[?&]room=([^&#\s]+)/i.exec(trimmed);
  const candidate = (match?.[1] ? decodeURIComponent(match[1]) : trimmed).toUpperCase();
  return [...candidate]
    .filter((ch) => /[A-Z0-9]/.test(ch))
    .slice(0, CODE_LENGTH)
    .join('');
}

export function isValidRoomCode(code: string): boolean {
  return code.length === CODE_LENGTH && [...code].every((ch) => VALID_CHARS.has(ch));
}

export function inviteUrlFor(code: string): string {
  if (typeof window === 'undefined') return `?room=${code}`;
  const url = new URL(window.location.href);
  url.searchParams.delete('mech');
  url.searchParams.set('room', code);
  return url.toString();
}

export function initialRoomCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const raw = new URLSearchParams(window.location.search).get('room') ?? '';
  return parseRoomCode(raw);
}

export function mechSwitchHref(target: 'm1a4' | 'q07'): string {
  if (typeof window === 'undefined') return target === 'q07' ? '?mech=q07' : '?';
  const params = new URLSearchParams(window.location.search);
  if (target === 'q07') params.set('mech', 'q07');
  else params.delete('mech');
  const query = params.toString();
  return query ? `?${query}` : '?';
}

export function loadSavedCallsign(): string {
  try {
    return window.localStorage.getItem(CALLSIGN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveCallsign(name: string): void {
  try {
    if (name.trim()) window.localStorage.setItem(CALLSIGN_KEY, name.trim());
    else window.localStorage.removeItem(CALLSIGN_KEY);
  } catch {
    // Ignore storage errors in private browsing.
  }
}
