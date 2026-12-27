// Atmosphere: sky, lights, fog, stars, clouds, snow/leaves, smoke, wind.
import * as THREE from 'three';
import { clamp, damp, lerp, Rng, smoothstep, TAU } from './util.js';
import { SEASONS, TIME_PRESETS, WORLD, sunDirection } from './config.js';
import { makeLeafTexture, makeSoftCircleTexture, makeSmokeTexture } from './textures.js';
import { Mist } from './world/mist.js';
import { NOISE, extend } from './gfx/noise.js';
import { surface } from './gfx/surfaces.js';
import { lampUniforms, updateLamps, MAX_LAMPS } from './gfx/lamps.js';

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w; // on the far plane, behind everything
  }
`;

const SKY_FRAG = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uSunGlow;
  uniform float uRemnant;
  uniform vec3 uRemnantColor;
  uniform vec3 uRemnantDir;
  uniform float uTime;
  uniform float uCloud;
  uniform float uDisc;
  ${NOISE}
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.62));
    sky = mix(sky, uGround, smoothstep(0.0, -0.22, h));
    float sd = max(dot(d, normalize(uSunDir)), 0.0);
    sky += uSunColor * (pow(sd, 22.0) * 1.4 + pow(sd, 3.0) * 0.22) * uSunGlow;
    float sun = smoothstep(0.99965, 0.99988, sd) * uDisc;
    // faint warm band left by the set sun, hugging the horizon on its azimuth
    vec3 hd = normalize(vec3(d.x, 0.0, d.z));
    float az = max(dot(hd, normalize(uRemnantDir)), 0.0);
    float band = pow(az, 6.0) * smoothstep(0.3, 0.02, abs(h - 0.02));
    sky += uRemnantColor * band * uRemnant;
    // cloud: two sheets of noise sliding over each other, seen on a flat
    // ceiling so they bunch up toward the horizon; the side facing the sun
    // is lit, the thick middle goes dark
    if (h > 0.0) {
      vec2 c = d.xz / (h + 0.16);
      float warp = gFbm(c * 0.55 + uTime * 0.004);
      float body = gFbm(c * 0.95 + warp * 1.7 + vec2(uTime * 0.008, uTime * 0.003));
      float wisps = gFbm(vec2(c.x * 0.7 + c.y * 0.4, c.y * 3.1 - c.x) + warp * 2.4 - uTime * 0.006);
      float cover = smoothstep(0.44, 0.78, body) * 0.8 + smoothstep(0.5, 0.85, wisps) * 0.35;
      cover *= smoothstep(0.0, 0.16, h) * uCloud;
      float edge = gFbm((c - normalize(uSunDir.xz + 1e-4) * 0.16) * 0.95 + warp * 1.7 + vec2(uTime * 0.008, uTime * 0.003));
      float lit = clamp(0.5 + (body - edge) * 3.2, 0.0, 1.0);
      vec3 base = mix(uHorizon * 0.82, uZenith, 0.35);
      vec3 cloud = mix(base * 0.8, uHorizon * 1.18 + uSunColor * (0.1 + 0.5 * pow(sd, 5.0)) * uSunGlow, lit);
      sky = mix(sky, cloud, clamp(cover, 0.0, 0.9));
      sun *= 1.0 - clamp(cover, 0.0, 1.0) * 0.85;
    }
    sky += uSunColor * sun;
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

class Weather {
  constructor(scene, kind, count, size, opts = {}) {
    this.kind = kind;
    this.count = count;
    this.box = WORLD.snowBox;
    this.rng = new Rng(kind === 'snow' ? 4711 : 4712);
    const positions = new Float32Array(count * 3);
    this.vel = new Float32Array(count);
    this.spin = new Float32Array(count);
    this.state = [];
    for (let i = 0; i < count; i++) {
      positions[i * 3] = this.rng.float(-this.box.w / 2, this.box.w / 2);
      positions[i * 3 + 1] = this.rng.float(0, this.box.h);
      positions[i * 3 + 2] = this.rng.float(-this.box.d / 2, this.box.d / 2);
      this.vel[i] = this.rng.float(0.7, 1.6);
      this.spin[i] = this.rng.float(-1, 1);
      this.state.push({ phase: this.rng.float(0, TAU), sway: this.rng.float(0.4, 1.6) });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const tex = opts.leaf ? opts.leafTexture : makeSoftCircleTexture(64, '255,255,255', 2.0);
    const mat = new THREE.PointsMaterial({
      size,
      map: tex,
      transparent: true,
      opacity: opts.opacity ?? 0.9,
      depthWrite: false,
      sizeAttenuation: true,
      color: opts.color ?? 0xffffff,
      alphaTest: 0.02,
    });
    // flakes falling through the cone of a street lamp light up
    extend(mat, 'lamplit', (shader) => {
      Object.assign(shader.uniforms, lampUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform vec4 uLamps[${MAX_LAMPS}];\nuniform float uLampFade[${MAX_LAMPS}];\nuniform vec3 uLampLight;\nvarying vec3 vLampLit;`)
        .replace(
          '#include <fog_vertex>',
          `#include <fog_vertex>
          vLampLit = vec3(0.0);
          for (int i = 0; i < ${MAX_LAMPS}; i++) {
            vec3 d = position - uLamps[i].xyz;
            float r2 = dot(d, d);
            vLampLit += uLampLight * uLampFade[i] * smoothstep(0.3, 0.8, -d.y / sqrt(r2 + 0.01)) * 60.0 / (1.0 + r2 * 0.16);
          }`,
        );
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLampLit;').replace('#include <opaque_fragment>', 'outgoingLight += vLampLit;\n#include <opaque_fragment>');
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.positions = positions;
    scene.add(this.points);
  }

  update(dt, t, cam, wind, fall, sizeScale = 1) {
    const p = this.positions;
    const halfW = this.box.w / 2;
    const halfD = this.box.d / 2;
    for (let i = 0; i < this.count; i++) {
      const ix = i * 3;
      const st = this.state[i];
      let x = p[ix];
      let y = p[ix + 1];
      let z = p[ix + 2];
      const sway = Math.sin(t * st.sway + st.phase) * (this.kind === 'leaf' ? 1.5 : 0.5);
      y -= this.vel[i] * fall * dt;
      x += (wind.x * (1 + sway * 0.4) + sway * 0.35) * dt;
      z += (wind.z * (1 + sway * 0.3) + Math.cos(t * st.sway * 0.7 + st.phase) * 0.3) * dt;
      // recycle around the camera
      const rx = x - cam.x;
      const rz = z - cam.z;
      if (y < -0.3) {
        y += this.box.h;
        x = cam.x + this.rng.float(-halfW, halfW);
        z = cam.z + this.rng.float(-halfD, halfD);
      }
      if (rx > halfW) x -= this.box.w;
      else if (rx < -halfW) x += this.box.w;
      if (rz > halfD) z -= this.box.d;
      else if (rz < -halfD) z += this.box.d;
      p[ix] = x;
      p[ix + 1] = y;
      p[ix + 2] = z;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.material.size = this.baseSize * sizeScale;
  }
}

