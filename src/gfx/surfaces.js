// Procedural detail laid over the canvas textures: everything here is noise
// of the world position, so it never tiles and never slides. Snow drifts and
// glitter, black ice and blown snow on the asphalt, bare patches on the bay,
// weather on the facades.
import * as THREE from 'three';
import { extend, withWorldPos } from './noise.js';
import { mirror, MIRROR_GLSL } from './reflection.js';

/** Driven by the environment every frame. */
export const surface = {
  uGfxTime: { value: 0 },
  /** Direct light available for glints, linear. */
  uGlint: { value: new THREE.Color(0) },
  /** Wind drift of the blown snow, metres. */
  uDrift: { value: new THREE.Vector2() },
};

const COMMON = /* glsl */ `
uniform float uGfxTime;
uniform vec3 uGlint;
uniform vec2 uDrift;
vec3 gfxRadiance = vec3(0.0);
float gfxMirrorMix = 0.0;
/* tilts a normal by the screen-space slope of a height field (metres) */
vec3 gfxBump(vec3 n, vec3 viewPos, float h, float faceDir) {
  vec3 sx = dFdx(viewPos);
  vec3 sy = dFdy(viewPos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(max(abs(det), 1e-9) * n - grad);
}
/* the snow's own relief: soft drifts, wind ripples, crumbs */
/* 1 while a pattern of this frequency is resolved by the pixels, then 0 */
float gfxResolved(vec2 p, float freq) {
  vec2 f = fwidth(p);
  return 1.0 - smoothstep(0.3, 1.0, min(max(f.x, f.y), length(f) * 0.6) * freq);
}
float gfxSnowHeight(vec2 p, float near) {
  vec2 w = mat2(0.86, 0.51, -0.51, 0.86) * p;
  float h = gFbm(w * vec2(0.35, 0.8)) * 0.12;
  h += gNoise(w * vec2(1.3, 6.0) + gNoise(p * 0.7) * 3.0) * 0.016 * gNoise(p * 0.21 + 4.0);
  h += (gNoise(p * 17.0) * 0.004 * gfxResolved(p, 17.0) + gNoise(p * 61.0) * 0.0011 * gfxResolved(p, 61.0)) * near;
  return h;
}
`;

function base(shader) {
  withWorldPos(shader);
  Object.assign(shader.uniforms, surface);
  shader.fragmentShader = shader.fragmentShader.replace('varying vec3 vGfxPos;', 'varying vec3 vGfxPos;').replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${COMMON}`);
}

/** Lets `gfxRadiance` / `gfxMirrorMix` stand in for the environment map. */
function mirrored(shader) {
  Object.assign(shader.uniforms, mirror);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${MIRROR_GLSL}`)
    .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#if defined(RE_IndirectSpecular)\n  radiance = mix(radiance, gfxRadiance, gfxMirrorMix);\n#endif');
}

