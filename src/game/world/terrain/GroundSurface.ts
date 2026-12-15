import * as THREE from 'three';
import { CORNER_REACH, HALF, RING_ROADS, SIZE } from './Valley';
import { CITY, CITY_HALF } from '../Frontier';
import { Footprints, TRACK_GLSL } from './Footprints';
import type { Weather } from '@/game/rendering/Weather';
import type { QualityPresetName } from '@/types/engine';
import { RIPPLES_GLSL } from './Ripples';
import { cell, cells, type GridRegion, type TerrainRelief } from './TerrainRelief';

// The 96 m tiles share indices until the player visits them.
const tileCells = 64;
const tileCount = cells / tileCells;
const patchCells = 12;
const width = cell * patchCells;
// Whole subdivisions of each 1.5 m cell, so the mesh keeps the Rapier diagonal.
// Ultra keeps the original 4 cm spacing; high draws 2.25x fewer vertices.
const MUD_SEGMENTS: Record<QualityPresetName, number> = {
  low: patchCells * 12,
  medium: patchCells * 18,
  high: patchCells * 24,
  ultra: patchCells * 36,
};

// Opaque meshes are drawn by render order, then front to back. The ground has
// the costliest pixel shader and is mostly covered by grass, buildings and
// machines, so it is drawn after them: the depth test then skips its hidden
// pixels (about a third of the GPU frame). The sky dome (100) still follows it.
const GROUND_ORDER = 1;

function mudPatch(segments: number) {
  const patch = new THREE.PlaneGeometry(width, width, segments, segments);
  patch.rotateX(-Math.PI / 2);
  return patch;
}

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

/**
 * Vertex shaders only. Ground cover travels with the player, so the renderer
 * cannot leave out what lies behind the camera; each tuft checks for itself
 * and skips the rest of its work when it cannot be seen.
 */
export const VIEW_GLSL = /*glsl*/ `
 bool outOfView(vec3 p,float radius){
   vec3 v=(viewMatrix*vec4(p,1.)).xyz;
   float tx=1./projectionMatrix[0][0],ty=1./projectionMatrix[1][1];
   return v.z>radius
     || abs(v.x)>-v.z*tx+radius*sqrt(1.+tx*tx)
     || abs(v.y)>-v.z*ty+radius*sqrt(1.+ty*ty);
 }
 #define SKIP_UNSEEN { gl_Position=vec4(0.,0.,2.,1.); return; }
`;

/** Blades are thin and partly shaded, so a meadow looks darker than one blade tip. */
const BLADE_GAIN = 0.62;

export const FIELD_GLSL = /*glsl*/ `
 uniform sampler2D valleyField, craterMap;
 vec3 craterAt(vec2 p) {
   return texture2D(craterMap, (p + ${HALF}. + ${cell * 0.5}) / ${SIZE + cell}).rgb;
 }
 vec2 roadOffset(vec2 p){
   return vec2(p.x-14.*smoothstep(12.,67.,abs(p.y))*sin(.039*p.y),p.y-39.-10.*sin(p.x*.046));
 }
 // Signed distance to the nearer loop and its continuous stripe phase.
 vec2 loopRoad(vec2 p){
   float r=length(p);
   if(r<160.) return vec2(1000.,0.);
   float a=atan(p.y,p.x);
   float radial=r-18.*sin(3.*a)-12.*cos(5.*a);
   vec4 offset=vec4(radial)-vec4(${RING_ROADS.map((r) => r.toFixed(1)).join(',')});
   float corner=sin(2.*a);
   offset.w-=${CORNER_REACH}.*corner*corner;
   // Whole dash counts keep the paint continuous across atan's seam.
   vec4 phase=a*vec4(${RING_ROADS.map((r) => Math.round((r * Math.PI) / 3).toFixed(1)).join(',')})/6.2831853;
   if(radial>600.) return abs(offset.z)<abs(offset.w)
     ? vec2(offset.z,phase.z) : vec2(offset.w,phase.w);
   return abs(offset.x)<abs(offset.y)
     ? vec2(offset.x,phase.x) : vec2(offset.y,phase.y);
 }
 float vergeDistance(vec2 roads, float loopOffset){
   vec2 edges=abs(roads)-vec2(5.3,3.4);
   return min(min(edges.x,edges.y),abs(loopOffset)-4.5);
 }
 float vergeDistance(vec2 p){
   return vergeDistance(roadOffset(p),loopRoad(p).x);
 }
 float densityAt(vec2 p){return texture2D(valleyField,p/${SIZE}.+.5).a;}
 // Lush green to dry gold, with rusty bracken, in drifts tens of metres wide.
 // The blades and the meadow seen from afar share it, so they always agree.
 vec2 swardTone(vec2 p,float lush){
   float a=texture2D(valleyField,p*.0047+.31).r;
   float b=texture2D(valleyField,p*.0131+.67).r;
   float dry=clamp(.98-lush*.84+(a*.62+b*.38-.5)*1.35,0.,1.);
   float rust=smoothstep(.56,.7,b*.7+texture2D(valleyField,p*.029+.2).g*.3)*smoothstep(.35,.75,dry);
   return vec2(dry,rust);
 }
 vec3 bladeColor(float dry,float rust,float t){
   vec3 olive=mix(vec3(.024,.045,.014),vec3(.105,.088,.034),dry);
   vec3 tip=mix(vec3(.086,.148,.038),vec3(.245,.192,.078),dry);
   tip=mix(tip,vec3(.205,.098,.04),rust*.75);
   return mix(olive*.32,tip,t);
 }
 // A meadow as it looks from beyond the modelled blades: the average blade.
 vec3 swardColor(vec2 p){
   float rough=texture2D(valleyField,p*.178).r;
   float lush=smoothstep(.17,.82,densityAt(p)*.78+rough*.66-.16);
   vec2 tone=swardTone(p,lush);
   return bladeColor(tone.x,tone.y,.62);
 }
`;