/** Half the side of the square round the camera that has sun shadows (m). */
const SHADOW_REACH = 80;
const _v4 = new THREE.Vector4();

const PRESET = Object.fromEntries(TIME_PRESETS.map((p) => [p.id, p]));
const at = (h, m) => h * 60 + m;
/**
 * A day in the polar town, as the minutes at which it looks like one of
 * the four presets: a long night, a late blue dawn, a few hours of low
 * sun, the evening the game is named for.
 */
const DAY = [
  [at(0, 0), 'night'],
  [at(8, 40), 'night'],
  [at(10, 10), 'dusk'],
  [at(11, 30), 'sunset'],
  [at(13, 0), 'afternoon'],
  [at(15, 20), 'afternoon'],
  [at(17, 5), 'sunset'],
  [at(18, 40), 'dusk'],
  [at(22, 10), 'night'],
];

export class Environment {
  constructor({ scene, renderer, world, time = 'dusk', season = 'winter', snow = 1, quality = 'high' }) {
    this.scene = scene;
    this.renderer = renderer;
    this.world = world;
    this.rng = new Rng(31415);
    this.season = season;
    this.snowSetting = snow;
    this.quality = quality;
    this.wind = { x: 0.6, z: -0.3, gust: 0.5 };
    this.ambientLevel = 1;
    this.indoor = 0;
    this.indoorTarget = 0;
    this.timeIndex = Math.max(0, TIME_PRESETS.findIndex((p) => p.id === time));
    /** The time of day in minutes; it runs while `running` is set. */
    this.minutes = Environment.parseClock(TIME_PRESETS[this.timeIndex].clock);
    this.running = false;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.airTint = new THREE.Color(1, 1, 1);
    // immediately align road surfaces, roofs and canopies with the starting season
    this.world.setSeason(season);

    // interpolated state
    this.cur = {
      zenith: new THREE.Color(),
      horizon: new THREE.Color(),
      ground: new THREE.Color(),
      sunColor: new THREE.Color(),
      hemiSky: new THREE.Color(),
      hemiGround: new THREE.Color(),
      fogColor: new THREE.Color(),
      sunIntensity: 0,
      elevation: 10,
      azimuth: 200,
      sunGlow: 0,
      hemiIntensity: 1,
      fogDensity: 0.01,
      lamp: 0,
      windowLit: 0,
      remnant: 0,
      stars: 0,
      moon: 0,
      cloudOpacity: 0.6,
      clockMinutes: 18 * 60,
    };
    this.remnantDir = new THREE.Vector3(0, 0, 1);
    const start = TIME_PRESETS[this.timeIndex];
    this.snapTo(start);
    this.buildSky();
    this.buildLights();
    this.buildStars();
    this.buildMist();
    this.buildWeather();
    this.buildSmoke();
    this.applyFog();
  }