/** Snow, wherever it lies. `relief` scales the bumps, `glitter` the sparks. */
export function snowSurface(material, { relief = 1, glitter = 1, tone = 1 } = {}) {
  return extend(material, `snow-${relief}-${glitter}-${tone}`, (shader) => {
    base(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gDist = length(vViewPosition);
        {
          float broad = gFbm(vGfxPos.xz * 0.035);
          float mid = gFbm(vGfxPos.xz * 0.42 + 11.0);
          diffuseColor.rgb *= mix(1.0, 0.84 + 0.2 * broad + 0.12 * mid, ${tone.toFixed(2)});
          // hollows hold blue, crests are wind-polished white
          diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.93, 0.96, 1.0), diffuseColor.rgb * vec3(1.05, 1.03, 1.0), smoothstep(0.3, 0.72, mid));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float fade = 1.0 - smoothstep(12.0, 70.0, gDist);
          if (fade > 0.0) normal = gfxBump(normal, -vViewPosition, gfxSnowHeight(vGfxPos.xz, 1.0 - smoothstep(3.0, 12.0, gDist)) * fade * ${relief.toFixed(2)}, faceDirection);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // ice crystals that catch the light one at a time as you move
        if (gDist < 22.0) {
          vec2 cell = floor(vGfxPos.xz * 90.0);
          float seed = gHash(cell);
          float turn = gHash(cell + 7.7) * 6.283 + dot(normalize(vViewPosition), vec3(37.0, 53.0, 41.0));
          float spark = step(0.984, seed) * pow(max(0.0, sin(turn)), 24.0) * (1.0 - smoothstep(6.0, 22.0, gDist));
          vec2 at = fract(vGfxPos.xz * 90.0) - 0.5;
          totalEmissiveRadiance += uGlint * spark * smoothstep(0.5, 0.1, length(at)) * ${(glitter * 1.3).toFixed(2)};
        }`,
      );
  });
}

/** Winter asphalt: black ice that mirrors the street, snow creeping in from
 * the kerbs and snaking across on the wind. `across`: which uv runs from
 * kerb to kerb, or null for lanes and squares. */
export function asphaltSurface(material, { kerbs = true, ice = 1, snow = 1, crossings = [] } = {}) {
  const uCross = { value: crossings.map((r) => new THREE.Vector4(r.x0, r.x1, r.z0, r.z1)) };
  return extend(material, `asphalt-${kerbs}-${ice}-${snow}-${crossings.length}`, (shader) => {
    base(shader);
    shader.uniforms.uCross = uCross;
    mirrored(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${kerbs ? `uniform vec4 uCross[${crossings.length}];` : ''}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gDist = length(vViewPosition);
        vec2 gp = vGfxPos.xz;
        float gSharp = gfxResolved(gp, 85.0);
        float gGrain = mix(0.5, gNoise(gp * 85.0), gSharp) * 0.6 + mix(0.5, gNoise(gp * 24.0), gfxResolved(gp, 24.0)) * 0.4;
        // ice: frozen puddles with crisp margins inside broad damp patches
        float gDamp = smoothstep(0.46, 0.72, gFbm(gp * 0.13 + 3.0));
        float gIce = smoothstep(0.62, 0.68, gFbm(gp * 0.27 - 8.0) + gDamp * 0.1 + (gNoise(gp * 1.9) - 0.5) * 0.1 - gGrain * 0.03) * ${ice.toFixed(2)};
        // snow: packed at the kerb, thin windrows between
        float gSnow = smoothstep(0.52, 0.78, gFbm(mat2(0.86, 0.51, -0.51, 0.86) * gp * vec2(0.16, 0.6) + 40.0)) * 0.42;
        ${
          kerbs
            ? `float gEdge = min(vMapUv.x, 1.0 - vMapUv.x);
        // where two streets cross there is no kerb and no centre line
        float gCross = 0.0;
        for (int i = 0; i < ${crossings.length}; i++) {
          vec4 r = uCross[i];
          vec2 a = min(gp - r.xz, r.yw - gp);
          gCross += smoothstep(-0.25, 0.25, min(a.x, a.y));
        }
        gCross = smoothstep(1.2, 1.9, gCross);
        gEdge = mix(gEdge, 0.5, gCross);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.095, 0.105, 0.12), gCross * 0.85);
        gSnow = max(gSnow, 1.0 - smoothstep(0.015, 0.05 + 0.13 * gFbm(gp * 0.55 + 21.0), gEdge));`
            : ''
        }
        // it lies in the pits of the road first: ragged margins, not a gradient
        gSnow *= ${snow.toFixed(2)};
        gSnow = mix(gSnow, smoothstep(0.32, 0.72, gSnow + (gGrain - 0.5) * 0.9), 0.55);
        // spindrift: snakes of loose snow running over the road
        float gFlow = gNoise(gp * 0.12 + uDrift * 0.05);
        vec2 gw = mat2(0.86, 0.51, -0.51, 0.86) * (gp - uDrift);
        float gSnake = smoothstep(0.66, 0.92, gNoise(gw * vec2(0.22, 1.7) + gFlow * 2.4)) * smoothstep(0.35, 0.7, gFlow);
        gSnow = clamp(max(gSnow, gSnake * 0.34), 0.0, 1.0);
        gIce *= 1.0 - smoothstep(0.25, 0.6, gSnow);
        diffuseColor.rgb *= 0.86 + 0.62 * gGrain;
        diffuseColor.rgb *= mix(1.12, 0.82, gDamp);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.09, 0.108), gIce * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.71, 0.78) * (0.85 + 0.25 * gGrain), gSnow);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(max(roughnessFactor, 0.72), 0.46, gDamp);
        roughnessFactor = mix(roughnessFactor, 0.07 + 0.14 * gNoise(gp * 2.3), gIce);
        roughnessFactor = mix(roughnessFactor, 0.95, gSnow);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float fade = 1.0 - smoothstep(5.0, 26.0, gDist);
          float h = gSnow * 0.03 + gGrain * 0.0011 * gSharp * (1.0 - gIce) + gNoise(gp * 3.1) * 0.0012;
          if (fade > 0.0) normal = gfxBump(normal, -vViewPosition, h * fade, faceDirection);
          float wet = max(gIce, gDamp * 0.42) * (1.0 - gSnow);
          vec2 wobble = (vec2(gNoise(gp * 2.7), gNoise(gp * 2.7 + 31.0)) - 0.5) * 0.009 / (1.0 + gDist * 0.2);
          vec4 m = gfxMirror(vGfxPos, wobble, roughnessFactor);
          gfxRadiance = m.rgb;
          gfxMirrorMix = m.a * smoothstep(0.15, 0.7, wet);
        }`,
      );
  });
}

