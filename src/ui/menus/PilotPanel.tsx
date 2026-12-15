import { useEffect, useRef, useState } from 'react';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { TIDE_CATALOG, TIDE_UNIT_IDS } from '@/game/entities/enemies/TideCatalog';
import { WAVES } from '@/game/siege/SiegePlan';
import { DISTRICT_NAMES, decodeBackup, encodeBackup } from '@/game/profile/pilotRecord';
import { currentPilotRecord, usePilotStore } from '@/stores/usePilotStore';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

type Confirm = 'restore' | 'reset' | null;

/** The pilot's career on this device, with a text code to carry it elsewhere. */
export function PilotPanel({ onClose }: { onClose: () => void }) {
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);
  const record = usePilotStore();
  const [code, setCode] = useState('');
  const [incoming, setIncoming] = useState('');
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const timer = useRef(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer.current);
    };
  }, [onClose]);

  const say = (tone: 'ok' | 'bad', text: string) => {
    setMessage({ tone, text });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(null), 4000);
  };

  const copyBackup = async () => {
    const next = encodeBackup(currentPilotRecord());
    setCode(next);
    try {
      await navigator.clipboard.writeText(next);
      say('ok', 'Backup code copied. Keep it somewhere safe.');
    } catch {
      say('ok', 'Select the code below and copy it.');
    }
  };

  const restore = () => {
    const result = decodeBackup(incoming);
    if (!result.ok) {
      setConfirm(null);
      say(
        'bad',
        result.reason === 'checksum'
          ? 'That code is damaged. Copy it again in full.'
          : 'That is not a Kestrel backup code.',
      );
      return;
    }
    if (confirm !== 'restore') {
      setConfirm('restore');
      return;
    }
    usePilotStore.getState().restore(result.record);
    const mech = result.record.selectedMech;
    useSettingsStore.getState().updateSettings({ mechId: mech });
    if (!room.active) {
      useGameStore.getState().setMechId(mech);
      void engine?.selectMech(mech);
    }
    setConfirm(null);
    setIncoming('');
    say('ok', 'Pilot record restored.');
  };

  const reset = () => {
    if (confirm !== 'reset') {
      setConfirm('reset');
      return;
    }
    usePilotStore.getState().reset();
    setConfirm(null);
    setCode('');
    say('ok', 'Pilot record cleared on this device.');
  };

  const rig = PLAYER_MECH_CATALOG[record.selectedMech];
  const since = new Date(record.startedAt).toLocaleDateString();
  const stats: [string, string][] = [
    ['Machines destroyed', String(record.careerKills)],
    ['Defences won', `${record.siegeWins} won · ${record.siegeLosses} lost`],
    ['Best defence', `${record.bestWave} of ${WAVES.length} waves held`],
    ['Districts cleared', `${record.clearedDistricts.length} of ${DISTRICT_NAMES.length}`],
    ['Selected rig', `${rig.code} ${rig.name}`],
    [
      'Rigs fielded',
      record.fieldedMechs.length
        ? record.fieldedMechs.map((id) => PLAYER_MECH_CATALOG[id].code).join(' · ')
        : 'None yet',
    ],
  ];

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#0a0c0b]/82 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Pilot record"
    >
      <TacticalPanel
        title="PILOT RECORD"
        subtitle={`SAVED IN THIS BROWSER // SINCE ${since}`}
        badge="LOCAL"
        onClose={onClose}
        className="max-h-[90dvh] w-full max-w-2xl"
      >
        {message && (
          <div
            role="status"
            className={`mb-4 border px-3 py-2 font-mono text-xs ${
              message.tone === 'ok'
                ? 'border-[#6a7a5a]/70 bg-[#141b12]/90 text-[#b7d19b]'
                : 'border-[#c84b3b]/60 bg-[#261210]/90 text-[#ffb3a6]'
            }`}
          >
            {message.text}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-[1.2fr_1fr]">
          <dl className="divide-y divide-[#252b27] border border-[#252b27] bg-[#0d0f0e]/85 px-3 font-mono text-xs">
            {stats.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 py-2">
                <dt className="text-[#9fa59b]">{label}</dt>
                <dd className="text-right text-[#e6e4dc]">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="border border-[#252b27] bg-[#0d0f0e]/85 p-3 font-mono text-[11px]">
            <div className="mb-2 tracking-wider text-[#e8aa42] uppercase">Kills by class</div>
            <ul className="space-y-1">
              {TIDE_UNIT_IDS.map((id) => (
                <li key={id} className="flex justify-between gap-2 text-[#9fa59b]">
                  <span>
                    {TIDE_CATALOG[id].code} {TIDE_CATALOG[id].name}
                  </span>
                  <span className="text-[#e6e4dc]">{record.killsByClass[id] ?? 0}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 text-[#7f8078]">
              {record.clearedDistricts.length
                ? record.clearedDistricts.join(', ')
                : 'No districts cleared yet'}
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2 border border-[#252b27] bg-[#0d0f0e]/85 p-3.5">
            <div className="font-mono text-xs font-semibold tracking-wider text-[#e8aa42] uppercase">
              Back up
            </div>
            <p className="font-mono text-[11px] leading-relaxed text-[#98a4aa]">
              The record lives in this browser only. Copy a backup code to move it to another device
              or keep it safe.
            </p>
            <TacticalButton variant="primary" onClick={() => void copyBackup()}>
              Copy backup code
            </TacticalButton>
            {code && (
              <textarea
                readOnly
                aria-label="Backup code"
                value={code}
                rows={3}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full resize-none border border-[#353d37] bg-[#0a0c0b] px-2 py-1.5 font-mono text-[10px] break-all text-[#c9ceca]"
              />
            )}
          </div>
          <div className="flex flex-col gap-2 border border-[#252b27] bg-[#0d0f0e]/85 p-3.5">
            <div className="font-mono text-xs font-semibold tracking-wider text-[#e8aa42] uppercase">
              Restore
            </div>
            <textarea
              aria-label="Paste a backup code"
              placeholder="Paste a KSTR1- backup code"
              value={incoming}
              rows={3}
              onChange={(e) => {
                setIncoming(e.target.value);
                setConfirm(null);
              }}
              className="w-full resize-none border border-[#353d37] bg-[#0a0c0b] px-2 py-1.5 font-mono text-[10px] break-all text-[#e6e4dc] focus:border-[#d4942a] focus:outline-none"
            />
            <TacticalButton variant="amber" disabled={!incoming.trim()} onClick={restore}>
              {confirm === 'restore' ? 'Replace this record?' : 'Restore from code'}
            </TacticalButton>
            <TacticalButton variant="danger" onClick={reset}>
              {confirm === 'reset' ? 'Clear it for good?' : 'Clear record'}
            </TacticalButton>
          </div>
        </div>
      </TacticalPanel>
    </div>
  );
}