/** Ground under distant trees, which the shadow map no longer reaches. */
export const SHADE_GLSL = /*glsl*/ `
 uniform sampler2D uShade;
 uniform vec2 bladeCenter;
 float canopyShade(vec2 p,float mapped){
   return texture2D(uShade,p/${SIZE}.+.5).r*(1.-.8*mapped);
 }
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
  SHADE_GLSL +
  TRACK_GLSL +
  RIPPLES_GLSL +
  /*glsl*/ `
 uniform float uWet;
 uniform sampler2D uCover;
 uniform vec3 uHorizonColor, uZenithColor;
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
 vec3 scar=craterAt(p);
 float disturbed=smoothstep(.08,.72,scar.r+(grit.r-.5)*.26+(patchNoise.b-.5)*.28)*smoothstep(0.,.15,scar.r);
 float density=densityAt(p);
 float wear=(patchNoise.r-.5)*1.21+(grit.g-.5)*.3+(grit.b-.5)*.15;
 vec2 roadPos=roadOffset(p);
 float x=roadPos.x,z=roadPos.y;
 vec2 ring=loopRoad(p);
 float edge=vergeDistance(roadPos,ring.x)+wear*1.44;
 // Side streets meet the old winding east road in place of the middle row.
 vec2 city=abs(p-vec2(${CITY.x}.,${CITY.z}.));
 float paved=1.-smoothstep(${CITY_HALF + 4}.,${CITY_HALF + 8}.,max(city.x,city.y)+wear*3.);
 vec2 grid=abs(mod(city+${CITY.block / 2}.,${CITY.block}.)-${CITY.block / 2}.);
 if(city.y<${CITY.block / 2}.) grid.y=abs(z);
 float street=min(grid.x,grid.y);
 float paving=1.-smoothstep(${HALF - 48}.,${HALF - 15}.,max(abs(p.x),abs(p.y))+wear*10.);
 float washout=(1.-smoothstep(25.,34.,abs(p.y+8.)+wear*5.))*(1.-smoothstep(55.,95.,abs(p.x)));
 float tar=(1.-smoothstep(-.89,-.18,edge))*paving*(1.-washout);
 tar=max(tar,paved);
 float turf=smoothstep(-.23,2.14,edge)*smoothstep(.14,.52,density+wear*.21);
 tar*=1.-disturbed;
 turf*=1.-disturbed;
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
 float leafWeight=clamp(litter*.77+.29*turf,0.,1.)*(1.-disturbed);
 vec3 earth=texture2D(mudColor,mudUV).rgb*vec3(.89,.76,.59);
 vec3 leaves=texture2D(litterColor,debrisUV).rgb*vec3(.84,.78,.61);
 vec3 sod=texture2D(grassColor,turfUV).rgb*vec3(.83,.74,.45);
 vec3 asphalt=texture2D(tarColor,stoneUV).rgb*.76;
 // Old tar bleaches to grey; keep only a hint of the brown aggregate.
 asphalt=mix(vec3(dot(asphalt,vec3(.3,.59,.11))),asphalt,.45)*vec3(.95,.97,1.02);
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
 if(paved>0.){
   float along=max(grid.x,grid.y);
   float offLoop=smoothstep(4.,7.,abs(ring.x));
   float straight=smoothstep(5.,7.,along)*offLoop*paved;
   float sidewalk=smoothstep(5.1,5.35,street+wear*.35)*offLoop;
   chipped=max(chipped,paved*smoothstep(.25,.59,.45*grit.g+.36*patchNoise.r+.19*broad.r));
   float seams=band(min(abs(fract(p.x*.5)-.5),abs(fract(p.y*.5)-.5)),.012);
   base=mix(base,base*1.55+vec3(.066,.056,.041),sidewalk*paved*(1.-seams)*(1.-disturbed));
   float dust=smoothstep(.48,.69,patchNoise.g*.31+grit.g*.17+broad.r*.52);
   base=mix(base,earth*.78,dust*paved*(.28+.72*sidewalk)*(1.-disturbed));
   float walk=band(along-7.5,1.18)*step(.43,fract(street*1.17))*step(street,4.7);
   line=max(line,max(band(street-4.65,.084),walk)*straight);
   dash=max(dash,band(street,.093)*step(.4,fract(along/6.))*straight);
 }
 float ink=clamp(line+dash,0.,1.)*chipped*tar;
 base=mix(base,mix(vec3(.43,.245,.05),vec3(.51,.45,.36),line),ink*.79);
 float ao=mix(.25,1.,props.r);
 base*=ao*(.69+broad.r*.52+patchNoise.g*.13)*(1.-.36*turf);
 // Past the modelled blades the meadow is seen as a whole: its colour, not the soil under it.
 float bladeGap=smoothstep(13.,22.,distance(p,bladeCenter));
 // Poor ground still carries thin, dry grass when seen from afar.
 float sward=(.55+.45*smoothstep(.062,.21,density))*smoothstep(-.89,.84,edge)*(1.-tar)*(1.-disturbed);
 float clumps=texture2D(valleyField,p*.037+.5).g;
 vec3 canopy=swardColor(p)*${BLADE_GAIN}*(.66+.68*clumps)*(.84+.32*patchNoise.g);
 // Steep banks lose their turf and show the earth.
 float bank=smoothstep(.07,.2,1.-dot(normalize(vNormal),viewMatrix[1].xyz)+(patchNoise.r-.5)*.1);
 base=mix(base,canopy,sward*bladeGap*(1.-bank*.7));
 // Patched cracks and fresh tar give the old road a history.
 float repair=step(.74,texture2D(valleyField,floor(vec2(x*.4,p.y*.18))*.037).r);
 base=mix(base,base*vec3(.58,.6,.64),tar*repair*(1.-ink));
 base=mix(mix(vec3(.121,.072,.039),vec3(.071,.087,.032),turf),base,scansReady);
 // Damp, dark cuts fade through the broken lip into undisturbed ground.
 vec3 broken=base*vec3(1.16,.96,.82)*(.72+grit.b*.56);
 broken*=1.-.72*scar.g+.36*scar.b;
 base=mix(base,broken,disturbed);
 slope*=1.+disturbed*.46+scar.b*.61;
 // Water pools in hollows and worn ruts. Submerged clods lose their high frequency normal.
 float openness=(1.-turf*.89)*(1.-tar*.85);
 float moisture=clamp(.29+(broad.r-.4)*.91+lane*.41-vField.y*.28+washout*.184,0.,1.);
 float low=(.5-soilHeight)*.51+(.5-patchNoise.r)*.91+(.5-grit.g)*.092;
 low+=(texture2D(valleyField,p*vec2(.14,.054)).r-.55)*.63;
 float pool=smoothstep(.776,.876,moisture+low)*openness;
 pool*=1.-smoothstep(.12,.38,length(vec2(dFdx(vField.y),dFdy(vField.y))));
 float wet=clamp((moisture+.21*low)*openness+mark.r*.67,0.,1.);
 // The road takes on a thin film first. Water collects in worn patches
 // and depressions as the shower continues. Roofs keep the ground dry.
 float roof=texture2D(uCover,p/${SIZE}.+.5).r*127.5-8.;
 float exposed=step(roof,vField.y+.1);
 float film=uWet*exposed;
 float basin=.53*patchNoise.r+.27*grit.g+.2*broad.r;
 float flatness=smoothstep(.976,.999,dot(normalize(vNormal),viewMatrix[1].xyz));
 float standing=film*flatness*(1.-.91*turf)*smoothstep(.52,.61,basin+.16*film-.1*soilHeight+.11*lane);
 // Sloped crater walls drain while rain gathers on the floor.
 pool=mix(max(pool,standing),film*smoothstep(.43,.81,scar.g+.09*(grit.r-.5)),disturbed);
 wet=mix(wet,1.,film*(1.-.35*turf));
 pool*=1.-mark.a*.89;
 base*=1.-.51*wet;
 base*=1.-lane*.29+.12*ridge*washout;
 base=mix(base,vec3(.024,.018,.013),pool*.63);
 base=mix(base,earth*.25,mark.b*(1.-tar)*.83);
 base*=1.-mark.r*.81+mark.g*.91;
 base=mix(base,vec3(.043,.025,.012),tar*mark.b*.82);
 float mapped=0.;
 #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
   vec3 shadowAt=vDirectionalShadowCoord[0].xyz/vDirectionalShadowCoord[0].w;
   vec2 shadowRim=abs(shadowAt.xy*2.-1.);
   mapped=1.-smoothstep(.8,.99,max(shadowRim.x,shadowRim.y));
 #endif
 base*=1.-.5*canopyShade(p,mapped);
 diffuseColor.rgb=base;
 vec3 rings=vec3(0.);
 float nearWater=1.-smoothstep(8.,25.,length(cameraPosition-vField));
 if (uRain>0. && nearWater>0.) rings=rainRipples(p)*nearWater*exposed;
 vec2 ripple=vec2(patchNoise.g-.5,grit.g-.5)*.031+rings.xy*.14;
 // Perturb the reflected sky and the specular lobe with the same waves.
 vec3 waterNormal=normalize(vec3(ripple.x,1.,-ripple.y));
 float grazing=1.-clamp(dot(eye,waterNormal),0.,1.);
 float skyFresnel=.021+.43*pow(grazing,5.);
 vec3 reflectedSky=mix(uHorizonColor,uZenithColor,smoothstep(0.,.85,reflect(-eye,waterNormal).y));
 totalEmissiveRadiance+=reflectedSky*skyFresnel*max(pool,film*(.16+.32*tar));
 totalEmissiveRadiance+=uHorizonColor*rings.z*(.12+.45*pool);
 // A meadow seen from afar scatters light in all directions; it never glints like stone.
 float matte=sward*bladeGap*(1.-pool)*(1.-.7*wet);
 float groundRough=mix(clamp(props.g*.83+.17,.51,.99),.315,wet);
 groundRough=mix(groundRough,.125,pool);
 // Central differences in world metres keep tread bevels stable as the camera turns.
 vec2 grad=vec2(0.);
 if(mark.a>.001){
   vec2 t=vec2(1./48.,0.);
   grad=vec2(pressureHeight(imprint(p+t))-pressureHeight(imprint(p-t)),
             pressureHeight(imprint(p+t.yx))-pressureHeight(imprint(p-t.yx)))*17.;
 }
 slope=mix(slope*(.94+.36*wet)*(1.-mark.r*.83),ripple,pool);
 vec3 worldBump=vec3(slope.x-grad.x,0.,-slope.y-grad.y);