/** The frozen bay: drifts over bare dark ice, with cracks deep inside it. */
export function iceSurface(material) {
  return extend(material, 'bay-ice', (shader) => {
    base(shader);
    mirrored(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gDist = length(vViewPosition);
        vec2 gp = vGfxPos.xz;
        float gFar = 1.0 - smoothstep(60.0, 320.0, gDist);
        float gBare = smoothstep(0.47, 0.6, gFbm(mat2(0.86, 0.51, -0.51, 0.86) * gp * vec2(0.022, 0.06) + 5.0) + (gNoise(gp * 1.7) - 0.5) * 0.09);
        float gVein = abs(gFbm(gp * vec2(0.09, 0.13) + 2.0) - 0.5);
        float gCrack = (1.0 - smoothstep(0.0, 0.004 + fwidth(gVein), gVein)) * smoothstep(0.35, 0.7, gNoise(gp * 0.31));
        gCrack *= gFar;
        vec3 gDeep = mix(vec3(0.05, 0.13, 0.18), vec3(0.16, 0.3, 0.36), gFbm(gp * 0.4));
        gDeep = mix(gDeep, vec3(0.5, 0.62, 0.68), gCrack * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.86 + 0.22 * gFbm(gp * 0.2)), gDeep, gBare * 0.85);`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.9, 0.1 + 0.12 * gNoise(gp * 1.1) + gCrack * 0.3, gBare);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float fade = 1.0 - smoothstep(12.0, 60.0, gDist);
          if (fade > 0.0) normal = gfxBump(normal, -vViewPosition, gfxSnowHeight(gp, 1.0 - smoothstep(3.0, 12.0, gDist)) * fade * (1.0 - gBare * 0.93), faceDirection);
          vec2 wobble = (vec2(gNoise(gp * 1.3), gNoise(gp * 1.3 + 31.0)) - 0.5) * 0.01 / (1.0 + gDist * 0.15);
          vec4 m = gfxMirror(vGfxPos, wobble, roughnessFactor);
          gfxRadiance = m.rgb;
          gfxMirrorMix = m.a * gBare;
        }`,
      );
  });
}

