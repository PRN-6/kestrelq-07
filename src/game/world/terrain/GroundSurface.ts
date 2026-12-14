import * as THREE from 'three';
import { HALF, RING_ROADS, SIZE } from './Valley';
import { Footprints, TRACK_GLSL } from './Footprints';

// Each 96 m tile has its own 16-bit index buffer and culling bounds.
export const cell = 1.5;
export const cells = SIZE / cell;
const tileCells = 64;
const tileCount = cells / tileCells;
const patchCells = 12;
const width = cell * patchCells;

// Match the Rapier triangle diagonal for both the close-up mesh and grass roots.
export const HEIGHT_GLSL = /*glsl*/ `
 uniform highp sampler2D reliefGrid;
 vec4 groundAt(vec2 p) {
   vec2 q=clamp((p+${HALF}.)/${cell},.0,${cells - 1}.9999);
   ivec2 ij=ivec2(q);
   vec2 f=fract(q);
   vec4 b=texelFetch(reliefGrid,ij+ivec2(0,1),0);
   vec4 d=texelFetch(reliefGrid,ij+ivec2(1,0),0);
   vec4 lower=texelFetch(reliefGrid,ij,0)*(1.-f.x-f.y)+b*f.y+d*f.x;
   vec4 upper=texelFetch(reliefGrid,ij+ivec2(1),0)*(f.x+f.y-1.)+b*(1.-f.x)+d*(1.-f.y);
   return mix(lower,upper,step(1.,f.x+f.y));
 }
`;

export const FIELD_GLSL = /*glsl*/ `
 uniform sampler2D valleyField;
 vec2 roadOffset(vec2 p){
   return vec2(p.x-14.*smoothstep(12.,67.,abs(p.y))*sin(.039*p.y),p.y-39.-10.*sin(p.x*.046));
 }
 // Signed distance to the nearer loop and its continuous stripe phase.
 vec2 loopRoad(vec2 p){
   float r=length(p);
   if(r<160.) return vec2(1000.,0.);
   float a=atan(p.y,p.x);
   float radial=r-18.*sin(3.*a)-12.*cos(5.*a);
   vec2 offset=vec2(radial)-vec2(${RING_ROADS[0]}.,${RING_ROADS[1]}.);
   return abs(offset.x)<abs(offset.y)
     ? vec2(offset.x, a*${Math.round((RING_ROADS[0] * Math.PI) / 3)}./6.2831853)
     : vec2(offset.y, a*${Math.round((RING_ROADS[1] * Math.PI) / 3)}./6.2831853);
 }
 float vergeDistance(vec2 roads, float loopOffset){
   vec2 edges=abs(roads)-vec2(5.3,3.4);
   return min(min(edges.x,edges.y),abs(loopOffset)-4.5);
 }
 float vergeDistance(vec2 p){
   return vergeDistance(roadOffset(p),loopRoad(p).x);
 }
 float densityAt(vec2 p){return texture2D(valleyField,p/${SIZE}.+.5).a;}
`;

const assets = {
  mudColor: 'brown_mud_02-Diffuse',
  mudNormal: 'brown_mud_02-nor_gl',
  mudARM: 'brown_mud_02-arm',
  mudHeight: 'brown_mud_02-Displacement',
  grassColor: 'leafy_grass-Diffuse',
  grassNormal: 'leafy_grass-nor_gl',
  grassARM: 'leafy_grass-arm',
  tarColor: 'worn_asphalt-Diffuse',
  tarNormal: 'worn_asphalt-nor_gl',
  tarARM: 'worn_asphalt-arm',
  litterColor: 'brown_mud_leaves_01-Diffuse',
  litterNormal: 'brown_mud_leaves_01-nor_gl',
};

