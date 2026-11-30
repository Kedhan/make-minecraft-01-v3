// Captures the four dossier screenshots straight into screenshots/.
// Deterministic poses and day phase, 1024x576, PNG. Each file is checked against
// the dossier's per-image cap (262144 bytes) before the script reports success.

import { chromium } from 'playwright-core';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from './serve.mjs';

const OUT = join(process.cwd(), 'screenshots');
const MAX_BYTES = 262144;
const SHOTS = ['01-title.png', '02-main-island.png', '03-underside-flip.png', '04-win.png'];
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--no-sandbox',
    '--disable-dev-shm-usage',
  ],
});

const server = await startServer(process.cwd(), 0);
const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

const api = (fn, ...args) => page.evaluate(([name, params]) => window.__skyfall[name](...params), [fn, args]);

async function shot(name) {
  // Two animation frames plus a settle beat: the mesh must be drawn, not just built.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForTimeout(350);
  const path = join(OUT, name);
  // SwiftShader software rasterisation can take several seconds per frame; give
  // the screenshot room instead of failing the capture run on a busy renderer.
  await page.screenshot({ path, type: 'png', timeout: 90000 });
  const info = await stat(path);
  console.log(`wrote ${name} (${info.size} bytes)`);
  return info.size;
}

try {
  await page.goto(`${server.url}/game/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__skyfall && window.__skyfall.ready, null, { timeout: 15000 });
  await page.evaluate(() => document.getElementById('boot').classList.add('hidden'));
  await api('setClock', 21);

  const sizes = [];
  // 01 — title card over an aerial view of all three islands and the cloud deck.
  await api('setCamera', -15, 10, 21, 0.62, -0.36, false);
  sizes.push(await shot('01-title.png'));

  // 02 — standing on the home island, the sky bridge and far island in view.
  await api('start');
  await api('setClock', 26);
  await api('teleport', 0.5, 1.02, 8.5, false);
  await api('look', 0.86, -0.09);
  await page.waitForTimeout(200);
  sizes.push(await shot('02-main-island.png'));

  // 03 — flipped gravity, hanging under the bridge island beside a crystal.
  await api('teleport', 26.5, -4.72, 1.5, true);
  await api('look', 0.02, 0.03);
  sizes.push(await shot('03-underside-flip.png'));

  // 04 — win screen after all five crystals.
  const spots = await api('crystalSpots');
  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i];
    await api('teleport', spot.x, spot.y - 0.85, spot.z, spot.y < -1);
    await page
      .waitForFunction((n) => window.__skyfall.stats().crystals > n, i, { timeout: 5000 })
      .catch(() => {});
  }
  await page.waitForFunction(() => window.__skyfall.state() === 'win', null, { timeout: 8000 });
  sizes.push(await shot('04-win.png'));

  const stats = await api('stats');
  console.log(`final state: ${await api('state')} · crystals ${stats.crystals}`);

  const over = SHOTS.filter((name, i) => sizes[i] > MAX_BYTES);
  if (over.length) {
    console.error(`screenshots over the ${MAX_BYTES}-byte cap: ${over.join(', ')}`);
    process.exitCode = 1;
  }
  if (errors.length) {
    console.error(`page errors: ${errors.join(' | ')}`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  await server.close();
}