/** Open water: the chop is set up in land.js, this adds the mirror. */
export function waterSurface(material) {
  return extend(material, 'bay-water', (shader) => {
    base(shader);
    mirrored(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        float gDist = length(vViewPosition);
        vec2 q = vGfxPos.xz;
        float h = gFbm(q * 0.55 + vec2(uGfxTime * 0.35, uGfxTime * 0.2)) * 0.22 + gNoise(q * 2.6 - uGfxTime * 0.8) * 0.03;
        normal = gfxBump(normal, -vViewPosition, h * (1.0 - smoothstep(20.0, 160.0, gDist)), faceDirection);
        vec3 wn = (vec4(normal, 0.0) * viewMatrix).xyz;
        vec4 m = gfxMirror(vGfxPos, wn.xz * 0.09, 0.16);
        gfxRadiance = m.rgb;
        gfxMirrorMix = m.a;
      }`,
    );
  });
}

/** Facades: rain streaks and soot in broad noise, rime blown onto the lower
 * floors, and window panes that mirror the sky, each a hair out of true. */
export function facadeSurface(material, glass) {
  const uGlass = { value: glass };
  return extend(material, 'facade', (shader) => {
    base(shader);
    shader.uniforms.uGlass = uGlass;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D uGlass;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gGlass = texture2D(uGlass, vMapUv).r;
        {
          vec2 w = vec2(vGfxPos.x + vGfxPos.z, vGfxPos.y);
          float soot = gFbm(w * vec2(0.11, 0.07) + 3.0);
          float run = gFbm(w * vec2(1.7, 0.09)) * gNoise(w * vec2(0.3, 0.2) + 9.0);
          float dirt = clamp(smoothstep(0.42, 0.8, soot) * 0.34 + smoothstep(0.28, 0.6, run) * 0.3, 0.0, 0.5);
          float rime = smoothstep(4.6, 0.6, w.y + gFbm(w * 0.8) * 3.0) * smoothstep(0.4, 0.75, gFbm(w * 2.4)) * 0.55;
          float wall = 1.0 - gGlass;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.47, 0.44), dirt * wall);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.77, 0.84), rime * wall * smoothstep(1.0, 1.5, w.y));
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.06, gGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.55, gGlass);\ndiffuseColor.rgb = mix(diffuseColor.rgb, max(diffuseColor.rgb, vec3(0.32, 0.37, 0.42)), gGlass * 0.6);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float gDist = length(vViewPosition);
          vec2 pane = floor(vec2((vGfxPos.x + vGfxPos.z) * 0.62, vGfxPos.y * 0.36));
          vec3 lean = vec3(gHash(pane) - 0.5, (gHash(pane + 5.0) - 0.5) * 1.4, gHash(pane + 11.0) - 0.5) * 0.09;
          normal = normalize(normal + (viewMatrix * vec4(lean * gGlass, 0.0)).xyz);
          float fade = (1.0 - smoothstep(4.0, 22.0, gDist)) * (1.0 - gGlass);
          if (fade > 0.0) {
            vec2 w = vec2(vGfxPos.x + vGfxPos.z, vGfxPos.y);
            normal = gfxBump(normal, -vViewPosition, (gNoise(w * 42.0) * 0.004 + gNoise(w * 9.0) * 0.004) * fade, faceDirection);
          }
        }`,
      );
  });
}

/** Rust, soot and scuffs for everything merged from vertex colours. */
export function wornSurface(material, amount = 1) {
  return extend(material, `worn-${amount}`, (shader) => {
    base(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        vec2 w = vec2(vGfxPos.x + vGfxPos.z * 0.83, vGfxPos.y + vGfxPos.z * 0.21);
        float a = gFbm(w * vec2(1.1, 0.7));
        float b = gFbm(w * vec2(6.0, 1.4) + 13.0);
        diffuseColor.rgb *= 1.0 - ${(0.34 * amount).toFixed(3)} * smoothstep(0.45, 0.8, a) - ${(0.22 * amount).toFixed(3)} * smoothstep(0.5, 0.85, b);
      }`,
    );
  });
}
