// Everything between the scene and the screen. The scene is drawn once into
// a multisampled HDR target with a depth texture; from that depth one
// half-resolution pass works out both the sky occlusion (GTAO) and the light
// hanging in the air (sun through the shadow map, street lamps, headlights);
// then composite, bloom, and the grade: tone map, split tones, vignette,
// grain.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { NOISE } from './noise.js';
import { lampUniforms, MAX_LAMPS } from './lamps.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const DEPTH = /* glsl */ `
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  uniform vec2 uTan;
  float rawDepth(vec2 uv) { return texture2D(tDepth, uv).r; }
  float linearDepth(float d) { return uNear * uFar / (uFar - d * (uFar - uNear)); }
  vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
  vec3 viewPosAt(vec2 uv) { return viewPos(uv, linearDepth(rawDepth(uv))); }
`;

const AIR_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uTexel;
  uniform mat4 uCamera;
  uniform vec3 uCamPos;
  uniform float uTime;
  uniform float uAoOn;
  uniform float uAir;
  uniform sampler2D tShadow;
  uniform mat4 uShadowMat;
  uniform float uShadowOn;
  uniform vec3 uSunDir;
  uniform vec3 uSunLight;
  uniform vec4 uLamps[${MAX_LAMPS}];
  uniform float uLampFade[${MAX_LAMPS}];
  uniform vec3 uLampLight;
  uniform vec3 uBeamPos;
  uniform vec3 uBeamDir;
  uniform vec3 uBeamLight;
  ${DEPTH}
  ${NOISE}
  const float PI = 3.14159265;
  const float HALF_PI = 1.57079633;

  // Half-resolution pixels sit on the border between two depth texels: read
  // the texel's own centre, or position and depth disagree and flat ground
  // comes out striped.
  vec2 centre(vec2 uv) { return (floor(uv / uTexel + 0.01) + 0.5) * uTexel; }
  vec3 snapped(vec2 uv) { return viewPosAt(centre(uv)); }

  // the normal of the surface under a pixel, from the flatter neighbours
  vec3 normalAt(vec2 uv, vec3 p) {
    vec3 r = snapped(uv + vec2(uTexel.x, 0.0)) - p;
    vec3 l = p - snapped(uv - vec2(uTexel.x, 0.0));
    vec3 t = snapped(uv + vec2(0.0, uTexel.y)) - p;
    vec3 b = p - snapped(uv - vec2(0.0, uTexel.y));
    vec3 h = abs(r.z) < abs(l.z) ? r : l;
    vec3 v = abs(t.z) < abs(b.z) ? t : b;
    return normalize(cross(h, v));
  }

  // ground-truth ambient occlusion: how much of the sky each point sees
  float occlusion(vec2 uv, vec3 p, float noise) {
    vec3 n = normalAt(uv, p);
    vec3 v = normalize(-p);
    p += n * 0.004 * -p.z;
    float reach = mix(0.45, 2.2, smoothstep(1.0, 9.0, -p.z));
    float px = min(reach / (-p.z * uTan.y * 2.0), 0.24);
    float aspect = uTan.y / uTan.x;
    float sum = 0.0;
    for (int s = 0; s < 3; s++) {
      float phi = (float(s) + noise) * PI / 3.0;
      vec2 dir = vec2(cos(phi), sin(phi));
      vec3 axis = vec3(dir, 0.0);
      vec3 ortho = axis - dot(axis, v) * v;
      vec3 plane = normalize(cross(ortho, v));
      vec3 np = n - plane * dot(n, plane);
      float len = max(length(np), 1e-4);
      float cosN = clamp(dot(np, v) / len, 0.0, 1.0);
      float gamma = sign(dot(ortho, np)) * acos(cosN);
      vec2 hor = vec2(cos(gamma + HALF_PI), cos(gamma - HALF_PI));
      vec2 low = hor;
      for (int k = 0; k < 5; k++) {
        float f = (float(k) + 0.3 + 0.7 * fract(noise * 7.13 + float(s) * 0.37)) / 5.0;
        vec2 o = dir * f * f * px * vec2(aspect, 1.0);
        vec3 a = snapped(uv + o) - p;
        vec3 b = snapped(uv - o) - p;
        float la = length(a);
        float lb = length(b);
        hor.x = max(hor.x, mix(low.x, dot(a, v) / la, 1.0 - smoothstep(0.4, 1.0, la / reach)));
        hor.y = max(hor.y, mix(low.y, dot(b, v) / lb, 1.0 - smoothstep(0.4, 1.0, lb / reach)));
      }
      float h1 = acos(clamp(hor.x, -1.0, 1.0));
      float h0 = -acos(clamp(hor.y, -1.0, 1.0));
      h1 = gamma + clamp(h1 - gamma, -HALF_PI, HALF_PI);
      h0 = gamma + clamp(h0 - gamma, -HALF_PI, HALF_PI);
      sum += len * 0.25 * ((cosN + 2.0 * h1 * sin(gamma) - cos(2.0 * h1 - gamma)) + (cosN + 2.0 * h0 * sin(gamma) - cos(2.0 * h0 - gamma)));
    }
    return clamp(sum / 3.0, 0.0, 1.0);
  }

  float haze(vec3 p) {
    vec2 q = p.xz * 0.09 + vec2(uTime * 0.11, uTime * 0.05) + p.y * 0.13;
    return 0.45 + 1.1 * gNoise(q);
  }

  vec3 air(vec3 dir, float dist, float noise) {
    vec3 sum = vec3(0.0);
    // shafts of sun between the blocks
    float strength = max(uSunLight.r, max(uSunLight.g, uSunLight.b));
    if (strength > 0.001) {
      const int STEPS = 18;
      float end = min(dist, 72.0);
      float c = dot(dir, uSunDir);
      float phase = 0.25 + 0.9 * pow(max(0.0, 0.5 + 0.5 * c), 6.0) + 2.2 * pow(max(c, 0.0), 40.0);
      float lit = 0.0;
      float prev = 0.0;
      for (int i = 0; i < STEPS; i++) {
        float t = (float(i) + noise) / float(STEPS);
        t = end * t * (0.35 + 0.65 * t);
        vec3 p = uCamPos + dir * t;
        vec3 s = (uShadowMat * vec4(p, 1.0)).xyz;
        float open = 1.0;
        if (uShadowOn > 0.0 && all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)))) open = mix(1.0, step(s.z - 0.0006, texture2D(tShadow, s.xy).r), uShadowOn);
        lit += open * (t - prev) * haze(p) * exp(-max(p.y, 0.0) * 0.045);
        prev = t;
      }
      sum += uSunLight * phase * lit;
    }
    // the cone of light standing under each street lamp
    if (uLampLight.r > 0.001) {
      for (int i = 0; i < ${MAX_LAMPS}; i++) {
        if (uLampFade[i] <= 0.0) continue;
        vec4 lamp = uLamps[i];
        float rad = lamp.w * 0.72;
        vec3 centre = lamp.xyz - vec3(0.0, lamp.w * 0.5, 0.0) - uCamPos;
        float b = dot(centre, dir);
        float disc = rad * rad - dot(centre, centre) + b * b;
        if (disc <= 0.0) continue;
        float h = sqrt(disc);
        float t0 = max(b - h, 0.0);
        float t1 = min(b + h, dist);
        if (t1 <= t0) continue;
        float acc = 0.0;
        for (int k = 0; k < 5; k++) {
          vec3 p = uCamPos + dir * mix(t0, t1, (float(k) + noise) / 5.0);
          vec3 d = p - lamp.xyz;
          float r2 = dot(d, d);
          float down = -d.y / sqrt(r2 + 1e-4);
          acc += smoothstep(0.42, 0.86, down) * haze(p * 3.0) / (0.6 + r2 * 0.22);
        }
        sum += uLampLight * uLampFade[i] * acc * (t1 - t0) / 5.0;
      }
    }
    // headlights
    if (uBeamLight.r > 0.001) {
      float end = min(dist, 34.0);
      float acc = 0.0;
      for (int k = 0; k < 9; k++) {
        vec3 d = uCamPos + dir * end * (float(k) + noise) / 9.0 - uBeamPos;
        float r = length(d);
        acc += smoothstep(0.9, 0.985, dot(d / max(r, 1e-3), uBeamDir)) * haze((d + uBeamPos) * 2.0) / (1.0 + r * r * 0.02);
      }
      sum += uBeamLight * acc * end / 9.0;
    }
    return sum;
  }

  void main() {
    vec2 uv = centre(vUv);
    float d = rawDepth(uv);
    float z = linearDepth(d);
    vec3 p = viewPos(uv, z);
    float noise = gIgn(gl_FragCoord.xy);
    float ao = 1.0;
    if (uAoOn > 0.5 && d < 1.0 && z < 130.0) {
      ao = occlusion(uv, p, noise);
      // sleeves and hands held to the eye stay clean, the distance fades out
      ao = mix(1.0, ao, smoothstep(0.16, 0.4, z) * (1.0 - smoothstep(70.0, 130.0, z)));
    }
    vec3 light = vec3(0.0);
    if (uAir > 0.0) light = air(normalize(mat3(uCamera) * p), length(p), noise) * uAir;
    gl_FragColor = vec4(light, ao);
  }
`;