`;

function blankShade() {
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  texture.needsUpdate = true;
  return texture;
}

export class GroundSurface {
  readonly tracks = new Footprints();
  readonly grid: THREE.DataTexture;
  readonly scars: THREE.DataTexture;
  private readonly tiles: THREE.BufferGeometry[] = [];
  readonly detail: THREE.Mesh;
  readonly base = new THREE.Group();
  private readonly uniforms: Record<string, THREE.IUniform> = {};
  private readonly textures: THREE.Texture[] = [];
  private readonly original: THREE.BufferAttribute;
  private readonly ready = { value: 0 };
  /** The player's spot: modelled grass grows around it. */
  readonly bladeCenter = new THREE.Vector2();
  /** Long shadows beyond the shadow map, painted once the scenery stands. */
  readonly shade: { value: THREE.Texture } = { value: blankShade() };
  private disposed = false;
  private readonly origin = new THREE.Vector2(Infinity, Infinity);

  constructor(
    private readonly relief: TerrainRelief,
    field: THREE.DataTexture,
    readonly weather: Weather,
    cover: THREE.Texture,
  ) {
    const n = cells + 1;
    const data = relief.samples;
    this.grid = relief.grid;
    this.scars = relief.scars;
    this.uniforms = {
      ...weather.uniforms,
      uCover: { value: cover },
      valleyField: { value: field },
      reliefGrid: { value: this.grid },
      craterMap: { value: this.scars },
      tracks: { value: this.tracks.map },
      tracksCenter: { value: this.tracks.center },
      scansReady: this.ready,
      uShade: this.shade,
      bladeCenter: { value: this.bladeCenter },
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
    // Only positions and normals vary from tile to tile.
    template.deleteAttribute('uv');
    this.original = template.index!;
    template.setIndex(null);
    for (let row = 0; row < tileCount; row++) {
      for (let col = 0; col < tileCount; col++) {
        const geometry = template.clone().setIndex(this.original);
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
        this.tiles.push(geometry);
        const tile = new THREE.Mesh(geometry, material);
        tile.receiveShadow = true;
        tile.renderOrder = GROUND_ORDER;
        this.base.add(tile);
      }
    }
    template.dispose();
    this.detail = new THREE.Mesh(mudPatch(MUD_SEGMENTS.high), this.material(true));
    this.detail.frustumCulled = false;
    this.detail.name = 'Deformable mud';
    this.detail.receiveShadow = true;
    this.detail.renderOrder = GROUND_ORDER;
    this.follow(0, 0);
  }

  /** The mud patch is the densest mesh in the game and is drawn every frame.
   * Lower presets give it fewer vertices; tread detail stays in the shading. */
  setQuality(quality: QualityPresetName) {
    const segments = MUD_SEGMENTS[quality];
    const current = this.detail.geometry as THREE.PlaneGeometry;
    if (current.parameters?.widthSegments === segments) return;
    this.detail.geometry = mudPatch(segments);
    current.dispose();
  }

  /** Publish changed vertices on both sides of any shared tile edge. */
  refresh({ x0, x1, z0, z1 }: GridRegion) {
    const data = this.relief.samples;
    for (let row = 0; row < tileCount; row++) {
      const v = row * tileCells;
      if (v > z1 || v + tileCells < z0) continue;
      for (let col = 0; col < tileCount; col++) {
        const u = col * tileCells;
        if (u > x1 || u + tileCells < x0) continue;
        const tile = this.tiles[row * tileCount + col]!;
        const pts = tile.getAttribute('position');
        const normals = tile.getAttribute('normal');
        for (let z = Math.max(z0, v); z <= Math.min(z1, v + tileCells); z++) {
          for (let x = Math.max(x0, u); x <= Math.min(x1, u + tileCells); x++) {
            const k = (z - v) * (tileCells + 1) + x - u;
            const offset = (z * (cells + 1) + x) * 4;
            pts.setY(k, data[offset]!);
            normals.setXYZ(k, data[offset + 1]!, data[offset + 2]!, data[offset + 3]!);
          }
        }
        pts.needsUpdate = normals.needsUpdate = true;
        tile.computeBoundingSphere();
      }
    }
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
            '#include <aomap_fragment>',
            '#include <aomap_fragment>\nreflectedLight.directSpecular*=1.-.88*matte;\nreflectedLight.indirectSpecular*=1.-.7*matte;',
          )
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
    this.bladeCenter.set(x, z);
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
          const geometry = this.tiles[tile]!;
          if (geometry.index === this.original)
            geometry.setIndex(this.original.clone().setUsage(THREE.DynamicDrawUsage));
          const index = geometry.index!;
          const count = Math.min(u + patchCells - x, tileCells - (x % tileCells));
          const a = ((z % tileCells) * tileCells + (x % tileCells)) * 6;
          const b = a + count * 6;
          if (restore) index.array.set(this.original.array.subarray(a, b), a);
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

    this.tracks.dispose();
    this.shade.value.dispose();
    for (const t of this.textures) t.dispose();
  }
}
