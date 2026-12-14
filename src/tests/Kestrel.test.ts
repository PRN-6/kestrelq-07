import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { parseKestrel } from './parseKestrel';
import {
  KestrelModels,
  KestrelRig,
  KESTREL_URLS,
  POSES,
  LIMITS,
  poseFor,
} from '@/game/entities/mech/KestrelRig';
import { validateMechRigHierarchy } from '@/game/entities/mech/MechRigContract';
import { AssetManager } from '@/game/core/AssetManager';
import { LEG_IDS } from '@/types/mech';

const locationOf = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
const bounds = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, true);

describe.each(KESTREL_URLS.map((url, lod) => ({ url, lod })))('Q-07 LOD $lod', ({ url, lod }) => {
  let rig: KestrelRig;
  beforeAll(async () => {
    rig = new KestrelRig((await parseKestrel(url)).scene);
  }, 30000);
  it('retains scale, instances and named rigid axes', () => {
    rig.apply(poseFor());
    const size = bounds(rig.root).getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(6.5);
    expect(size.z).toBeGreaterThan(7);
    expect(size.y).toBeCloseTo(3.08, 1);
    expect(locationOf(rig.handles.muzzleAnchor).z).toBeCloseTo(-4.022, 3);
    expect(rig.triangles).toBeGreaterThan([60000, 25000, 8000][lod]!);
    expect(rig.triangles).toBeLessThan([120000, 45000, 15000][lod]!);
    expect(new Set(rig.meshes.map((mesh) => mesh.geometry)).size).toBeLessThan(rig.meshes.length);
    const bad = rig.root.clone();
    bad.add(bad.getObjectByName('Leg_RL_Knee')!);
    expect(validateMechRigHierarchy(bad).invalidNodes).toContain('Leg_RL_Knee');
  });
  it.each(POSES)('keeps unraised soles on the deck in %s', (preset) => {
    rig.apply(poseFor(preset));
    for (const { leg, sole } of rig.links) {
      const lifted =
        (preset === 'Forward step' && leg.id === 'FL') ||
        (preset === 'Side step' && leg.id === 'FR');
      const y = bounds(sole).min.y;
      if (lifted) expect(y).toBeGreaterThan(0.05);
      else expect(Math.abs(y), leg.id).toBeLessThan(0.001);
    }
  });
  it.each(LEG_IDS)('sweeps %s independently and checks the telescopic stroke', (id) => {
    rig.apply(poseFor());
    const initial = rig.links.map((link) => locationOf(link.leg.foot));
    const { leg, rod, sleeve, restYaw } = rig.links.find((l) => l.leg.id === id)!;
    const controls = {
      swing: leg.root,
      lift: leg.hip,
      knee: leg.knee,
      ankle: leg.foot,
      bank: leg.foot,
    };
    for (const key of Object.keys(controls) as (keyof typeof controls)[]) {
      for (let t = 0; t <= 8; t++) {
        const [lo, hi] = LIMITS[key];
        const pose = poseFor();
        const degrees = lo + ((hi - lo) * t) / 8;
        pose.legs[id][key] = degrees;
        rig.apply(pose);
        const amount =
          key === 'swing'
            ? leg.root.rotation.y - restYaw
            : key === 'bank'
              ? leg.foot.rotation.z
              : controls[key].rotation.x;
        expect(THREE.MathUtils.radToDeg(amount)).toBeCloseTo(degrees, 3);
        const delta = locationOf(rod).sub(locationOf(sleeve));
        expect(delta.length()).toBeGreaterThan(0.69);
        expect(delta.length()).toBeLessThan(1.398);
        delta.normalize();
        for (const [pivot, sign] of [
          [rod, -1],
          [sleeve, 1],
        ] as const) {
          const d = new THREE.Vector3(0, 0, -1).applyQuaternion(
            pivot.getWorldQuaternion(new THREE.Quaternion()),
          );
          expect(d.dot(delta)).toBeCloseTo(sign, 5);
        }
        rig.links.forEach((other, i) => {
          if (other.leg.id !== id)
            expect(locationOf(other.leg.foot).distanceTo(initial[i]!)).toBeLessThan(0.0001);
        });
      }
    }
  });
  it('clamps turret, slide, chassis and body tilt inputs', () => {
    for (const sign of [-1, 1]) {
      for (const key of ['height', 'roll', 'pitch'] as const) {
        const pose = poseFor();
        pose[key] = sign * 50;
        rig.apply(pose);
        for (const { sole } of rig.links) expect(Math.abs(bounds(sole).min.y)).toBeLessThan(0.001);
      }
      for (let yaw = -200; yaw <= 200; yaw += 20) {
        rig.setTurret(yaw, sign * 30, -1);
        const a = locationOf(rig.handles.muzzleAnchor);
        rig.setTurret(yaw, sign * 30, 0.5);
        expect(locationOf(rig.handles.muzzleAnchor).distanceTo(a)).toBeCloseTo(0.18, 4);
        expect(THREE.MathUtils.radToDeg(rig.handles.turretPivot.rotation.y)).toBeCloseTo(
          THREE.MathUtils.clamp(yaw, ...LIMITS.traverse),
        );
        expect(THREE.MathUtils.radToDeg(rig.handles.barrelElevationPivot.rotation.x)).toBeCloseTo(
          LIMITS.elevation[sign === 1 ? 1 : 0],
        );
      }
    }
  });
});

it('releases, reloads and isolates instances of the compressed rig through AssetManager', async () => {
  const assets = new AssetManager();
  const loader = (
    assets as unknown as {
      gltfLoader: {
        load: (
          url: string,
          done: (asset: Awaited<ReturnType<typeof parseKestrel>>) => void,
        ) => void;
      };
    }
  ).gltfLoader;
  const spy = vi.spyOn(loader, 'load').mockImplementation((url, done) => {
    void parseKestrel(url).then(done);
  });
  for (let i = 0; i < 2; i++) {
    const [player, review] = await Promise.all([
      KestrelModels.load(assets, KESTREL_URLS),
      KestrelModels.load(assets, KESTREL_URLS),
    ]);
    expect(spy).toHaveBeenCalledTimes(3 * (i + 1));
    expect(assets.loadedCount).toBe(3);
    review.rig.apply(poseFor('Raised'));
    expect(player.rig.handles.chassis.position.y).toBeCloseTo(1.385, 3);
    const disposal = vi.spyOn(player.rig.meshes[0]!.geometry, 'dispose');
    for (const url of KESTREL_URLS) expect(assets.releaseAsset(url)).toBe(true);
    expect(disposal).toHaveBeenCalledOnce();
    expect(assets.loadedCount).toBe(0);
  }
  assets.dispose();
  assets.dispose();
}, 30000);
