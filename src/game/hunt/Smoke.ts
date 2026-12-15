import * as THREE from 'three';

// Each puff has a different orientation. Keep its turbulence in local space so
// the detail moves with the rising smoke, including when the camera cuts.
export function smokeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { age: { value: 0 } },
    vertexShader: `
      varying vec3 p;
      varying vec3 n;
      varying float shade;
      void main() {
        p=position;
        shade=fract(float(gl_InstanceID)*0.618);
        n=normalize(mat3(instanceMatrix)*normal);
        float billow=sin(p.y*9.0+p.x*5.0)*cos(p.z*11.0)+sin(17.0*p.z+5.0*p.x);
        vec3 offset=position*(1.0+0.067*billow);
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(offset,1.0);
      }`,
    fragmentShader: `
      uniform float age;
      varying vec3 p;
      varying vec3 n;
      varying float shade;
      float hash(vec3 q){
        q=fract(q*0.1031);
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float field(vec3 q){
        vec3 cell=floor(q);
        vec3 f=fract(q);
        f=f*f*(3.0-2.0*f);
        const vec2 k=vec2(0.,1.);
        vec4 a=vec4(hash(cell),hash(cell+k.yxx),hash(cell+k.xyx),hash(cell+k.yyx));
        vec4 b=vec4(hash(cell+k.xxy),hash(cell+k.yxy),hash(cell+k.xyy),hash(cell+k.yyy));
        vec4 z=mix(a,b,f.z);
        return mix(mix(z.x,z.y,f.x),mix(z.z,z.w,f.x),f.y);
      }
      void main(){
        vec3 v=p*3.2+vec3(shade*11.0,-age*.35,0.);
        float smoke=.5*field(v)+.28*field(v*2.25)+.15*field(v*5.)+.07*field(v*11.);
        float light=clamp(.42+.34*normalize(n).y+.14*n.x+smoke-.5,0.,1.);
        vec3 soot=mix(vec3(.023,.018,.019),vec3(.31,.26,.22),light*(.6+.4*shade));
        float glow=clamp((1.4-smoke-.45*light+.22*shade)*exp(-age*.41)*2.1,0.,1.55);
        vec3 fire=vec3(1.8,.24,.012)*pow(glow,3.)+vec3(.6,.54,.19)*pow(glow,8.);
        gl_FragColor=vec4(soot+fire,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
