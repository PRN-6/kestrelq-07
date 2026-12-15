import { describe, expect, it } from 'vitest';
import { DataTexture, Scene, Vector3 } from 'three';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import { Weather } from '@/game/rendering/Weather';
import { Lighting } from '@/game/rendering/Lighting';
import { ShaderRegistry } from '@/game/shaders/ShaderRegistry';
import { Rain, RainCover } from '@/game/world/environments/Rain';
import { HALF, SIZE } from '@/game/world/terrain/Valley';

describe('Battlefield weather', () => {
  it('changes daylight and precipitation independently, including on a fresh load', () => {
    const weather = new Weather();
    const u = weather.uniforms;
    expect(weather.sunlight).toBe(1);
    weather.setModes({ timeOfDay: 'night', weather: 'rain' }, true);
    expect([u.uNight.value, u.uRain.value, u.uWet.value]).toEqual([1, 1, 1]);
    expect(weather.sunlight).toBe(0);
    weather.setModes({ timeOfDay: 'day', weather: 'rain' }, true);
    expect(u.uNight.value).toBe(0);
    expect(weather.sunlight).toBe(0);
    expect(u.uRain.value).toBe(1);
    weather.setModes({ timeOfDay: 'day', weather: 'clear' }, true);
    expect(weather.sunlight).toBe(1);
    expect(u.uRain.value).toBe(0);
  });

  it('can reverse a switch mid-transition and leaves wet surfaces after showers', () => {
    const weather = new Weather();
    const u = weather.uniforms;
    weather.setModes({ timeOfDay: 'night', weather: 'rain' }, false);
    weather.update(0.65);
    expect(u.uOvercast.value).toBeGreaterThan(0);
    expect(u.uRain.value).toBe(0);
    expect(u.uNight.value).toBeGreaterThan(0);
    expect(weather.oppositeTime).toBe('day');
    expect(weather.oppositeWeather).toBe('clear');
    weather.setModes({ timeOfDay: weather.oppositeTime, weather: 'rain' }, false);
    for (let i = 0; i < 120; i++) weather.update(0.05);
    expect(u.uNight.value).toBe(0);
    expect(u.uRain.value).toBe(1);
    weather.setModes({ timeOfDay: 'day', weather: 'clear' }, false);
    weather.update(4);
    expect(u.uRain.value).toBe(0);
    expect(u.uWet.value).toBeGreaterThan(0.5);
    weather.update(18);
    expect(u.uWet.value).toBe(0);
  });

  it('advances through dusk, night and dawn without resetting the clock on unrelated settings', () => {
    const weather = new Weather();
    const u = weather.uniforms;
    const modes = { timeOfDay: 'cycle', weather: 'dynamic' } as const;
    weather.setModes(modes, true);
    weather.update(60);
    expect(u.uRain.value).toBe(1);
    weather.setModes(modes, true);
    weather.update(30);
    expect(u.uNight.value).toBeCloseTo(0.5);
    weather.update(90);
    expect(u.uNight.value).toBe(1);
    expect(u.uRain.value).toBe(0);
    weather.update(90);
    expect(u.uDusk.value).toBeGreaterThan(0);
    weather.update(90);
    expect(u.uNight.value).toBe(0);
  });

  it('links light, fog and shadow placement to the sky on all presets', () => {
    const scene = new Scene();
    const weather = new Weather();
    const lights = new Lighting(scene, new ShaderRegistry(), weather);
    const sun = lights.sunLight.intensity;
    for (const preset of Object.values(QUALITY_PRESETS)) {
      weather.setModes({ timeOfDay: 'day', weather: 'clear' }, true);
      lights.applyQualityConfig(preset);
      const density = lights.fog.density;
      weather.setModes({ timeOfDay: 'night', weather: 'rain' }, true);
      lights.updateLighting();
      lights.updateShadowTarget(new Vector3(), new Vector3(0, 3, 7), 0);
      expect(lights.fog.density).toBeGreaterThan(density);
      expect(lights.fog.color.equals(weather.uniforms.uHorizonColor.value)).toBe(true);
      expect(lights.sunLight.intensity).toBeLessThan(sun);
      const direction = lights.sunLight.position
        .clone()
        .sub(lights.sunLight.target.position)
        .normalize();
      expect(direction.dot(weather.uniforms.uMoonDirection.value)).toBeCloseTo(1);
    }
    lights.dispose();
    expect(scene.children).toHaveLength(0);
    expect(scene.fog).toBeNull();
  });

  it('hides streaks in clear weather, scales their count, and keeps the uppermost roof', () => {
    const weather = new Weather();
    const cover = new RainCover();
    cover.add(0, 10, 0, 4, 6, 0);
    cover.add(0, 3, 0, 4, 6, 0);
    const k = HALF * SIZE + HALF;
    expect(cover.texture.image.data?.[k]).toBe(36);
    expect(cover.texture.image.data?.[k + 4]).toBe(0);
    expect(cover.roofAbove(0, 5, 0)).toBe(true);
    expect(cover.roofAbove(0, 10.5, 0)).toBe(false);
    expect(cover.roofAbove(10, 5, 0)).toBe(false);
    const grid = new DataTexture();
    const rain = new Rain(weather, grid, cover);
    expect(rain.mesh.visible).toBe(false);
    weather.setModes({ timeOfDay: 'day', weather: 'rain' }, true);
    rain.update();
    expect(rain.mesh.visible).toBe(true);
    rain.setQuality('low');
    const low = rain.mesh.geometry.instanceCount;
    rain.setQuality('ultra');
    expect(rain.mesh.geometry.instanceCount).toBeGreaterThan(low);
    rain.mesh.geometry.dispose();
    rain.mesh.material.dispose();
    cover.texture.dispose();
    grid.dispose();
  });
});
