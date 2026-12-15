import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import {
  COLLISION_GROUPS,
  CollisionLayer,
  packInteractionGroups,
} from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { Weather } from '@/game/rendering/Weather';
import { weathered } from '@/game/world/environments/Scenery';
import { fieldMap } from '@/game/world/terrain/Valley';
import { disposeObject3D } from '@/utils/dispose';

// A separate yard beyond the valley's heightfields and scenery. Local +Z is the amber end.
export const YARD_Z = 2048;
const WIDTH = 112,
  LENGTH = 152;
const DECK = 6,
  RUN = 28,
  RAMP_WIDTH = 16;
const amber = '#ef872c',
  blue = '#319eb6',
  steel = '#33434b',
  paint = '#e0d7b8';

export function arenaSpawn(seat: number, round: number) {
  const south = (round + seat) % 2 === 1;
  return {
    x: 0,
    y: ENGINE_CONFIG.playerProxy.chassisHoverHeight,
    z: YARD_Z + (south ? 60 : -60),
    yaw: south ? 0 : Math.PI,
  };
}

type Part = { matrix: THREE.Matrix4; color: string };

/** One fixed body carries the entire yard. Decorative panels share two draw calls. */
export class Switchyard {
  readonly group = new THREE.Group();
  private readonly body: RAPIER.RigidBody;
  private readonly parts: Part[] = [];
  private readonly lights: Part[] = [];
  private readonly field = fieldMap();

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    weather = new Weather(),
  ) {
    this.group.name = 'Switchyard · 1v1';
    this.group.position.z = YARD_Z;
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0, YARD_Z),
    );
    this.solid(0, -1, 0, WIDTH, 2, LENGTH);
    this.box(0, -1.02, 0, WIDTH, 2, LENGTH, steel);
    // Concrete slab joints, lane markings and staging boxes.
    for (let i = -7; i < 7; i++) {
      for (let j = -9; j <= 9; j++) {
        const tint = ['#737876', '#777b79', '#707775', '#757978'][
          Math.abs(i * 17 + j * 7 + i * j) % 4
        ]!;
        this.box(i * 8 + 4, -0.12, j * 8, 7.94, 0.24, 7.94, tint);
      }
    }
    for (const side of [-1, 1]) {
      const color = side === 1 ? amber : blue;
      this.perimeter(side, color);
      this.deck(side * 39);
      this.box(0, 0.01, side * 60, 13, 0.02, 10, color);
      this.box(0, 0.024, side * 60, 12.4, 0.02, 9.4, steel);
      for (const x of [-1, 1]) {
        this.box(x * 26, 0.015, side * 39, 0.17, 0.03, 61, paint);
        for (let i = 0; i < 7; i++)
          this.box(x * 27, 0.015, side * (12 + i * 9), 0.34, 0.03, 4, color);
        for (let i = 0; i < 3; i++)
          this.box(
            x * 1.35,
            0.025,
            side * (47 + 2 * i),
            3.2,
            0.035,
            0.44,
            color,
            0,
            -side * x * 0.5,
          );
      }
      // Offset baffles leave a choice of lanes. Rotate by 180° for the other spawn.
      this.cover(0, side * 39, 14, 3.4, 4.8, color);
      this.stencil(side, color);
      this.cover(side * 17, side * 26, 4, 15, 5.4, color);
      this.cover(-side * 16, side * 21, 10, 3, 1.5, color);
      this.cover(side * 8, side * 10, 5, 6, 3.2, steel);
      this.cover(side * 23, -side * 4, 4, 10, 3.9, steel);
      this.cover(-side * 21, side * 48, 7, 4, 2.6, color);
      this.cover(side * 50, side * 26, 7, 5, 4, color);
    }
    this.cover(0, 0, 10, 6, 6.8, '#657078');
    this.batch(this.parts, weathered(this.field, 0.08, 0.85, 'stone', weather, true));
    this.batch(this.lights, new THREE.MeshBasicMaterial({ toneMapped: false }));
    scene.add(this.group);
    this.group.updateMatrixWorld(true);
  }

  private solid(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    boundary = false,
  ) {
    const groups = boundary
      ? packInteractionGroups(CollisionLayer.ENVIRONMENT, CollisionLayer.MECH_BODY)
      : COLLISION_GROUPS.ENVIRONMENT;
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
        .setTranslation(x, y, z)
        .setFriction(0.45)
        .setCollisionGroups(groups),
      this.body,
    );
  }

  private box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    pitch = 0,
    yaw = 0,
    lit = false,
  ) {
    const matrix = new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0))
      .scale(new THREE.Vector3(w, h, d))
      .setPosition(x, y, z);
    (lit ? this.lights : this.parts).push({ matrix, color });
  }

  private batch(parts: Part[], material: THREE.Material) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, parts.length);
    // Keep the valley shader's mud line below the paved yard.
    mesh.geometry.setAttribute(
      'footing',
      new THREE.InstancedBufferAttribute(new Float32Array(parts.length).fill(-3), 1),
    );
    parts.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    mesh.castShadow = mesh.receiveShadow = parts === this.parts;
    this.group.add(mesh);
    parts.length = 0;
  }

  /** Painted route arrows and bay numbers on the two starting walls. */
  private stencil(side: number, color: string) {
    if (typeof CanvasRenderingContext2D === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#202d32';
    ctx.textAlign = 'center';
    ctx.font = '900 165px Bahnschrift, sans-serif';
    ctx.fillText(side === 1 ? '01' : '02', 512, 158);
    ctx.font = 'bold 26px monospace';
    ctx.fillText('S W I T C H Y A R D', 512, 202);
    for (const direction of [-1, 1]) {
      ctx.save();
      ctx.translate(512, 128);
      ctx.scale(direction, 1);
      ctx.fillRect(210, -5, 245, 10);
      for (const x of [320, 396]) {
        ctx.beginPath();
        ctx.moveTo(x, -65);
        ctx.lineTo(x + 65, 0);
        ctx.lineTo(x, 65);
        ctx.lineWidth = 29;
        ctx.strokeStyle = x === 320 ? color : '#202d32';
        ctx.stroke();
      }
      ctx.restore();
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 3),
      new THREE.MeshStandardMaterial({ map, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    sign.position.set(0, 2.25, side * 40.72);
    sign.rotation.y = side === 1 ? 0 : Math.PI;
    sign.receiveShadow = true;
    this.group.add(sign);
  }

  private perimeter(side: number, color: string) {
    const end = side * (LENGTH / 2 + 1),
      edge = side * (WIDTH / 2 + 1);
    this.solid(0, 7, end, WIDTH + 4, 14, 2);
    this.solid(edge, 7, 0, 2, 14, LENGTH);
    // Keep even a grapple launch inside without giving the sky an anchor.
    this.solid(0, 64, end + side, WIDTH + 8, 128, 2, true);
    this.solid(edge + side, 64, 0, 2, 128, LENGTH + 4, true);
    this.box(0, 7, end, WIDTH + 4, 14, 2, '#465158');
    this.box(edge, 7, 0, 2, 14, LENGTH, '#465158');
    for (let i = -9; i <= 9; i++) {
      const z = i * 8;
      this.box(edge - side, 6.1, z, 0.22, 11.8, 7.7, '#70787a');
      this.box(edge - side * 1.14, 7, z, 0.1, 1, 7.7, i === 0 ? paint : i > 0 ? amber : blue);
      this.box(edge - side * 1.14, 12.7, z, 0.1, 0.16, 4, '#ffedbe', 0, 0, true);
      if (i % 4 === 0) {
        // Floodlight towers rise above the retaining wall.
        this.box(edge + side, 10, z, 1.8, 20, 2.4, steel);
        this.box(edge, 19, z, 2, 2.7, 6.6, steel);
        for (const dz of [-2, 0, 2])
          this.box(edge - 1.05 * side, 19, z + dz, 0.16, 1.7, 1.65, '#fff4d4', 0, 0, true);
      }
    }
    for (let i = -6; i <= 6; i++) {
      this.box(i * 8, 6, end - side, 7.65, 11.8, 0.24, '#777c79');
      this.box(i * 8, 7, end - side * 1.2, 7.65, 1, 0.18, color);
    }
    // Shuttered freight gate and illuminated lintel.
    this.box(0, 5.6, end - side * 1.3, 18, 11.2, 0.28, steel);
    for (let i = 0; i < 13; i++)
      this.box(0, 0.4 + 0.72 * i, end - side * 1.5, 15, 0.62, 0.16, '#57636a');
    this.box(0, 10.3, end - side * 1.5, 15, 0.45, 0.24, color, 0, 0, true);
  }

  private cover(x: number, z: number, w: number, d: number, h: number, color: string, base = 0) {
    this.solid(x, base + h / 2, z, w, h, d);
    this.box(x, base + (h - 0.12) / 2, z, w, h - 0.12, d, '#98988d');
    this.box(x, base + 0.22, z, w + 0.1, 0.44, d + 0.1, steel);
    this.box(x, base + h - 0.36, z, w + 0.06, 0.43, d + 0.06, color);
    this.box(x, base + h - 0.06, z, w + 0.08, 0.12, d + 0.08, steel);
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        this.box(
          x + a * (w / 2 - 0.15),
          base + h / 2,
          z + b * (d / 2 - 0.15),
          0.42,
          h + 0.03,
          0.42,
          steel,
        );
        this.box(
          x + a * (w / 2 - 0.15),
          base + h - 0.4,
          z + b * (d / 2 - 0.15),
          0.45,
          0.22,
          0.45,
          '#ffd587',
          0,
          0,
          true,
        );
      }
  }

  private deck(x: number) {
    this.cover(x, 0, RAMP_WIDTH, 36, DECK, '#da9b32');
    this.cover(x, 0, 4, 7, 2.8, steel, DECK);
    for (const side of [-1, 1]) {
      this.box(x + side * 7.4, DECK + 0.02, 0, 0.45, 0.04, 35.9, '#ecaf49');
      for (let i = 0; i < 8; i++)
        this.box(x + side * 5.8, DECK + 0.02, i * 4 - 14, 1.6, 0.04, 0.24, paint);
      this.cover(x - Math.sign(x) * 7, side * 10, 2, 7, 1.4, steel, DECK);
      const z = side * (18 + RUN / 2);
      // Same wedge vertices for the walking surface and its convex physics shape.
      const geometry = new THREE.BoxGeometry(RAMP_WIDTH, 1, RUN);
      const points = geometry.getAttribute('position');
      for (let i = 0; i < points.count; i++) {
        points.setY(i, points.getY(i) < 0 ? -0.12 : DECK * (0.5 - (side * points.getZ(i)) / RUN));
      }
      geometry.computeVertexNormals();
      const ramp = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#59646a' }));
      ramp.position.set(x, 0, z);
      ramp.castShadow = ramp.receiveShadow = true;
      this.group.add(ramp);
      const shape = RAPIER.ColliderDesc.convexHull(new Float32Array(points.array))!;
      this.physics.world.createCollider(
        shape
          .setTranslation(x, 0, z)
          .setFriction(0.45)
          .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT),
        this.body,
      );
      const angle = side * Math.atan(DECK / RUN);
      for (const dx of [-7.4, 7.4])
        this.box(x + dx, DECK / 2 + 0.025, z, 0.45, 0.05, Math.hypot(RUN, DECK), '#ecaf49', angle);
      for (let i = 1; i < 8; i++) {
        this.box(
          x,
          (DECK * i) / 8 + 0.02,
          z + side * RUN * (0.5 - i / 8),
          12,
          0.035,
          0.18,
          paint,
          angle,
        );
      }
    }
  }

  /** Match dust, casings and debris to the same surfaces as the legs. */
  floorAt(x: number, z: number) {
    return (
      this.physics.castRay({ x, y: 16, z }, { x: 0, y: -1, z: 0 }, 17, {
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
      })?.point.y ?? 0
    );
  }

  dispose() {
    this.group.removeFromParent();
    for (const child of this.group.children)
      if (child instanceof THREE.InstancedMesh) child.dispose();
    disposeObject3D(this.group);
    this.field.dispose();
    this.physics.removeRigidBody(this.body);
  }
}
