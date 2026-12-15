import * as THREE from 'three';
import { FIELD_GLSL, HEIGHT_GLSL, VIEW_GLSL, type GroundSurface } from './GroundSurface';
import { TRACK_GLSL } from './Footprints';
import { randomStream } from './Valley';

// A creased, curled leaf with its stem pointing down the local Z axis.
function dryLeaf() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 0.09, -0.74, -0.34, 0.036, -0.15, 0.36, 0.126, -0.18, 0, 0, -0.12, -0.285, 0.094, 0.19,
        0.27, 0.021, 0.21, 0, 0.052, 0.4, -0.021, 0.054, 0.66, 0.021, 0.054, 0.66,
      ],
      3,
    ),
  );
  geometry.setIndex([0, 1, 3, 0, 3, 2, 1, 4, 3, 3, 4, 6, 3, 6, 5, 3, 5, 2, 4, 7, 6, 6, 8, 5]);
  geometry.computeVertexNormals();
  return geometry;
}

// Stones and fallen leaves follow the same triangle surface as the nearby blades.
// Each sample wraps at the hidden edge of the patch, never under the camera.
export function litter(
  surface: GroundSurface,
  field: THREE.DataTexture,
  center: THREE.Vector2,
  leaf: boolean,
) {
  const rng = randomStream(leaf ? 752 : 921);
  const count = leaf ? 1800 : 3800;
  const source = leaf ? dryLeaf() : new THREE.IcosahedronGeometry(0.5);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position'));
  geometry.setAttribute('normal', source.getAttribute('normal'));
  geometry.setIndex(source.index);
  geometry.instanceCount = count;
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  geometry.setAttribute('seedData', new THREE.InstancedBufferAttribute(seeds, 4));
  const mat = new THREE.MeshStandardMaterial({
    side: leaf ? THREE.DoubleSide : THREE.FrontSide,
    roughness: leaf ? 0.8 : 0.62,
  });
  mat.customProgramCacheKey = () => (leaf ? 'leaf' : 'pebble');
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      reliefGrid: { value: surface.grid },
      craterMap: { value: surface.scars },
      valleyField: { value: field },
      focus: { value: center },
      tracks: { value: surface.tracks.map },
      tracksCenter: { value: surface.tracks.center },
    });
    shader.vertexShader =
      HEIGHT_GLSL +
      TRACK_GLSL +
      FIELD_GLSL +
      VIEW_GLSL +
      `
     uniform vec2 focus;
     attribute vec4 seedData;
     varying vec3 tint;
   ` +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `
     #include <beginnormal_vertex>
     vec2 local=mod(seedData.xy*34.-focus,34.)-17.;
     vec2 root=local+focus;
     vec4 frame=groundAt(root);
     if(length(local)>16.5||outOfView(vec3(root.x,frame.x,root.y),.5)) SKIP_UNSEEN
     float angle=seedData.z*6.283185;
     mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
     objectNormal.xz=spin*objectNormal.xz;
   `,
        )
        .replace(
          '#include <begin_vertex>',
          `
     float patchiness=texture2D(valleyField,root*.086).r;
     float shoulder=vergeDistance(root);
     float distanceMask=1.-smoothstep(12.,16.5,length(local));
     float scale=distanceMask*(1.-imprint(root).a)*(1.-smoothstep(.12,.6,craterAt(root).r));
     float h=seedData.w;
     vec3 q=position;
     ${
       leaf
         ? `
       scale*=smoothstep(.41,.62,patchiness)*(.083+.114*h);
       tint=mix(vec3(.064,.026,.008),vec3(.39,.174,.027),h*seedData.z);
     `
         : `
       float verge=1.-smoothstep(.6,3.5,abs(shoulder));
       scale*=(.018+.142*pow(h,4.))*(.37+.76*verge)*smoothstep(.24,.51,patchiness);
       q.y*=.44;
       q.z*=.58+seedData.z*.46;
       tint=mix(vec3(.034,.024,.016),vec3(.158,.123,.086),seedData.z);
     `
     }
     q*=scale;
     q.xz=spin*q.xz;
     q.y-=dot(frame.yw,q.xz)/max(.35,frame.z);
     vec3 transformed=q+vec3(root.x,frame.x+.006,root.y);
   `,
        );
    shader.fragmentShader =
      'varying vec3 tint;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb=tint;');
  };
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = leaf ? 'Fallen leaves' : 'Gravel';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}