// All 1K detail channels share a single sampler, including on 16-slot GPUs.
const layers = [
  'mudARM',
  'grassARM',
  'tarARM',
  'grassNormal',
  'tarNormal',
  'litterNormal',
  'mudHeight',
];
const packed = 'uniform highp sampler2DArray materialLayers;\n';
const head =
  packed +
  FIELD_GLSL +
  TRACK_GLSL +
  /*glsl*/ `
 uniform float scansReady;
 uniform sampler2D mudColor,mudNormal;
 uniform sampler2D grassColor,tarColor,litterColor;
 varying vec3 vField;
 float band(float d,float w){
   float aa=min(fwidth(d)*.55,.33);
   return 1.-smoothstep(w-aa,w+aa+.003,abs(d));
 }
 float pressureHeight(vec4 m){return m.g*.032-m.r*.096;}
`;

const surface = /*glsl*/ `
 vec2 p=vField.xz;
 vec3 broad=texture2D(valleyField,p*.018).rgb;
 vec3 patchNoise=texture2D(valleyField,p*.123).rgb;
 vec3 grit=texture2D(valleyField,p*.53).rgb;
 float density=densityAt(p);
 float wear=(patchNoise.r-.5)*1.21+(grit.g-.5)*.3+(grit.b-.5)*.15;
 vec2 roadPos=roadOffset(p);
 float x=roadPos.x,z=roadPos.y;
 vec2 ring=loopRoad(p);
 float edge=vergeDistance(roadPos,ring.x)+wear*1.44;
 float paving=1.-smoothstep(${HALF - 48}.,${HALF - 15}.,max(abs(p.x),abs(p.y))+wear*10.);
 float washout=(1.-smoothstep(25.,34.,abs(p.y+8.)+wear*5.))*(1.-smoothstep(55.,95.,abs(p.x)));
 float tar=(1.-smoothstep(-.89,-.18,edge))*paving*(1.-washout);
 float turf=smoothstep(-.23,2.14,edge)*smoothstep(.14,.52,density+wear*.21);
 float rut=abs(abs(x+.22*sin(p.y*.64)+.08*wear)-1.94);
 float lane=(1.-smoothstep(.09,.68,rut+wear*.53))*washout;
 float ridge=1.-smoothstep(.06,.31,abs(rut-.63)+wear*.08);
 vec4 mark=imprint(p);
 vec2 terrainUV=vec2(p.x,-p.y);
 // Break up repeating photos at field scale before sampling fine height relief.
 vec2 mudUV=terrainUV*.409+vec2(broad.r,patchNoise.r)*vec2(.31,.037);
 vec3 eye=normalize(cameraPosition-vField);
 float nearDetail=1.-smoothstep(5.,16.,length(cameraPosition-vField));
 float clay=texture(materialLayers,vec3(mudUV,6.)).r;
 mudUV+=vec2(eye.x,-eye.z)*((clay-.5)*.021*nearDetail/max(.35,eye.y));
 vec2 turfUV=terrainUV*.303+broad.r*.19;
 vec2 stoneUV=terrainUV*.285;
 vec2 debrisUV=mat2(.82,.572,-.572,.82)*terrainUV*.493;
 float soilHeight=texture(materialLayers,vec3(mudUV,6.)).r;
 float litter=smoothstep(.48,.67,patchNoise.r*.39+broad.r*.61+grit.g*.046);
 float leafWeight=clamp(litter*.77+.29*turf,0.,1.);
 vec3 earth=texture2D(mudColor,mudUV).rgb*vec3(.89,.76,.59);
 vec3 leaves=texture2D(litterColor,debrisUV).rgb*vec3(.84,.78,.61);
 vec3 sod=texture2D(grassColor,turfUV).rgb*vec3(.83,.74,.45);
 vec3 asphalt=texture2D(tarColor,stoneUV).rgb*.76;
 vec3 soil= mix(earth,leaves,leafWeight);
 soil=mix(soil,sod,turf*.88);
 vec3 base=mix(soil,asphalt,tar);
 vec3 clayProps=texture(materialLayers,vec3(mudUV,0.)).rgb;
 vec3 props=mix(mix(clayProps,texture(materialLayers,vec3(turfUV,1.)).rgb,turf),texture(materialLayers,vec3(stoneUV,2.)).rgb,tar);
 vec2 nMud=texture2D(mudNormal,mudUV).xy*2.-1.;
 vec2 nLeaf=texture(materialLayers,vec3(debrisUV,5.)).xy*2.-1.;
 vec2 nGrass=texture(materialLayers,vec3(turfUV,3.)).xy*2.-1.;
 vec2 nRoad=texture(materialLayers,vec3(stoneUV,4.)).xy*2.-1.;
 vec2 slope=mix(nMud,mat2(.82,-.572,.572,.82)*nLeaf,leafWeight);
 slope=mix(mix(slope,nGrass,turf),nRoad,tar);
 float chipped=smoothstep(.58,.74,grit.g*.2+patchNoise.r*.23+props.r*.57);
 float line=band(abs(x)-4.51,.061)*smoothstep(4.,6.,abs(z));
 float dash=band(abs(x)-.14,.054)*step(.38,fract(p.y/6.));
 float junction=smoothstep(1.,4.,min(abs(x)-5.3,abs(z)-3.4));
 line=max(line,band(abs(ring.x)-3.74,.07)*junction);
 dash=max(dash,band(ring.x,.095)*step(.43,fract(ring.y))*junction);
 float ink=clamp(line+dash,0.,1.)*chipped*tar;
 base=mix(base,mix(vec3(.43,.245,.05),vec3(.51,.45,.36),line),ink*.79);
 float ao=mix(.25,1.,props.r);
 base*=ao*(.69+broad.r*.52+patchNoise.g*.13)*(1.-.36*turf);
 base=mix(mix(vec3(.121,.072,.039),vec3(.071,.087,.032),turf),base,scansReady);
 // Water pools in hollows and worn ruts. Submerged clods lose their high frequency normal.
 float openness=(1.-turf*.89)*(1.-tar*.85);
 float moisture=clamp(.29+(broad.r-.4)*.91+lane*.41-vField.y*.28+washout*.184,0.,1.);
 float low=(.5-soilHeight)*.51+(.5-patchNoise.r)*.91+(.5-grit.g)*.092;
 low+=(texture2D(valleyField,p*vec2(.14,.054)).r-.55)*.63;
 float pool=smoothstep(.776,.876,moisture+low)*openness;
 pool*=1.-smoothstep(.12,.38,length(vec2(dFdx(vField.y),dFdy(vField.y))));
 float wet=clamp((moisture+.21*low)*openness+mark.r*.67,0.,1.);
 pool*=1.-mark.a*.89;
 base*=1.-.51*wet;
 base*=1.-lane*.29+.12*ridge*washout;
 base=mix(base,vec3(.024,.018,.013),pool*.63);
 base=mix(base,earth*.25,mark.b*(1.-tar)*.83);
 base*=1.-mark.r*.81+mark.g*.91;
 base=mix(base,vec3(.043,.025,.012),tar*mark.b*.82);
 diffuseColor.rgb=base;
 // Cool light from the open sky becomes visible at grazing angles on puddles.
 float skyFresnel=.017+.137*pow(1.-clamp(eye.y,0.,1.),4.);
 totalEmissiveRadiance+=vec3(.52,.65,.78)*skyFresnel*pool;
 float groundRough=mix(clamp(props.g*.83+.17,.51,.99),.315,wet);
 groundRough=mix(groundRough,.125,pool);
 // Central differences in world metres keep tread bevels stable as the camera turns.
 vec2 grad=vec2(0.);
 if(mark.a>.001){
   vec2 t=vec2(1./48.,0.);
   grad=vec2(pressureHeight(imprint(p+t))-pressureHeight(imprint(p-t)),
             pressureHeight(imprint(p+t.yx))-pressureHeight(imprint(p-t.yx)))*17.;
 }
 vec2 ripple=vec2(patchNoise.g-.5,grit.g-.5)*.031;
 slope=mix(slope*(.94+.36*wet)*(1.-mark.r*.83),ripple,pool);
 vec3 worldBump=vec3(slope.x-grad.x,0.,-slope.y-grad.y);
`;

