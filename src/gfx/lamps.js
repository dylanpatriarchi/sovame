// The street lamps nearest the camera, shared by everything that shows their
// light without being lit by it: the haze under them, the snow falling
// through it.
import * as THREE from 'three';

export const MAX_LAMPS = 10;

/** xyz: the lamp head; w: its height over the ground. */
export const lampUniforms = {
  uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, -1000, 0, 1)) },
  uLampFade: { value: new Array(MAX_LAMPS).fill(0) },
  uLampLight: { value: new THREE.Color(0) },
};

const LAMP = new THREE.Color(0xffb46a);
const REACH = 85;
let near = [];

export function updateLamps(lamps, camera, level) {
  lampUniforms.uLampLight.value.copy(LAMP).multiplyScalar(level);
  if (level < 0.01 || !lamps) return;
  const { x, z } = camera.position;
  near.length = 0;
  for (const l of lamps) {
    const d = Math.hypot(l.x - x, l.z - z);
    if (d < REACH) near.push([d, l]);
  }
  near.sort((a, b) => a[0] - b[0]);
  // the last one in the list fades out before another can take its slot
  const limit = Math.min(REACH, near[MAX_LAMPS]?.[0] ?? REACH);
  for (let i = 0; i < MAX_LAMPS; i++) {
    const n = near[i];
    lampUniforms.uLampFade.value[i] = n ? Math.min(1, Math.max(0, (limit - n[0]) / 14)) : 0;
    if (n) lampUniforms.uLamps.value[i].set(n[1].x, n[1].y, n[1].z, n[1].y - n[1].ground);
  }
}