// 4 × 4 taps of the interleaved noise, kept on their own side of every edge
const BLUR_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tAir;
  uniform vec2 uDir;
  ${DEPTH}
  void main() {
    float z = linearDepth(rawDepth(vUv));
    vec4 sum = texture2D(tAir, vUv);
    float w = 1.0;
    for (int i = -3; i <= 3; i++) {
      if (i == 0) continue;
      vec2 uv = vUv + uDir * float(i);
      float dz = abs(linearDepth(rawDepth(uv)) - z) / (z * 0.03 + 0.02);
      float k = exp(-dz * dz) * (1.0 - abs(float(i)) * 0.18);
      sum += texture2D(tAir, uv) * k;
      w += k;
    }
    gl_FragColor = sum / w;
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform sampler2D tAir;
  uniform vec2 uAirSize;
  uniform vec3 uSkyTint;
  ${DEPTH}
  void main() {
    vec4 scene = texture2D(tScene, vUv);
    float z = linearDepth(rawDepth(vUv));
    // depth-aware upsample of the half-resolution air
    vec2 p = vUv * uAirSize - 0.5;
    vec2 f = fract(p);
    vec2 base = (floor(p) + 0.5) / uAirSize;
    vec4 sum = vec4(0.0);
    float w = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i & 1), float(i >> 1));
      vec2 uv = base + o / uAirSize;
      vec2 b = mix(1.0 - f, f, o);
      float k = (b.x * b.y + 0.01) / (0.02 + abs(linearDepth(rawDepth(uv)) - z) / z);
      sum += texture2D(tAir, uv) * k;
      w += k;
    }
    vec4 air = sum / w;
    // what a corner loses is skylight: it closes toward the sky's own colour,
    // and anything that glows by itself is left alone
    float lum = dot(scene.rgb, vec3(0.2126, 0.7152, 0.0722));
    float ao = mix(air.a, 1.0, smoothstep(0.7, 1.4, lum));
    vec3 shade = mix(uSkyTint * 0.35 * (1.0 - ao) + ao, vec3(1.0), ao);
    gl_FragColor = vec4(scene.rgb * shade + air.rgb, 1.0);
  }
