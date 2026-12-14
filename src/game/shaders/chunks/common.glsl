// Shared GLSL utilities for Project 86 custom shaders.
float saturateFloat(float v) {
  return clamp(v, 0.0, 1.0);
}

vec3 horizonFogBlend(vec3 color, vec3 fogColor, float heightFactor, float sharpness) {
  float factor = pow(1.0 - saturateFloat(heightFactor), sharpness);
  return mix(color, fogColor, factor);
}