  snapTo(preset) {
    const c = this.cur;
    c.zenith.setHex(preset.sky.zenith);
    c.horizon.setHex(preset.fog.color);
    c.ground.setHex(preset.sky.ground);
    c.sunColor.setHex(preset.sun.color);
    c.hemiSky.setHex(preset.hemi.sky);
    c.hemiGround.setHex(preset.hemi.ground);
    c.fogColor.setHex(preset.fog.color);
    c.sunIntensity = preset.sun.intensity;
    c.elevation = preset.sun.elevation;
    c.azimuth = preset.sun.azimuth;
    c.sunGlow = preset.sun.glow;
    c.hemiIntensity = preset.hemi.intensity;
    c.fogDensity = preset.fog.density;
    c.lamp = preset.lamp;
    c.windowLit = preset.windowLit;
    c.remnant = preset.remnant ?? 0;
    c.stars = preset.stars;
    c.moon = preset.moon;
    c.cloudOpacity = 0.55 + preset.stars * 0.25;
    c.clockMinutes = Environment.parseClock(preset.clock);
  }

  static parseClock(clock) {
    const [h, m] = clock.split(':').map(Number);
    return h * 60 + m;
  }

  get preset() {
    return TIME_PRESETS[this.timeIndex];
  }

  /**
   * The look of this minute of the day: the two moments it lies between
   * (DAY, below), blended. Same shape as a preset.
   */
  lookAt(minutes) {
    let k = DAY.length - 1;
    while (k > 0 && DAY[k][0] > minutes) k--;
    const [m0, id0] = DAY[k];
    const [m1, id1] = DAY[(k + 1) % DAY.length];
    const span = (m1 - m0 + 1440) % 1440 || 1440;
    const f = smoothstep(0, 1, ((minutes - m0 + 1440) % 1440) / span);
    const a = PRESET[id0];
    const b = PRESET[id1];
    this.timeIndex = TIME_PRESETS.indexOf(f < 0.5 ? a : b);
    const mix = (x, y) => x + (y - x) * f;
    const hue = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), f);
    // before noon the sun stands in the east: the evening sky, mirrored
    const az = (p) => (minutes < 780 && p.id !== 'night' ? 360 - p.sun.azimuth : p.sun.azimuth);
    return {
      baseTemp: mix(a.baseTemp, b.baseTemp),
      sky: { zenith: hue(a.sky.zenith, b.sky.zenith), horizon: hue(a.sky.horizon, b.sky.horizon), ground: hue(a.sky.ground, b.sky.ground) },
      sun: {
        color: hue(a.sun.color, b.sun.color),
        intensity: mix(a.sun.intensity, b.sun.intensity),
        elevation: mix(a.sun.elevation, b.sun.elevation),
        azimuth: mix(az(a), az(b)),
        glow: mix(a.sun.glow, b.sun.glow),
      },
      hemi: { sky: hue(a.hemi.sky, b.hemi.sky), ground: hue(a.hemi.ground, b.hemi.ground), intensity: mix(a.hemi.intensity, b.hemi.intensity) },
      fog: { color: hue(a.fog.color, b.fog.color), density: mix(a.fog.density, b.fog.density) },
      lamp: mix(a.lamp, b.lamp),
      windowLit: mix(a.windowLit, b.windowLit),
      remnant: mix(a.remnant ?? 0, b.remnant ?? 0),
      stars: mix(a.stars, b.stars),
      moon: mix(a.moon, b.moon),
      exposure: mix(a.exposure ?? 1, b.exposure ?? 1),
      air: mix(a.air, b.air),
      grade: {
        shadow: a.grade.shadow.map((v, i) => mix(v, b.grade.shadow[i])),
        light: a.grade.light.map((v, i) => mix(v, b.grade.light[i])),
        contrast: mix(a.grade.contrast, b.grade.contrast),
        saturation: mix(a.grade.saturation, b.grade.saturation),
        vignette: mix(a.grade.vignette, b.grade.vignette),
      },
    };
  }

  /** Puts the clock at a time of day (minutes) or moves it on by some. */
  setClock(minutes) {
    this.minutes = ((minutes % 1440) + 1440) % 1440;
  }

  get clock() {
    const total = Math.round(this.cur.clockMinutes) % 1440;
    const h = Math.floor(total / 60);
    const m = total % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  get temperature() {
    const base = (this.look?.baseTemp ?? this.preset.baseTemp) + SEASONS[this.season].tempShift;
    return Math.round(base + this.cur.stars * -1.5);
  }

  get timeLabel() {
    return this.preset.label;
  }

  /* ------------------------------------------------------------ build */

  buildSky() {
    const geo = new THREE.SphereGeometry(880, 32, 18);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: this.cur.zenith },
        uHorizon: { value: this.cur.horizon },
        uGround: { value: this.cur.ground },
        uSunColor: { value: this.cur.sunColor },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunGlow: { value: 0 },
        uRemnant: { value: 0 },
        uRemnantColor: { value: new THREE.Color(0xc98a5a) },
        uRemnantDir: { value: this.remnantDir },
        uTime: { value: 0 },
        uCloud: { value: 0.6 },
        uDisc: { value: 0 },
      },
    });
    this.sky = new THREE.Mesh(geo, this.skyMat);
    this.sky.frustumCulled = false;
    // last of the solid things: only the sky that shows gets shaded
    this.sky.renderOrder = 20;
    this.scene.add(this.sky);
    this.buildSkyLight(geo);
  }

  /**
   * The sky lights the town: the dome above, clouds and all, is rendered to
   * a small HDR cube and prefiltered, and every surface takes its ambient
   * light and its reflections from that. Refreshed as the day moves on.
   */
  buildSkyLight(geo) {
    this.skyScene = new THREE.Scene();
    const dome = new THREE.Mesh(geo, this.skyMat);
    dome.frustumCulled = false;
    this.skyScene.add(dome);
    this.skyCube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
    this.skyCamera = new THREE.CubeCamera(1, 1000, this.skyCube);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.skyLight = null;
    this.skyStamp = new THREE.Vector4(-9);
    this.skyAge = 0;
  }

  /** Points are sized in canvas pixels; the scene may be drawn smaller. */
  setPointScale(scale) {
    for (const { points } of this.snowLayers) {
      const mat = points.material;
      mat.userData.size ??= mat.size;
      mat.size = mat.userData.size * scale;
    }
  }

  updateSkyLight(dt) {
    this.skyAge += dt;
    if (this.skyLight && this.skyAge < 0.6) return;
    const c = this.cur;
    const now = _v4.set(c.zenith.b * 3 + c.zenith.r, c.horizon.r * 2 + c.horizon.b, c.sunGlow * 0.4, c.azimuth * 0.01);
    const s = this.skyStamp;
    if (this.skyLight && Math.hypot(now.x - s.x, now.y - s.y, now.z - s.z, now.w - s.w) < 0.012) return;
    this.skyStamp.copy(now);
    this.skyAge = 0;
    // the sun itself is a light of its own: leave its disc out of the cube
    const u = this.skyMat.uniforms;
    const disc = u.uDisc.value;
    u.uDisc.value = 0;
    this.skyCamera.update(this.renderer, this.skyScene);
    u.uDisc.value = disc;
    // the same target every time, so no material has to be set up again
    this.skyLight = this.pmrem.fromCubemap(this.skyCube.texture, this.skyLight);
    this.scene.environment = this.skyLight.texture;
  }

  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.quality === 'high' ? 4096 : 2048, this.quality === 'high' ? 4096 : 2048);
    const cam = this.sun.shadow.camera;
    cam.left = -SHADOW_REACH;
    cam.right = SHADOW_REACH;
    cam.top = SHADOW_REACH;
    cam.bottom = -SHADOW_REACH;
    cam.near = 1;
    cam.far = 320;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.05;
    // the widest penumbra, in texels: about 0.8 m on the ground
    this.sun.shadow.radius = this.quality === 'high' ? 20 : 10;
    this.sun.shadow.autoUpdate = false;
    this.scene.add(this.sun);
    this.sunTarget = new THREE.Object3D();
    this.scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;

    this.ambient = new THREE.AmbientLight(0xffffff, 0.08);
    this.scene.add(this.ambient);
  }

  buildStars() {
    const count = 1400;
    const rng = new Rng(808);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3(rng.float(-1, 1), rng.float(0.02, 1), rng.float(-1, 1)).normalize().multiplyScalar(820);
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 2.6,
      sizeAttenuation: false,
      map: makeSoftCircleTexture(32, '255,255,255', 2.0),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      color: 0xd6e4ff,
      fog: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;
    this.scene.add(this.stars);

    // aurora: two folded curtains hanging in the northern sky
    this.auroraMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uLevel: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLevel;
        varying vec2 vUv;
        void main() {
          float x = vUv.x;
          float v = vUv.y;
          // fine vertical rays drifting along the fold, and slow bright patches
          float rays = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(x * 210.0 + sin(x * 19.0 + uTime * 0.21) * 5.0 + uTime * 0.5), 2.0);
          float patches = 0.5 + 0.5 * sin(x * 13.0 - uTime * 0.11 + sin(x * 4.3 + uTime * 0.05) * 2.4);
          patches = 0.25 + 0.75 * patches * patches;
          // a sharp lower hem, a long fade upward
          float shape = smoothstep(0.0, 0.07, v) * pow(1.0 - v, 1.7);
          float ends = smoothstep(0.0, 0.14, x) * smoothstep(1.0, 0.86, x);
          vec3 col = mix(vec3(0.16, 1.0, 0.5), vec3(0.55, 0.25, 0.95), smoothstep(0.3, 0.95, v));
          gl_FragColor = vec4(col * shape * rays * patches * ends * uLevel, 1.0);
        }`,
    });
    this.aurora = new THREE.Group();
    for (const [radius, base, height, from, to, wobble] of [
      [700, 150, 330, -1.25, 0.9, 1],
      [760, 230, 280, -0.5, 1.45, 2.3],
    ]) {
      const geo = new THREE.PlaneGeometry(1, 1, 180, 1);
      const p = geo.attributes.position;
      const uv = geo.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const u = uv.getX(i);
        const a = from + (to - from) * u;
        const r = radius + Math.sin(u * 11 + wobble) * 70 + Math.sin(u * 29 + wobble * 2) * 22;
        const y = base + Math.sin(u * 6 + wobble) * 45 + uv.getY(i) * height;
        // azimuth 0 is due north (+z), toward the lighthouse
        p.setXYZ(i, Math.sin(a) * r, y, Math.cos(a) * r);
      }
      const curtain = new THREE.Mesh(geo, this.auroraMat);
      curtain.frustumCulled = false;
      curtain.renderOrder = -8;
      this.aurora.add(curtain);
    }
    this.scene.add(this.aurora);

    this.moonMat = new THREE.SpriteMaterial({
      map: makeSoftCircleTexture(128, '236,244,255', 1.6),
      color: 0xdfe9ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.moon = new THREE.Sprite(this.moonMat);
    this.moon.scale.set(90, 90, 1);
    this.moon.renderOrder = -8;
    this.scene.add(this.moon);
  }

  buildMist() {
    this.mist = new Mist(this.scene);
    this.mistColor = new THREE.Color();
  }

  buildWeather() {    const q = this.quality === 'high' ? 1 : 0.55;
    this.snowLayers = [
      new Weather(this.scene, 'snow', Math.round(2200 * q), 0.11, { opacity: 0.95, color: 0xf2f7ff }),
      new Weather(this.scene, 'snow', Math.round(1200 * q), 0.2, { opacity: 0.7, color: 0xe8f0ff }),
    ];
    this.leaf = new Weather(this.scene, 'leaf', Math.round(220 * q), 0.34, {
      opacity: 0.95,
      color: 0xffffff,
      leafTexture: makeLeafTexture(),
    });
    for (const layer of this.snowLayers) layer.baseSize = layer.points.material.size;
    this.leaf.baseSize = this.leaf.points.material.size;
    this.updateWeatherDensity(false);
  }

  buildSmoke() {
    const tex = makeSmokeTexture(192);
    this.spritePool = [];
    const rng = new Rng(9090);
    this.smokeAnchor = this.world.points.chimney ? this.world.points.chimney.clone() : new THREE.Vector3(161, 60, -109);
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0x9aa3ad, transparent: true, opacity: 0, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(this.smokeAnchor);
      this.scene.add(sprite);
      this.spritePool.push({
        sprite,
        life: rng.float(0, 1),
        speed: rng.float(1.4, 2.6),
        size: rng.float(3, 6),
        drift: rng.float(-1, 1),
      });
    }
  }

  applyFog() {
    const season = SEASONS[this.season];
    if (!this.scene.fog) this.scene.fog = new THREE.FogExp2(this.cur.fogColor.getHex(), this.cur.fogDensity * season.fogMul);
    this.scene.fog.color.copy(this.cur.fogColor);
    // Arctic air is clear: a haze you see a town through, not a town fog
    this.scene.fog.density = this.cur.fogDensity * season.fogMul * (this.fogScale ?? 0.13);
  }

  /* ------------------------------------------------------------ API */

  setTime(id) {
    const idx = TIME_PRESETS.findIndex((p) => p.id === id);
    if (idx < 0) return;
    this.timeIndex = idx;
    this.minutes = Environment.parseClock(TIME_PRESETS[idx].clock);
  }

  setSeason(id) {
    if (!SEASONS[id]) return;
    this.season = id;
    this.world.setSeason(id);
    this.updateWeatherDensity();
  }

  setSnowAmount(value) {
    this.snowSetting = clamp(value, 0, 1.5);
    this.updateWeatherDensity();
  }

  /** Inside a stairwell the snowfall, leaves and ground mist fade out. */
  setIndoors(on) {
    this.indoorTarget = on ? 1 : 0;
  }

  setQuality(q) {
    this.quality = q;
  }

  updateWeatherDensity(animate = true) {
    const season = SEASONS[this.season];
    const factor = season.snowAmount * this.snowSetting;
    this.snowFactor = factor;
    this.snowLayers.forEach((layer, i) => {
      const frac = i === 0 ? 0.65 : 0.35;
      layer.points.visible = factor > 0.02;
      layer.points.material.opacity = (i === 0 ? 0.95 : 0.7) * smoothstep(0, 0.35, factor);
      layer.density = frac * factor;
    });
    const leafFactor = season.leavesAmount * (this.snowSetting > 0 ? 1 : 0.6);
    this.leaf.points.visible = leafFactor > 0.05;
    this.leaf.density = leafFactor;
    this.leaf.points.material.opacity = smoothstep(0, 0.3, leafFactor) * 0.95;
  }

  /* ------------------------------------------------------------ update */

  update(dt, elapsed, camera) {
    // an hour of the day goes by in a minute and a half
    if (this.running) this.minutes = (this.minutes + dt * (60 / 90)) % 1440;
    const target = (this.look = this.lookAt(this.minutes));
    const c = this.cur;
    const rate = 1.5;
    this.indoor = damp(this.indoor, this.indoorTarget, 5, dt);

    c.zenith.lerp(new THREE.Color(target.sky.zenith), 1 - Math.exp(-rate * dt));
    c.horizon.lerp(new THREE.Color(target.fog.color), 1 - Math.exp(-rate * dt));
    c.ground.lerp(new THREE.Color(target.sky.ground), 1 - Math.exp(-rate * dt));
    c.sunColor.lerp(new THREE.Color(target.sun.color), 1 - Math.exp(-rate * dt));
    c.hemiSky.lerp(new THREE.Color(target.hemi.sky), 1 - Math.exp(-rate * dt));
    c.hemiGround.lerp(new THREE.Color(target.hemi.ground), 1 - Math.exp(-rate * dt));
    c.fogColor.lerp(new THREE.Color(target.fog.color), 1 - Math.exp(-rate * dt));
    c.sunIntensity = damp(c.sunIntensity, target.sun.intensity, rate, dt);
    c.elevation = damp(c.elevation, target.sun.elevation, rate, dt);
    c.azimuth = damp(c.azimuth, target.sun.azimuth, rate, dt);
    c.sunGlow = damp(c.sunGlow, target.sun.glow, rate, dt);
    c.hemiIntensity = damp(c.hemiIntensity, target.hemi.intensity, rate, dt);
    c.fogDensity = damp(c.fogDensity, target.fog.density, rate, dt);
    c.lamp = damp(c.lamp, target.lamp, rate, dt);
    c.windowLit = damp(c.windowLit, target.windowLit, rate, dt);
    c.remnant = damp(c.remnant, target.remnant ?? 0, rate, dt);
    c.stars = damp(c.stars, target.stars, rate, dt);
    c.moon = damp(c.moon, target.moon, rate, dt);
    c.cloudOpacity = damp(c.cloudOpacity, 0.5 + target.stars * 0.2, rate, dt);
    c.clockMinutes = this.minutes;

    // sun/moon direction
    const dir = sunDirection({ sun: { elevation: c.elevation, azimuth: c.azimuth } }, {});
    this.sunDir.set(dir.x, dir.y, dir.z).normalize();

    // wind
    const t = elapsed;
    const gustRaw = 0.5 + 0.5 * Math.sin(t * 0.07) * Math.sin(t * 0.031 + 1.7) + 0.3 * Math.sin(t * 0.19 + 0.4);
    this.wind.gust = clamp(gustRaw, 0.08, 1.4);
    const windStrength = SEASONS[this.season].wind * this.wind.gust;
    this.wind.x = Math.cos(t * 0.03) * windStrength * 1.1;
    this.wind.z = Math.sin(t * 0.024 + 1.1) * windStrength * 0.9;

    // lights
    this.hemi.color.copy(c.hemiSky);
    this.hemi.groundColor.copy(c.hemiGround);
    // most of the ambient light is the sky cube; what is left here is the
    // light bounced between the walls, which no sky can give
    this.hemi.intensity = c.hemiIntensity * 0.42;
    this.ambient.color.copy(c.hemiSky);
    this.ambient.intensity = c.hemiIntensity * 0.05;
    this.scene.environmentIntensity = 0.8;
    this.sun.color.copy(c.sunColor);
    // it sets behind the hills rather than shining up through the ground
    const risen = smoothstep(-0.5, 5, c.elevation);
    this.sun.intensity = c.sunIntensity * (0.25 + 0.75 * risen);
    // shadows fade in with the light instead of switching: a switch would
    // rebuild every material in town
    const shade = this.quality === 'low' ? 0 : risen * smoothstep(0.12, 0.32, c.sunIntensity) * (1 - this.indoor);
    this.sun.shadow.intensity = shade;
    this.frame = (this.frame ?? 0) + 1;
    this.sun.shadow.needsUpdate = shade > 0.004 && this.frame % 2 === 0; // the mirror takes the other frames
    const dist = 150;
    const px = camera ? Math.round(camera.position.x / 4) * 4 : 0;
    const pz = camera ? Math.round(camera.position.z / 4) * 4 : 0;
    const py = camera ? Math.max(0, Math.round((camera.position.y - 2) / 4) * 4) : 0;
    if (this.sun.shadow.needsUpdate || shade <= 0.004) {
      this.sun.position.set(px + this.sunDir.x * dist, py + Math.max(6, this.sunDir.y * dist), pz + this.sunDir.z * dist);
      this.sunTarget.position.set(px, py, pz);
    }

    // sky
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uSunGlow.value = c.sunGlow;
    this.skyMat.uniforms.uTime.value = t;
    this.skyMat.uniforms.uCloud.value = c.cloudOpacity * 1.25 * (1 - 0.55 * c.stars);
    this.skyMat.uniforms.uDisc.value = 9 * risen * (1 - c.moon) * (this.indoor > 0.5 ? 0 : 1);
    this.updateSkyLight(dt);
    // warm remnant band: pinned to the sunset azimuth, flat on the horizon
    const azRad = c.azimuth * (Math.PI / 180);
    this.remnantDir.set(Math.sin(azRad), 0, Math.cos(azRad)).normalize();
    this.skyMat.uniforms.uRemnant.value = c.remnant;

    // fog and exposure
    this.applyFog();
    this.renderer.toneMappingExposure = damp(this.renderer.toneMappingExposure, target.exposure ?? 1, rate, dt);

    // stars and moon
    this.starMat.opacity = c.stars;
    // the aurora wants a dark sky: a hint at blue hour, full at night
    this.auroraMat.uniforms.uTime.value = t;
    this.auroraMat.uniforms.uLevel.value = Math.max(0, c.stars - 0.08) ** 1.5 * 1.1 * (1 - this.indoor);
    this.aurora.visible = c.stars > 0.09;
    this.moonMat.opacity = c.moon * 0.9;
    // the night's light comes from the moon, so that is where it hangs
    const moonAz = PRESET.night.sun.azimuth * (Math.PI / 180);
    const moonEl = lerp(8, PRESET.night.sun.elevation, smoothstep(0.3, 1, c.moon)) * (Math.PI / 180);
    this.moon.position.set(Math.sin(moonAz) * Math.cos(moonEl), Math.sin(moonEl), Math.cos(moonAz) * Math.cos(moonEl)).multiplyScalar(800);
    // the sky travels with the camera: the world has no edge to stand at
    if (camera) {
      this.sky.position.set(camera.position.x, 0, camera.position.z);
      this.stars.position.copy(this.sky.position);
      this.aurora.position.copy(this.sky.position);
      this.moon.position.x += camera.position.x;
      this.moon.position.z += camera.position.z;
    }

    // drifting ground mist: density follows the fog preset and season
    const seasonFog = SEASONS[this.season].fogMul;
    const mistDensity = clamp((c.fogDensity * seasonFog - 0.006) / 0.008, 0, 1) * (1 - this.indoor);
    this.mistColor.copy(c.horizon).lerp(new THREE.Color(0xffffff), 0.4);
    this.mist.update(dt, t, this.wind, camera.position, mistDensity, this.mistColor);

    // windows (street lamps follow world.litLevel on their own)
    const camX = camera ? camera.position.x : 0;
    const camZ = camera ? camera.position.z : 0;
    this.world.setWindowLit(c.windowLit * 0.95);
    // entrance porches follow the street lamps; facades get a faint night lift
    this.world.porches?.update(c.lamp, camX, camZ, this.indoor > 0.5);
    if (this.world.facadeLift) this.world.facadeLift.value = 0.075 * clamp((1.05 - c.hemiIntensity) / 0.5, 0, 1) * c.lamp;
    // TV windows: slow cool flicker, gated by the window-light preset
    const tvGate = smoothstep(0.25, 0.5, c.windowLit);
    for (const tv of this.world.tvMats) {
      const wob = Math.sin(t * tv.speed + tv.phase) * Math.sin(t * tv.speed * 0.37 + tv.phase * 1.7);
      const dip = Math.sin(t * 0.31 + tv.phase * 2.3) > 0.93 ? 0.3 : 1;
      tv.mat.opacity = tvGate * (0.22 + 0.14 * wob) * dip;
    }
    // notice boards and posters: slightly backlit when the street lamps turn on
    for (const mat of this.world.posterMats) mat.emissiveIntensity = 0.1 + 0.45 * c.lamp;
    this.ambientLevel = c.lamp;

    // what the procedural surfaces, the haze and loose snow need to know
    surface.uGfxTime.value = t;
    surface.uDrift.value.x += this.wind.x * dt * 2.4;
    surface.uDrift.value.y += this.wind.z * dt * 2.4;
    updateLamps(this.world.lamps, camera, c.lamp * (1 - this.indoor));
    surface.uGlint.value.copy(c.sunColor).multiplyScalar(this.sun.intensity * 0.8 * risen);
    surface.uGlint.value.r += 0.5 * c.lamp;
    surface.uGlint.value.g += 0.36 * c.lamp;
    surface.uGlint.value.b += 0.24 * c.lamp;
    /** The colour of something white and loose in this light. */
    this.airTint.copy(c.hemiSky).multiplyScalar(0.62 * c.hemiIntensity).lerp(c.horizon, 0.45);
    this.airTint.r += c.sunColor.r * this.sun.intensity * 0.14 * risen + 0.07 * c.lamp;
    this.airTint.g += c.sunColor.g * this.sun.intensity * 0.14 * risen + 0.045 * c.lamp;
    this.airTint.b += c.sunColor.b * this.sun.intensity * 0.14 * risen + 0.025 * c.lamp;
    for (const layer of this.snowLayers) layer.points.material.color.copy(this.airTint).multiplyScalar(1.35);

    // precipitation
    this.snowLayers.forEach((layer) => {
      const visibleFrac = clamp(layer.density, 0, 1) * (1 - this.indoor);
      const shown = Math.max(0, Math.floor(layer.count * visibleFrac));
      layer.points.geometry.setDrawRange(0, shown);
      layer.update(dt, t, camera.position, this.wind, 1.6, 1);
    });
    const leafFrac = clamp(this.leaf.density, 0, 1) * (1 - this.indoor);
    if (this.leaf.points.visible) {
      this.leaf.points.geometry.setDrawRange(0, Math.max(0, Math.floor(this.leaf.count * leafFrac)));
      this.leaf.update(dt, t, camera.position, this.wind, 0.55, 1);
    }

    // chimney smoke
    for (const puff of this.spritePool) {
      puff.life += dt * 0.085 * puff.speed;
      if (puff.life > 1) puff.life -= 1;
      const life = puff.life;
      puff.sprite.position.set(
        this.smokeAnchor.x + this.wind.x * life * 30 + puff.drift * life * 5,
        this.smokeAnchor.y + life * 48,
        this.smokeAnchor.z + this.wind.z * life * 30 + puff.drift * life * 4
      );
      const scale = puff.size * (0.6 + life * 3.4);
      puff.sprite.scale.set(scale, scale * 0.9, 1);
      puff.sprite.material.opacity = Math.sin(clamp(life, 0, 1) * Math.PI) * 0.34;
      puff.sprite.material.color.copy(this.cur.horizon).lerp(new THREE.Color(0x8f959c), 0.55);
    }
  }
}