`;

const GRADE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform float uTime;
  uniform float uAspect;
  uniform vec3 uShadowTone;
  uniform vec3 uLightTone;
  uniform vec3 uLook; // contrast, saturation, vignette
  #include <tonemapping_pars_fragment>
  ${NOISE}
  void main() {
    vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);
    float r2 = dot(q, q);
    // a breath of lateral colour at the very corners
    vec2 shift = (vUv - 0.5) * r2 * 0.0022;
    vec3 col = vec3(texture2D(tScene, vUv + shift).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv - shift).b);
    col *= 1.0 - uLook.z * smoothstep(0.18, 1.15, r2);
    col = ACESFilmicToneMapping(col);
    col = sRGBTransferOETF(vec4(col, 1.0)).rgb;
    // the grade, in display space: contrast on a soft S, then split tones
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, uLook.y);
    vec3 s = col * col * (3.0 - 2.0 * col);
    col = mix(col, s, uLook.x);
    float dark = (1.0 - lum) * (1.0 - lum);
    col += uShadowTone * dark * smoothstep(0.0, 0.12, lum + 0.03) + uLightTone * lum * lum;
    // film grain, strongest in the mid-tones; it also hides banding
    float g = gHash(gl_FragCoord.xy + fract(uTime) * 419.0) - 0.5;
    col += g * (0.014 + 0.03 * lum * (1.0 - lum));
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

const pass = (fragmentShader, uniforms) =>
  new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false }));

const HDR = { type: THREE.HalfFloatType, depthBuffer: false };

export class Post {
  constructor({ renderer, scene, camera }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = 'high';
    this.scale = 1;
    this.dense = false; // more than one pixel per CSS pixel
    this.time = 0;
    const depth = { tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uTan: { value: new THREE.Vector2(1, 1) } };
    this.depth = depth;
    this.airUniforms = {
      ...depth,
      ...lampUniforms,
      uTexel: { value: new THREE.Vector2() },
      uCamera: { value: camera.matrixWorld },
      uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uAoOn: { value: 1 },
      uAir: { value: 1 },
      tShadow: { value: null },
      uShadowMat: { value: new THREE.Matrix4() },
      uShadowOn: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunLight: { value: new THREE.Color(0) },
      uBeamPos: { value: new THREE.Vector3() },
      uBeamDir: { value: new THREE.Vector3(0, 0, 1) },
      uBeamLight: { value: new THREE.Color(0) },
    };
    this.air = pass(AIR_FRAG, this.airUniforms);
    this.blur = pass(BLUR_FRAG, { ...depth, tAir: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.composite = pass(COMPOSITE_FRAG, { ...depth, tScene: { value: null }, tAir: { value: null }, uAirSize: { value: new THREE.Vector2() }, uSkyTint: { value: new THREE.Color(1, 1, 1) } });
    this.grade = pass(GRADE_FRAG, {
      tScene: { value: null },
      uTime: { value: 0 },
      uAspect: { value: 1 },
      toneMappingExposure: { value: 1 },
      uShadowTone: { value: new THREE.Color(0) },
      uLightTone: { value: new THREE.Color(0) },
      uLook: { value: new THREE.Vector3(0.2, 1, 0.4) },
    });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.5, 1.0);
    this.size = new THREE.Vector2();
  }

  /** Call after the renderer's own size or pixel ratio changed. */
  resize(quality = this.quality) {
    this.quality = quality;
    const { x: w, y: h } = this.renderer.getDrawingBufferSize(this.size);
    this.airA?.dispose();
    this.airB?.dispose();
    // occlusion and haze are soft: past 432 lines nobody sees the difference
    const k = Math.min(0.5, 432 / h);
    const aw = Math.max(1, Math.round(w * k));
    const ah = Math.max(1, Math.round(h * k));
    this.airA = new THREE.WebGLRenderTarget(aw, ah, HDR);
    this.airB = new THREE.WebGLRenderTarget(aw, ah, HDR);
    this.bloom.setSize(w / 2, h / 2);
    this.composite.material.uniforms.uAirSize.value.set(aw, ah);
    this.grade.material.uniforms.uAspect.value = w / h;
    this.rescale(this.scale);
  }

  /** Draws the scene at a share of the canvas; the grade stretches it. */
  rescale(scale) {
    this.scale = scale;
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * scale));
    const h = Math.max(1, Math.round(this.size.y * scale));
    this.sceneRT?.depthTexture?.dispose();
    this.sceneRT?.dispose();
    this.compRT?.dispose();
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      // dense screens hide the rest
      samples: this.quality === 'low' ? 0 : this.quality === 'high' && !this.dense ? 4 : 2,
      depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType),
    });
    this.compRT = new THREE.WebGLRenderTarget(w, h, HDR);
    this.depth.tDepth.value = this.sceneRT.depthTexture;
    this.airUniforms.uTexel.value.set(1 / w, 1 / h);
  }

  draw(quad, target) {
    this.renderer.setRenderTarget(target);
    quad.render(this.renderer);
  }

  render(dt) {
    const { renderer, camera, scene, quality } = this;
    this.time += dt;
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(scene, camera);
    let out = this.sceneRT;
    if (quality !== 'low') {
      this.depth.uNear.value = camera.near;
      this.depth.uFar.value = camera.far;
      const tan = Math.tan((camera.fov * Math.PI) / 360);
      this.depth.uTan.value.set(tan * camera.aspect, tan);
      const u = this.airUniforms;
      u.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      u.uTime.value = this.time;
      this.draw(this.air, this.airA);
      const b = this.blur.material.uniforms;
      b.tAir.value = this.airA.texture;
      b.uDir.value.set(1 / this.airA.width, 0);
      this.draw(this.blur, this.airB);
      b.tAir.value = this.airB.texture;
      b.uDir.value.set(0, 1 / this.airA.height);
      this.draw(this.blur, this.airA);
      const c = this.composite.material.uniforms;
      c.tScene.value = this.sceneRT.texture;
      c.tAir.value = this.airA.texture;
      this.draw(this.composite, this.compRT);
      this.bloom.render(renderer, null, this.compRT, dt, false);
      out = this.compRT;
    }
    const g = this.grade.material.uniforms;
    g.tScene.value = out.texture;
    g.uTime.value = this.time;
    g.toneMappingExposure.value = renderer.toneMappingExposure;
    this.draw(this.grade, null);
  }
}
