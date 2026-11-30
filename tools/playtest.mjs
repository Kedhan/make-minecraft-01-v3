// Headless playtest for Skyfall Archipelago: drives the real page in Chromium,
// exercises walking, sprinting, jumping, mining, placing, gravity flipping,
// crystal and shard pickups, void damage, checkpoints, winning, losing, pausing
// and retrying. Exit code 1 if any check fails.
//
// Movement is advanced with window.__skyfall.advance(), a fixed-step simulation
// hook, because headless Chromium throttles rAF and background timers. The key
// events are still real: the hook consumes whatever the page's key handlers set.

import { chromium } from 'playwright-core';
import { startServer } from './serve.mjs';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ''}`);
}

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
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error') pageErrors.push(message.text());
});

const api = (fn, ...args) => page.evaluate(([name, params]) => window.__skyfall[name](...params), [fn, args]);
const advance = (seconds) => api('advance', seconds);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

try {
  await page.goto(`${server.url}/game/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__skyfall && window.__skyfall.ready, null, { timeout: 15000 });
  check('page boots and WebGL initialises', true);

  const info = await api('worldInfo');
  check(
    'world generated with five crystals and eight shards',
    info.blocks > 2000 && info.crystals === 5 && info.shards === 8,
    JSON.stringify({ blocks: info.blocks, crystals: info.crystals, shards: info.shards }),
  );
  check('cloud field is present but not solid', info.clouds > 20, `${info.clouds} cloud puffs`);
  check('title screen is the first state', (await api('state')) === 'title');

  await page.click('#btn-start');
  await page.waitForTimeout(200);
  check('start button enters the game', (await api('state')) === 'playing');
  check('HUD is visible in play', await page.isVisible('#hud'));

  // --- walking -------------------------------------------------------------
  const beforeWalk = await api('player');
  await page.keyboard.down('KeyW');
  await advance(0.7);
  await page.keyboard.up('KeyW');
  await advance(0.15);
  const afterWalk = await api('player');
  const walked = distance(afterWalk, beforeWalk);
  check('WASD walking moves the player', walked > 0.8, `moved ${walked.toFixed(2)} blocks`);

  // --- sprinting -----------------------------------------------------------
  await api('teleport', 0.5, 1.02, 0.5);
  const beforeSprint = await api('player');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await advance(0.5);
  const midSprint = await api('player');
  await advance(0.25);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await advance(0.15);
  const afterSprint = await api('player');
  const sprinted = distance(afterSprint, beforeSprint);
  check('Shift engages the sprint state', midSprint.sprinting === true);
  check('sprinting covers more ground than walking', sprinted > walked * 1.15, `${sprinted.toFixed(2)} vs ${walked.toFixed(2)} blocks`);

  // --- jumping -------------------------------------------------------------
  await page.keyboard.down('Space');
  await advance(0.16);
  const midJump = await api('player');
  await page.keyboard.up('Space');
  await advance(0.5);
  check('space jumps', midJump.y > afterSprint.y + 0.15, `y ${afterSprint.y.toFixed(2)} → ${midJump.y.toFixed(2)}`);

  // --- mining --------------------------------------------------------------
  await api('teleport', 0.5, 1.02, 0.5);
  await api('lookAt', 0.5, 0.5, 6.5);
  await advance(0.05);
  const hovered = await api('hover');
  const blocksBeforeMine = await api('blockCount');
  const mined = await api('mine');
  const blocksAfterMine = await api('blockCount');
  check(
    'left-click mining removes a block',
    mined === true && blocksAfterMine === blocksBeforeMine - 1,
    `${blocksBeforeMine} → ${blocksAfterMine}`,
  );
  check('the renderer reports the hovered block', hovered !== null && typeof hovered.x === 'number', JSON.stringify(hovered));

  // --- placing -------------------------------------------------------------
  await api('lookAt', 0.5, 0.95, 2.5);
  await api('select', 1);
  const blocksBeforePlace = await api('blockCount');
  const placed = await api('place');
  const blocksAfterPlace = await api('blockCount');
  check('right-click placing adds a block', placed === true && blocksAfterPlace === blocksBeforePlace + 1, `${blocksBeforePlace} → ${blocksAfterPlace}`);
  check('block palette switches to slot 2', (await page.textContent('#toolbar .slot.active .slot-name')).trim() === 'plank');

  // --- placing inside the player is refused --------------------------------
  await api('teleport', 0.5, 1.02, 0.5);
  await api('lookAt', 0.5, 0.5, 0.5);
  const blockedPlace = await api('place');
  check('placing a block inside the player is refused', blockedPlace === false);

  // --- gravity flip ---------------------------------------------------------
  await page.keyboard.press('KeyF');
  await advance(0.4);
  const flippedState = await api('stats');
  const gravityWord = (await page.textContent('#hud-gravity-word')).trim();
  const flippedPlayer = await api('player');
  check('F flips gravity and relocates to the underside', flippedState.flipped === true && flippedPlayer.y < -2, `y ${flippedPlayer.y.toFixed(2)}`);
  check('HUD reads UNDERSIDE', gravityWord === 'UNDERSIDE', gravityWord);
  const altitudeText = (await page.textContent('#hud-altitude')).trim();
  check('altitude readout tracks the flip', altitudeText.startsWith('-'), `alt ${altitudeText}`);

  await page.keyboard.press('KeyF');
  await advance(0.4);
  const unflipped = await api('player');
  check('F flips back to topside', unflipped.flipped === false && unflipped.y > 0, `y ${unflipped.y.toFixed(2)}`);

  // --- flipping over the void is refused -----------------------------------
  await api('teleport', 70, 4, 70, false);
  await advance(0.05);
  const voidFlip = await api('flip');
  check('flipping over the void is refused', voidFlip === false);
  check('the void flip explains itself', (await page.textContent('#toast')).toLowerCase().includes('nothing underfoot'));
  await api('teleport', 0.5, 1.02, 0.5);

  // --- collect a crystal ---------------------------------------------------
  const spots = await api('crystalSpots');
  const underside = spots[1];
  await api('teleport', underside.x, underside.y - 0.85, underside.z, true);
  await advance(0.1);
  const afterCrystal = await api('stats');
  check('touching a sky-crystal collects it', afterCrystal.crystals === 1, `crystals ${afterCrystal.crystals}`);
  check('HUD crystal counter updates', (await page.textContent('#hud-crystals')).trim() === '1');

  // --- star shards ---------------------------------------------------------
  await api('teleport', 0.5, 1.02, 9.5, false);
  await advance(0.1);
  check('star shards are collected on touch', (await api('stats')).shards === 1);

  // --- falling into the void ----------------------------------------------
  await api('teleport', 70, 4, 70, false);
  await advance(2.5);
  const afterVoid = await api('stats');
  const afterVoidPos = await api('player');
  check('void fall costs one life', afterVoid.lives === 2, `lives ${afterVoid.lives}`);
  check('HUD lives drop to two hearts', (await page.textContent('#hud-lives')).trim() === '❤❤');
  check('respawn returns to the last checkpoint', afterVoidPos.y > 0 && afterVoidPos.y < 4, `y ${afterVoidPos.y.toFixed(2)}`);

  // --- checkpoint on the bridge island ------------------------------------
  await api('teleport', 30.5, 1.02, 1.5, false);
  await advance(0.2);
  const cp = await api('stats');
  check('reaching the bridge island sets a checkpoint', cp.checkpoint === 'bridge island', cp.checkpoint);

  await api('teleport', 0.5, 1.02, 0.5, false);
  await advance(0.2);
  check('checkpoints never regress', (await api('stats')).checkpoint === 'bridge island');

  // --- collect all crystals and win ---------------------------------------
  const all = await api('crystalSpots');
  let collected = (await api('stats')).crystals;
  for (const spot of all) {
    if (spot.taken) continue;
    await api('teleport', spot.x, spot.y - 0.85, spot.z, spot.y < -1);
    await advance(0.1);
    collected = (await api('stats')).crystals;
  }
  await advance(0.1);
  const won = await api('state');
  const winStats = await api('stats');
  check('collecting five crystals wins the game', won === 'win', `${won}, crystals ${winStats.crystals}/5`);
  check('win overlay is visible', await page.isVisible('#win'));
  check('win overlay counts 5/5 crystals', (await page.textContent('#win-crystals')).trim() === '5/5');
  check('win overlay keeps the shard score', (await page.textContent('#win-shards')).trim() === '1');

  // --- pause / resume ------------------------------------------------------
  await api('start');
  await advance(0.1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check('Escape pauses', (await api('state')) === 'paused' && (await page.isVisible('#pause')));
  check('pause overlay shows the crystals still owed', (await page.textContent('#pause-crystals')).trim() === '5');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check('Escape resumes', (await api('state')) === 'playing');

  // --- losing all lives ----------------------------------------------------
  await api('setLives', 1);
  await api('teleport', 70, 4, 70, false);
  await advance(2.5);
  check('last life lost ends the game', (await api('state')) === 'lose');
  check('lose overlay is visible', await page.isVisible('#lose'));
  check('lose overlay shows the crystal count', (await page.textContent('#lose-crystals')).trim() === '0/5');

  // --- retry from the lose screen -----------------------------------------
  await page.click('#btn-retry');
  await page.waitForTimeout(200);
  const retried = await api('stats');
  check('retry restarts with fresh lives and no crystals', (await api('state')) === 'playing' && retried.lives === 3 && retried.crystals === 0);
  check('retry rebuilds the original terrain', (await api('blockCount')) > 2000);
} catch (error) {
  check('playtest ran without throwing', false, String(error && error.stack ? error.stack.split('\n')[0] : error));
} finally {
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(`failed: ${failed.map((r) => r.name).join(', ')}`);
  await browser.close();
  await server.close();
  process.exitCode = failed.length ? 1 : 0;
}
