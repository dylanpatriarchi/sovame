// Saved settings and the quality they resolve to on this device.
import { SETTINGS_DEFAULTS } from './config.js';

const STORAGE_KEY = 'pervyj-sneg:settings';
export const isTouch = window.matchMedia('(pointer: coarse)').matches;

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...SETTINGS_DEFAULTS };
    // it is always winter here; older saves may still say otherwise
    return { ...SETTINGS_DEFAULTS, ...JSON.parse(raw), season: 'winter' };
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable: no big deal */
  }
}

/** False when the browser draws WebGL on the processor. */
function hasGpu() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true; // the renderer reports that one itself
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|basic render/i.test(name);
}

export function resolveQuality(requested) {
  if (requested !== 'auto') return requested;
  if (!hasGpu()) return 'low';
  if (isTouch) return 'medium';
  return window.devicePixelRatio > 2.2 ? 'medium' : 'high';
}

/** The picture scale this device settled on, so the next visit starts there. */
const PACE_KEY = 'pervyj-sneg:pace';

export function loadPace(quality) {
  try {
    const k = JSON.parse(localStorage.getItem(PACE_KEY))?.[quality];
    return k >= 0.6 && k <= 1 ? k : 1;
  } catch {
    return 1;
  }
}

export function savePace(quality, scale) {
  try {
    localStorage.setItem(PACE_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(PACE_KEY)), [quality]: scale }));
  } catch {
    /* storage unavailable: it finds the pace again */
  }
}
