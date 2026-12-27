// The GLSL noise every procedural surface shares, and the helper that lets
// several features hook into one three.js material without stepping on each
// other.
export const NOISE = /* glsl */ `
#ifndef GFX_NOISE
#define GFX_NOISE
float gHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/* value noise, 0..1 */
float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
/* three octaves, 0..1, each turned so the lattice never lines up */
float gFbm(vec2 p) {
  const mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.5333 * gNoise(p);
  p = m * p + 17.3;
  s += 0.2667 * gNoise(p);
  p = m * p + 9.1;
  s += 0.2 * gNoise(p);
  return s;
}
float gIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
#endif
`;

/**
 * Adds a shader hook to a material on top of whatever hooks it has. `key`
 * names the feature: three.js shares programs between materials whose cache
 * key is the same, so it must say everything that changes the source.
 */
export function extend(material, key, hook) {
  const before = material.onBeforeCompile;
  const chained = material.userData.gfxKey !== undefined;
  const prior = chained ? material.userData.gfxKey : Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey() : Object.hasOwn(material, 'onBeforeCompile') ? before.toString() : '';
  material.userData.gfxKey = `${prior}|${key}`;
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    hook(shader);
  };
  material.customProgramCacheKey = () => material.userData.gfxKey;
  material.needsUpdate = true;
  return material;
}

/** Declares `vGfxPos`, the world position, in a built-in material. */
export function withWorldPos(shader) {
  if (shader.vertexShader.includes('vGfxPos')) return;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGfxPos;').replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    {
      vec4 gfxP = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        gfxP = instanceMatrix * gfxP;
      #endif
      vGfxPos = (modelMatrix * gfxP).xyz;
    }`,
  );
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vGfxPos;\n${NOISE}`);
}
