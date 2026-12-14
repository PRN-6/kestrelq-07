import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { disposeObject3D } from '@/utils/dispose';
import { fieldMap, HALF, heightAt, noise, ridgeHeight, SIZE } from './Valley';
import { GroundSurface } from './GroundSurface';
import { TerrainRelief, cell, cells, type GridRegion } from './TerrainRelief';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { Weather } from '@/game/rendering/Weather';
import { Rain, RainCover } from '../environments/Rain';
import { litter } from './Litter';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AlderBend, bankColliders, placement } from '../roadside/AlderBend';
import { loadRoadsideBank } from '../roadside/RoadsideAssets';
import { RoadsideEcosystem } from '../roadside/RoadsideEcosystem';
import { Grass } from './Grass';
import { MudSpray } from './Footprints';
import type { FootPlant } from '@/game/systems/locomotion/QuadrupedLocomotionSystem';

// Powers of two keep Rapier rays accurate on heightfield grid lines.
const divisions = 256;
const span = divisions * cell;
const patchScale = { x: span, y: 1, z: span };
const patchFlags = RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES;

export class SandboxTerrain {
  private readonly relief = new TerrainRelief();
  private readonly patches: { u: number; v: number; collider: RAPIER.Collider }[] = [];
  readonly group = new THREE.Group();
  private readonly field = fieldMap();
  readonly surface: GroundSurface;
  readonly grass: Grass;
  readonly rain: Rain;
  readonly cover = new RainCover();
  private readonly spray = new MudSpray();
  private readonly bank?: AlderBend;
  private ecosystem?: RoadsideEcosystem;
  private readonly bankPromise?: Promise<GLTF>;
  private readonly body: RAPIER.RigidBody;