export class GroundSurface {
  readonly tracks = new Footprints();
  readonly grid: THREE.DataTexture;
  readonly detail: THREE.Mesh;
  readonly base = new THREE.Group();
  private readonly uniforms: Record<string, THREE.IUniform> = {};
  private readonly textures: THREE.Texture[] = [];
  private readonly original: Uint16Array;
  private readonly indices: THREE.BufferAttribute[] = [];
  private readonly ready = { value: 0 };
  private disposed = false;
  private readonly origin = new THREE.Vector2(Infinity, Infinity);

  constructor(heights: Float32Array, field: THREE.DataTexture) {
    // Physics stores columns along Z. The shader samples with X across each row.
    // Compute normals over the whole grid so adjacent tiles share edge lighting.
    const n = cells + 1;
    const data = new Float32Array(n * n * 4);
    const normal = new THREE.Vector3();
    for (let x = 0; x <= cells; x++) {
      for (let z = 0; z <= cells; z++) {
        const k = x * n + z;
        const dx = heights[x ? k - n : k]! - heights[x < cells ? k + n : k]!;
        const dz = heights[z ? k - 1 : k]! - heights[z < cells ? k + 1 : k]!;
        normal.set(dx, 2 * cell, dz).normalize();
        const offset = (z * n + x) * 4;
        data[offset] = heights[k]!;
        normal.toArray(data, offset + 1);
      }
    }
    this.grid = new THREE.DataTexture(
      data,
      cells + 1,
      cells + 1,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    this.grid.needsUpdate = true;
    this.uniforms = {
      valleyField: { value: field },
      reliefGrid: { value: this.grid },
      tracks: { value: this.tracks.map },
      tracksCenter: { value: this.tracks.center },
      scansReady: this.ready,
    };
    if (typeof document !== 'undefined' && typeof CanvasRenderingContext2D !== 'undefined') {
      const loader = new THREE.TextureLoader();
      const atlasData = new Uint8Array(1024 * 1024 * 4 * layers.length);
      const atlas = new THREE.DataArrayTexture(atlasData, 1024, 1024, layers.length);
      atlas.magFilter = THREE.LinearFilter;
      atlas.minFilter = THREE.LinearMipmapLinearFilter;
      atlas.generateMipmaps = true;
      atlas.wrapS = atlas.wrapT = THREE.RepeatWrapping;
      atlas.anisotropy = 4;
      this.uniforms.materialLayers = { value: atlas };
      this.textures.push(atlas);
      const scratch = document.createElement('canvas');
      scratch.width = scratch.height = 1024;
      const ctx = scratch.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.translate(0, 1024);
        ctx.scale(1, -1);
      }
      let remaining = Object.keys(assets).length;
      for (const [name, file] of Object.entries(assets)) {
        const layer = layers.indexOf(name);
        const texture = loader.load('/assets/textures/valley/' + file + '.jpg', (t) => {
          if (this.disposed) {
            t.dispose();
            return;
          }
          if (layer >= 0 && ctx) {
            ctx.drawImage(t.image, 0, 0, 1024, 1024);
            atlasData.set(ctx.getImageData(0, 0, 1024, 1024).data, layer * 1024 * 1024 * 4);
            t.dispose();
          }
          if (--remaining === 0) {
            atlas.needsUpdate = true;
            this.ready.value = 1;
          }
        });
        if (layer >= 0) continue;
        if (name.endsWith('Color')) texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = 4;
        this.uniforms[name] = { value: texture };
        this.textures.push(texture);
      }
    }
    this.base.name = 'Weathered road and valley floor';
    const material = this.material(false);
    const span = tileCells * cell;
    const template = new THREE.PlaneGeometry(span, span, tileCells, tileCells);
    template.rotateX(-Math.PI / 2);
    this.original = new Uint16Array(template.index!.array);
    for (let row = 0; row < tileCount; row++) {
      for (let col = 0; col < tileCount; col++) {
        const geometry = template.clone();
        const pts = geometry.getAttribute('position');
        const normals = geometry.getAttribute('normal');
        let i = 0;
        for (let j = 0; j <= tileCells; j++) {
          const z = row * tileCells + j;
          for (let k = 0; k <= tileCells; k++, i++) {
            const x = col * tileCells + k;
            const offset = (z * n + x) * 4;
            pts.setXYZ(i, x * cell - HALF, data[offset]!, z * cell - HALF);
            normals.setXYZ(i, data[offset + 1]!, data[offset + 2]!, data[offset + 3]!);
          }
        }
        this.indices.push(geometry.index!.setUsage(THREE.DynamicDrawUsage));
        const tile = new THREE.Mesh(geometry, material);
        tile.receiveShadow = true;
        this.base.add(tile);
      }
    }
    template.dispose();
    const near = new THREE.PlaneGeometry(width, width, 432, 432);
    near.rotateX(-Math.PI / 2);
    this.detail = new THREE.Mesh(near, this.material(true));
    this.detail.frustumCulled = false;
    this.detail.name = 'Deformable mud';
    this.detail.receiveShadow = true;
    this.follow(0, 0);
  }

