// Frame pacing at the screen's real density: median, 95th percentile and
// every hitch, on foot, getting into a car and driving across town.
// Paced by the screen as in play; UNCAPPED=1 shows the bare cost of a frame.
// Usage (dev server running): node tools/perf-test.mjs [url] [quality] [dpr] [time] [starting scale]
import puppeteer from 'puppeteer-core';

const [URL_BASE = 'http://localhost:5173', QUALITY = 'auto', DPR = '2', TIME = 'dusk', PACE = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.env.UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])],
});
const page = await browser.newPage();
await page.setViewport({ width: 1512, height: 860, deviceScaleFactor: +DPR });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => (m.type() === 'error' || /THREE|WebGL/.test(m.text())) && errors.push(m.text().slice(0, 500)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.evaluateOnNewDocument((q, pace) => {
  localStorage.clear();
  localStorage.setItem('pervyj-sneg:settings', JSON.stringify({ quality: q }));
  if (pace) localStorage.setItem('pervyj-sneg:pace', JSON.stringify({ high: +pace, medium: +pace }));
}, QUALITY, PACE);
await page.goto(URL_BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('hidden'), { timeout: 40000 });
await page.evaluate((sync) => {
  const px = new Uint8Array(4);
  const log = (window.__log = []);
  let last = performance.now();
  const tick = () => {
    const gl = window.__game.renderer.getContext();
    if (sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // wait for the GPU
    const now = performance.now();
    log.push(now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, !!process.env.UNCAPPED);
const report = async (name) => {
  const t = await page.evaluate(() => window.__log.splice(0));
  const s = [...t].sort((a, b) => a - b);
  const at = (k) => s[Math.min(s.length - 1, Math.floor(s.length * k))]?.toFixed(1);
  console.log(`${name.padEnd(12)} ${String(t.length).padStart(4)} frames  ${((1000 * t.length) / t.reduce((a, b) => a + b, 0)).toFixed(0)} fps  median ${at(0.5)}  p95 ${at(0.95)}  hitches >50 ms: ${t.filter((x) => x > 50).map((x) => x.toFixed(0)).join(', ') || 'none'}`);
};
await page.click('#btn-start');
await page.evaluate((t) => window.__game.env.setTime(t), TIME);
await wait(2500);
await report('start');
await page.keyboard.down('KeyW');
for (let i = 0; i < 8; i++) {
  await page.evaluate((i) => (window.__game.player.yaw = (i * Math.PI) / 4), i);
  await wait(500);
}
await page.keyboard.up('KeyW');
await report('on foot');
await page.evaluate(() => {
  const g = window.__game;
  const car = g.world.cars.find((c) => c.model === 'Lada');
  Object.assign(car, { x: -2.5, z: 100, heading: Math.PI, vx: 0, vz: 0 });
  g.driving.enter(car);
});
await wait(1500);
await report('getting in');
await page.keyboard.down('KeyW');
await wait(8000);
await report('driving');
console.log(await page.evaluate(() => {
  const c = window.__game.renderer.domElement;
  return `canvas ${c.width}x${c.height}, scene at ${window.__game.pacer.scale.toFixed(2)}`;
}), QUALITY, errors.length ? `ERRORS ${errors.join('\n')}` : 'no console errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
