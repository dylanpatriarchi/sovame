// Sits in the Lada and the UAZ and looks around the cabin.
// Usage (dev server running): node tools/cockpit-test.mjs [url] [outDir] [time] [Lada|UAZ] [quality]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const [URL_BASE = 'http://localhost:5173', OUT = 'shots/cockpit', TIME = 'afternoon', MODEL = 'Lada', QUALITY = 'high'] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1600,900'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => (m.type() === 'error' || /THREE|WebGL|shader/i.test(m.text())) && errors.push(m.text().slice(0, 1500)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.evaluateOnNewDocument((q) => {
  localStorage.clear();
  localStorage.setItem('pervyj-sneg:settings', JSON.stringify({ quality: q }));
}, QUALITY);
await page.goto(URL_BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('hidden'), { timeout: 30000 });
await page.click('#btn-start');
await wait(500);
await page.evaluate((time, model) => {
  const g = window.__game;
  g.env.setTime(time);
  const car = g.world.cars.find((c) => c.model === model);
  Object.assign(car, { x: -2.5, z: 100, heading: Math.PI, vx: 0, vz: 0 });
  car.y = 0;
  g.driving.enter(car);
  if (!g.radioSets.car) g.actions.toggleRadio('car');
}, TIME, MODEL);
await wait(3000);
for (const [name, yaw, pitch] of [['ahead', 0, -0.06], ['dials', 0, -0.42], ['centre', -0.75, -0.4], ['passenger', -1.45, -0.3], ['door', 1.3, -0.4]]) {
  await page.evaluate((y, p) => Object.assign(window.__game.player, { yaw: y, pitch: p }), yaw, pitch);
  await wait(500);
  await page.screenshot({ path: `${OUT}/${TIME}-${MODEL}-${name}.png` });
}
await page.evaluate(() => Object.assign(window.__game.player, { yaw: 0, pitch: -0.1 }));
await page.keyboard.down('KeyW');
await wait(3500);
await page.screenshot({ path: `${OUT}/${TIME}-${MODEL}-moving.png` });
await page.keyboard.press('KeyV');
await wait(1200);
await page.screenshot({ path: `${OUT}/${TIME}-${MODEL}-chase.png` });
const info = await page.evaluate(() => ({ ...window.__game.renderer.info.render, kmh: window.__game.driving.car.speed * 3.6 }));
console.log(TIME, MODEL, `${info.kmh.toFixed(0)} km/h, ${info.calls} calls, ${(info.triangles / 1000).toFixed(0)}k tris`);
console.log(errors.length ? `ERRORS:\n${[...new Set(errors)].join('\n')}` : 'no console errors');
await browser.close();
process.exit(errors.length ? 1 : 0);
