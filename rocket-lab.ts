// TEMPORARY dev page for watching Squall salvos. Deleted when the rocket work is done.
import * as THREE from 'three';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import { AssetManager } from '@/game/core/AssetManager';
import { TIDE_CATALOG } from '@/game/entities/enemies/TideCatalog';
import { TideRig } from '@/game/entities/enemies/TideRig';
import { PostProcessing } from '@/game/rendering/PostProcessing';
import { Renderer } from '@/game/rendering/Renderer';
import { Weather } from '@/game/rendering/Weather';
import { ROCKET_INTERVAL, SIEGE_SALVO, TideBarrage } from '@/game/siege/TideBarrage';
import { MechEffects } from '@/game/systems/animation/MechEffects';
import { WreckSmoke } from '@/game/systems/animation/WreckSmoke';

const UP = new THREE.Vector3(0, 1, 0);
const app = document.getElementById('app')!;
const renderer = new Renderer(app);
const post = new PostProcessing(renderer, new Weather());
post.applyQualityConfig(QUALITY_PRESETS.high);
const resize = () => {
  renderer.setSize(innerWidth, innerHeight);
  post.setSize(renderer.width, renderer.height, renderer.effectivePixelRatio);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9fb3c4');
scene.fog = new THREE.Fog('#9fb3c4', 120, 420);
scene.add(new THREE.HemisphereLight('#dfe9f5', '#5a4a36', 1.4));
const sun = new THREE.DirectionalLight('#fff1dc', 3);
sun.position.set(40, 80, 30);
scene.add(sun);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: '#6b6a4a', roughness: 1 }),
);
scene.add(ground);
for (let i = 0; i < 40; i++) {
  const post = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 3, 0.4),
    new THREE.MeshStandardMaterial({ color: '#4a4036' }),
  );
  post.position.set(((i % 8) - 4) * 9, 1.5, -Math.floor(i / 8) * 22 - 10);
  scene.add(post);
}

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);
const group = new THREE.Group();
scene.add(group);
const effects = new MechEffects(group, undefined, () => 0);
const smoke = new WreckSmoke(group, new THREE.Vector3(0.4, 0.8, 0.3));
const barrage = new TideBarrage(
  group,
  { onLand: (at) => effects.impact(at, UP, 1.7, 'earth') },
  smoke,
);

let rig: TideRig | null = null;
const target = new THREE.Vector3(0, 0, -90);
const CAMERAS: Record<string, () => void> = {
  side: () => {
    camera.position.set(13, 3, 3);
    camera.lookAt(-2, 4, -7);
  },
  behind: () => {
    camera.position.set(2.5, 3.6, 9);
    camera.lookAt(0, 6, -20);
  },
  target: () => {
    camera.position.set(16, 3.5, -60);
    camera.lookAt(-2, 9, -88);
  },
  wide: () => {
    camera.position.set(60, 18, -30);
    camera.lookAt(0, 16, -48);
  },
};
let scale = 1;
const queue: { at: number; i: number }[] = [];
let clock = 0;

const lab = {
  fire(count = SIEGE_SALVO, gap = ROCKET_INTERVAL) {
    for (let i = 0; i < count; i++) queue.push({ at: clock + i * gap, i });
  },
  cam(name: string) {
    CAMERAS[name]?.();
  },
  at(x: number, y: number, z: number, lx: number, ly: number, lz: number) {
    camera.position.set(x, y, z);
    camera.lookAt(lx, ly, lz);
  },
  slow(value: number) {
    scale = value;
  },
  get clock() {
    return clock;
  },
};
(window as unknown as { lab: typeof lab }).lab = lab;

function launchOne(i: number) {
  if (!rig) return;
  const to = target.clone().add(new THREE.Vector3((i - 1) * 5, 0, (i % 2) * 6 - 3));
  const from = rig.nextRocketOrigin(new THREE.Vector3());
  if (!barrage.launch(from, to)) return;
  const up = new THREE.Vector3().subVectors(to, from).setY(0).normalize().setY(1.1).normalize();
  effects.tideMuzzle(from, up, 0.45);
}

async function start() {
  const assets = new AssetManager();
  const gltf = await assets.loadGLTF(TIDE_CATALOG.squall.url);
  rig = new TideRig(gltf.scene);
  scene.add(rig.root);
  rig.applyNeutral();
  rig.setTurret(0, 28);
  rig.root.updateMatrixWorld(true);
  resize();
  lab.cam(location.hash.slice(1) || 'side');
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000) * scale;
    last = now;
    clock += dt;
    for (let k = queue.length - 1; k >= 0; k--) {
      if (queue[k]!.at <= clock) {
        launchOne(queue[k]!.i);
        queue.splice(k, 1);
      }
    }
    barrage.fixedUpdate(dt);
    barrage.update(dt);
    effects.update(dt);
    smoke.advance(dt);
    post.render(scene, camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
addEventListener('resize', resize);
void start();
