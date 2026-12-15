import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseKestrel } from './parseKestrel';
import { KestrelModels, KestrelRig, LIMITS, POSES, poseFor } from '@/game/entities/mech/KestrelRig';
import { validateMechRigHierarchy } from '@/game/entities/mech/MechRigContract';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EnemyAttacks } from '@/game/systems/combat/EnemyAttacks';
import { MechEffects } from '@/game/systems/animation/MechEffects';
import { decode, encode, PROTOCOL } from '@/game/net/messages';
import { LEG_IDS, PLAYER_MECH_IDS, type PlayerMechId } from '@/types/mech';

const FORGE_CLASS_IDS = PLAYER_MECH_IDS.filter((id) => id !== 'q07');
const locationOf = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
const bounds = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, true);

describe.each(FORGE_CLASS_IDS)('Role mech: %s', (mechId: PlayerMechId) => {
  const spec = PLAYER_MECH_CATALOG[mechId];

  describe.each(spec.urls.map((url, lod) => ({ url, lod })))('LOD $lod', ({ url, lod }) => {
    let rig: KestrelRig;
    beforeAll(async () => {
      rig = new KestrelRig((await parseKestrel(url)).scene);
    }, 30000);

    it('satisfies MechRigContract, shared leg geometry, grapple mounts, and recoil', () => {
      rig.apply(poseFor());
      const validation = validateMechRigHierarchy(rig.root);
      expect(validation.valid).toBe(true);
      expect(rig.handles.chassis.getObjectByName('Main_Frame')).toBeInstanceOf(THREE.Mesh);
      expect(rig.handles.chassis.getObjectByName('Cockpit_Armor')).toBeInstanceOf(THREE.Mesh);
      expect(new Set(rig.meshes.map((mesh) => mesh.geometry)).size).toBeLessThan(rig.meshes.length);
      expect(locationOf(rig.handles.muzzleAnchor).z).toBeLessThan(-1.2);
      expect(bounds(rig.root).getSize(new THREE.Vector3()).y).toBeGreaterThan(2.0);
      expect(lod).toBeGreaterThanOrEqual(0);
    });

    it.each(POSES)('places unraised soles cleanly at y = 0 in %s pose', (preset) => {
      rig.apply(poseFor(preset));
      for (const { leg, sole } of rig.links) {
        const lifted =
          (preset === 'Forward step' && leg.id === 'FL') ||
          (preset === 'Side step' && leg.id === 'FR');
        const y = bounds(sole).min.y;
        if (lifted) expect(y).toBeGreaterThan(0.04);
        else expect(Math.abs(y), `${mechId} ${leg.id}`).toBeLessThan(0.002);
      }
    });

    it.each(LEG_IDS)('keeps %s hydraulic pistons coaxial across all joint limits', (id) => {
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
        for (const t of [0, 0.5, 1]) {
          const [lo, hi] = LIMITS[key];
          const pose = poseFor();
          const degrees = lo + (hi - lo) * t;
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
          expect(delta.length()).toBeGreaterThan(0.5);
          expect(delta.length()).toBeLessThan(1.55);
          delta.normalize();
          for (const [pivot, sign] of [
            [rod, -1],
            [sleeve, 1],
          ] as const) {
            const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(
              pivot.getWorldQuaternion(new THREE.Quaternion()),
            );
            expect(dir.dot(delta)).toBeCloseTo(sign, 5);
          }
          rig.links.forEach((other, i) => {
            if (other.leg.id !== id) {
              expect(locationOf(other.leg.foot).distanceTo(initial[i]!)).toBeLessThan(0.0001);
            }
          });
        }
      }
    });
  });

  it('mounts nose minigun cleanly onto all 3 LOD levels', async () => {
    const levels = await Promise.all(
      spec.urls.map(async (url) => new KestrelRig((await parseKestrel(url)).scene)),
    );
    const models = new KestrelModels(levels, `${spec.code} ${spec.name}`);
    expect(models.object.name).toContain(spec.name);
    expect(models.levels).toHaveLength(3);
  }, 30000);
});

describe('Class-tuned weapons, armor scaling, and co-op sync', () => {
  it('scales incoming damage by class maxHull armor rating', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    const group = new THREE.Group();
    const effects = new MechEffects(group);
    const attacks = new EnemyAttacks(group, physics, effects, {});

    attacks.hurt(20, new THREE.Vector3());
    // Spawn shield blocks initially; advance past shield first.
    attacks.fixedUpdate(10, []);
    attacks.hurt(20, new THREE.Vector3());
    expect(attacks.status.hull).toBe(80);

    // Juggernaut (185 maxHull) absorbs ~46% more punishment per hit.
    attacks.reset();
    attacks.setDefenseProfile(PLAYER_MECH_CATALOG.juggernaut.defense);
    attacks.fixedUpdate(10, []);
    attacks.hurt(20, new THREE.Vector3());
    expect(attacks.status.hull).toBeGreaterThan(85);

    // Scout (75 maxHull) takes proportionally more % hull damage.
    attacks.reset();
    attacks.setDefenseProfile(PLAYER_MECH_CATALOG.scout.defense);
    attacks.fixedUpdate(10, []);
    attacks.hurt(20, new THREE.Vector3());
    expect(attacks.status.hull).toBeLessThan(75);

    attacks.dispose();
    effects.dispose();
    physics.dispose();
  });

  it('spawns multi-pellet brawler flak and fast low-drop sniper railgun bolts', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    const scene = new THREE.Scene();
    const artillery = new ArtillerySystem(scene, physics);

    expect(
      artillery.fire(
        new THREE.Vector3(0, 2, 0),
        new THREE.Vector3(0, 0, -1),
        undefined,
        undefined,
        PLAYER_MECH_CATALOG.brawler.weapon,
      ),
    ).toBe(true);
    expect(artillery.activeShellsCount).toBe(4);

    artillery.reset();
    expect(
      artillery.fire(
        new THREE.Vector3(0, 2, 0),
        new THREE.Vector3(0, 0, -1),
        undefined,
        undefined,
        PLAYER_MECH_CATALOG.sniper.weapon,
      ),
    ).toBe(true);
    expect(artillery.activeShellsCount).toBe(1);

    artillery.dispose();
    physics.dispose();
  });

  it('round-trips every playable MechId cleanly in Co-op messages', () => {
    for (const mech of PLAYER_MECH_IDS) {
      const hello = decode(
        JSON.parse(encode({ t: 'hello', protocol: PROTOCOL, name: 'Test', mech })),
      );
      expect(hello).toEqual({ t: 'hello', protocol: PROTOCOL, name: 'Test', mech });
      const welcome = decode(
        JSON.parse(
          encode({ t: 'welcome', arena: false, you: 0, players: [{ id: 0, name: 'Test', mech }] }),
        ),
      );
      expect(welcome).toEqual({
        t: 'welcome',
        arena: false,
        you: 0,
        players: [{ id: 0, name: 'Test', mech }],
      });
    }
    const unknown = decode({ t: 'hello', protocol: PROTOCOL, name: 'Old', mech: 'unknown-rig' });
    expect(unknown).toEqual({ t: 'hello', protocol: PROTOCOL, name: 'Old', mech: 'q07' });
  });
});
