// The cabin you sit in. Parked cars keep the plain cabin of vehicles.js; the
// one being driven gets this instead: pleated seats, a wood-veneer binnacle
// with instruments that work, a mirror that shows the road behind, frost
// creeping in from the edges of the glass and wipers to clear the middle.
// One of each model is built, on first use, and moves from car to car.
//
// Car space: +z is forward, +x the driver's (left) side, y = 0 the road.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, damp } from '../util.js';
import { NOISE, extend } from '../gfx/noise.js';
import { MIRROR_LAYER, mirror } from '../gfx/reflection.js';

/* ---------------------------------------------------------- material */

/** What a part is made of; the shader reads it per vertex. */
const VINYL = 0;
const PLASTIC = 1;
const CHROME = 2;
const CARPET = 3;
const PAINT = 4;
const LINER = 5;
const RUBBER = 6;
const WOOD = 7;

const cabinLight = () => ({
  /** Where the floor and the window line are, for the light that gets in. */
  uSill: { value: new THREE.Vector2(0.35, 0.95) },
  uDash: { value: new THREE.Vector3() },
  uDashGlow: { value: 0 },
  uWash: { value: new THREE.Color(0) },
  uWashDir: { value: new THREE.Vector3(0, 1, 0) },
});

/** One material for the whole cabin: grain, sheen and relief per part, all
 * noise in the car's own space so it rides along. */
