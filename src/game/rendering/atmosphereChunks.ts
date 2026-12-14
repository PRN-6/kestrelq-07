import * as THREE from 'three';

/** Direction toward the low afternoon sun. Sky, shadows and haze all share it. */
export const SUN_OFFSET = new THREE.Vector3(30, 28, -58);
export const SUN_DIRECTION = SUN_OFFSET.clone().normalize();

const sun = SUN_DIRECTION.toArray()
  .map((v) => v.toFixed(5))
  .join(',');

/** Haze settles on the valley floor and glows around the sun. */
const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  vec3 fogRay = vFogView * mat3( viewMatrix );
  float fogRange = length( fogRay );
  vec3 fogDirection = fogRay / max( fogRange, .001 );
  float fogClimb = fogRay.y * .019;
  float fogColumn = exp( - max( cameraPosition.y, 0. ) * .019 )
    * ( abs( fogClimb ) > .001 ? ( 1. - exp( - fogClimb ) ) / fogClimb : 1. );
  float fogDepth = fogDensity * fogRange * min( fogColumn, 1.6 );
  float fogFactor = 1. - exp( - fogDepth * fogDepth - fogDepth * .035 );
  float fogSun = max( dot( fogDirection, vec3( ${sun} ) ), 0. );
  vec3 fogAir = mix( fogColor, fogColor * vec3( .74, .88, 1.1 ), smoothstep( .0, .3, fogDirection.y ) );
  vec3 fogGlow = vec3( 1., .68, .37 ) * ( .15 * pow( fogSun, 5. ) + .34 * pow( fogSun, 26. ) );
  #ifdef TONE_MAPPING
    // Without post-processing the haze is blended in display space.
    fogGlow *= .42;
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogAir + fogGlow, min( fogFactor, .94 ) );
#endif
`;

let installed = false;

/**
 * Extends the shared shader chunks before any material compiles, so terrain,
 * plants, machines and smoke all fade into the same air.
 */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk;
  chunks.fog_pars_vertex = '#ifdef USE_FOG\n  varying vec3 vFogView;\n#endif\n';
  chunks.fog_vertex = '#ifdef USE_FOG\n  vFogView = mvPosition.xyz;\n#endif\n';
  chunks.fog_pars_fragment =
    '#ifdef USE_FOG\n  uniform vec3 fogColor;\n  uniform float fogDensity;\n  varying vec3 vFogView;\n#endif\n';
  chunks.fog_fragment = FOG_FRAGMENT;
  // Shadows fade out at the rim of the shadow map instead of ending in a line.
  chunks.shadowmap_pars_fragment = chunks.shadowmap_pars_fragment.replace(
    'return mix( 1.0, shadow, shadowIntensity );',
    /* glsl */ `
      vec2 shadowRim = abs( shadowCoord.xy * 2.0 - 1.0 );
      float shadowFade = 1.0 - smoothstep( .8, .99, max( shadowRim.x, shadowRim.y ) );
      return mix( 1.0, shadow, shadowIntensity * shadowFade );
    `,
  );
}
