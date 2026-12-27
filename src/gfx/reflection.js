// One planar mirror for the whole game: the scene seen from under the ice.
// Everything that shines underfoot — black ice on the asphalt, bare bay ice,
// open water — samples it. The camera decides which level is mirrored: the
// streets in town, the sea out by the bay.
import * as THREE from 'three';

/** Objects on this layer are drawn into the mirror. */
export const MIRROR_LAYER = 1;

export const mirror = {
  uMirror: { value: null },
  uMirrorMat: { value: new THREE.Matrix4() },
  /** x: how much of it to show, y: the level it was taken at. */
  uMirrorInfo: { value: new THREE.Vector2(0, 0) },
};

/** GLSL: the mirrored scene at a world position, blurred by roughness. */
export const MIRROR_GLSL = /* glsl */ `
uniform sampler2D uMirror;
uniform mat4 uMirrorMat;
uniform vec2 uMirrorInfo;
vec4 gfxMirror(vec3 p, vec2 wobble, float rough) {
  float on = uMirrorInfo.x * (1.0 - smoothstep(0.25, 0.6, abs(p.y - uMirrorInfo.y)));
  if (on <= 0.0) return vec4(0.0);
  vec4 q = uMirrorMat * vec4(p, 1.0);
  vec2 uv = q.xy / q.w + wobble;
  return vec4(textureLod(uMirror, clamp(uv, 0.002, 0.998), rough * 5.0).rgb, on);
}
`;

const SKIP = /^(streets|yard-lanes|sidewalks|footpaths|ploughed-snow|out-of-town-roads|land-|room-|crow|cockpit)/;

/** Puts what is worth mirroring on the mirror's layer. */
export function markMirrored(world, scene) {
  const visit = (o) => {
    if (SKIP.test(o.name)) return;
    o.layers.enable(MIRROR_LAYER);
    for (const c of o.children) visit(c);
  };
  visit(world.group);
  // small stuff costs a draw call each and never reads in a reflection
  for (const car of world.cars) for (const m of [...car.fine, car.wheels, car.snow]) m.layers.disable(MIRROR_LAYER);
  scene.traverse((o) => o.isLight && o.layers.enable(MIRROR_LAYER));
}

export class PlanarMirror {
  constructor({ renderer, scene }) {
    this.renderer = renderer;
    this.scene = scene;
    this.enabled = true;
    this.stale = true;
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(MIRROR_LAYER);
    this.rt = new THREE.WebGLRenderTarget(512, 288, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    mirror.uMirror.value = this.rt.texture;
    this.plane = new THREE.Plane();
    this.look = new THREE.Vector3();
    this.clip = new THREE.Vector4();
    this.level = 0;
  }

  resize(width, height, quality) {
    const k = Math.min(quality === 'high' ? 0.5 : 0.33, 432 / height);
    this.rt.setSize(Math.max(2, Math.round(width * k)), Math.max(2, Math.round(height * k)));
    this.enabled = quality !== 'low';
  }

  /** `level`: height of the mirrored plane; `amount`: 0 switches it off;
   * `due`: whether this frame is one that redraws it. */
  render(camera, level, amount, due) {
    if (level !== this.level) {
      // a new plane: do not show the old picture on it, not even for a frame
      this.level = level;
      this.stale = true;
    }
    const height = camera.getWorldPosition(this.look).y - level;
    if (!this.enabled || amount <= 0 || height < 0.05) {
      mirror.uMirrorInfo.value.x = 0;
      return;
    }
    mirror.uMirrorInfo.value.set(amount, level);
    // `due` every other frame is enough: surfaces look the picture up by world
    // position, through the matrix it was taken with
    if (!due && !this.stale) return;
    this.stale = false;
    const v = this.camera;
    v.near = camera.near;
    v.far = 420;
    v.fov = camera.fov;
    v.aspect = camera.aspect;
    v.updateProjectionMatrix();
    // reflect the camera frame about y = level, x flipped to stay a rotation
    const m = camera.matrixWorld.elements;
    v.matrixAutoUpdate = false;
    v.matrixWorldAutoUpdate = false;
    v.matrixWorld.set(-m[0], m[4], m[8], m[12], m[1], -m[5], -m[9], 2 * level - m[13], -m[2], m[6], m[10], m[14], 0, 0, 0, 1);
    v.matrixWorldInverse.copy(v.matrixWorld).invert();
    mirror.uMirrorMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    // oblique near plane: nothing below the surface gets into the picture
    this.plane.set(this.look.set(0, 1, 0), -level + 0.02).applyMatrix4(v.matrixWorldInverse);
    const p = this.plane;
    const e = v.projectionMatrix.elements;
    const c = this.clip.set(p.normal.x, p.normal.y, p.normal.z, p.constant);
    const qx = (Math.sign(c.x) + e[8]) / e[0];
    const qy = (Math.sign(c.y) + e[9]) / e[5];
    c.multiplyScalar(2 / (c.x * qx + c.y * qy - c.z + (c.w * (1 + e[10])) / e[14]));
    e[2] = c.x;
    e[6] = c.y;
    e[10] = c.z + 1;
    e[14] = c.w;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();

    const { renderer } = this;
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    // a surface may not read the target while it is being drawn
    mirror.uMirror.value = null;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, v);
    renderer.setRenderTarget(null);
    mirror.uMirror.value = this.rt.texture;
    renderer.shadowMap.autoUpdate = auto;
  }
}