function upholstery(light) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  return extend(mat, 'cockpit', (shader) => {
    Object.assign(shader.uniforms, light);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aMat;\nvarying float vMat;\nvarying vec3 vCab;\nvarying vec3 vCabN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvCab = position;\nvCabN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vMat;
        varying vec3 vCab;
        varying vec3 vCabN;
        uniform vec2 uSill;
        uniform vec3 uDash;
        uniform float uDashGlow;
        uniform vec3 uWash;
        uniform vec3 uWashDir;
        ${NOISE}
        bool cabIs(float id) { return abs(vMat - id) < 0.5; }
        /* leather cells: distance to the nearest of a jittered lattice */
        float cabCells(vec2 p) {
          vec2 i = floor(p);
          vec2 f = p - i;
          float d = 1.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = g + vec2(gHash(i + g), gHash(i + g + 19.0)) - f;
            d = min(d, dot(o, o));
          }
          return sqrt(d);
        }
        vec3 cabBump(vec3 n, vec3 pos, float h, float side) {
          vec3 sx = dFdx(pos);
          vec3 sy = dFdy(pos);
          vec3 r1 = cross(sy, n);
          vec3 r2 = cross(n, sx);
          float det = dot(sx, r1) * side;
          return normalize(max(abs(det), 1e-9) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // flat coordinates on whichever face this is
        vec3 cn = abs(normalize(vCabN));
        vec2 cp = cn.x > cn.y && cn.x > cn.z ? vCab.zy : cn.y > cn.z ? vCab.xz : vCab.xy;
        float cRough = 0.6;
        float cMetal = 0.0;
        float cBump = 0.0;
        float worn = gFbm(cp * 7.0 + 3.0);
        if (cabIs(${VINYL}.0)) {
          float c = cabCells(cp * 330.0);
          cBump = c * 0.00022;
          cRough = 0.44 + 0.2 * worn;
          diffuseColor.rgb *= (0.8 + 0.28 * c) * (0.86 + 0.28 * worn);
          // cracks where decades of coats have rubbed
          float crack = smoothstep(0.02, 0.0, abs(gFbm(cp * vec2(17.0, 40.0)) - 0.5)) * smoothstep(0.62, 0.8, worn);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.25, 0.18), crack * 0.4);
        } else if (cabIs(${PLASTIC}.0)) {
          cBump = gNoise(cp * 900.0) * 0.00007;
          cRough = 0.52 + 0.16 * worn;
          diffuseColor.rgb *= 0.88 + 0.24 * worn;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.32, 0.29), smoothstep(0.45, 0.9, worn) * 0.16 * max(vCabN.y, 0.0));
        } else if (cabIs(${CHROME}.0)) {
          cMetal = 1.0;
          cRough = 0.1 + 0.22 * smoothstep(0.45, 0.8, gFbm(cp * 34.0));
        } else if (cabIs(${CARPET}.0)) {
          float f = gNoise(cp * 420.0) * 0.6 + gNoise(cp * vec2(190.0, 700.0)) * 0.4;
          cBump = f * 0.0008;
          cRough = 1.0;
          diffuseColor.rgb *= 0.5 + 0.95 * f;
          // salt and slush trodden in
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.43, 0.44), smoothstep(0.55, 0.85, gFbm(cp * 11.0)) * 0.3);
        } else if (cabIs(${PAINT}.0)) {
          cRough = 0.32 + 0.14 * worn;
          cBump = gNoise(cp * 260.0) * 0.00005;
          float chip = smoothstep(0.74, 0.77, gFbm(cp * 21.0));
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.9 + 0.18 * worn), vec3(0.13, 0.09, 0.07), chip * 0.8);
        } else if (cabIs(${LINER}.0)) {
          // perforated vinyl, yellowed by smoke
          vec2 h = fract(cp * 85.0) - 0.5;
          float hole = smoothstep(0.2, 0.1, length(h));
          cRough = 0.85;
          diffuseColor.rgb *= (1.0 - 0.55 * hole) * mix(vec3(1.0), vec3(0.86, 0.76, 0.56), smoothstep(0.35, 0.8, worn));
        } else if (cabIs(${RUBBER}.0)) {
          cRough = 0.82;
          diffuseColor.rgb *= 0.8 + 0.4 * worn;
        } else {
          // veneer under lacquer
          vec2 w = cp * vec2(5.0, 58.0);
          float ring = gFbm(w + gFbm(cp * vec2(3.0, 9.0)) * 5.0);
          diffuseColor.rgb = mix(vec3(0.085, 0.032, 0.014), vec3(0.33, 0.15, 0.06), smoothstep(0.25, 0.75, ring));
          diffuseColor.rgb *= 0.85 + 0.3 * gNoise(cp * vec2(60.0, 900.0));
          cRough = 0.17;
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = cRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = cMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (cBump > 0.0) normal = cabBump(normal, -vViewPosition, cBump, faceDirection);')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // skylight only comes in through the glass: it dies away under the
        // window line, in the footwells and under the dash
        float open = mix(0.2, 0.9, smoothstep(uSill.x, uSill.y + 0.12, vCab.y));
        open *= mix(1.0, 0.45, smoothstep(uDash.z - 0.12, uDash.z + 0.1, vCab.z) * smoothstep(uDash.y - 0.04, uDash.y - 0.16, vCab.y));
        open *= vCabN.y < -0.4 ? 0.75 : 1.0;
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open;
        // the instruments' own light on what is round them, and the street
        // lamps sweeping through as you pass under
        vec3 toDash = uDash - vec3(0.0, 0.0, 0.1) - vCab;
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.55, 0.95, 0.62) * uDashGlow * (0.25 + 0.75 * max(dot(normalize(toDash), vCabN), 0.0)) / (0.25 + 38.0 * dot(toDash, toDash));
        reflectedLight.directDiffuse += diffuseColor.rgb * uWash * max(dot(vCabN, uWashDir), 0.0) * smoothstep(uSill.x, uSill.y, vCab.y);`,
      );
  });
}

/* ---------------------------------------------------------- glass */

const GLASS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const GLASS_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  uniform vec2 uSize;     // metres
  uniform float uFrost;
  uniform float uWiped;   // 1 on the windshield
  uniform float uTime;
  uniform float uSnow;
  uniform float uSweep;   // seconds since the wipers last passed
  uniform vec3 uTint;
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  uniform vec4 uPivots;   // foot of each wiper on the pane, metres
  ${NOISE}
  void main() {
    vec2 p = vUv * uSize;
    vec2 e = min(p, uSize - p);
    float edge = min(e.x, e.y);
    // what the blades reach
    float arc = 0.0;
    for (int i = 0; i < 2; i++) {
      vec2 o = i == 0 ? uPivots.xy : uPivots.zw;
      vec2 d = p - o;
      float r = length(d);
      arc = max(arc, smoothstep(0.455, 0.44, r) * smoothstep(0.1, 0.12, r) * step(0.0, d.y));
    }
    arc *= uWiped;
    // frost: feathers growing in from the frame
    vec2 q = p * 14.0;
    float warp = gFbm(q * 0.7);
    float fern = abs(gFbm(q * vec2(2.2, 4.0) + warp * 2.2) - 0.5) * 2.0;
    fern = mix(fern, gFbm(q * 9.0), 0.45);
    float reach = 0.035 + 0.1 * uFrost + 0.05 * gFbm(p * 5.0);
    float frost = smoothstep(reach, reach * 0.12, edge + fern * 0.045) * (0.55 + 0.45 * (1.0 - fern));
    frost *= 1.0 - arc * 0.94;
    // road film: left alone outside the arcs, faint streaks inside them
    float film = (0.02 + 0.06 * gFbm(p * 9.0)) * mix(1.0, 0.25, arc);
    vec2 a = p - uPivots.xy;
    film += arc * 0.035 * smoothstep(0.62, 0.8, gNoise(vec2(length(a) * 150.0, 3.0)));
    // flakes that land and melt to beads until the next sweep
    float beads = 0.0;
    float glint = 0.0;
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? 42.0 : 75.0;
      vec2 c = floor(p * s);
      float seed = gHash(c + float(k) * 31.0);
      float when = gHash(c + 57.0) * 9.0;
      float since = mix(9.0, uSweep, max(arc, 0.0));
      vec2 at = fract(p * s) - 0.5 - (vec2(gHash(c + 3.0), gHash(c + 8.0)) - 0.5) * 0.5;
      float r = length(at);
      float on = step(1.0 - 0.3 * uSnow, seed) * step(when, since);
      beads += on * smoothstep(0.24, 0.14, r) * 0.3;
      glint += on * smoothstep(0.12, 0.02, length(at - vec2(-0.05, 0.07)));
    }
    vec3 v = normalize(vWorld - cameraPosition);
    // dirt lights up when you drive into the sun
    float glare = pow(max(dot(v, uSunDir), 0.0), 7.0);
    float alpha = clamp(frost * 0.72 + film + beads, 0.0, 0.88);
    vec3 col = uTint * (0.75 + 0.5 * frost) + uSun * (0.022 + glare * (0.2 + 0.35 * frost)) + uTint * glint;
    alpha = clamp(alpha + film * glare * 0.5 * dot(uSun, vec3(0.6)) + glint * 0.3, 0.0, 0.95);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/* ---------------------------------------------------------- parts */

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Collects parts and bakes them into one mesh for the material above. */
class Kit {
  constructor() {
    this.parts = [];
  }

  add(mat, color, geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const n = g.attributes.position.count;
    const c = new THREE.Color(color);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(n).fill(mat), 1));
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aMat'].includes(name)) g.deleteAttribute(name);
    this.parts.push(g);
    return g;
  }

  /** A box with soft edges, tilted about x, then set down. */
  soft(mat, color, w, h, d, x, y, z, { r = 0.012, rx = 0, ry = 0, rz = 0, seg = 3 } = {}) {
    const g = new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
    if (rz) g.rotateZ(rz);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    return this.add(mat, color, g.translate(x, y, z));
  }

  /** A round bar from a to b. */
  rod(mat, color, a, b, r, r2 = r, seg = 12) {
    const dir = V(0, 0, 0).subVectors(b, a);
    const g = new THREE.CylinderGeometry(r2, r, dir.length(), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.normalize()));
    return this.add(mat, color, g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
  }

  /** A disc or drum facing the driver (along z). */
  knob(mat, color, r, len, x, y, z, seg = 24) {
    return this.add(mat, color, new THREE.CylinderGeometry(r * 0.94, r, len, seg).rotateX(-Math.PI / 2).translate(x, y, z));
  }

  ring(mat, color, r, tube, x, y, z, seg = 36) {
    return this.add(mat, color, new THREE.TorusGeometry(r, tube, 8, seg).translate(x, y, z));
  }

  ball(mat, color, r, x, y, z) {
    return this.add(mat, color, new THREE.SphereGeometry(r, 18, 12).translate(x, y, z));
  }

  bake() {
    const g = mergeGeometries(this.parts, false);
    this.parts = [];
    return g;
  }
}

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const SWEEP = Math.PI * 1.5;

/** A dial face: ticks and numbers round three quarters of a circle. */
function dialTexture({ max, step, minor = 2, label, small = '', red = Infinity, from = 0, names = null }) {
  return canvasTexture(384, 384, (c, w) => {
    const m = w / 2;
    const bg = c.createRadialGradient(m, m, 20, m, m, m);
    bg.addColorStop(0, '#17191a');
    bg.addColorStop(1, '#08090a');
    c.fillStyle = bg;
    c.beginPath();
    c.arc(m, m, m, 0, Math.PI * 2);
    c.fill();
    c.translate(m, m);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const n = Math.round((max - from) / step) * minor;
    for (let i = 0; i <= n; i++) {
      const a = -SWEEP / 2 + (i / n) * SWEEP;
      const value = from + (i / n) * (max - from);
      const major = i % minor === 0;
      c.strokeStyle = value >= red ? '#e2482c' : '#e9e6d6';
      c.lineWidth = major ? 6 : 3;
      c.beginPath();
      c.moveTo(Math.sin(a) * m * 0.93, -Math.cos(a) * m * 0.93);
      c.lineTo(Math.sin(a) * m * (major ? 0.8 : 0.86), -Math.cos(a) * m * (major ? 0.8 : 0.86));
      c.stroke();
      if (major) {
        c.fillStyle = value >= red ? '#e2482c' : '#f0eddd';
        c.font = `bold ${names ? 46 : 34}px "Arial Narrow", Arial, sans-serif`;
        c.fillText(names ? (names[i / minor] ?? '') : String(Math.round(value)), Math.sin(a) * m * 0.63, -Math.cos(a) * m * 0.63);
      }
    }
    c.fillStyle = '#c9c6b8';
    c.font = 'bold 30px Arial, sans-serif';
    c.fillText(label, 0, m * 0.42);
    c.font = '22px Arial, sans-serif';
    c.fillText(small, 0, m * 0.62);
  });
}

/** A flat printed face looking back at the driver. */
function face(texture, w, h, x, y, z, { lit = true, round = false } = {}) {
  const geo = round ? new THREE.CircleGeometry(w / 2, 36) : new THREE.PlaneGeometry(w, h);
  geo.rotateY(Math.PI);
  const mat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5, emissive: lit ? 0xb4f0c0 : 0x000000, emissiveMap: lit ? texture : null, emissiveIntensity: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  return mesh;
}

const needleGeo = (len) => {
  const g = new THREE.BoxGeometry(0.0022, len, 0.0012);
  g.translate(0, len * 0.36, 0);
  return g;
};

/** Everything the two models share: instruments, glass, mirror, wipers. */
class Cockpit {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'cockpit';
    this.light = cabinLight();
    this.trim = upholstery(this.light);
    this.kit = new Kit();
    this.faces = [];
    this.needles = {};
    this.glasses = [];
    this.wipers = [];
    this.wiperT = 0;
    this.rpm = 800;
    this.needleMat = new THREE.MeshStandardMaterial({ color: 0xe8431f, emissive: 0xff4a1c, emissiveIntensity: 0.25, roughness: 0.5 });
  }

  /** A gauge: printed face, chrome bezel, a needle on its boss. */
  dial(id, spec, r, x, y, z) {
    const f = face(dialTexture(spec), r * 2, r * 2, x, y, z, { round: true });
    this.faces.push(f);
    this.root.add(f);
    this.kit.ring(CHROME, 0xd8dade, r + 0.003, 0.0045, x, y, z - 0.003);
    this.kit.ring(PLASTIC, 0x0c0d0e, r - 0.001, 0.003, x, y, z - 0.004);
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z - 0.006);
    pivot.add(new THREE.Mesh(needleGeo(r * 1.02), this.needleMat));
    this.root.add(pivot);
    this.kit.knob(PLASTIC, 0x101112, r * 0.12, 0.005, x, y, z - 0.008, 16);
    this.needles[id] = pivot;
  }

  /** Needle position from 0 to 1. */
  point(id, k, dt, rate = 7) {
    const n = this.needles[id];
    if (n) n.rotation.z = damp(n.rotation.z, -SWEEP / 2 + clamp(k, 0, 1.04) * SWEEP, rate, dt);
  }

  /** The clock runs on the town's time. */
  clock(r, x, y, z) {
    const f = face(
      canvasTexture(256, 256, (c, w) => {
        const m = w / 2;
        c.fillStyle = '#0c0d0e';
        c.beginPath();
        c.arc(m, m, m, 0, 7);
        c.fill();
        c.translate(m, m);
        c.fillStyle = c.strokeStyle = '#eceadb';
        c.font = 'bold 40px Arial, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        for (let i = 1; i <= 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          if (i % 3 === 0) c.fillText(String(i), Math.sin(a) * m * 0.7, -Math.cos(a) * m * 0.7);
          else {
            c.lineWidth = 6;
            c.beginPath();
            c.moveTo(Math.sin(a) * m * 0.9, -Math.cos(a) * m * 0.9);
            c.lineTo(Math.sin(a) * m * 0.74, -Math.cos(a) * m * 0.74);
            c.stroke();
          }
        }
      }),
      r * 2,
      r * 2,
      x,
      y,
      z,
      { round: true },
    );
    this.faces.push(f);
    this.root.add(f);
    this.kit.ring(CHROME, 0xd8dade, r + 0.002, 0.004, x, y, z - 0.003);
    const mat = new THREE.MeshStandardMaterial({ color: 0xf2efe0, emissive: 0xb4f0c0, emissiveIntensity: 0, roughness: 0.5 });
    this.handMat = mat;
    for (const [id, len] of [['hour', 0.55], ['minute', 0.8]]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z - 0.004);
      pivot.add(new THREE.Mesh(needleGeo(r * len * 1.2), mat));
      this.root.add(pivot);
      this[id] = pivot;
    }
  }

  /** The radio: chrome face, tuning scale that lights up when it is on. */
  radio(x, y, z, w = 0.19) {
    const k = this.kit;
    k.soft(PLASTIC, 0x101113, w + 0.012, 0.062, 0.03, x, y, z + 0.008, { r: 0.004 });
    k.soft(CHROME, 0xc9ccd0, w, 0.052, 0.012, x, y, z - 0.01, { r: 0.004 });
    const tex = canvasTexture(512, 128, (c, cw, ch) => {
      c.fillStyle = '#1a160c';
      c.fillRect(0, 0, cw, ch);
      c.fillStyle = c.strokeStyle = '#f0dfa4';
      c.font = 'bold 26px Arial, sans-serif';
      c.textAlign = 'center';
      c.fillText('СВ  5.5  7   9   12   16', cw / 2, 40);
      c.fillText('ДВ  150  200  250  400', cw / 2, 108);
      c.lineWidth = 2;
      for (let i = 0; i <= 40; i++) {
        c.beginPath();
        c.moveTo(24 + i * 11.6, 54);
        c.lineTo(24 + i * 11.6, i % 5 ? 64 : 74);
        c.stroke();
      }
    });
    const scale = face(tex, w * 0.52, 0.026, x, y + 0.004, z - 0.0168);
    scale.material.emissive.setHex(0xffc05a);
    this.root.add(scale);
    this.radioFace = scale.material;
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.0018, 0.024, 0.0014), this.needleMat);
    pin.position.set(x - w * 0.1, y + 0.004, z - 0.0178);
    this.root.add(pin);
    for (const s of [-1, 1]) {
      k.knob(PLASTIC, 0x141517, 0.0135, 0.02, x + s * w * 0.385, y, z - 0.026);
      k.knob(CHROME, 0xd8dade, 0.0075, 0.004, x + s * w * 0.385, y, z - 0.0375);
    }
    for (let i = 0; i < 5; i++) k.soft(CHROME, 0xd2d4d8, 0.015, 0.007, 0.01, x + (i - 2) * 0.0185, y - 0.0195, z - 0.02, { r: 0.0015, seg: 2 });
  }

  /** A thin-rimmed wheel; turns with the front ones. */
  wheel({ x, y, z, r, rake, tube = 0.0115, spokes, color = 0x17181a }) {
    const k = new Kit();
    k.ring(PLASTIC, color, r, tube, 0, 0, 0, 72);
    // finger grips moulded behind the rim
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      k.add(PLASTIC, color, new THREE.SphereGeometry(tube * 0.62, 7, 5).translate(Math.cos(a) * (r - tube * 0.35), Math.sin(a) * (r - tube * 0.35), tube * 0.72));
    }
    for (const a of spokes) {
      const d = V(Math.cos(a), Math.sin(a), 0);
      const n = V(-d.y, d.x, 0);
      for (const o of [-0.008, 0.008]) k.rod(CHROME, 0xc4c7cb, d.clone().multiplyScalar(0.035).addScaledVector(n, o * 1.8).setZ(0.018), d.clone().multiplyScalar(r - 0.004).addScaledVector(n, o).setZ(0), 0.0042);
    }
    // hub, horn pad, the boat badge
    k.add(PLASTIC, color, new THREE.CylinderGeometry(0.047, 0.056, 0.03, 32).rotateX(-Math.PI / 2).translate(0, 0, 0.012));
    k.ring(CHROME, 0xd8dade, 0.043, 0.0028, 0, 0, -0.004);
    k.add(PLASTIC, 0x222428, new THREE.SphereGeometry(0.041, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.003));
    k.ring(CHROME, 0xd8dade, 0.0125, 0.0014, 0, 0, -0.0165, 24);
    k.rod(CHROME, 0xd8dade, V(0.008, -0.004, -0.0168), V(-0.008, -0.004, -0.0168), 0.0012);
    k.rod(CHROME, 0xd8dade, V(0, -0.004, -0.0168), V(0, 0.009, -0.0168), 0.0012);
    const tilt = new THREE.Group();
    tilt.position.set(x, y, z);
    tilt.rotation.x = rake;
    this.steering = this.mesh(k.bake(), tilt);
    this.root.add(tilt);
  }

  mesh(geo, parent = this.root, cast = false) {
    const m = new THREE.Mesh(geo, this.trim);
    m.receiveShadow = true;
    m.castShadow = cast;
    parent.add(m);
    return m;
  }

  /** Inside face of a pane: corners given bottom-left, bottom-right,
   * top-right, top-left as the driver sees them. */
  pane(a, b, c, d, { wiped = false, frost = 1, pivots = null } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
    const w = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const mat = new THREE.ShaderMaterial({
      vertexShader: GLASS_VERT,
      fragmentShader: GLASS_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uSize: { value: new THREE.Vector2(w, h) },
        uFrost: { value: frost },
        uWiped: { value: wiped ? 1 : 0 },
        uTime: { value: 0 },
        uSnow: { value: 1 },
        uSweep: { value: 0 },
        uTint: { value: new THREE.Color(1, 1, 1) },
        uSun: { value: new THREE.Color(0) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uPivots: { value: new THREE.Vector4(...(pivots ?? [0, 0, 0, 0])) },
      },
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 3;
    this.root.add(mesh);
    this.glasses.push(mat);
    if (!pivots) return;
    // the blades themselves, sweeping just outside the glass
    const A = V(...a);
    const ex = V(...b).sub(A).normalize();
    const ey = V(...d).sub(A);
    ey.addScaledVector(ex, -ey.dot(ex)).normalize();
    const ez = V(0, 0, 0).crossVectors(ex, ey);
    const frame = new THREE.Matrix4().makeBasis(ex, ey, ez);
    for (const [px, py] of [[pivots[0], pivots[1]], [pivots[2], pivots[3]]]) {
      const k = new Kit();
      k.rod(CHROME, 0x8a8d90, V(0, 0, 0), V(0, 0.27, 0.012), 0.004, 0.003);
      k.soft(RUBBER, 0x0c0d0e, 0.007, 0.33, 0.007, 0, 0.283, 0.004, { r: 0.002, seg: 2 });
      k.soft(CHROME, 0x8a8d90, 0.005, 0.2, 0.004, 0, 0.283, 0.011, { r: 0.001, seg: 2 });
      const hold = new THREE.Group();
      hold.applyMatrix4(frame);
      hold.position.copy(A).addScaledVector(ex, px).addScaledVector(ey, py).addScaledVector(ez, ez.z > 0 ? 0.012 : -0.012);
      const arm = this.mesh(k.bake(), hold);
      this.root.add(hold);
      this.wipers.push(arm);
    }
  }

  /** The mirror on the header; its picture is drawn by RearView. */
  rearMirror(x, y, z, stem) {
    const k = this.kit;
    k.soft(PLASTIC, 0x141517, 0.215, 0.062, 0.02, x, y, z + 0.012, { r: 0.012, ry: 0.16, rx: -0.07 });
    k.rod(CHROME, 0xb8bbbf, V(x, y + 0.01, z + 0.02), stem, 0.0055);
    this.mirrorMat = new THREE.MeshBasicMaterial({ color: 0xc6cdd2 });
    const g = new THREE.PlaneGeometry(0.2, 0.049);
    g.rotateY(Math.PI);
    // a mirror swaps left and right
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    const glass = new THREE.Mesh(g, this.mirrorMat);
    glass.position.set(x, y, z);
    glass.rotation.set(-0.07, 0.16, 0, 'YXZ');
    glass.position.z += -0.0005;
    this.root.add(glass);
    this.mirrorAt = V(x, y, z);
  }

  /** A pleated seat: ribs down the middle, bolsters, piping. */
  seat(x, y, z, { w = 0.5, back = 0.6, color = 0x54382a, insert = 0x6d4c37, rake = -0.2, depth = 0.5, rest = true } = {}) {
    const k = this.kit;
    const ribs = 7;
    const inner = w * 0.66;
    const rib = inner / ribs;
    // cushion
    k.soft(VINYL, color, w, 0.11, depth, x, y - 0.03, z, { r: 0.045, rx: 0.08, seg: 4 });
    for (const s of [-1, 1]) k.soft(VINYL, color, w * 0.19, 0.13, depth * 0.98, x + s * w * 0.41, y - 0.012, z, { r: 0.05, rx: 0.08, seg: 5 });
    for (let i = 0; i < ribs; i++) k.soft(VINYL, insert, rib * 0.97, 0.05, depth * 0.9, x - inner / 2 + (i + 0.5) * rib, y + 0.022, z + 0.005, { r: 0.022, rx: 0.08, seg: 4 });
    // backrest, leaning back about its foot
    const foot = V(x, y + 0.03, z - depth / 2 + 0.02);
    const up = V(0, Math.cos(rake), Math.sin(rake));
    const at = (h, f = 0) => V(foot.x, foot.y + up.y * h - Math.sin(rake) * f, foot.z + up.z * h + Math.cos(rake) * f);
    const c = at(back / 2);
    k.soft(VINYL, color, w, back, 0.085, c.x, c.y, c.z, { r: 0.04, rx: rake, seg: 4 });
    for (const s of [-1, 1]) {
      const b = at(back / 2, 0.028);
      k.soft(VINYL, color, w * 0.18, back * 0.97, 0.1, x + s * w * 0.41, b.y, b.z, { r: 0.045, rx: rake, seg: 5 });
    }
    for (let i = 0; i < ribs; i++) {
      const b = at(back * 0.46, 0.043);
      k.soft(VINYL, insert, rib * 0.97, back * 0.78, 0.04, x - inner / 2 + (i + 0.5) * rib, b.y, b.z, { r: 0.018, rx: rake, seg: 4 });
    }
    if (!rest) return;
    const h = at(back + 0.12, -0.005);
    k.soft(VINYL, color, w * 0.56, 0.15, 0.085, x, h.y, h.z, { r: 0.04, rx: rake, seg: 5 });
    for (const s of [-0.06, 0.06]) k.rod(CHROME, 0xc8cbcf, at(back - 0.03).setX(x + s), at(back + 0.09).setX(x + s), 0.005);
  }

  finish(sill, dash) {
    this.light.uSill.value.set(...sill);
    this.light.uDash.value.copy(dash);
    this.shell = this.mesh(this.kit.bake());
    this.root.traverse((o) => {
      o.frustumCulled = false;
      // it hides half the picture: drawn first, that half is never shaded
      if (o.isMesh && !o.material.transparent) o.renderOrder = -5;
    });
    return this;
  }

  /** Per frame while someone is driving. */
  update(dt, { car, env, radioOn, lamps, snow, time }) {
    const lamp = clamp(env.cur.lamp * 1.2, 0, 1);
    const speed = Math.abs(car.speed);
    // instruments
    const kmh = speed * 3.6;
    const gear = kmh < 1 ? 0 : kmh < 18 ? 1 : kmh < 36 ? 2 : kmh < 58 ? 3 : 4;
    const span = [[0, 1], [0, 18], [14, 36], [30, 58], [48, 100]][gear];
    const want = gear === 0 ? 820 + car.throttle * 1700 : 1300 + clamp((kmh - span[0]) / (span[1] - span[0]), 0, 1) * 2900 + car.throttle * 350;
    this.rpm = damp(this.rpm, want, 4, dt);
    const shiver = Math.sin(time * 61) * 0.0015;
    this.point('speed', kmh / 160 + shiver * (kmh > 1 ? 1 : 0), dt, 5);
    this.point('rpm', this.rpm / 8000 + shiver, dt, 9);
    this.point('fuel', 0.62 + Math.sin(time * 0.7) * 0.004, dt, 1.5);
    this.point('temp', 0.46, dt, 0.25);
    this.point('oil', 0.2 + clamp(this.rpm / 5200, 0, 1) * 0.5, dt, 3);
    this.point('amps', 0.56 - lamp * 0.07 + shiver, dt, 3);
    if (this.hour) {
      this.hour.rotation.z = ((env.minutes / 720) % 1) * Math.PI * 2;
      this.minute.rotation.z = ((env.minutes / 60) % 1) * Math.PI * 2;
      this.handMat.emissiveIntensity = lamp * 0.4;
    }
    for (const f of this.faces) f.material.emissiveIntensity = lamp * 0.85;
    this.needleMat.emissiveIntensity = 0.1 + lamp * 0.8;
    if (this.radioFace) this.radioFace.emissiveIntensity = damp(this.radioFace.emissiveIntensity, radioOn ? 1.1 : 0, 6, dt);
    if (this.steering) this.steering.rotation.z = -car.steer * 6.5;
    if (this.lever) {
      const row = gear === 0 ? 0 : gear % 2 ? 1 : -1;
      this.lever.rotation.x = damp(this.lever.rotation.x, row * 0.13, 9, dt);
      this.lever.rotation.z = damp(this.lever.rotation.z, gear === 0 ? 0 : gear < 3 ? -0.1 : 0.04, 9, dt);
    }
    // light getting in
    this.light.uDashGlow.value = lamp * 0.16;
    let near = null;
    let best = 26 * 26;
    for (const l of lamps ?? []) {
      const d = (l.x - car.x) ** 2 + (l.z - car.z) ** 2;
      if (d < best) {
        best = d;
        near = l;
      }
    }
    const wash = near ? lamp / (1 + best / 34) * 0.75 : 0;
    this.light.uWash.value.setRGB(1, 0.62, 0.3).multiplyScalar(wash);
    if (near) {
      _v.set(near.x - car.x, near.y - car.y - 1, near.z - car.z).normalize();
      const s = Math.sin(car.heading);
      const c = Math.cos(car.heading);
      this.light.uWashDir.value.set(_v.x * c - _v.z * s, _v.y, _v.x * s + _v.z * c);
    }
    // wipers: a sweep there and back, then a pause
    const cycle = 4.6;
    this.wiperT = snow > 0.05 ? (this.wiperT + dt) % cycle : Math.min(this.wiperT + dt, cycle - 0.01);
    const stroke = 1.25;
    const k = this.wiperT < stroke ? 0.5 - 0.5 * Math.cos((this.wiperT / stroke) * Math.PI * 2) : 0;
    for (const w of this.wipers) w.rotation.z = -1.5 + k * 2.5;
    for (const g of this.glasses) {
      const u = g.uniforms;
      u.uTime.value = time;
      u.uSnow.value = clamp(snow, 0, 1) * (u.uWiped.value ? 1 : 0.45);
      u.uSweep.value = this.wiperT < stroke * 0.5 ? cycle - stroke * 0.5 + this.wiperT : this.wiperT - stroke * 0.5;
      u.uTint.value.copy(env.airTint).multiplyScalar(0.62);
      // frost is white ice, not a coloured filter
      const grey = (u.uTint.value.r + u.uTint.value.g + u.uTint.value.b) / 3;
      u.uTint.value.lerp(_c.setRGB(grey, grey * 1.02, grey * 1.06), 0.55);
      u.uTint.value.r += wash * 0.16;
      u.uTint.value.g += wash * 0.1;
      u.uTint.value.b += wash * 0.05;
      u.uSun.value.copy(env.sun.color).multiplyScalar(env.sun.intensity * 0.3 * (env.sunDir.y > 0 ? 1 : 0));
      u.uSunDir.value.copy(env.sunDir);
    }
  }
}

const _v = new THREE.Vector3();
const _c = new THREE.Color();

/* ---------------------------------------------------------- the Lada */

function sedanCockpit() {
  const C = new Cockpit();
  const k = C.kit;
  const DX = 0.36;
  const IN = 0.755;
  const WAIST = 0.93;
  const ROOF = 1.41;
  const GW = 0.72;
  const GR = 0.63;
  const ZD = 0.56;
  const BROWN = 0x54382a;
  const TAN = 0x7a573f;
  const DASH = 0x1b1c1f;
  const METAL = 0xd8dade;

  /* floor: carpet, ribbed rubber mats, the tunnel */
  k.soft(CARPET, 0x35302b, IN * 2, 0.03, 2.04, 0, 0.335, -0.12, { r: 0.004, seg: 1 });
  k.add(CARPET, 0x35302b, new THREE.CylinderGeometry(0.13, 0.13, 1.7, 20, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).scale(0.95, 1, 1).translate(0, 0.345, 0));
  for (const s of [-1, 1]) {
    k.soft(RUBBER, 0x131415, 0.42, 0.012, 0.5, s * 0.4, 0.357, 0.46, { r: 0.005, seg: 2 });
    for (let i = 0; i < 13; i++) k.soft(RUBBER, 0x1b1c1d, 0.38, 0.006, 0.012, s * 0.4, 0.365, 0.25 + i * 0.035, { r: 0.002, seg: 1 });
  }
  k.soft(CARPET, 0x2b2724, IN * 2, 0.42, 0.02, 0, 0.55, 0.875, { r: 0.004, seg: 1, rx: -0.12 });
  // pedals
  for (const [ox, w, h] of [[0.12, 0.058, 0.05], [0.0, 0.062, 0.05], [-0.13, 0.045, 0.13]]) {
    k.soft(RUBBER, 0x101112, w, h, 0.014, DX + ox, 0.47, 0.755, { r: 0.005, rx: 0.5 });
    k.rod(CHROME, 0x6d7073, V(DX + ox, 0.47, 0.765), V(DX + ox, 0.68, 0.84), 0.006);
  }

  /* seats */
  for (const s of [-1, 1]) {
    C.seat(s * DX, 0.53, -0.13, { color: BROWN, insert: TAN });
    k.soft(PLASTIC, 0x141517, 0.03, 0.06, 0.4, s * DX + 0.2, 0.42, -0.12, { r: 0.006 });
    // recliner knob
    k.add(PLASTIC, 0x17181a, new THREE.CylinderGeometry(0.032, 0.032, 0.02, 20).rotateZ(Math.PI / 2).translate(s * (DX + 0.262), 0.56, -0.36));
  }
  // rear bench, with a woollen blanket thrown over one end
  k.soft(VINYL, BROWN, 0.94, 0.13, 0.48, 0, 0.5, -0.84, { r: 0.05, rx: 0.08, seg: 4 });
  for (let i = 0; i < 12; i++) k.soft(VINYL, TAN, 0.066, 0.04, 0.42, -0.385 + i * 0.07, 0.56, -0.83, { r: 0.018, rx: 0.08 });
  k.soft(VINYL, BROWN, 0.94, 0.24, 0.1, 0, 0.67, -1.05, { r: 0.04, rx: -0.22 });
  k.soft(VINYL, BROWN, IN * 2 - 0.12, 0.27, 0.1, 0, 0.9, -1.1, { r: 0.045, rx: -0.22, seg: 4 });
  k.soft(CARPET, 0x7d2a22, 0.42, 0.03, 0.44, -0.24, 0.59, -0.83, { r: 0.012, rx: 0.08 });
  for (const o of [-0.1, 0, 0.1]) k.soft(CARPET, 0xc2a15a, 0.02, 0.006, 0.43, -0.24 + o * 1.4, 0.607, -0.83, { r: 0.002, rx: 0.08, seg: 1 });
  k.soft(CARPET, 0x26241f, GW * 2, 0.02, 0.18, 0, 0.905, -1.1, { r: 0.004, seg: 1 });

  /* doors */
  for (const s of [-1, 1]) {
    const x = s * (IN - 0.012);
    const flat = { r: 0.006, seg: 2 };
    k.soft(VINYL, BROWN, 0.03, 0.56, 1.64, x, 0.62, 0, flat);
    k.soft(VINYL, BROWN, 0.03, 0.18, 2.0, x, 0.85, -0.12, flat);
    k.soft(PAINT, 0x2a2c2f, 0.05, 0.035, 2.0, x - s * 0.004, 0.945, -0.12, { r: 0.014 });
    k.soft(CHROME, METAL, 0.006, 0.007, 1.95, x - s * 0.02, 0.905, -0.12, { r: 0.002, seg: 1 });
    for (const [z, len] of [[0.28, 0.86], [-0.72, 0.6]]) {
      // stitched pleats in the middle of each card
      for (let i = 0; i < Math.round(len / 0.05); i++) k.soft(VINYL, TAN, 0.018, 0.17, 0.047, x - s * 0.018, 0.755, z - len / 2 + 0.05 + i * 0.048, { r: 0.008, seg: 2 });
      // armrest on two feet, the pull, the winder, the lock pin
      k.soft(VINYL, 0x2a2421, 0.062, 0.045, 0.3, x - s * 0.046, 0.64, z - 0.02, { r: 0.02, seg: 4 });
      k.soft(CHROME, METAL, 0.012, 0.03, 0.09, x - s * 0.022, 0.71, z + 0.24, { r: 0.004 });
      k.soft(CHROME, METAL, 0.01, 0.014, 0.075, x - s * 0.034, 0.712, z + 0.23, { r: 0.004 });
      const hub = V(x - s * 0.026, 0.6, z + 0.2);
      k.add(CHROME, METAL, new THREE.CylinderGeometry(0.02, 0.022, 0.014, 20).rotateZ(Math.PI / 2).translate(hub.x, hub.y, hub.z));
      const tip = V(hub.x - s * 0.018, hub.y - 0.07, hub.z - 0.055);
      k.rod(CHROME, METAL, hub, tip, 0.0055);
      k.rod(PLASTIC, 0x141517, tip, V(tip.x - s * 0.03, tip.y, tip.z), 0.0095, 0.0075);
      k.rod(PLASTIC, 0x141517, V(x - s * 0.002, 0.95, z - len / 2 + 0.1), V(x - s * 0.002, 0.985, z - len / 2 + 0.1), 0.004, 0.0055);
    }
    // speaker and map pocket low in the front door
    k.soft(PLASTIC, 0x17181a, 0.02, 0.1, 0.36, x - s * 0.018, 0.45, 0.32, { r: 0.008 });
    // the pillars and rails are bare painted steel, as they were
    const post = (a, b, w) => k.rod(PAINT, 0xb9b2a0, a, b, w, w, 8);
    post(V(s * (GW - 0.03), WAIST, 0.84), V(s * (GR - 0.025), ROOF - 0.035, 0.3), 0.022);
    k.soft(PAINT, 0xb9b2a0, 0.02, 0.46, 0.09, s * (0.5 * (GW + GR) - 0.03), 1.165, -0.17, { r: 0.006, rz: s * 0.19 });
    k.soft(LINER, 0xb8b09c, 0.02, 0.44, 0.26, s * (0.5 * (GW + GR) - 0.035), 1.16, -0.98, { r: 0.006, rz: s * 0.19, rx: 0.6 });
    k.soft(PAINT, 0xb9b2a0, 0.035, 0.035, 1.12, s * (GR - 0.022), ROOF - 0.045, -0.24, { r: 0.012 });
    // sun visor, folded up
    k.soft(LINER, 0xa89f8a, 0.4, 0.016, 0.15, s * 0.31, ROOF - 0.052, 0.2, { r: 0.007, rx: 0.16 });
    k.rod(CHROME, METAL, V(s * 0.12, ROOF - 0.05, 0.27), V(s * 0.52, ROOF - 0.05, 0.27), 0.0035);
    if (s < 0) {
      // the passenger's grab handle
      k.rod(PLASTIC, 0x2a2b2d, V(s * (GR - 0.05), ROOF - 0.075, 0.12), V(s * (GR - 0.05), ROOF - 0.075, -0.06), 0.008);
    }
  }

  /* headlining and dome light */
  k.soft(LINER, 0xc6bda6, GR * 2 - 0.05, 0.012, 1.14, 0, ROOF - 0.028, -0.22, { r: 0.004, seg: 1 });
  for (const z of [0.05, -0.25, -0.55]) k.soft(LINER, 0xa79e88, GR * 2 - 0.06, 0.006, 0.008, 0, ROOF - 0.036, z, { r: 0.002, seg: 1 });
  k.soft(PLASTIC, 0xe8e4d4, 0.075, 0.02, 0.12, 0, ROOF - 0.043, -0.12, { r: 0.008 });
  k.soft(PAINT, 0xb9b2a0, GR * 2 - 0.08, 0.035, 0.04, 0, ROOF - 0.045, 0.315, { r: 0.012 });

  /* dashboard: a padded top rolled over the edge, veneer beneath it */
  {
    const s = new THREE.Shape();
    s.moveTo(0.93, 0.93);
    s.lineTo(0.62, 0.972);
    s.quadraticCurveTo(0.53, 0.985, 0.515, 0.95);
    s.quadraticCurveTo(0.51, 0.925, 0.55, 0.918);
    s.lineTo(0.57, 0.77);
    s.quadraticCurveTo(0.55, 0.755, 0.545, 0.735);
    s.quadraticCurveTo(0.55, 0.7, 0.62, 0.69);
    s.lineTo(0.93, 0.7);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: IN * 2 - 0.02, bevelEnabled: false, curveSegments: 12 });
    // profile (z, y) swept across the car
    g.rotateY(-Math.PI / 2);
    g.translate(IN - 0.01, 0, 0);
    k.add(PLASTIC, DASH, g);
  }
  k.soft(WOOD, 0xffffff, IN * 2 - 0.06, 0.135, 0.012, 0, 0.842, ZD - 0.006, { r: 0.004, rx: 0.07 });
  for (const y of [0.912, 0.772]) k.soft(CHROME, METAL, IN * 2 - 0.05, 0.005, 0.006, 0, y, ZD - 0.012 + (y > 0.9 ? 0.008 : -0.001), { r: 0.002, seg: 1 });
  // defroster slots, and what lives on top of a dash
  for (const x of [-0.42, 0.42]) for (let i = 0; i < 9; i++) k.soft(RUBBER, 0x050505, 0.028, 0.003, 0.055, x - 0.14 + i * 0.035, 0.957, 0.78, { r: 0.001, seg: 1, rx: 0.135 });
  k.soft(PAINT, 0xc9b27c, 0.083, 0.022, 0.056, -0.3, 0.979, 0.66, { r: 0.002, ry: 0.4, rx: 0.1, seg: 1 }); // a packet of papirosy
  k.soft(PAINT, 0x27447a, 0.084, 0.0225, 0.018, -0.3, 0.979, 0.66, { r: 0.002, ry: 0.4, rx: 0.1, seg: 1 });
  k.soft(PAINT, 0x8d2f22, 0.05, 0.014, 0.036, -0.2, 0.972, 0.69, { r: 0.002, ry: -0.5, rx: 0.12, seg: 1 }); // matches

  /* instruments: five dials in the veneer, as in the "fifteen hundred" */
  const FZ = ZD - 0.018;
  C.dial('speed', { max: 160, step: 20, minor: 4, label: 'km/h', small: '53 217' }, 0.056, DX + 0.075, 0.845, FZ);
  C.dial('rpm', { max: 8, step: 1, minor: 2, label: 'x1000', small: 'об/мин', red: 6 }, 0.056, DX - 0.062, 0.845, FZ);
  C.dial('oil', { max: 8, step: 4, minor: 2, label: 'МАСЛО' }, 0.029, DX + 0.172, 0.852, FZ);
  C.dial('temp', { from: 50, max: 130, step: 40, minor: 2, label: '°C', red: 115 }, 0.029, DX - 0.158, 0.852, FZ);
  C.dial('fuel', { max: 4, step: 2, minor: 2, label: 'БЕНЗ', names: ['0', '½', 'П'] }, 0.029, DX - 0.232, 0.852, FZ);
  C.clock(0.027, -0.165, 0.852, FZ);
  // hood over the binnacle
  k.soft(PLASTIC, DASH, 0.52, 0.018, 0.09, DX - 0.02, 0.945, ZD - 0.055, { r: 0.008, rx: -0.1 });

  /* centre: radio, heater, switches, ashtray */
  C.radio(0, 0.852, FZ + 0.002, 0.19);
  const heat = face(
    canvasTexture(512, 128, (c, w, h) => {
      c.fillStyle = '#121315';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#e8e5d6';
      c.font = 'bold 30px Arial, sans-serif';
      c.fillText('ХОЛОД', 26, 46);
      c.textAlign = 'right';
      c.fillText('ТЕПЛО', w - 26, 46);
      const g = c.createLinearGradient(30, 0, w - 30, 0);
      g.addColorStop(0, '#3a6fc4');
      g.addColorStop(1, '#c4392a');
      c.fillStyle = g;
      for (const y of [66, 98]) c.fillRect(30, y, w - 60, 8);
    }),
    0.17, 0.0425, 0, 0.735, 0.5445,
  );
  C.faces.push(heat);
  C.root.add(heat);
  k.soft(PLASTIC, 0x141517, 0.19, 0.056, 0.02, 0, 0.735, 0.556, { r: 0.005 });
  for (const [ox, y] of [[0.03, 0.7365], [-0.045, 0.7255]]) k.soft(CHROME, METAL, 0.012, 0.011, 0.022, ox, y, 0.536, { r: 0.003 });
  for (let i = 0; i < 4; i++) k.soft(PLASTIC, 0x24262a, 0.026, 0.017, 0.016, DX + 0.21 - i * 0.034, 0.735, 0.54, { r: 0.004, rx: i % 2 ? 0.3 : -0.3 });
  k.soft(PLASTIC, 0x17181a, 0.13, 0.05, 0.02, 0, 0.668, 0.585, { r: 0.006 });
  k.soft(CHROME, METAL, 0.05, 0.006, 0.01, 0, 0.684, 0.572, { r: 0.002, seg: 2 });
  // glovebox lid with its lock, round vents at the ends
  k.soft(WOOD, 0xffffff, 0.36, 0.118, 0.01, -0.44, 0.842, ZD - 0.015, { r: 0.006, rx: 0.07 });
  k.knob(CHROME, METAL, 0.013, 0.012, -0.44, 0.885, ZD - 0.024);
  k.knob(PLASTIC, 0x050505, 0.004, 0.002, -0.44, 0.885, ZD - 0.031, 10);
  for (const x of [0.685, -0.685]) {
    k.ring(CHROME, METAL, 0.033, 0.004, x, 0.845, ZD - 0.015);
    k.knob(RUBBER, 0x060606, 0.031, 0.004, x, 0.845, ZD - 0.012);
    for (const o of [-0.014, 0, 0.014]) k.soft(PLASTIC, 0x1b1c1f, 0.055, 0.003, 0.014, x, 0.845 + o, ZD - 0.017, { r: 0.001, seg: 1, rx: 0.4 });
  }

  /* column: shroud, stalks, the key with its tag */
  k.rod(PLASTIC, 0x17181a, V(DX, 0.875, 0.405), V(DX, 0.79, 0.62), 0.036, 0.045, 20);
  k.rod(CHROME, 0x9a9da0, V(DX + 0.03, 0.872, 0.44), V(DX + 0.165, 0.888, 0.405), 0.0042);
  k.ball(PLASTIC, 0x101112, 0.0095, DX + 0.168, 0.888, 0.404);
  k.rod(CHROME, 0x9a9da0, V(DX + 0.03, 0.855, 0.45), V(DX + 0.15, 0.838, 0.42), 0.0042);
  k.ball(PLASTIC, 0x101112, 0.0095, DX + 0.153, 0.838, 0.419);
  k.rod(CHROME, METAL, V(DX - 0.038, 0.83, 0.5), V(DX - 0.075, 0.828, 0.485), 0.008);
  k.soft(CHROME, METAL, 0.003, 0.028, 0.02, DX - 0.09, 0.826, 0.478, { r: 0.001, seg: 1, ry: 0.3 });
  k.soft(VINYL, 0x7a1f18, 0.004, 0.05, 0.026, DX - 0.09, 0.783, 0.476, { r: 0.0015, seg: 1 });
  C.wheel({ x: DX, y: 0.9, z: 0.36, r: 0.187, rake: 0.42, spokes: [-0.32, Math.PI + 0.32, -Math.PI / 2] });

  /* gear lever: a gaiter, and the knob every one of them had — a rose cast
   * in clear plastic */
  k.add(VINYL, 0x17181a, new THREE.ConeGeometry(0.062, 0.1, 20, 5, true).translate(0.0, 0.52, 0.24));
  {
    const lever = new THREE.Group();
    lever.position.set(0, 0.5, 0.24);
    const L = new Kit();
    L.rod(CHROME, METAL, V(0, 0, 0), V(0.012, 0.21, -0.075), 0.0062);
    L.ball(PAINT, 0xa81420, 0.011, 0.0125, 0.229, -0.082);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      L.ball(PAINT, 0xc42230, 0.0075, 0.0125 + Math.cos(a) * 0.01, 0.227, -0.082 + Math.sin(a) * 0.01);
    }
    L.ball(PAINT, 0x2c6a34, 0.006, 0.0125, 0.214, -0.078);
    C.mesh(L.bake(), lever);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.0275, 24, 16).translate(0.0125, 0.228, -0.082), new THREE.MeshStandardMaterial({ color: 0xfff2dc, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.3, depthWrite: false }));
    knob.renderOrder = 2;
    lever.add(knob);
    C.root.add(lever);
    C.lever = lever;
  }
  k.rod(CHROME, METAL, V(0, 0.48, -0.24), V(0, 0.575, 0.0), 0.009);
  k.rod(PLASTIC, 0x141517, V(0, 0.542, -0.085), V(0, 0.581, 0.014), 0.014);
  k.soft(VINYL, 0x17181a, 0.09, 0.03, 0.16, 0, 0.482, -0.2, { r: 0.012 });

  C.rearMirror(0.0, ROOF - 0.115, 0.235, V(0, ROOF - 0.05, 0.3));

  /* glass, as the driver sees it: +x is on the left */
  C.pane([GW - 0.03, WAIST, 0.872], [-GW + 0.03, WAIST, 0.872], [-GR + 0.03, ROOF - 0.03, 0.312], [GR - 0.03, ROOF - 0.03, 0.312], { wiped: true, frost: 0.55, pivots: [0.44, 0.02, 0.94, 0.02] });
  for (const s of [-1, 1]) {
    const a = s * (GW - 0.006);
    const b = s * (GR - 0.006);
    C.pane([a, WAIST, -0.13], [a, WAIST, 0.83], [b, ROOF - 0.04, 0.3], [b, ROOF - 0.04, -0.13], { frost: 0.8 });
    C.pane([a, WAIST, -1.0], [a, WAIST, -0.21], [b, ROOF - 0.04, -0.21], [b, ROOF - 0.04, -0.82], { frost: 1.2 });
  }
  C.pane([-GW + 0.03, WAIST, -1.115], [GW - 0.03, WAIST, -1.115], [GR - 0.03, ROOF - 0.03, -0.765], [-GR + 0.03, ROOF - 0.03, -0.765], { frost: 1.3 });

  return C.finish([0.34, WAIST], V(DX, 0.85, ZD));
}

/* ---------------------------------------------------------- the UAZ */

function vanCockpit() {
  const C = new Cockpit();
  const k = C.kit;
  const DX = 0.36;
  const GREEN = 0x5d6a58;
  const DARK = 0x191a1c;
  const METAL = 0xd0d2d6;
  const VIN = 0x3a2d26;
  const VIN2 = 0x4d3b30;
  const NOSE = 1.93;

  /* a painted steel box: floor, doors, bulkhead, roof lining */
  k.soft(RUBBER, 0x161718, 1.6, 0.03, 1.8, 0, 0.75, 1.08, { r: 0.004, seg: 1 });
  for (const s of [-1, 1]) for (let i = 0; i < 12; i++) k.soft(RUBBER, 0x1e1f20, 0.36, 0.006, 0.012, s * 0.45, 0.768, 1.3 + i * 0.036, { r: 0.002, seg: 1 });
  k.soft(PAINT, GREEN, 1.6, 0.42, 0.03, 0, 0.94, NOSE + 0.03, { r: 0.004, seg: 1 });
  k.soft(PAINT, GREEN, 1.56, 1.12, 0.03, 0, 1.33, 0.2, { r: 0.006, seg: 1 });
  k.soft(LINER, 0xa8a28e, 1.54, 0.014, 1.5, 0, 1.87, 0.93, { r: 0.004, seg: 1 });
  k.soft(PAINT, GREEN, 1.54, 0.05, 0.06, 0, 1.84, 1.6, { r: 0.018 });
  for (const s of [-1, 1]) {
    const x = s * 0.8;
    k.soft(PAINT, GREEN, 0.03, 0.54, 1.74, x, 1.0, 1.07, { r: 0.006, seg: 2 });
    k.soft(VINYL, VIN2, 0.014, 0.3, 0.74, x - s * 0.02, 1.03, 0.94, { r: 0.006, seg: 2 });
    k.soft(PAINT, GREEN, 0.05, 0.05, 0.86, x - s * 0.004, 1.255, 0.98, { r: 0.016 });
    k.soft(PAINT, GREEN, 0.045, 0.05, 0.94, x - s * 0.006, 1.79, 0.98, { r: 0.016 });
    k.soft(PAINT, GREEN, 0.045, 0.56, 0.07, x - s * 0.004, 1.52, 0.6, { r: 0.016 });
    k.rod(PAINT, GREEN, V(s * 0.735, 1.16, 1.92), V(s * 0.735, 1.85, 1.575), 0.03, 0.03, 10);
    // quarter panel between the windshield and the door glass
    for (const flip of [0, 1]) {
      const q = [[x, 1.26, 1.27], [x, 1.26, 1.86], [x, 1.8, 1.6], [x, 1.8, 1.27]];
      const p = flip ? [q[1], q[0], q[3], q[2]] : q;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]], 3));
      g.computeVertexNormals();
      k.add(PAINT, GREEN, g);
    }
    // handle, winder, a grab bar
    k.soft(CHROME, METAL, 0.012, 0.016, 0.1, x - s * 0.03, 1.13, 1.22, { r: 0.004 });
    const hub = V(x - s * 0.026, 0.97, 1.16);
    k.add(CHROME, METAL, new THREE.CylinderGeometry(0.02, 0.022, 0.014, 20).rotateZ(Math.PI / 2).translate(hub.x, hub.y, hub.z));
    const tip = V(hub.x - s * 0.018, hub.y + 0.05, hub.z - 0.07);
    k.rod(CHROME, METAL, hub, tip, 0.0055);
    k.rod(PLASTIC, DARK, tip, V(tip.x - s * 0.032, tip.y, tip.z), 0.01, 0.008);
    k.soft(LINER, 0x8f8a78, 0.42, 0.014, 0.15, s * 0.36, 1.82, 1.5, { r: 0.006, rx: 0.3 });
    C.seat(s * DX, 1.0, 0.76, { w: 0.48, back: 0.48, depth: 0.46, color: VIN, insert: VIN2, rake: -0.12, rest: false });
    k.soft(PAINT, 0x2b2e2a, 0.42, 0.16, 0.42, s * DX, 0.84, 0.76, { r: 0.01, seg: 2 });
  }
  // the engine sits between you: a quilted cover, buckled down
  k.soft(VINYL, 0x2c2a28, 0.3, 0.42, 1.0, 0, 0.93, 1.0, { r: 0.06, seg: 5 });
  for (let z = 0; z < 7; z++) for (let x = 0; x < 2; x++) k.soft(VINYL, 0x33302d, 0.125, 0.03, 0.125, -0.066 + x * 0.132, 1.135, 0.6 + z * 0.132, { r: 0.014, seg: 3 });
  for (const s of [-1, 1]) k.soft(CHROME, METAL, 0.012, 0.05, 0.03, s * 0.153, 1.0, 1.2, { r: 0.004, seg: 2 });

  /* dash: folded sheet steel with a padded lip */
  k.soft(PAINT, GREEN, 1.52, 0.17, 0.05, 0, 1.13, 1.52, { r: 0.018, rx: 0.12 });
  k.soft(PAINT, GREEN, 1.52, 0.03, 0.42, 0, 1.195, 1.72, { r: 0.012 });
  k.soft(VINYL, DARK, 1.5, 0.036, 0.06, 0, 1.215, 1.5, { r: 0.017, seg: 4 });
  k.soft(PAINT, 0x6d7a67, 0.36, 0.13, 0.012, DX, 1.13, 1.489, { r: 0.005, rx: 0.12 });
  const FZ = 1.476;
  C.dial('speed', { max: 160, step: 20, minor: 4, label: 'km/h', small: '81 904' }, 0.052, DX, 1.132, FZ);
  C.dial('fuel', { max: 4, step: 2, minor: 2, label: 'БЕНЗ', names: ['0', '½', 'П'] }, 0.026, DX + 0.1, 1.158, FZ);
  C.dial('temp', { from: 40, max: 120, step: 40, minor: 2, label: '°C', red: 105 }, 0.026, DX - 0.1, 1.158, FZ);
  C.dial('oil', { max: 6, step: 3, minor: 2, label: 'МАСЛО' }, 0.026, DX + 0.1, 1.1, FZ);
  C.dial('amps', { from: -30, max: 30, step: 30, minor: 2, label: 'А' }, 0.026, DX - 0.1, 1.1, FZ);
  C.radio(-0.02, 1.135, FZ + 0.002, 0.18);
  for (let i = 0; i < 4; i++) {
    k.knob(PLASTIC, DARK, 0.011, 0.02, 0.1 - i * 0.045, 1.08, FZ - 0.004);
    k.knob(CHROME, METAL, 0.013, 0.004, 0.1 - i * 0.045, 1.08, FZ + 0.007);
  }
  k.soft(PAINT, GREEN, 0.4, 0.12, 0.01, -0.45, 1.13, 1.489, { r: 0.006, rx: 0.12 });
  k.knob(CHROME, METAL, 0.012, 0.014, -0.45, 1.175, 1.476);
  // the passenger's grab bar
  k.rod(CHROME, METAL, V(-0.28, 1.225, 1.46), V(-0.62, 1.225, 1.46), 0.0085);
  // a thermos wedged on the dash and a map folded beside it
  k.rod(PAINT, 0x2f5a78, V(-0.26, 1.247, 1.66), V(-0.48, 1.247, 1.74), 0.034, 0.034, 24);
  k.rod(CHROME, METAL, V(-0.48, 1.247, 1.74), V(-0.53, 1.247, 1.758), 0.03, 0.028, 24);
  k.soft(PAINT, 0xd8cfb0, 0.2, 0.006, 0.13, -0.05, 1.216, 1.7, { r: 0.002, ry: 0.3, seg: 1 });

  /* column, stalk, the big flat wheel, two levers from the floor */
  k.rod(PLASTIC, DARK, V(DX, 1.2, 1.225), V(DX, 0.96, 1.42), 0.024, 0.03, 18);
  k.rod(CHROME, METAL, V(DX + 0.02, 1.15, 1.27), V(DX + 0.16, 1.17, 1.24), 0.0045);
  k.ball(PLASTIC, 0x101112, 0.01, DX + 0.163, 1.17, 1.24);
  C.wheel({ x: DX, y: 1.22, z: 1.2, r: 0.2, rake: 0.88, tube: 0.0125, spokes: [-0.25, Math.PI + 0.25, -Math.PI / 2], color: 0x141516 });
  {
    const lever = new THREE.Group();
    lever.position.set(0.17, 0.8, 1.12);
    const L = new Kit();
    L.rod(CHROME, 0x8a8d90, V(0, 0, 0), V(-0.02, 0.42, -0.06), 0.007);
    L.ball(PLASTIC, 0x101112, 0.024, -0.02, 0.43, -0.062);
    C.mesh(L.bake(), lever);
    C.root.add(lever);
    C.lever = lever;
  }
  for (const [ox, w, h] of [[0.11, 0.06, 0.055], [0.0, 0.06, 0.055], [-0.11, 0.045, 0.13]]) {
    k.soft(RUBBER, 0x101112, w, h, 0.014, DX + ox, 0.87, 1.7, { r: 0.005, rx: 0.5 });
    k.rod(CHROME, 0x6d7073, V(DX + ox, 0.87, 1.71), V(DX + ox, 1.05, 1.82), 0.006);
  }

  C.rearMirror(0, 1.765, 1.53, V(0, 1.83, 1.6));

  const t = 0.47;
  const wy = (h) => 1.531 + Math.cos(t) * h;
  const wz = (h) => 2.035 - 0.2 - Math.sin(t) * h;
  C.pane([0.76, wy(-0.37), wz(-0.37)], [-0.76, wy(-0.37), wz(-0.37)], [-0.76, wy(0.36), wz(0.36)], [0.76, wy(0.36), wz(0.36)], { wiped: true, frost: 0.6, pivots: [0.45, 0.06, 1.02, 0.06] });
  for (const s of [-1, 1]) C.pane([s * 0.85, 1.27, 0.64], [s * 0.85, 1.27, 1.26], [s * 0.85, 1.74, 1.26], [s * 0.85, 1.74, 0.64], { frost: 0.9 });

  return C.finish([0.78, 1.24], V(DX, 1.13, 1.48));
}

/* ---------------------------------------------------------- the mirror */

/** Draws what is behind the car into the glass on the header. */
class RearView {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(384, 96, { type: THREE.HalfFloatType });
    this.camera = new THREE.PerspectiveCamera(17, 4, 0.5, 260);
    this.camera.layers.set(MIRROR_LAYER);
    this.camera.layers.enable(GROUND_LAYER);
    this.frame = 0;
  }

  render(renderer, scene, car, at) {
    if (this.frame++ % 4) return;
    const cam = this.camera;
    car.toWorld(at.x, at.y - 0.12, at.z - 1.9, cam.position);
    cam.rotation.set(-0.03, car.heading, 0, 'YXZ');
    cam.updateMatrixWorld();
    const auto = renderer.shadowMap.autoUpdate;
    const on = mirror.uMirrorInfo.value.x;
    renderer.shadowMap.autoUpdate = false;
    mirror.uMirrorInfo.value.x = 0;
    car.root.visible = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    car.root.visible = true;
    mirror.uMirrorInfo.value.x = on;
    renderer.shadowMap.autoUpdate = auto;
  }
}

/** The ground: seen in the car's mirror, never in the ice underfoot. */
export const GROUND_LAYER = 2;

/* ---------------------------------------------------------- the manager */

/** Puts the right cockpit into the car being driven, and takes it out. */
export class Cockpits {
  constructor({ renderer, scene, world }) {
    this.renderer = renderer;
    this.scene = scene;
    this.world = world;
    this.built = {};
    this.car = null;
    this.view = new RearView();
    for (const o of world.group.children) if (/^(streets|yard-lanes|sidewalks|out-of-town-roads|land-near|land-ice)$/.test(o.name)) o.layers.enable(GROUND_LAYER);
  }

  get(model) {
    return (this.built[model] ??= model === 'UAZ' ? vanCockpit() : sedanCockpit());
  }

  /** Builds both and stands them in the scene for one drawing; returns what
   * takes them out again. */
  warm(live) {
    const all = [this.get('Lada'), this.get('UAZ')];
    for (const c of all) {
      if (live) c.mirrorMat.map = this.view.rt.texture;
      this.scene.add(c.root);
    }
    return () => all.forEach((c) => this.scene.remove(c.root));
  }

  /** `live`: draw the mirror's picture (quality "high" only). */
  update(dt, car, info, live) {
    const want = car && !car.boat ? car : null;
    if (want !== this.car) {
      if (this.car) {
        this.car.cabinMesh.layers.enable(0);
        this.car.body.remove(this.current.root);
      }
      this.car = want;
      this.current = want ? this.get(want.model) : null;
      if (want) {
        want.cabinMesh.layers.disable(0);
        want.body.add(this.current.root);
      }
    }
    if (!want) return;
    const c = this.current;
    c.update(dt, { car: want, ...info });
    if (live) {
      this.view.render(this.renderer, this.scene, want, c.mirrorAt);
      if (c.mirrorMat.map !== this.view.rt.texture) {
        c.mirrorMat.map = this.view.rt.texture;
        c.mirrorMat.needsUpdate = true;
      }
    }
    if (!c.mirrorMat.map) c.mirrorMat.color.copy(info.env.cur.horizon);
  }
}
