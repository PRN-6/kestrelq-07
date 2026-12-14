import { parseKestrel } from './parseKestrel';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { KestrelRig, M1A4_URLS, POSES, LIMITS, poseFor } from '@/game/entities/mech/KestrelRig';
import { validateMechRigHierarchy } from '@/game/entities/mech/MechRigContract';
import { LEG_IDS } from '@/types/mech';

async function readRig(url: string) {
  const { scene } = await parseKestrel(url);
  return new KestrelRig(scene);
}

function position(node: THREE.Object3D) {
  return node.getWorldPosition(new THREE.Vector3());
}

describe.each(M1A4_URLS)('%s', (url) => {
  let rig: KestrelRig;
  beforeAll(async () => {
    rig = await readRig(url);
  }, 30000);
  it('loads the credited source, true joint parents and metre-scale geometry', () => {
    rig.apply(poseFor());
    expect(rig.root.getObjectByName('Mech_Root')?.userData.author).toContain('leoxx300');
    const size = new THREE.Box3().setFromObject(rig.root, true).getSize(new THREE.Vector3());
    expect(size.y).toBeCloseTo(3.24, 1);
    expect(size.x).toBeGreaterThan(4.5);
    expect(position(rig.handles.muzzleAnchor).z).toBeLessThan(-4);
    const bad = rig.root.clone();
    bad.add(bad.getObjectByName('Leg_FL_Knee')!);
    expect(validateMechRigHierarchy(bad).invalidNodes).toContain('Leg_FL_Knee');
  });
  it.each(POSES)('keeps contact in %s', (preset) => {
    rig.apply(poseFor(preset));
    rig.root.updateMatrixWorld(true);
    for (const { leg, sole } of rig.links) {
      const lifted =
        (preset === 'Forward step' && leg.id === 'FL') ||
        (preset === 'Side step' && leg.id === 'FR');
      const bottom = new THREE.Box3().setFromObject(sole, true).min.y;
      if (lifted) expect(bottom).toBeGreaterThan(0.05);
      else expect(Math.abs(bottom), leg.id).toBeLessThan(0.002);
    }
  });
  it.each(LEG_IDS)(
    'sweeps every axis of %s with coaxial piston and stationary neighbours',
    (id) => {
      rig.apply(poseFor());
      const ref = rig.links.map((l) => position(l.leg.foot));
      const link = rig.links.find((l) => l.leg.id === id)!;
      const { leg, rod, sleeve } = link;
      const axes = {
        swing: leg.root,
        lift: leg.hip,
        knee: leg.knee,
        ankle: leg.foot,
        bank: leg.foot,
      };
      for (const key of Object.keys(axes) as (keyof typeof axes)[]) {
        for (const factor of [-1, -0.5, 0, 0.5, 1]) {
          const pose = poseFor();
          const angle = Math.abs(factor) * LIMITS[key][factor > 0 ? 1 : 0];
          pose.legs[id][key] = angle;
          rig.apply(pose);
          const axis = key === 'swing' ? 'y' : key === 'bank' ? 'z' : 'x';
          expect(axes[key].rotation[axis]).toBeCloseTo(
            (key === 'swing' ? link.restYaw : 0) + THREE.MathUtils.degToRad(angle),
            4,
          );
          for (const [pin, other] of [
            [rod, sleeve],
            [sleeve, rod],
          ] as const) {
            const travel = position(other).sub(position(pin));
            expect(travel.length()).toBeGreaterThan(0.49);
            expect(travel.length()).toBeLessThan(0.975);
            const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(
              pin.getWorldQuaternion(new THREE.Quaternion()),
            );
            expect(direction.dot(travel.normalize())).toBeCloseTo(1, 5);
          }
          rig.links.forEach((l, i) => {
            if (l.leg.id !== id)
              expect(position(l.leg.foot).distanceTo(ref[i]!)).toBeLessThan(0.0001);
          });
        }
      }
    },
  );
  it('sweeps turret stops, limits recoil and restores every pose', () => {
    rig.apply(poseFor());
    for (const yaw of [-200, -90, 0, 90, 200]) {
      for (const pitch of [-60, 0, 60]) {
        rig.setTurret(yaw, pitch);
        const rest = position(rig.handles.muzzleAnchor);
        rig.setTurret(yaw, pitch, 1);
        expect(position(rig.handles.muzzleAnchor).distanceTo(rest)).toBeCloseTo(
          LIMITS.recoil[1],
          4,
        );
        expect(THREE.MathUtils.radToDeg(rig.handles.turretPivot.rotation.y)).toBeCloseTo(
          THREE.MathUtils.clamp(yaw, ...LIMITS.traverse),
        );
        expect(THREE.MathUtils.radToDeg(rig.handles.barrelElevationPivot.rotation.x)).toBeCloseTo(
          THREE.MathUtils.clamp(pitch, ...LIMITS.elevation),
        );
      }
    }
    rig.apply(poseFor());
    expect(rig.recoil.position.z).toBe(0);
  });
});
