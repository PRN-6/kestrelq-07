// World-space impact rings. Each cell owns a small patch of water so no
// neighbouring cell lookup is needed. Two offset layers break up the grid.
export const RIPPLES_GLSL = /* glsl */ `
  uniform float uWeatherTime, uRain;
  vec3 rainRing(vec2 p, float speed) {
    vec2 cell=floor(p);
    vec3 h=fract(cell.xyx*vec3(.1031,.103,.0973));
    h+=dot(h,h.yzx+33.33);
    vec3 seed=fract((h.xxy+h.yzz)*h.zyx);
    float t=fract(uWeatherTime*speed+seed.z);
    vec2 offset=fract(p)-(.33+.34*seed.xy);
    float r=length(offset);
    float x=r-.32*t;
    float wave=exp(-x*x*310.)*(1.-t)*smoothstep(0.,.08,t);
    return vec3(offset/max(.012,r)*wave*sin(63.*x),wave*wave);
  }
  vec3 rainRipples(vec2 p) {
    vec3 a=rainRing(p*1.87,1.53);
    vec3 b=rainRing(p*2.97+.437,2.13);
    return uRain*(a+b*.68);
  }
`;
