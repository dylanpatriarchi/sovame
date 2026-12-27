// Graphics check on the real GPU: fixed views at each time of day, with the
// frame cost of each. Fails (exit 1) on any console error or shader warning.
// Usage (dev server running):
//   node tools/gfx-test.mjs [url] [outDir] [times] [views] [quality]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const URL_BASE = process.argv[2] ?? 'http://localhost:5173';
const OUT = process.argv[3] ?? 'shots/gfx';
const TIMES = (process.argv[4] ?? 'afternoon,sunset,dusk,night').split(',');
const ONLY = process.argv[5] && process.argv[5] !== 'all' ? process.argv[5].split(',') : null;
const QUALITY = process.argv[6] ?? 'high';
mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 420000,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1600,900'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => (m.type() === 'error' || /THREE|WebGL|shader/i.test(m.text())) && errors.push(`${m.type()}: ${m.text().slice(0, 1500)}`));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.evaluateOnNewDocument((q) => {
  localStorage.clear();
  localStorage.setItem('pervyj-sneg:settings', JSON.stringify({ quality: q }));
}, QUALITY);
await page.goto(URL_BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('hidden'), { timeout: 180000 });
console.log(
  await page.evaluate(() => {
    const gl = window.__game.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown GPU';
  }),
);
await page.click('#btn-start');
await wait(1000);

// name, x, z, yaw (0 looks to -z, +PI/2 to -x), pitch
const VIEWS = [
  ['avenue', 7.6, 8, 0.08, 0.05],
  ['avenue-ground', 0, 60, 0, -0.18],
  ['courtyard', 50, 90, Math.PI / 2, 0.02],
  ['square', 24, -70, -Math.PI / 2 - 0.25, 0.1],
  ['shadows', 60, -20, 2.6, -0.12],
  ['yard', -30, 95, 1.0, -0.05],
  ['plant', 150, -150, -Math.PI / 2 + 0.45, 0.18],
  ['port', 478, 84, -Math.PI / 2 - 0.5, -0.02],
  ['tundra', -260, 330, 0.6, -0.05],
];
for (const time of TIMES) {
  for (const [name, x, z, yaw, pitch] of VIEWS) {
    if (ONLY && !ONLY.includes(name)) continue;
    await page.evaluate(
      (x, z, yaw, pitch, time) => {
        const g = window.__game;
        const p = g.env;
        p.setTime(time);
        g.player.teleport(x, z, yaw);
        g.player.pitch = pitch;
      },
      x, z, yaw, pitch, time,
    );
    await wait(name === (ONLY ? ONLY[0] : VIEWS[0][0]) ? 3200 : 900);
    const info = await page.evaluate(async () => {
      const g = window.__game;
      const gl = g.renderer.getContext();
      const px = new Uint8Array(4);
      const ts = [];
      // reading a pixel back makes the CPU wait for the GPU: true frame cost
      let last = 0;
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const now = performance.now();
        if (last) ts.push(now - last);
        last = now;
      }
      ts.sort((a, b) => a - b);
      return { ms: ts[ts.length >> 1], worst: ts[ts.length - 1], ...g.renderer.info.render };
    });
    await page.screenshot({ path: `${OUT}/${time}-${name}.png` });
    console.log(`${time.padEnd(10)} ${name.padEnd(14)} ${info.ms.toFixed(1)} ms (worst ${info.worst.toFixed(0)})  ${info.calls} calls  ${(info.triangles / 1000).toFixed(0)}k tris`);
  }
}
console.log(errors.length ? `ERRORS:\n${[...new Set(errors)].join('\n')}` : 'no console errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
