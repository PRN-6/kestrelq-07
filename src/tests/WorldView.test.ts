// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import { Lighting } from '@/game/rendering/Lighting';
import { Weather } from '@/game/rendering/Weather';
import { updateWorldRoots, WorldView } from '@/game/rendering/WorldView';
import { ShaderRegistry } from '@/game/shaders/ShaderRegistry';
import { LegionDetail } from '@/game/entities/enemies/LegionDetail';

describe('world rendering', () => {
  it('keeps fixed transforms and skips hidden roots while updating moving joints', () => {
    const scene = new THREE.Scene();
    const view = new WorldView();
    const forest = new THREE.Group();
    forest.position.set(40, 0, -120);
    const tree = new THREE.Mesh(new THREE.BoxGeometry(2, 8, 2));
    tree.position.set(3, 4, 1);
    forest.add(tree);
    const joint = new THREE.Group();
    const part = new THREE.Mesh();
    joint.add(part);
    scene.add(forest, joint);
    view.addFixed(forest);
    const treeMatrix = vi.spyOn(tree, 'updateMatrix');
    const partMatrix = vi.spyOn(part, 'updateMatrix');
    joint.visible = false;
    updateWorldRoots(scene);
    expect(partMatrix).not.toHaveBeenCalled();
    joint.visible = true;
    joint.position.y = 6;
    updateWorldRoots(scene);
    expect(part.matrixWorld.elements[13]).toBe(6);
    expect(treeMatrix).not.toHaveBeenCalled();
    expect(new THREE.Vector3().setFromMatrixPosition(tree.matrixWorld).toArray()).toEqual([
      43, 4, -119,
    ]);
  });

  it('keeps rooftops above dense fog and recovers the hidden street as the sky clears', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800);
    const view = new WorldView();
    const street = new THREE.Mesh(new THREE.BoxGeometry(8, 2, 10));
    const tower = new THREE.Mesh(new THREE.BoxGeometry(8, 100, 10));
    street.position.set(0, 1, -340);
    tower.position.set(0, 50, -340);
    view.addFixed(street);
    view.addFixed(tower);
    view.update(camera, camera.position, 0.009, 720);
    expect(street.visible).toBe(false);
    expect(tower.visible).toBe(true);
    expect(view.visible(street.position, 4)).toBe(false);
    view.update(camera, camera.position, 0.0042, 720);
    expect(street.visible).toBe(true);
    expect(view.visible(street.position, 4)).toBe(true);
    expect(view.visible(new THREE.Vector3(0, 1, 300), 4)).toBe(false);
    expect(view.visible(new THREE.Vector3(0, 1, 25), 4)).toBe(true);
  });

  it('restores subpixel details with zoom and retains nearby casters behind the camera', () => {
    const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 800);
    const view = new WorldView();
    const batch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
      2,
    );
    batch.setMatrixAt(0, new THREE.Matrix4());
    batch.setMatrixAt(1, new THREE.Matrix4().makeScale(0.1, 0.1, 0.1));
    batch.position.z = -180;
    batch.castShadow = true;
    view.addFixed(batch, new Float32Array([1.74, 0.174]));
    view.update(camera, camera.position, 0, 720);
    expect(batch.count).toBe(1);
    expect(batch.castShadow).toBe(false);
    camera.zoom = 4;
    camera.updateProjectionMatrix();
    view.update(camera, camera.position, 0, 720);
    expect(batch.count).toBe(2);
    camera.position.z = -200;
    camera.updateMatrixWorld();
    view.update(camera, camera.position, 0, 720);
    expect(batch.castShadow).toBe(true);
    const hull = new THREE.Mesh();
    const bolt = new THREE.Mesh();
    hull.castShadow = true;
    const detail = new LegionDetail([hull, bolt]);
    detail.setShadows(false);
    expect(hull.castShadow).toBe(false);
    detail.setShadows(true);
    expect(hull.castShadow).toBe(true);
    expect(bolt.castShadow).toBe(false);
    detail.dispose();
  });

  it('reuses the sun map until due, with immediate refresh after a jump or preset change', () => {
    const scene = new THREE.Scene();
    const lighting = new Lighting(scene, new ShaderRegistry(), new Weather());
    const sun = lighting.sunLight;
    const eye = new THREE.Vector3(0, 2, 8);
    lighting.updateShadowTarget(new THREE.Vector3(), eye, 0);
    expect(sun.shadow.autoUpdate).toBe(false);
    lighting.prepareShadows(0);
    expect(sun.shadow.needsUpdate).toBe(true);
    sun.shadow.needsUpdate = false;
    lighting.prepareShadows(1 / 60);
    expect(sun.shadow.needsUpdate).toBe(false);
    lighting.prepareShadows(1 / 60);
    expect(sun.shadow.needsUpdate).toBe(true);
    sun.shadow.needsUpdate = false;
    lighting.updateShadowTarget(new THREE.Vector3(150, 0, 0), eye, 0);
    lighting.prepareShadows(0);
    expect(sun.shadow.needsUpdate).toBe(true);
    sun.shadow.needsUpdate = false;
    lighting.applyQualityConfig(QUALITY_PRESETS.medium);
    expect(sun.shadow.needsUpdate).toBe(true);
    lighting.prepareShadows(0);
    sun.shadow.needsUpdate = false;
    lighting.prepareShadows(1 / 30);
    expect(sun.shadow.needsUpdate).toBe(false);
    lighting.prepareShadows(1 / 60);
    expect(sun.shadow.needsUpdate).toBe(true);
    lighting.dispose();
  });
});
