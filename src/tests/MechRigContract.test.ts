import { describe, expect, it } from 'vitest';
import { buildMechProxyRig } from '@/game/entities/mech/MechProxyBuilder';
import { bindMechRigHandles, validateMechRigHierarchy } from '@/game/entities/mech/MechRigContract';
import * as THREE from 'three';

describe('MechRigContract & MechProxyBuilder', () => {
  it('builds a valid quadrupedal mech proxy adhering to all required pivot names', () => {
    const rig = buildMechProxyRig();
    const validation = validateMechRigHierarchy(rig.root);

    expect(validation.valid).toBe(true);
    expect(validation.missingNodes).toEqual([]);
    expect(Object.keys(rig.legs).sort()).toEqual(['FL', 'FR', 'RL', 'RR']);
    expect(rig.turretPivot.name).toBe('TurretPivot');
  });

  it('rejects incomplete GLTF hierarchies with descriptive missing node list', () => {
    const emptyGroup = new THREE.Group();
    const result = validateMechRigHierarchy(emptyGroup);

    expect(result.valid).toBe(false);
    expect(result.missingNodes).toContain('Chassis');
    expect(result.missingNodes).toContain('TurretPivot');
    expect(result.missingNodes).toContain('Leg_FL_Knee');
    expect(() => bindMechRigHandles(emptyGroup)).toThrow(/missing required hierarchy nodes/i);
  });
});
