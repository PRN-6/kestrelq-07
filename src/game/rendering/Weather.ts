import { Color, MathUtils, Vector3 } from 'three';
import type { WorldSettings } from '@/types/engine';

const { smoothstep, lerp } = MathUtils;
const blue = new Color('#4079b2');
const day = new Color('#c3d5df');
const midnight = new Color('#09142c');
const night = new Color('#495f80');
const sunset = new Color('#ff9654');
const overcast = new Color('#97a9b7');
const storm = new Color('#37475f');
const cloudBase = new Color('#48576a');
const darkCloud = new Color('#101b30');

// Move by a bounded amount so a transition can be reversed at any point.
function approach(value: number, target: number, step: number) {
  return value + MathUtils.clamp(target - value, -step, step);
}

/** A single simulation clock drives the sky, lighting, wind, rainfall and wet materials. */
export class Weather {
  readonly uniforms = {
    uWeatherTime: { value: 0 },
    uNight: { value: 0 },
    uDusk: { value: 0 },
    uOvercast: { value: 0 },
    uRain: { value: 0 },
    uWet: { value: 0 },
    uZenithColor: { value: blue.clone() },
    uHorizonColor: { value: day.clone() },
    uSunDirection: { value: new Vector3() },
    uMoonDirection: { value: new Vector3() },
  };
  private timeOfDay: WorldSettings['timeOfDay'] = 'day';
  private weather: WorldSettings['weather'] = 'clear';
  private solarTime = 0;
  private weatherTime = 0;
  private twilight = 0;
  private front = 0;
  private readonly temp = new Color();

  constructor() {
    this.update(0);
  }

  setModes(settings: WorldSettings, instant: boolean) {
    const changeTime = settings.timeOfDay !== this.timeOfDay;
    const changeWeather = settings.weather !== this.weather;
    if (changeTime) this.solarTime = 0;
    if (changeWeather) this.weatherTime = 0;
    this.timeOfDay = settings.timeOfDay;
    this.weather = settings.weather;
    if (instant && changeTime) this.twilight = this.timeOfDay === 'night' ? 1 : 0;
    if (instant && changeWeather) {
      this.front = this.weather === 'rain' ? 1 : 0;
      this.uniforms.uWet.value = this.front;
    }
    this.update(0);
  }

  update(dt: number) {
    const u = this.uniforms;
    u.uWeatherTime.value += dt;
    // Six minutes per day. The weather moves independently, with time for
    // clouds to gather before the downpour and for the road to dry afterwards.
    this.solarTime = (this.solarTime + dt) % 360;
    this.weatherTime = (this.weatherTime + dt) % 150;
    const cycle = smoothstep(90 - Math.abs(this.solarTime - 180), -26, 26);
    const shower = smoothstep(37 - Math.abs(this.weatherTime - 75), -16, 16);
    const targetTime = this.timeOfDay === 'cycle' ? cycle : Number(this.timeOfDay === 'night');
    const targetFront = this.weather === 'dynamic' ? shower : Number(this.weather === 'rain');
    this.twilight = approach(this.twilight, targetTime, dt / 3);
    this.front = approach(this.front, targetFront, dt / 4);
    const n = (u.uNight.value = smoothstep(this.twilight, 0, 1));
    const clouds = (u.uOvercast.value = smoothstep(this.front, 0, 0.84));
    const rain = (u.uRain.value = smoothstep(this.front, 0.22, 1));
    u.uWet.value = approach(u.uWet.value, rain, dt / (rain > u.uWet.value ? 4 : 18));
    const dusk = (u.uDusk.value = 4 * n * (1 - n) * (1 - clouds));
    const daylight = (1 - n) ** 2;
    u.uHorizonColor.value
      .copy(night)
      .lerp(day, daylight)
      .lerp(sunset, dusk * 0.48)
      .lerp(this.temp.copy(storm).lerp(overcast, daylight), clouds);
    u.uZenithColor.value
      .copy(midnight)
      .lerp(blue, daylight)
      .lerp(this.temp.copy(darkCloud).lerp(cloudBase, daylight), clouds);
    u.uSunDirection.value.set(lerp(30, 69, n), lerp(28, -23, n), -58).normalize();
    u.uMoonDirection.value.set(lerp(-0.76, -0.19, n), lerp(-0.26, 0.29, n), -1).normalize();
  }

  get sunlight() {
    const u = this.uniforms;
    return smoothstep(u.uSunDirection.value.y, -0.06, 0.23) * (1 - u.uOvercast.value);
  }

  get oppositeTime() {
    return this.timeOfDay === 'night' || (this.timeOfDay === 'cycle' && this.twilight > 0.5)
      ? 'day'
      : 'night';
  }

  get oppositeWeather() {
    return this.weather === 'rain' || (this.weather === 'dynamic' && this.front > 0.5)
      ? 'clear'
      : 'rain';
  }
}
