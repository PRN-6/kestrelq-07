import * as THREE from 'three';
import { CABIN_DEPTH } from '@/game/entities/mech/CockpitFinish';
import type { CombatTargetInfo, GrappleState } from '@/types/engine';
import { clamp, radToDeg } from '@/utils/math';

export interface CockpitContact {
  /** Metres to the right of and ahead of the pilot's line of sight. */
  readonly right: number;
  readonly ahead: number;
  readonly alive: boolean;
  readonly marked: boolean;
}

/** Everything the displays show, refreshed by the cockpit every frame. */
export interface CockpitReadings {
  time: number;
  /** View direction and hull direction, radians, counter-clockwise from north. */
  viewYaw: number;
  hullYaw: number;
  speed: number;
  boosting: boolean;
  grounded: boolean;
  /** Front left, front right, rear left, rear right. */
  feet: [boolean, boolean, boolean, boolean];
  contacts: CockpitContact[];
  hostiles: number;
  hostilesTotal: number;
  target: CombatTargetInfo | null;
  range: number | null;
  cannon: number;
  aligned: boolean;
  elevationLimit: boolean;
  gunX: number;
  gunY: number;
  grappleLeft: GrappleState;
  grappleRight: GrappleState;
}

export interface ScreenSpec {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  readonly matrix: readonly number[];
}

const PIXELS_PER_METRE = 1960;
/** The larger displays are laid out on a page this many units high. */
const PAGE = 336;
const RADAR_RANGES = [50, 100, 200, 400, 800] as const;
const SANS = "Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
const MONO = "'Cascadia Mono', Consolas, monospace";
const INK = '#c6dba6';
const DIM = 'rgba(160, 186, 134, 0.4)';
const FAINT = 'rgba(160, 186, 134, 0.16)';
const AMBER = '#f0ac3e';
const RED = '#ff6b47';
const BACK = '#080d09';

const VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vView;
void main() {
  vUv = uv;
  vNormalView = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
  ${CABIN_DEPTH}
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D tScreen;
uniform vec2 uSize;
uniform float uTime, uGain;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vView;
void main() {
  vec3 c = texture2D(tScreen, vUv).rgb;
  // Phosphor rows, a slow refresh bar and the curve of the glass.
  float fine = clamp(1.6 - fwidth(vUv.y * uSize.y) * 0.8, 0.0, 1.0);
  c *= 1.0 - 0.16 * fine * (0.5 + 0.5 * cos(vUv.y * uSize.y * 3.14159));
  c *= 1.0 + 0.05 * smoothstep(0.1, 0.0, abs(fract(vUv.y + uTime * 0.11) - 0.5));
  vec2 edge = smoothstep(vec2(0.0), vec2(10.0) / uSize, min(vUv, 1.0 - vUv));
  c *= edge.x * edge.y * uGain;
  // Daylight from above veils the upper part of the glass.
  float grazing = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vView))), 3.0);
  c += vec3(0.018, 0.021, 0.022) * (0.4 + vUv.y * 0.9) + vec3(0.1, 0.11, 0.12) * grazing;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface Screen {
  readonly context: CanvasRenderingContext2D | null;
  readonly texture: THREE.CanvasTexture;
  readonly material: THREE.ShaderMaterial;
  readonly geometry: THREE.PlaneGeometry;
  readonly draw: (c: CanvasRenderingContext2D, w: number, h: number) => void;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const GRAPPLE_TEXT: Record<GrappleState, string> = {
  ready: 'READY',
  flying: 'FIRED',
  attached: 'LATCH',
  pulling: 'PULL',
  miss: 'MISS',
};

/** The live displays. Each one is a small canvas, and one is redrawn per frame. */
export class CockpitInstruments {
  readonly group = new THREE.Group();
  readonly readings: CockpitReadings = {
    time: 0,
    viewYaw: 0,
    hullYaw: 0,
    speed: 0,
    boosting: false,
    grounded: true,
    feet: [true, true, true, true],
    contacts: [],
    hostiles: 0,
    hostilesTotal: 0,
    target: null,
    range: null,
    cannon: 1,
    aligned: true,
    elevationLimit: false,
    gunX: 0,
    gunY: 0,
    grappleLeft: 'ready',
    grappleRight: 'ready',
  };
  private readonly screens: Screen[] = [];
  private next = 0;
  private radarRange = 100;

  constructor(
    specs: readonly ScreenSpec[],
    private readonly unit: string,
    time: { value: number },
    private readonly mainGun: string,
  ) {
    this.group.name = 'Cockpit_Displays';
    const painters: Record<string, Screen['draw']> = {
      radar: (c, w, h) => this.drawRadar(c, w, h),
      gun: (c, w) => this.drawGun(c, w),
      frame: (c, w) => this.drawFrame(c, w),
      heading: (c, w, h) => this.drawHeading(c, w, h),
    };
    for (const spec of specs) {
      const draw = painters[spec.name];
      if (!draw) continue;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(spec.w * PIXELS_PER_METRE);
      canvas.height = Math.round(spec.h * PIXELS_PER_METRE);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      const material = new THREE.ShaderMaterial({
        name: 'Cockpit_Display',
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          tScreen: { value: texture },
          uSize: { value: new THREE.Vector2(canvas.width, canvas.height) },
          uTime: time,
          uGain: { value: 1.15 },
        },
      });
      const geometry = new THREE.PlaneGeometry(spec.w, spec.h);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'Display_' + spec.name;
      mesh.applyMatrix4(new THREE.Matrix4().fromArray(spec.matrix));
      this.group.add(mesh);
      // Environments without canvas drawing keep dark but harmless screens.
      let context: CanvasRenderingContext2D | null;
      try {
        context = canvas.getContext('2d', { alpha: false });
      } catch {
        context = null;
      }
      this.screens.push({ context, texture, material, geometry, draw });
    }
  }

  /** Redraws one display, or all of them when the cabin has just been entered. */
  refresh(all = false): void {
    const count = all ? this.screens.length : 1;
    for (let i = 0; i < count; i++) {
      const screen = this.screens[this.next];
      this.next = (this.next + 1) % Math.max(1, this.screens.length);
      if (!screen?.context) continue;
      const { canvas } = screen.context;
      const scale = canvas.height > 100 ? canvas.height / PAGE : 1;
      const width = canvas.width / scale;
      const height = canvas.height / scale;
      screen.context.setTransform(scale, 0, 0, scale, 0, 0);
      screen.context.globalAlpha = 1;
      screen.context.fillStyle = BACK;
      screen.context.fillRect(0, 0, width, height);
      screen.draw(screen.context, width, height);
      screen.texture.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const screen of this.screens) {
      screen.texture.dispose();
      screen.material.dispose();
      screen.geometry.dispose();
    }
    this.screens.length = 0;
    this.group.removeFromParent();
  }

  private text(
    c: CanvasRenderingContext2D,
    value: string,
    x: number,
    y: number,
    size: number,
    color = INK,
    align: CanvasTextAlign = 'left',
    font = SANS,
  ): void {
    c.font = `600 ${size}px ${font}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(value, x, y);
  }

  /** Zooms so the closest threats fill the scope, without flickering between steps. */
  private chooseRange(): number {
    const near = this.readings.contacts
      .filter((contact) => contact.alive)
      .map((contact) => Math.hypot(contact.right, contact.ahead))
      .sort((a, b) => a - b);
    const reach = near[Math.min(2, near.length - 1)] ?? 0;
    if (reach > this.radarRange || reach < this.radarRange * 0.4)
      this.radarRange = RADAR_RANGES.find((step) => reach < step * 0.95) ?? 800;
    return this.radarRange;
  }

  private drawRadar(c: CanvasRenderingContext2D, w: number, h: number): void {
    const r = this.readings;
    const range = this.chooseRange();
    const cx = w * 0.5;
    const cy = h * 0.6;
    const radius = h * 0.52;
    const sweep = r.time * 1.7;

    // The sweep leaves a fading trail behind it.
    for (let i = 0; i < 26; i++) {
      c.beginPath();
      c.moveTo(cx, cy);
      c.arc(cx, cy, radius, sweep - (i + 1) * 0.035, sweep - i * 0.035);
      c.fillStyle = `rgba(150, 190, 110, ${(0.2 * (1 - i / 26)).toFixed(3)})`;
      c.fill();
    }
    c.lineWidth = 2;
    c.strokeStyle = DIM;
    for (const ring of [1, 2 / 3, 1 / 3]) {
      c.beginPath();
      c.arc(cx, cy, radius * ring, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = FAINT;
    }
    // What the windscreen covers.
    c.strokeStyle = DIM;
    c.setLineDash([7, 7]);
    c.beginPath();
    for (const side of [-1, 1]) {
      c.moveTo(cx + side * Math.sin(0.12) * 18, cy - 18);
      c.lineTo(cx + side * Math.sin(0.62) * radius, cy - Math.cos(0.62) * radius);
    }
    c.stroke();
    c.setLineDash([]);
    // Compass points ride around the rim.
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + r.viewYaw;
      const x = Math.sin(a);
      const y = -Math.cos(a);
      c.strokeStyle = i % 3 ? DIM : INK;
      c.beginPath();
      c.moveTo(cx + x * radius * 0.95, cy + y * radius * 0.95);
      c.lineTo(cx + x * radius, cy + y * radius);
      c.stroke();
      if (i % 3 === 0)
        this.text(
          c,
          'NESW'[i / 3]!,
          cx + x * radius * 0.87,
          cy + y * radius * 0.87,
          21,
          DIM,
          'center',
        );
    }

    for (const contact of r.contacts) {
      const distance = Math.hypot(contact.right, contact.ahead);
      const scale = Math.min(1, range / Math.max(1, distance)) / range;
      const x = cx + contact.right * scale * radius;
      const y = cy - contact.ahead * scale * radius;
      if (!contact.alive) {
        c.strokeStyle = DIM;
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x - 6, y - 6);
        c.lineTo(x + 6, y + 6);
        c.moveTo(x + 6, y - 6);
        c.lineTo(x - 6, y + 6);
        c.stroke();
        continue;
      }
      // Blips flare as the sweep crosses them.
      const behind = (((sweep - Math.atan2(y - cy, x - cx)) % 6.2832) + 6.2832) % 6.2832;
      c.globalAlpha = 0.45 + 0.55 * Math.exp(-behind * 0.7);
      c.fillStyle = contact.marked ? AMBER : RED;
      c.beginPath();
      if (distance > range) {
        const a = Math.atan2(y - cy, x - cx);
        c.moveTo(x + Math.cos(a) * 12, y + Math.sin(a) * 12);
        c.lineTo(x + Math.cos(a + 2.4) * 11, y + Math.sin(a + 2.4) * 11);
        c.lineTo(x + Math.cos(a - 2.4) * 11, y + Math.sin(a - 2.4) * 11);
      } else c.arc(x, y, 8, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
      if (contact.marked) {
        c.strokeStyle = AMBER;
        c.lineWidth = 3;
        c.strokeRect(x - 15, y - 15, 30, 30);
      }
    }

    // Own hull, turned the way the legs face.
    c.save();
    c.translate(cx, cy);
    c.rotate(r.viewYaw - r.hullYaw);
    c.fillStyle = INK;
    c.beginPath();
    c.moveTo(0, -15);
    c.lineTo(9, 10);
    c.lineTo(0, 5);
    c.lineTo(-9, 10);
    c.fill();
    c.restore();

    this.text(c, 'SCAN', 18, 26, 22, DIM);
    this.text(c, range + ' M', 18, 52, 24);
    this.text(c, 'HOSTILE', w - 18, 26, 22, DIM, 'right');
    const color = r.hostiles > 0 ? RED : INK;
    this.text(c, `${r.hostiles}/${r.hostilesTotal}`, w - 18, 56, 34, color, 'right', MONO);
  }

  private drawGun(c: CanvasRenderingContext2D, w: number): void {
    const r = this.readings;
    const ready = r.cannon >= 0.99;
    this.text(c, this.mainGun, 20, 30, 26);
    this.text(c, ready ? 'READY' : 'LOADING', w - 20, 30, 26, ready ? INK : AMBER, 'right');
    // Reload ladder.
    const cells = 14;
    const pitch = (w - 40) / cells;
    for (let i = 0; i < cells; i++) {
      c.fillStyle = r.cannon * cells >= i + 0.999 || ready ? (ready ? INK : AMBER) : FAINT;
      c.fillRect(20 + i * pitch, 52, pitch - 5, 16);
    }

    this.text(c, 'RANGE', 20, 98, 20, DIM);
    const far = r.range === null ? '---' : String(r.range).padStart(3, '0');
    this.text(c, far, 16, 144, 74, r.range === null ? DIM : INK, 'left', MONO);
    this.text(c, 'M', 158, 160, 26, DIM);

    // Where the barrel points against the line of sight.
    const bx = w - 78;
    const by = 134;
    c.lineWidth = 2;
    c.strokeStyle = DIM;
    c.strokeRect(bx - 50, by - 44, 100, 88);
    c.beginPath();
    c.moveTo(bx - 50, by);
    c.lineTo(bx + 50, by);
    c.moveTo(bx, by - 44);
    c.lineTo(bx, by + 44);
    c.strokeStyle = FAINT;
    c.stroke();
    c.lineWidth = 4;
    c.strokeStyle = r.aligned ? INK : AMBER;
    c.beginPath();
    c.arc(bx + clamp(r.gunX / 5, -40, 40), by + clamp(r.gunY / 5, -34, 34), 9, 0, Math.PI * 2);
    c.stroke();
    if (r.elevationLimit) this.text(c, 'ELV LIMIT', bx, by + 62, 18, AMBER, 'center');

    c.fillStyle = FAINT;
    c.fillRect(20, 212, w - 40, 2);
    if (r.target) {
      const hurt = r.target.integrityRatio;
      this.text(c, r.target.name.toUpperCase(), 20, 242, 32, RED);
      this.text(c, Math.round(hurt * 100) + '%', w - 70, 242, 32, INK, 'right', MONO);
      c.fillStyle = FAINT;
      c.fillRect(20, 268, w - 40, 20);
      c.fillStyle = hurt > 0.5 ? RED : AMBER;
      c.fillRect(20, 268, (w - 40) * hurt, 20);
      this.text(c, 'TARGET INTEGRITY', 20, 310, 18, DIM);
    } else {
      this.text(c, 'NO TARGET', 20, 244, 30, DIM);
      this.text(c, 'HOLD SIGHT ON HOSTILE', 20, 284, 18, DIM);
    }
  }

  private drawFrame(c: CanvasRenderingContext2D, w: number): void {
    const r = this.readings;
    this.text(c, this.unit, 20, 30, 26);
    const state = !r.grounded ? 'AIRBORNE' : r.boosting ? 'BOOST' : r.speed > 0.4 ? 'WALK' : 'HOLD';
    this.text(c, state, w - 20, 30, 26, r.boosting || !r.grounded ? AMBER : INK, 'right');

    // The machine from above: legs light up while they carry weight.
    const cx = 138;
    const cy = 188;
    const legs = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const;
    legs.forEach(([sx, sy], i) => {
      const down = r.feet[i as 0 | 1 | 2 | 3];
      c.strokeStyle = down ? INK : DIM;
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(cx + sx * 24, cy + sy * 24);
      c.lineTo(cx + sx * 64, cy + sy * 38);
      c.lineTo(cx + sx * 90, cy + sy * 82);
      c.stroke();
      c.fillStyle = down ? INK : BACK;
      c.lineWidth = 4;
      c.beginPath();
      c.arc(cx + sx * 90, cy + sy * 82, 12, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    });
    c.fillStyle = BACK;
    c.strokeStyle = INK;
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(cx - 20, cy - 48);
    c.lineTo(cx + 20, cy - 48);
    c.lineTo(cx + 34, cy - 10);
    c.lineTo(cx + 28, cy + 43);
    c.lineTo(cx - 28, cy + 43);
    c.lineTo(cx - 34, cy - 10);
    c.closePath();
    c.fill();
    c.stroke();
    c.save();
    c.translate(cx, cy);
    c.rotate(r.hullYaw - r.viewYaw);
    c.fillStyle = r.cannon >= 0.99 ? AMBER : DIM;
    c.fillRect(-5, -92, 10, 96);
    c.fillRect(-13, -10, 26, 26);
    c.restore();

    this.text(c, 'SPEED', 270, 76, 20, DIM);
    this.text(c, r.speed.toFixed(1), w - 72, 122, 74, INK, 'right', MONO);
    this.text(c, 'M/S', w - 20, 138, 22, DIM, 'right');

    const cables: [string, GrappleState, number][] = [
      ['CABLE L', r.grappleLeft, 184],
      ['CABLE R', r.grappleRight, 252],
    ];
    for (const [label, status, y] of cables) {
      const width = w - 20 - 270;
      const busy = status === 'attached' || status === 'pulling' || status === 'flying';
      c.lineWidth = 3;
      c.strokeStyle = status === 'miss' ? RED : busy ? AMBER : DIM;
      c.strokeRect(270, y, width, 56);
      if (status === 'attached' || status === 'pulling') {
        c.fillStyle = 'rgba(240, 172, 62, 0.2)';
        c.fillRect(270, y, width, 56);
      }
      this.text(c, label, 282, y + 29, 20, DIM);
      const color = status === 'miss' ? RED : busy ? AMBER : INK;
      this.text(c, GRAPPLE_TEXT[status], w - 32, y + 29, 30, color, 'right');
    }
  }

  private drawHeading(c: CanvasRenderingContext2D, w: number, h: number): void {
    const r = this.readings;
    const heading = ((-radToDeg(r.viewYaw) % 360) + 360) % 360;
    const scale = w / 110;
    const first = Math.ceil((heading - 58) / 5) * 5;
    for (let d = first; d < heading + 58; d += 5) {
      const x = w / 2 + (d - heading) * scale;
      const name = ((d % 360) + 360) % 360;
      const long = name % 15 === 0;
      c.fillStyle = long ? INK : DIM;
      c.fillRect(x - 1.5, h - (long ? 14 : 8), 3, long ? 14 : 8);
      // Nothing is printed under the read-out in the middle.
      if (long && Math.abs(x - w / 2) > 60 && x > 24 && x < w - 24) {
        const point = name % 45 === 0 ? COMPASS[name / 45] : undefined;
        this.text(
          c,
          point ?? String(name).padStart(3, '0'),
          x,
          19,
          23,
          point ? AMBER : INK,
          'center',
        );
      }
    }
    for (const contact of r.contacts) {
      if (!contact.alive) continue;
      const bearing = radToDeg(Math.atan2(contact.right, contact.ahead));
      if (Math.abs(bearing) > 54) continue;
      const x = w / 2 + bearing * scale;
      c.fillStyle = contact.marked ? AMBER : RED;
      c.beginPath();
      c.moveTo(x, h - 14);
      c.lineTo(x + 8, h);
      c.lineTo(x - 8, h);
      c.fill();
    }
    c.fillStyle = BACK;
    c.fillRect(w / 2 - 34, 0, 68, 40);
    c.lineWidth = 3;
    c.strokeStyle = AMBER;
    c.strokeRect(w / 2 - 34, 2, 68, 36);
    const shown = String(Math.round(heading) % 360).padStart(3, '0');
    this.text(c, shown, w / 2, 21, 28, AMBER, 'center', MONO);
  }
}

export interface PlacardSpec {
  readonly text: string;
  /** Letter height in metres. */
  readonly size: number;
  readonly matrix: readonly number[];
}

/** Every engraved, backlit label in the cabin, printed on one shared sheet. */
export function createPlacards(specs: readonly PlacardSpec[]): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  let c: CanvasRenderingContext2D | null = null;
  try {
    c = canvas.getContext('2d');
  } catch {
    c = null;
  }
  const row = 44;
  const column = 256;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  specs.forEach((spec, i) => {
    const x = Math.floor(i / 11) * column;
    const y = (i % 11) * row;
    if (c) {
      c.font = `600 30px ${SANS}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#f3e3bd';
      c.fillText(spec.text, x + column / 2, y + row / 2);
    }
    // Capital letters fill about 22 of the 44 pixels in a row.
    const h = spec.size * 2;
    const w = (h * column) / row;
    const base = position.length / 3;
    matrix.fromArray(spec.matrix);
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      position.push(
        ...point
          .set((sx * w) / 2, (sy * h) / 2, 0)
          .applyMatrix4(matrix)
          .toArray(),
      );
      uv.push((x + (sx > 0 ? column : 0)) / 1024, 1 - (y + (sy > 0 ? 0 : row)) / 512);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({
    name: 'Cockpit_Placards',
    map,
    color: new THREE.Color(0.62, 0.62, 0.62),
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>' + CABIN_DEPTH,
    );
  };
  material.customProgramCacheKey = () => 'cockpit-placards';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Cockpit_Placards';
  return mesh;
}
