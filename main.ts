// Entry point for the Skyfall Archipelago bounty entry.
// Runs with `node main.ts` (Node 22+, erasable TypeScript) and writes
// out/dossier.json from game/ and screenshots/ using the make.fun dossier builder.
//
// The builder is the bounty's own vendor/makefun-game.ts, byte for byte, so the
// dossier this writes is the dossier the scorer writes. This file only adds the
// checks the scorer would otherwise report as a failed entry: the four
// screenshots are present, are real PNG/JPEG data, and sit under the byte cap.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier, readGameTree } from './vendor/makefun-game.ts';

const ROOT = process.cwd();
const OUT = join(ROOT, 'out');
const SHOTS = join(ROOT, 'screenshots');

// The bounty gate's caps (make-minecraft-01). Only text_max_bytes shapes the bytes;
// the others make the builder refuse the entry instead of writing a dossier the
// scorer would reject.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const problems: string[] = [];

// --- game/ ------------------------------------------------------------------

if (!existsSync(join(ROOT, 'game', 'index.html'))) problems.push('game/index.html is missing');
if (!existsSync(SHOTS)) problems.push('screenshots/ is missing');

// --- screenshots/ -----------------------------------------------------------

type Shot = { name: string; bytes: number; kind: 'png' | 'jpeg' };

function readScreenshots(): Shot[] {
  if (!existsSync(SHOTS)) return [];
  return readdirSync(SHOTS)
    .filter((name) => !name.startsWith('.'))
    .sort()
    .map((name) => {
      const path = join(SHOTS, name);
      const info = statSync(path);
      if (!info.isFile()) {
        problems.push(`screenshots/${name}: not a regular file`);
        return { name, bytes: 0, kind: 'png' as const };
      }
      const data = readFileSync(path);
      const png = PNG.every((byte, i) => data[i] === byte);
      const jpeg = JPEG.every((byte, i) => data[i] === byte);
      const kind = png ? 'png' : jpeg ? 'jpeg' : null;
      if (kind === null) problems.push(`screenshots/${name}: neither PNG nor JPEG data`);
      if (info.size > CAPS.screenshots.max_bytes) {
        problems.push(`screenshots/${name}: ${info.size} bytes, over the ${CAPS.screenshots.max_bytes}-byte cap`);
      }
      return { name, bytes: info.size, kind: kind ?? 'png' };
    });
}

const shots = readScreenshots();
if (shots.length < 3) problems.push(`screenshots/: ${shots.length} images, the dossier needs at least 3`);
if (shots.length > CAPS.screenshots.max) {
  problems.push(`screenshots/: ${shots.length} images, the dossier takes at most ${CAPS.screenshots.max}`);
}

// --- write the dossier ------------------------------------------------------

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}

const tree = readGameTree(join(ROOT, 'game'), CAPS);
const source = tree.files.filter((file) => file.cls === 'source');
const vendored = tree.files.filter((file) => file.cls === 'vendored');
const assets = tree.files.filter((file) => file.cls === 'asset');

let bytes: Uint8Array;
try {
  bytes = buildDossier(ROOT, CAPS);
} catch (error) {
  console.error(`dossier refused: ${(error as Error).message}`);
  process.exit(1);
}

// Determinism: the same game/ and screenshots/ must produce the same dossier.
const digest = createHash('sha256').update(bytes).digest('hex');

mkdirSync(OUT, { recursive: true });
const path = join(OUT, 'dossier.json');
writeFileSync(path, bytes);

const dossier = JSON.parse(new TextDecoder().decode(bytes)) as {
  text: string;
  images: string[];
};

const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
console.log(`wrote ${path} (${kb(bytes.length)})`);
console.log(`  sha256 ${digest}`);
console.log(`  game: ${tree.count} entries, ${kb(tree.totalBytes)}`);
console.log(`    source ${source.length} (${source.map((f) => f.path).join(', ')})`);
console.log(`    vendored ${vendored.length}, assets ${assets.length}`);
console.log(`  dossier text: ${Buffer.byteLength(dossier.text, 'utf8')} bytes (cap ${CAPS.text_max_bytes})`);
console.log(`  screenshots: ${dossier.images.length}`);
for (const shot of shots) console.log(`    ${shot.name} · ${shot.kind} · ${kb(shot.bytes)}`);