  constructor(
    scene: THREE.Scene,
    private readonly physicsWorld: PhysicsWorld,
    readonly weather = new Weather(),
  ) {
    this.group.name = 'Vesper Crossing • valley floor';
    const world = physicsWorld.world;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (let u = 0; u < cells; u += divisions) {
      for (let v = 0; v < cells; v += divisions) {
        const surface = RAPIER.ColliderDesc.heightfield(
          divisions,
          divisions,
          this.relief.patch(u, v, divisions),
          patchScale,
          patchFlags,
        )
          .setTranslation(u * cell - HALF + span / 2, 0, v * cell - HALF + span / 2)
          .setCollisionGroups(COLLISION_GROUPS.TERRAIN)
          .setFriction(0.84);
        this.patches.push({ u, v, collider: world.createCollider(surface, this.body) });
      }
    }
    for (const s of [-1, 1]) {
      for (const horizontal of [false, true]) {
        const reach = HALF - 1;
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(horizontal ? HALF : 1, 72, horizontal ? 1 : HALF)
            .setTranslation(horizontal ? 0 : s * reach, 40, horizontal ? s * reach : 0)
            .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT),
          this.body,
        );
      }
    }
    this.surface = new GroundSurface(this.relief, this.field, weather, this.cover.texture);
    this.rain = new Rain(weather, this.surface.grid, this.cover);
    this.group.add(this.rain.mesh);
    this.grass = new Grass(this.surface, this.field);
    this.group.add(this.surface.base, this.surface.detail, this.spray.mesh, this.grass.mesh);
    const scatter = [true, false].map((leaf) =>
      litter(this.surface, this.field, this.grass.focus, leaf),
    );
    this.group.add(...scatter);
    if (typeof CanvasRenderingContext2D !== 'undefined') {
      this.bankPromise = loadRoadsideBank('/assets/roadside/bank.glb');
      this.bank = new AlderBend({
        weather,
        heightAt,
        tracks: this.surface.tracks,
        bankPromise: this.bankPromise,
      });
      this.group.add(this.bank.root);
    }
    for (const [x, z, r, h] of bankColliders) {
      const u = placement.x + x,
        v = placement.z + z;
      world.createCollider(
        RAPIER.ColliderDesc.cylinder(h / 2, r)
          .setTranslation(u, heightAt(u, v) + h / 2, v)
          .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT),
        this.body,
      );
    }
    this.buildRidgelines();
    for (const cover of [this.surface.detail, this.grass.mesh, ...scatter])
      cover.layers.set(GROUND_COVER_LAYER);
    scene.add(this.group);
  }

  attachRoadsideEcosystem(isClearOfScenery: (x: number, z: number, radius: number) => boolean) {
    if (this.ecosystem || typeof CanvasRenderingContext2D === 'undefined') {
      return;
    }
    this.ecosystem = new RoadsideEcosystem({
      weather: this.weather,
      heightAt,
      isClearOfScenery,
      physicsWorld: this.physicsWorld,
      tracks: this.surface.tracks,
      bankPromise: this.bankPromise,
    });
    this.group.add(this.ecosystem.root);
  }

  crater(point: THREE.Vector3, size: number) {
    this.syncRelief(this.relief.carve(point, size));
  }

  private syncRelief(area?: GridRegion) {
    if (!area) return;
    this.surface.refresh(area);
    for (const { u, v, collider } of this.patches) {
      if (area.x1 < u || area.z1 < v || area.x0 > u + divisions || area.z0 > v + divisions)
        continue;
      const samples = this.relief.patch(u, v, divisions);
      collider.setShape(
        new RAPIER.Heightfield(divisions, divisions, samples, patchScale, patchFlags),
      );
    }
  }

  plant(contact: FootPlant) {
    this.surface.tracks.add(contact);
    this.spray.spawn(contact);
    this.bank?.plant(contact);
    this.ecosystem?.plant(contact);
  }
  plantPoolRipple(x: number, z: number, pressure: number) {
    const contact = { x, z, pressure };
    this.bank?.plant(contact);
    this.ecosystem?.plant(contact);
  }
  update(position: THREE.Vector3, dt: number) {
    this.rain.update();
    this.surface.follow(position.x, position.z);
    this.grass.update(position.x, position.z, dt);
    this.spray.update(dt);
    this.bank?.update(position, dt);
    this.ecosystem?.update(position, dt);
  }
  reset() {
    this.syncRelief(this.relief.reset());
    this.surface.tracks.reset();
    this.spray.reset();
    this.bank?.reset();
    this.ecosystem?.reset();
  }

  private buildRidgelines() {
    // A square inner apron seals the edge of the world. Nonconcentric silhouettes
    // at increasing distances keep the industrial valley enclosed from every side.
    const low = new THREE.Color('#41422e'),
      high = new THREE.Color('#4a4c46');
    const ridgeMat = this.ridgeMaterial();
    // Bound each section independently so the far side can be culled.
    const steps = cells,
      intervals = 128;
    for (let start = 0; start < steps * 4; start += intervals) {
      const coords: number[] = [],
        tints: number[] = [],
        faces: number[] = [];
      for (let j = 0; j <= 32; j++) {
        for (let column = 0; column <= intervals; column++) {
          const i = start + column;
          // The inner ring uses the same vertices and subdivisions as the terrain.
          const t = ((i % steps) * SIZE) / steps - HALF;
          const side = Math.floor(i / steps) % 4;
          const u = [HALF, -t, -HALF, t][side]!,
            v = [t, HALF, -t, -HALF][side]!;
          const distance = j * 6;
          const scale = 1 + distance / Math.hypot(u, v);
          const x = u * scale,
            z = v * scale;
          const y = ridgeHeight(x, z);
          const strata = noise(x * 0.21, z * 0.21);
          const color = low
            .clone()
            .lerp(high, Math.min(1, distance / 98))
            .multiplyScalar(0.58 + 0.63 * strata);
          coords.push(x, y, z);
          tints.push(color.r, color.g, color.b);
          const k = j * (intervals + 1) + column;
          if (column && j)
            faces.push(k - intervals - 2, k - 1, k, k - intervals - 2, k, k - intervals - 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
      g.setIndex(faces);
      g.computeVertexNormals();
      const ridge = new THREE.Mesh(g, ridgeMat);
      ridge.name = 'Distant escarpments';
      this.group.add(ridge);
    }
  }
  private ridgeMaterial() {
    const ridgeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: false,
      roughness: 0.95,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    ridgeMat.onBeforeCompile = (shader) => {
      shader.uniforms.field = { value: this.field };
      shader.vertexShader =
        'varying vec3 vRidgePos;\nvarying vec3 vRidgeUp;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvRidgePos=position;\nvRidgeUp=normal;',
        );
      shader.fragmentShader =
        'uniform sampler2D field;\nvarying vec3 vRidgePos;\nvarying vec3 vRidgeUp;\n' +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            /* glsl */ `
          #include <color_fragment>
          vec3 q=vRidgePos;
          vec3 broad=texture2D(field,q.xz*.0061).rgb;
          vec3 crag=texture2D(field,q.xz*.031+broad.rg*.1).rgb;
          // Cliff faces use a vertical projection, so the rock does not smear.
          vec2 wall=vec2(q.x-q.z,q.y*1.35);
          vec3 cliff=texture2D(field,wall*.021).rgb;
          vec3 chunk=texture2D(field,wall*.083).rgb;
          float steep=1.-normalize(vRidgeUp).y;
          float rough=crag.r*.5+cliff.r*.5;
          float rockMask=smoothstep(.17,.36,steep+(rough-.5)*.42+smoothstep(34.,72.,q.y)*.2);
          // Tilted sediment layers break up the cliffs.
          float bed=q.y*.23+(q.x+q.z)*.018+cliff.r*2.1;
          float layer=texture2D(field,vec2(bed*.11,.37)).r*.6+texture2D(field,vec2(bed*.43,.81)).g*.4;
          vec3 rock=mix(vec3(.052,.054,.058),vec3(.2,.187,.168),smoothstep(.28,.72,layer*.62+chunk.r*.38));
          rock*=.62+.62*smoothstep(.25,.7,chunk.r*.6+cliff.g*.4);
          vec3 turf=mix(vec3(.052,.058,.026),vec3(.135,.112,.058),broad.r*.7+crag.g*.5);
          turf*=.7+.5*crag.r;
          vec3 ground=mix(turf,rock,rockMask);
          ground=mix(ground,rock*1.15,smoothstep(46.,66.,q.y+rough*16.));
          float snow=smoothstep(50.,68.,q.y+(rough-.5)*34.)*smoothstep(.62,.3,steep+(chunk.r-.5)*.5);
          ground=mix(ground,vec3(.6,.66,.74)*(.9+.14*crag.b),snow*.94);
          // Keep the seam with the playable valley floor invisible.
          float outside=smoothstep(0.,16.,max(abs(q.x),abs(q.z))-${HALF.toFixed(1)});
          diffuseColor.rgb=mix(diffuseColor.rgb,ground,outside);
        `,
          )
          .replace(
            '#include <normal_fragment_maps>',
            /* glsl */ `
          #include <normal_fragment_maps>
          float e=.004;
          float n0=texture2D(field,wall*.083).r+texture2D(field,q.xz*.045).r;
          float nx=texture2D(field,wall*.083+vec2(e,0.)).r+texture2D(field,q.xz*.045+vec2(e,0.)).r;
          float ny=texture2D(field,wall*.083+vec2(0.,e)).r+texture2D(field,q.xz*.045+vec2(0.,e)).r;
          vec3 facet=vec3(nx-n0,(ny-n0)*.6,ny-n0)*(1.2+5.*rockMask)*(1.-.7*snow);
          normal=normalize(normal-mat3(viewMatrix)*facet);
        `,
          );
    };
    return ridgeMat;
  }
  dispose() {
    this.group.removeFromParent();
    this.physicsWorld.removeRigidBody(this.body);
    this.field.dispose();
    this.cover.texture.dispose();
    this.bank?.dispose();
    this.ecosystem?.dispose();
    this.surface.dispose();
    this.relief.dispose();
    this.spray.mesh.dispose();
    disposeObject3D(this.group);
  }
}