  private material(detail: boolean) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9 });
    mat.customProgramCacheKey = () => (detail ? 'valley-near' : 'valley-far');
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader =
        'varying vec3 vField;\n' +
        (detail ? HEIGHT_GLSL + TRACK_GLSL + packed : '') +
        shader.vertexShader;
      if (detail)
        shader.vertexShader = shader.vertexShader.replace(
          '#include <beginnormal_vertex>',
          `
        #include <beginnormal_vertex>
        vec2 xz=position.xz+modelMatrix[3].xz;
        vec4 relief=groundAt(xz);
        objectNormal=normalize(relief.yzw);
      `,
        );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        detail
          ? `
        #include <begin_vertex>
        vec4 m=imprint(xz);
        float fade=1.-smoothstep(7.5,9.,max(abs(position.x),abs(position.z)));
        float grain=(texture(materialLayers,vec3(xz*vec2(.409,-.409),6.)).r-.5)*.031;
        transformed.y=relief.x+fade*(.032*m.g-.096*m.r+grain*(1.-m.a));
        vField=vec3(xz.x,relief.x,xz.y);
      `
          : '#include <begin_vertex>\nvField=position;',
      );
      shader.fragmentShader =
        head +
        shader.fragmentShader
          .replace('#include <color_fragment>', surface)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=groundRough;')
          .replace(
            '#include <normal_fragment_maps>',
            'normal=normalize(normal+mat3(viewMatrix)*worldBump);',
          );
    };
    return mat;
  }

  // Exchange whole terrain cells for the dense local surface. The outermost
  // vertices stay on the original triangles, so there is no camera-facing skirt.
  follow(x: number, z: number) {
    this.tracks.follow(x, z);
    const start = (v: number) =>
      THREE.MathUtils.clamp(Math.round((v + HALF) / cell) - patchCells / 2, 0, cells - patchCells);
    const i = start(x),
      j = start(z);
    if (this.origin.x === i && this.origin.y === j) return;
    const updateRows = (u: number, v: number, restore: boolean) => {
      // Split a patch row at tile boundaries, including at four-way seams.
      for (let z = v; z < v + patchCells; z++) {
        for (let x = u; x < u + patchCells;) {
          const tile = Math.floor(z / tileCells) * tileCount + Math.floor(x / tileCells);
          const index = this.indices[tile]!;
          const count = Math.min(u + patchCells - x, tileCells - (x % tileCells));
          const a = ((z % tileCells) * tileCells + (x % tileCells)) * 6;
          const b = a + count * 6;
          if (restore) index.array.set(this.original.subarray(a, b), a);
          else index.array.fill(0, a, b);
          index.addUpdateRange(a, b - a);
          index.needsUpdate = true;
          x += count;
        }
      }
    };
    if (Number.isFinite(this.origin.x)) updateRows(this.origin.x, this.origin.y, true);
    updateRows(i, j, false);
    this.origin.set(i, j);
    this.detail.position.set(
      (i + patchCells / 2) * cell - HALF,
      0,
      (j + patchCells / 2) * cell - HALF,
    );
  }
  dispose() {
    this.disposed = true;
    this.grid.dispose();
    this.tracks.dispose();
    for (const t of this.textures) t.dispose();
  }
}
