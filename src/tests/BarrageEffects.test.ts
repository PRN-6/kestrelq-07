import { readFileSync } from 'node:fs';
import { Group, Vector3, type InstancedBufferGeometry, type Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { AudioManager } from '@/game/audio/AudioManager';
import { BattleAudio } from '@/game/audio/BattleAudio';
import { SOUNDS } from '@/game/audio/SoundBank';
import { LegionBarrage } from '@/game/siege/LegionBarrage';
import { MechEffects } from '@/game/systems/animation/MechEffects';

function setup() {
  const audio = new AudioManager();
  let next = 0;
  const play = vi.spyOn(audio, 'play').mockImplementation(() => ++next);
  const stop = vi.spyOn(audio, 'stop');
  const pan = vi.spyOn(audio, 'setSoundPan');
  const volume = vi.spyOn(audio, 'setSoundVolume');
  const sound = new BattleAudio(audio);
  const barrage = new LegionBarrage(new Group(), {
    onApproach: (to, position, left) => sound.incoming(to, position, left),
    onStow: (to) => sound.endIncoming(to),
    onLand: (at) => sound.blast(at, 1.9, 'artillery'),
  });
  function advance(dt: number) {
    barrage.fixedUpdate(dt);
    barrage.update(dt);
    sound.update(dt);
  }
  function dispose() {
    barrage.dispose();
    sound.dispose();
    audio.dispose();
  }
  return { sound, barrage, play, stop, pan, volume, advance, dispose };
}

describe('Enemy barrage sound', () => {
  it('uses the listener at arrival and follows the falling shell all the way to impact', () => {
    const f = setup();
    const from = new Vector3(120, 2, 0);
    const to = new Vector3();
    f.sound.listen(to, -1, 0);
    f.sound.skorpionLaunch(from);
    f.barrage.launch(from, to, 5);
    from.set(-200, 0, 0);
    f.sound.listen(to, 1, 0);
    f.advance(0.25);
    expect(f.play).not.toHaveBeenCalled();
    f.advance(0.15);
    expect(f.play).toHaveBeenCalledWith(
      'skorpion-launch',
      expect.objectContaining({ pan: expect.any(Number) }),
    );
    expect(f.play.mock.calls[0]![1]!.pan).toBeGreaterThan(0.6);
    f.advance(1.9);
    expect(f.play).toHaveBeenCalledTimes(1);
    f.advance(0.2);
    const [take, options] = f.play.mock.calls[1]!;
    expect(take).toBe('incoming');
    expect(options?.pan).toBeGreaterThan(0.5);
    for (const clip of SOUNDS.incoming.takes) {
      const wav = readFileSync('public/assets/audio/' + clip + '.wav');
      const duration = wav.readUInt32LE(40) / wav.readUInt32LE(28);
      expect(duration - options!.offset!).toBeCloseTo(2.5);
    }
    f.sound.listen(to, -1, 0);
    f.advance(1);
    expect(f.pan.mock.calls[0]![1]).toBeLessThan(0);
    expect(f.volume.mock.calls[0]![1]).toBeGreaterThan(options!.volume!);
    expect(f.play).toHaveBeenCalledTimes(2);
    f.advance(1.5);
    expect(f.stop).toHaveBeenCalledWith('incoming', 2);
    expect(f.play).toHaveBeenLastCalledWith('blast-artillery-a', expect.any(Object));
    expect(f.sound.stats.blasts).toBe(1);
    f.dispose();
  });

  it('keeps simultaneous warnings separate and rejoins them after a pause or late approach', () => {
    const f = setup();
    const at = new Vector3(340, 0, 20);
    f.barrage.launch(at, at, 4);
    f.barrage.launch(at, at, 4);
    f.advance(2);
    expect(f.play).not.toHaveBeenCalled();
    f.sound.listen(at, 1, 0);
    f.advance(0.2);
    expect(f.play.mock.calls.map(([take]) => take)).toEqual(['incoming', 'incoming-b']);
    f.sound.hush();
    expect(f.stop).toHaveBeenCalledWith('incoming', 1);
    expect(f.stop).toHaveBeenCalledWith('incoming-b', 2);
    f.advance(0.3);
    expect(f.play.mock.calls[2]![1]!.offset).toBeCloseTo(1.1);
    f.barrage.reset();
    expect(f.stop).toHaveBeenCalledWith('incoming', 3);
    expect(f.stop).toHaveBeenCalledWith('incoming-b', 4);
    f.advance(5);
    expect(f.sound.stats.blasts).toBe(0);
    f.dispose();
  });
});

describe('Blast effects', () => {
  it('reuses the smoke buffer through overlapping impacts and releases it after cooling', () => {
    const group = new Group();
    const fx = new MechEffects(group, undefined, () => 0);
    const smoke = group.getObjectByName(
      'Gun smoke and blast dust',
    ) as Mesh<InstancedBufferGeometry>;
    const look = smoke.geometry.getAttribute('aLook');
    const children = group.children.length;
    const at = new Vector3();
    for (let i = 0; i < 20; i++) {
      fx.impact(at, new Vector3(0, 1, 0), 1.7, 'concrete');
      fx.update(0.1);
    }
    expect(group.children).toHaveLength(children);
    expect(smoke.geometry.getAttribute('aLook')).toBe(look);
    expect(smoke.geometry.instanceCount).toBeLessThanOrEqual(look.count);
    expect(
      Array.from({ length: look.count }, (_, i) => look.getZ(i)).some((heat) => heat < 0),
    ).toBe(true);
    fx.update(1.1);
    expect(group.getObjectByName('Incandescent streaks')!.visible).toBe(false);
    expect(smoke.visible).toBe(true);
    fx.update(7);
    expect(smoke.visible).toBe(false);
    expect(smoke.geometry.instanceCount).toBe(0);
    fx.dispose();
    expect(group.children).toHaveLength(0);
  });
});
