// Loose snow and breath. One pool of soft sprites that move on the GPU: the
// CPU only writes a particle once, when it is born. Boots kick up powder and
// crumbs, landings throw a ring of it, wheels trail a plume, and in this
// cold you see yourself breathe.
import * as THREE from 'three';
import { NOISE } from './noise.js';

const MAX = 1400;
const POWDER = 0;
/** Powder off the wheels: far more of it, so each puff is thinner. */
const SPRAY = 0.3;
const CRUMB = 1;
const BREATH = 2;

const VERT = /* glsl */ `
  attribute vec3 aVel;
  attribute vec4 aLife; // born, lifetime, size, kind
  uniform float uTime;
  uniform float uScale;
  uniform vec2 uWind;
  varying float vAge;
  varying float vKind;
  varying float vSeed;
  varying float vFade;
  void main() {
    float t = uTime - aLife.x;
    float age = t / aLife.y;
    vAge = age;
    vKind = aLife.w;
    vSeed = fract(aLife.x * 7.31 + position.x * 3.7);
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    bool crumb = aLife.w > 0.5 && aLife.w < 1.5;
    float drag = crumb ? 0.6 : aLife.w > 1.5 ? 1.9 : 3.0;
    vec3 p = position + aVel * (1.0 - exp(-drag * t)) / drag;
    if (crumb) p.y = max(position.y - 0.02, p.y - 4.9 * t * t);
    else {
      // powder settles, breath rises; both go with the wind
      p.xz += uWind * t * t * (aLife.w > 1.5 ? 0.22 : 0.4);
      p.y += aLife.w > 1.5 ? 0.07 * t : -0.16 * t * t;
      p += 0.05 * age * vec3(sin(t * 3.0 + vSeed * 40.0), sin(t * 2.3 + vSeed * 17.0), cos(t * 2.7 + vSeed * 29.0));
    }
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = crumb ? aLife.z : aLife.z * (0.35 + 1.5 * sqrt(age));
    gl_PointSize = min(size * uScale / max(0.05, -mv.z), 460.0);
    // never a sprite plastered across the eye
    vFade = smoothstep(0.1, 0.45, -mv.z);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uTint;
  varying float vAge;
  varying float vKind;
  varying float vSeed;
  varying float vFade;
  ${NOISE}
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float r = length(q) * 2.0;
    float a;
    if (vKind > 0.5 && vKind < 1.5) {
      a = smoothstep(1.0, 0.55, r) * 0.9 * (1.0 - vAge * vAge);
    } else {
      // a puff eaten away by noise as it thins out
      float n = gFbm(q * 4.2 + vSeed * 91.0 + vAge * 0.7);
      a = smoothstep(1.0, 0.1, r + (n - 0.5) * 1.1);
      a *= smoothstep(vAge * 0.75, vAge * 0.75 + 0.45, n + 0.22);
      a *= smoothstep(0.0, 0.06, vAge) * (1.0 - vAge);
      a *= vKind > 1.5 ? 0.075 : vKind > 0.1 ? 0.24 : 0.5;
    }
    a *= vFade;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uTint, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const rand = (a, b) => a + Math.random() * (b - a);

export class SnowDust {
  constructor(scene) {
    const geo = new THREE.BufferGeometry();
    const attr = (n) => new THREE.BufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage);
    this.pos = attr(3);
    this.vel = attr(3);
    this.life = attr(4);
    this.life.array.fill(-1000);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('aVel', this.vel);
    geo.setAttribute('aLife', this.life);
    this.uniforms = { uTime: { value: 0 }, uScale: { value: 600 }, uWind: { value: new THREE.Vector2() }, uTint: { value: new THREE.Color(1, 1, 1) } };
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false }));
    this.points.name = 'snow-dust';
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
    this.next = 0;
    this.dirty = false;
    this.time = 0;
    this.lastBorn = -100;
    this.breathIn = 2;
    this.breathOut = 0;
    this.wheelDebt = 0;
    this.quality = 'high';
  }

  emit(kind, x, y, z, vx, vy, vz, life, size) {
    const i = this.next;
    this.next = (i + 1) % MAX;
    this.pos.setXYZ(i, x, y, z);
    this.vel.setXYZ(i, vx, vy, vz);
    this.life.setXYZW(i, this.time, life, size, kind);
    this.lastBorn = this.time;
    this.dirty = true;
  }

  /** A boot comes down at (x, y, z), walking toward `yaw`. */
  step(x, y, z, yaw, surface, speed) {
    const loose = surface === 'snow' ? 1 : surface === 'ice' ? 0.3 : 0.4;
    const push = Math.min(speed / 2.75, 2.1);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const puffs = Math.round(7 * loose * push);
    for (let i = 0; i < puffs; i++) {
      const a = rand(0, Math.PI * 2);
      const out = rand(0.1, 0.5) * push;
      // the boot kicks it on ahead, or a runner would never see it
      const kick = speed * rand(0.6, 1.5);
      this.emit(POWDER, x + Math.cos(a) * 0.1 + fx * 0.3, y + 0.04, z + Math.sin(a) * 0.1 + fz * 0.3, Math.cos(a) * out + fx * kick, rand(0.25, 0.8) * push, Math.sin(a) * out + fz * kick, rand(0.6, 1.5), rand(0.16, 0.36) * (0.7 + 0.3 * push));
    }
    const crumbs = Math.round(9 * loose * push);
    for (let i = 0; i < crumbs; i++) {
      this.emit(CRUMB, x + rand(-0.09, 0.09), y + 0.03, z + rand(-0.09, 0.09), fx * rand(0.7, 1.6) * speed + rand(-0.4, 0.4), rand(0.5, 1.7), fz * rand(0.7, 1.6) * speed + rand(-0.4, 0.4), rand(0.3, 0.55), rand(0.008, 0.024));
    }
  }

  land(x, y, z, impact) {
    const n = Math.round(12 + 26 * impact);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
      const out = rand(0.8, 2.2) * (0.5 + impact);
      this.emit(POWDER, x + Math.cos(a) * 0.15, y + 0.05, z + Math.sin(a) * 0.15, Math.cos(a) * out, rand(0.2, 0.9), Math.sin(a) * out, rand(0.8, 1.7), rand(0.25, 0.5));
      if (i % 2) this.emit(CRUMB, x, y + 0.05, z, Math.cos(a) * out, rand(1, 2.4), Math.sin(a) * out, 0.6, rand(0.01, 0.026));
    }
  }

  /** The plume off the back wheels of the car being driven. */
  wheels(car, surface, dt) {
    const speed = Math.hypot(car.vx, car.vz);
    if (speed < 1.2) return;
    const slip = Math.abs(car.vx * Math.cos(car.heading) - car.vz * Math.sin(car.heading));
    const loose = surface === 'snow' ? 1 : 0.4;
    this.wheelDebt += dt * loose * (speed * 3.4 + slip * 26);
    while (this.wheelDebt > 1) {
      this.wheelDebt -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const p = car.toWorld(side * 0.67 + rand(-0.08, 0.08), 0.1, -1.3 + rand(-0.15, 0.1), _p);
      const k = Math.min(speed / 14, 1.2);
      this.emit(SPRAY, p.x, p.y, p.z, car.vx * 0.42 + rand(-0.6, 0.6), rand(0.4, 1.6) * k, car.vz * 0.42 + rand(-0.6, 0.6), rand(0.6, 1.4), rand(0.3, 0.7) * (0.45 + 0.55 * k));
      if (Math.random() < 0.35) this.emit(CRUMB, p.x, p.y, p.z, car.vx * 0.5 + rand(-0.8, 0.8), rand(1, 2.8) * k, car.vz * 0.5 + rand(-0.8, 0.8), 0.6, rand(0.012, 0.03));
    }
  }

  /** Breathing: slow standing still, quick after a run. */
  breathe(dt, camera, effort) {
    this.breathIn -= dt;
    if (this.breathIn <= 0) {
      this.breathIn = 3.9 - 2.3 * effort;
      this.breathOut = 0.5 - 0.15 * effort;
    }
    if (this.breathOut <= 0) return;
    this.breathOut -= dt;
    if (Math.random() > dt * 26) return;
    camera.getWorldDirection(_d);
    _p.copy(camera.position).addScaledVector(_d, 0.24);
    _p.y -= 0.13;
    const v = 0.85 + effort * 0.6;
    this.emit(BREATH, _p.x, _p.y, _p.z, _d.x * v + rand(-0.09, 0.09), _d.y * v * 0.6 - 0.06 + rand(-0.05, 0.05), _d.z * v + rand(-0.09, 0.09), rand(0.9, 1.6), rand(0.08, 0.16));
  }

  update(dt, { camera, wind, tint, height }) {
    this.time += dt;
    const u = this.uniforms;
    u.uTime.value = this.time;
    u.uScale.value = (height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    u.uWind.value.set(wind.x, wind.z);
    // powder and breath are white: they take the light's level, less its hue
    const grey = (tint.r + tint.g + tint.b) / 3;
    u.uTint.value.setRGB(grey, grey, grey * 1.04).lerp(tint, 0.4);
    if (this.dirty) {
      this.pos.needsUpdate = this.vel.needsUpdate = this.life.needsUpdate = true;
      this.dirty = false;
    }
    this.points.visible = this.time - this.lastBorn < 3;
  }
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
