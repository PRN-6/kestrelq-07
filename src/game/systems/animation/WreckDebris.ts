import * as THREE from 'three';

interface Shard {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly rotation: THREE.Quaternion;
  readonly axis: THREE.Vector3;
  readonly size: THREE.Vector3;
  spin: number;
  resting: boolean;
}

const COLORS = ['#3a4650', '#1d2226', '#8f8672', '#4a3626'] as const;
const turn = new THREE.Quaternion();
const matrix = new THREE.Matrix4();

/** Torn plating thrown out when a machine dies. It lands and stays there. */
export class WreckDebris {
  readonly mesh: THREE.InstancedMesh;
  private readonly shards: Shard[] = [];
  private readonly capacity: number;
  private next = 0;
  private moving = false;

  constructor(
    parent: THREE.Object3D,
    private readonly groundY: (x: number, z: number, fromY: number) => number,
    private readonly random: () => number,
    capacity = 112,
  ) {
    this.capacity = capacity;
    // A bent, tapered offcut: light enough to draw by the hundred.
    const geometry = new THREE.BoxGeometry(1, 0.16, 0.62, 2, 1, 1);
    const p = geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setY(i, p.getY(i) + x * x * 0.5);
      p.setZ(i, p.getZ(i) * (x > 0.1 ? 0.35 : 1) + (x < -0.1 ? 0.12 : 0));
    }
    geometry.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.35 }),
      capacity,
    );
    this.mesh.name = 'Torn armour plates';
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  get count(): number {
    return this.mesh.count;
  }

  scatter(from: THREE.Vector3, push: THREE.Vector3, scale: number, pieces: number): void {
    const rnd = this.random;
    for (let n = 0; n < pieces; n++) {
      const i = this.next;
      this.next = (i + 1) % this.capacity;
      const a = rnd() * Math.PI * 2,
        speed = 2.2 + rnd() * 5.5;
      const s = (0.14 + rnd() * rnd() * 0.5) * scale;
      this.shards[i] = {
        position: from
          .clone()
          .add(new THREE.Vector3(Math.cos(a), 0.2, Math.sin(a)).multiplyScalar(0.6 * scale)),
        velocity: new THREE.Vector3(
          Math.cos(a) * speed + push.x * 3,
          3 + rnd() * 6,
          Math.sin(a) * speed + push.z * 3,
        ),
        rotation: new THREE.Quaternion().setFromEuler(
          new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
        ),
        axis: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(),
        size: new THREE.Vector3(s, s * (0.6 + rnd() * 0.6), s * (0.6 + rnd() * 0.8)),
        spin: 5 + rnd() * 13,
        resting: false,
      };
      this.mesh.setColorAt(i, new THREE.Color(COLORS[Math.floor(rnd() * COLORS.length)]));
      this.mesh.count = Math.max(this.mesh.count, i + 1);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.moving = true;
  }

  update(dt: number): void {
    if (!this.moving) return;
    const step = Math.min(dt, 1 / 30);
    this.moving = false;
    this.shards.forEach((shard, i) => {
      if (!shard.resting) {
        this.moving = true;
        shard.velocity.y -= 9.81 * step;
        shard.position.addScaledVector(shard.velocity, step);
        shard.rotation.premultiply(turn.setFromAxisAngle(shard.axis, shard.spin * step));
        const floor =
          this.groundY(shard.position.x, shard.position.z, shard.position.y + 1.2) +
          shard.size.y * 0.1;
        if (shard.position.y <= floor) {
          shard.position.y = floor;
          if (Math.abs(shard.velocity.y) < 1.4) {
            shard.resting = true;
            // Settle flat with the heading it landed with.
            const heading = new THREE.Euler().setFromQuaternion(shard.rotation, 'YXZ').y;
            shard.rotation.setFromEuler(
              new THREE.Euler((this.random() - 0.5) * 0.35, heading, (this.random() - 0.5) * 0.35),
            );
          } else {
            shard.velocity.y *= -0.28;
            shard.velocity.x *= 0.5;
            shard.velocity.z *= 0.5;
            shard.spin *= 0.45;
          }
        }
      }
      this.mesh.setMatrixAt(i, matrix.compose(shard.position, shard.rotation, shard.size));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.shards.length = 0;
    this.next = 0;
    this.mesh.count = 0;
    this.moving = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
