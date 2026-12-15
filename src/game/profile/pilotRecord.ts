import { TIDE_CATALOG, TIDE_UNIT_IDS, type TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { DISTRICTS } from '@/game/world/Frontier';
import { PLAYER_MECH_IDS, resolvePlayerMechId, type PlayerMechId } from '@/types/mech';

/**
 * A pilot's career, kept on this device only. Every rig is open in this build,
 * so the record notes which ones have been taken into battle.
 */
export interface PilotRecord {
  readonly version: 1;
  readonly selectedMech: PlayerMechId;
  readonly fieldedMechs: readonly PlayerMechId[];
  readonly careerKills: number;
  readonly killsByClass: Readonly<Partial<Record<TideUnitId, number>>>;
  readonly siegeWins: number;
  readonly siegeLosses: number;
  /** Most waves repelled in one defence of Strongpoint Vesper. */
  readonly bestWave: number;
  readonly clearedDistricts: readonly string[];
  /** When this record was started, in ms since 1970. */
  readonly startedAt: number;
}

export const DISTRICT_NAMES: readonly string[] = DISTRICTS.map((d) => d.name);
const UNIT_BY_NAME = new Map<string, TideUnitId>(
  TIDE_UNIT_IDS.map((id) => [TIDE_CATALOG[id].name, id]),
);
const MAX_COUNT = 9_999_999;
const BACKUP_PREFIX = 'KSTR1-';

export function emptyRecord(now = Date.now()): PilotRecord {
  return {
    version: 1,
    selectedMech: 'q07',
    fieldedMechs: [],
    careerKills: 0,
    killsByClass: {},
    siegeWins: 0,
    siegeLosses: 0,
    bestWave: 0,
    clearedDistricts: [],
    startedAt: now,
  };
}

/** The Tide class a hit report names, if any. */
export function unitFromName(name: string): TideUnitId | undefined {
  return UNIT_BY_NAME.get(name);
}

function count(value: unknown, max = MAX_COUNT): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

function knownList<T extends string>(value: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  return allowed.filter((item) => value.includes(item));
}

/** Rebuilds a record from untrusted data, dropping anything this build does not know. */
export function sanitizeRecord(raw: unknown, now = Date.now()): PilotRecord {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kills = (
    source.killsByClass && typeof source.killsByClass === 'object' ? source.killsByClass : {}
  ) as Record<string, unknown>;
  const killsByClass: Partial<Record<TideUnitId, number>> = {};
  for (const id of TIDE_UNIT_IDS) {
    const n = count(kills[id]);
    if (n > 0) killsByClass[id] = n;
  }
  const classTotal = Object.values(killsByClass).reduce((sum, n) => sum + n, 0);
  const started = count(source.startedAt, Number.MAX_SAFE_INTEGER);
  return {
    version: 1,
    selectedMech: resolvePlayerMechId(
      typeof source.selectedMech === 'string' ? source.selectedMech : null,
    ),
    fieldedMechs: knownList(source.fieldedMechs, PLAYER_MECH_IDS),
    careerKills: Math.max(count(source.careerKills), classTotal),
    killsByClass,
    siegeWins: count(source.siegeWins),
    siegeLosses: count(source.siegeLosses),
    bestWave: count(source.bestWave, 99),
    clearedDistricts: knownList(source.clearedDistricts, DISTRICT_NAMES),
    startedAt: started > 0 && started <= now ? started : now,
  };
}

/** FNV-1a, so a mistyped code is caught before it overwrites anything. */
function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(7, '0');
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(body: string): string {
  const padded = body.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

/** A copyable text code holding the whole record. */
export function encodeBackup(record: PilotRecord): string {
  const json = JSON.stringify(sanitizeRecord(record));
  return `${BACKUP_PREFIX}${toBase64Url(json)}.${checksum(json)}`;
}

export type BackupResult =
  | { readonly ok: true; readonly record: PilotRecord }
  | { readonly ok: false; readonly reason: 'format' | 'checksum' };

/** Reads a backup code. Whitespace from copying and pasting is ignored. */
export function decodeBackup(code: string, now = Date.now()): BackupResult {
  const compact = code.replace(/\s+/g, '');
  if (!compact.startsWith(BACKUP_PREFIX)) return { ok: false, reason: 'format' };
  const [body, sum, extra] = compact.slice(BACKUP_PREFIX.length).split('.');
  if (!body || !sum || extra !== undefined) return { ok: false, reason: 'format' };
  let json: string;
  let parsed: unknown;
  try {
    json = fromBase64Url(body);
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'format' };
  }
  if (checksum(json) !== sum) return { ok: false, reason: 'checksum' };
  if (!parsed || typeof parsed !== 'object' || (parsed as { version?: unknown }).version !== 1)
    return { ok: false, reason: 'format' };
  return { ok: true, record: sanitizeRecord(parsed, now) };
}
