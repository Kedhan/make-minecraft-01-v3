// Skyfall Archipelago — renderer, input, game states and the headless test API.
// Plain WebGL 1, no libraries, no network.

import {
  createWorld,
  buildTerrainData,
  buildCubeData,
  buildOctaData,
  buildEdgeData,
  PLACEABLE,
  BLOCK,
} from './world.js';
import { createPlayer, PLAYER_BOX } from './player.js';

const canvas = document.getElementById('view');
const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });

const ui = {
  hud: document.getElementById('hud'),
  crystals: document.getElementById('hud-crystals'),
  shards: document.getElementById('hud-shards'),
  lives: document.getElementById('hud-lives'),
  gravity: document.getElementById('hud-gravity'),
  gravityWord: document.getElementById('hud-gravity-word'),
  gravityArrow: document.getElementById('hud-gravity-arrow'),
  gravityDir: document.getElementById('hud-gravity-dir'),
  dayGlyph: document.getElementById('hud-day-glyph'),
  dayLabel: document.getElementById('hud-day-label'),
  toast: document.getElementById('toast'),
  crosshair: document.getElementById('crosshair'),
  slots: Array.from(document.querySelectorAll('#toolbar .slot')),
  title: document.getElementById('title'),
  pause: document.getElementById('pause'),
  win: document.getElementById('win'),
  lose: document.getElementById('lose'),
  boot: document.getElementById('boot'),
  pauseGravity: document.getElementById('pause-gravity'),
  winCrystals: document.getElementById('win-crystals'),
  winShards: document.getElementById('win-shards'),
  winLives: document.getElementById('win-lives'),
  loseCrystals: document.getElementById('lose-crystals'),
  loseShards: document.getElementById('lose-shards'),
  prompt: document.getElementById('prompt'),
  checkpoint: document.getElementById('hud-checkpoint'),
  altitude: document.getElementById('hud-altitude'),
  heading: document.getElementById('hud-heading'),
  pauseCrystals: document.getElementById('pause-crystals'),
  pauseLives: document.getElementById('pause-lives'),
};

// ---------------------------------------------------------------- math

const M4 = {
  identity() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  },
  multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] +
          a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] +
          a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  },
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  },
  lookAt(eye, target, up) {
    let zx = eye.x - target.x;
    let zy = eye.y - target.y;
    let zz = eye.z - target.z;
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye.x + xy * eye.y + xz * eye.z),
      -(yx * eye.x + yy * eye.y + yz * eye.z),
      -(zx * eye.x + zy * eye.y + zz * eye.z),
      1,
    ]);
  },
  model(x, y, z, scale, rotY) {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    return new Float32Array([
      c * scale, 0, -s * scale, 0,
      0, scale, 0, 0,
      s * scale, 0, c * scale, 0,
      x, y, z, 1,
    ]);
  },
  /** Non-uniform scale, for lopsided cloud puffs. */
  box(x, y, z, sx, sy, sz, rotY) {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    return new Float32Array([
      c * sx, 0, -s * sx, 0,
      0, sy, 0, 0,
      s * sz, 0, c * sz, 0,
      x, y, z, 1,
    ]);
  },
};

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- webgl

const VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uVP;
uniform mat4 uModel;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColor = aColor;
  gl_Position = uVP * world;
}`;

const FRAG = `
precision mediump float;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
uniform vec3 uCam;
uniform vec3 uFog;
uniform vec3 uTint;
void main() {
  vec3 n = normalize(vNormal);
  float light = 0.56 + 0.44 * max(dot(n, normalize(vec3(0.45, 0.85, 0.30))), 0.0);
  vec3 color = vColor * light * uTint;
  float dist = length(vWorld - uCam);
  float fog = clamp((dist - 24.0) / 62.0, 0.0, 0.88);
  gl_FragColor = vec4(mix(color, uFog, fog), 1.0);
}`;

function compile(shaderType, source) {
  const shader = gl.createShader(shaderType);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`shader: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

const program = gl.createProgram();
gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
gl.linkProgram(program);
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
  throw new Error(`program: ${gl.getProgramInfoLog(program)}`);
}
gl.useProgram(program);
const LOC = {
  pos: gl.getAttribLocation(program, 'aPos'),
  normal: gl.getAttribLocation(program, 'aNormal'),
  color: gl.getAttribLocation(program, 'aColor'),
  vp: gl.getUniformLocation(program, 'uVP'),
  model: gl.getUniformLocation(program, 'uModel'),
  cam: gl.getUniformLocation(program, 'uCam'),
  fog: gl.getUniformLocation(program, 'uFog'),
  tint: gl.getUniformLocation(program, 'uTint'),
};
gl.enable(gl.DEPTH_TEST);
gl.disable(gl.CULL_FACE);

function makeMesh(data) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return { buffer, count: data.length / 9 };
}

function drawMesh(mesh, model, tint) {
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
  const stride = 9 * 4;
  gl.enableVertexAttribArray(LOC.pos);
  gl.vertexAttribPointer(LOC.pos, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(LOC.normal);
  gl.vertexAttribPointer(LOC.normal, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(LOC.color);
  gl.vertexAttribPointer(LOC.color, 3, gl.FLOAT, false, stride, 24);
  gl.uniformMatrix4fv(LOC.model, false, model);
  gl.uniform3fv(LOC.tint, tint);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}

function drawLineMesh(mesh, model, tint) {
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
  const stride = 9 * 4;
  gl.enableVertexAttribArray(LOC.pos);
  gl.vertexAttribPointer(LOC.pos, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(LOC.normal);
  gl.vertexAttribPointer(LOC.normal, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(LOC.color);
  gl.vertexAttribPointer(LOC.color, 3, gl.FLOAT, false, stride, 24);
  gl.uniformMatrix4fv(LOC.model, false, model);
  gl.uniform3fv(LOC.tint, tint);
  gl.drawArrays(gl.LINES, 0, mesh.count);
}

const cubeMesh = makeMesh(buildCubeData());
const octaMesh = makeMesh(buildOctaData());
const edgeMesh = makeMesh(buildEdgeData());
const IDENTITY = M4.identity();
let hoverHit = null;

// ---------------------------------------------------------------- audio

class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
  }
  ensure() {
    if (!this.enabled) return false;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.2;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    } catch {
      return false;
    }
  }
  tone(f1, f2, dur, type = 'sine', vol = 0.5, at = 0) {
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f1), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
  noise(dur, vol) {
    if (!this.ensure()) return;
    const rate = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, Math.floor(rate * dur), rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    gain.gain.value = vol;
    src.buffer = buffer;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  }
  mine() { this.noise(0.14, 0.5); this.tone(170, 70, 0.14, 'square', 0.22); }
  place() { this.tone(240, 130, 0.13, 'triangle', 0.35); }
  step(variant = 0) { this.noise(0.05, 0.09); this.tone(96 + variant * 12, 70, 0.05, 'sine', 0.05); }
  land() { this.noise(0.08, 0.2); this.tone(90, 48, 0.1, 'triangle', 0.16); }
  jump() { this.tone(320, 440, 0.1, 'sine', 0.1); }
  flip() { this.noise(0.5, 0.32); this.tone(110, 460, 0.5, 'sine', 0.28); }
  shard() { this.tone(880, 1320, 0.16, 'triangle', 0.28); }
  crystal() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f * 1.01, 0.22, 'triangle', 0.3, i * 0.09));
  }
  hurt() { this.tone(190, 45, 0.5, 'sawtooth', 0.3); }
  win() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, f, 0.4, 'sine', 0.28, i * 0.14));
  }
  lose() {
    [330, 262, 196, 147].forEach((f, i) => this.tone(f, f * 0.98, 0.45, 'sawtooth', 0.2, i * 0.2));
  }
}

const sfx = new Sfx();

// ---------------------------------------------------------------- day cycle

const DAY_PERIOD = 120; // seconds for a full day/night loop
const SKY = {
  day: [0.49, 0.72, 0.92],
  dusk: [0.93, 0.55, 0.38],
  night: [0.05, 0.07, 0.16],
};
const LIGHT = {
  day: [1.0, 1.0, 0.98],
  dusk: [1.05, 0.78, 0.66],
  night: [0.40, 0.46, 0.68],
};

function dayState(t) {
  const phase = (t / DAY_PERIOD) % 1;
  const angle = phase * Math.PI * 2;
  // 0 = dawn, .25 = noon, .5 = dusk, .75 = midnight
  const sun = Math.sin(angle);
  let sky;
  let light;
  if (sun >= 0) {
    const k = Math.min(1, sun / 0.65);
    sky = [mix(SKY.dusk[0], SKY.day[0], k), mix(SKY.dusk[1], SKY.day[1], k), mix(SKY.dusk[2], SKY.day[2], k)];
    light = [mix(LIGHT.dusk[0], LIGHT.day[0], k), mix(LIGHT.dusk[1], LIGHT.day[1], k), mix(LIGHT.dusk[2], LIGHT.day[2], k)];
  } else {
    const k = Math.min(1, -sun / 0.6);
    sky = [mix(SKY.dusk[0], SKY.night[0], k), mix(SKY.dusk[1], SKY.night[1], k), mix(SKY.dusk[2], SKY.night[2], k)];
    light = [mix(LIGHT.dusk[0], LIGHT.night[0], k), mix(LIGHT.dusk[1], LIGHT.night[1], k), mix(LIGHT.dusk[2], LIGHT.night[2], k)];
  }
  const label = sun > 0.35 ? 'day' : sun > -0.1 ? 'dusk' : 'night';
  const glyph = sun > 0.35 ? '☀' : sun > -0.1 ? '◐' : '☾';
  return { sky, light, label, glyph, phase };
}

// ---------------------------------------------------------------- game state

let world;
let terrainMesh = null;
let playerSys;
let state = 'title';
let clock = 0;
let lastFrame = 0;
let booted = false;
let selected = 0;
let checkpointIndex = 0;
let crystals = 0;
let shards = 0;
let lives = 3;
let dayTint = 1;
let toastTimer = 0;
let sporeSoundCooldown = 0;
const keys = new Set();
const particles = [];
let hurtFlash = 0;
let frameCount = 0;
let simTime = 0;
let cameraOverride = null;

function rebuildTerrain() {
  if (terrainMesh) gl.deleteBuffer(terrainMesh.buffer);
  terrainMesh = makeMesh(buildTerrainData(world));
}

function resetGame() {
  cameraOverride = null;
  world = createWorld();
  playerSys = createPlayer(world, world.start);
  checkpointIndex = 0;
  crystals = 0;
  shards = 0;
  lives = 3;
  selected = 0;
  particles.length = 0;
  hurtFlash = 0;
  rebuildTerrain();
  refreshHud();
}

function showOverlay(name) {
  for (const el of [ui.title, ui.pause, ui.win, ui.lose]) el.classList.add('hidden');
  if (name === 'title') ui.title.classList.remove('hidden');
  if (name === 'pause') ui.pause.classList.remove('hidden');
  if (name === 'win') ui.win.classList.remove('hidden');
  if (name === 'lose') ui.lose.classList.remove('hidden');
  ui.hud.classList.toggle('hidden', name !== 'playing' && name !== 'pause');
  ui.prompt.classList.toggle('hidden', name !== 'playing' || document.pointerLockElement === canvas);
}

function refreshHud() {
  ui.crystals.textContent = String(crystals);
  ui.shards.textContent = String(shards);
  ui.lives.textContent = lives > 0 ? '❤'.repeat(lives) : '—';
  ui.lives.classList.toggle('danger', lives <= 1);
  const flipped = playerSys ? playerSys.player.flipped : false;
  ui.gravity.classList.toggle('flipped', flipped);
  ui.gravityWord.textContent = flipped ? 'UNDERSIDE' : 'TOPSIDE';
  ui.gravityArrow.textContent = flipped ? '▲' : '▼';
  if (ui.gravityDir) ui.gravityDir.textContent = flipped ? 'up' : 'down';
  ui.pauseGravity.textContent = flipped ? 'inverted' : 'normal';
  if (ui.pauseCrystals) ui.pauseCrystals.textContent = String(5 - crystals);
  if (ui.pauseLives) ui.pauseLives.textContent = String(Math.max(0, lives));
  if (ui.checkpoint) ui.checkpoint.textContent = world ? world.checkpoints[checkpointIndex].label : '';
  ui.slots.forEach((slot, i) => slot.classList.toggle('active', i === selected));
}

function toast(message) {
  ui.toast.textContent = message;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2400);
}

function startGame() {
  resetGame();
  state = 'playing';
  showOverlay('playing');
  sfx.ensure();
  toast('Gather five sky-crystals. F flips gravity.');
  canvas.requestPointerLock?.();
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  showOverlay('pause');
  refreshHud();
  document.exitPointerLock?.();
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  showOverlay('playing');
  canvas.requestPointerLock?.();
}

function winGame() {
  state = 'win';
  ui.winCrystals.textContent = `${crystals}/5`;
  ui.winShards.textContent = String(shards);
  ui.winLives.textContent = String(lives);
  showOverlay('win');
  sfx.win();
  document.exitPointerLock?.();
}

function loseGame() {
  state = 'lose';
  ui.loseCrystals.textContent = `${crystals}/5`;
  ui.loseShards.textContent = String(shards);
  showOverlay('lose');
  sfx.lose();
  document.exitPointerLock?.();
}

function addParticles(x, y, z, color, count = 12, power = 3.2) {
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x + (Math.random() - 0.5) * 0.8,
      y: y + (Math.random() - 0.5) * 0.8,
      z: z + (Math.random() - 0.5) * 0.8,
      vx: (Math.random() - 0.5) * power,
      vy: Math.random() * power * 0.8 + 0.6,
      vz: (Math.random() - 0.5) * power,
      life: 0.55 + Math.random() * 0.4,
      max: 0.95,
      color,
      size: 0.09 + Math.random() * 0.07,
    });
  }
}

const BLOCK_COLORS = {
  [BLOCK.STONE]: [0.72, 0.74, 0.8],
  [BLOCK.PLANK]: [0.8, 0.58, 0.35],
  [BLOCK.CRYSTAL]: [0.45, 0.95, 1.0],
  [BLOCK.GRASS]: [0.5, 0.85, 0.45],
  [BLOCK.DIRT]: [0.55, 0.4, 0.28],
  [BLOCK.DEEP]: [0.4, 0.43, 0.5],
};

function mineBlock() {
  if (state !== 'playing') return false;
  const eye = playerSys.eye();
  const f = playerSys.forward();
  const hit = world.raycast(eye.x, eye.y, eye.z, f.x, f.y, f.z, 6.5);
  if (!hit) return false;
  if (!world.edit(hit.x, hit.y, hit.z, 0)) return false;
  rebuildTerrain();
  addParticles(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, BLOCK_COLORS[hit.type] || [0.8, 0.8, 0.8]);
  sfx.mine();
  return true;
}

function placeBlock() {
  if (state !== 'playing') return false;
  const eye = playerSys.eye();
  const f = playerSys.forward();
  const hit = world.raycast(eye.x, eye.y, eye.z, f.x, f.y, f.z, 6.5);
  if (!hit) return false;
  const bx = hit.x + hit.nx;
  const by = hit.y + hit.ny;
  const bz = hit.z + hit.nz;
  if (by < -20 || by > 24) return false;
  if (playerSys.overlapsBlock(bx, by, bz)) return false;
  const type = PLACEABLE[selected].type;
  if (!world.edit(bx, by, bz, type)) return false;
  rebuildTerrain();
  addParticles(bx + 0.5, by + 0.5, bz + 0.5, BLOCK_COLORS[type], 6, 1.6);
  sfx.place();
  return true;
}

function doFlip() {
  if (state !== 'playing') return false;
  if (!playerSys.flip()) {
    toast('Nothing underfoot to flip against.');
    return false;
  }
  sfx.flip();
  hurtFlash = Math.max(hurtFlash, 0.5);
  refreshHud();
  toast(playerSys.player.flipped ? 'UNDERSIDE — the island is your ceiling' : 'TOPSIDE again');
  return true;
}

function damage() {
  if (state !== 'playing' || playerSys.player.invuln > 0) return;
  lives -= 1;
  hurtFlash = 1;
  sfx.hurt();
  refreshHud();
  if (lives <= 0) {
    loseGame();
    return;
  }
  const cp = world.checkpoints[checkpointIndex];
  playerSys.teleport(cp.x, cp.y, cp.z, false);
  playerSys.player.invuln = 1.6;
  toast(`The void took a life — back at ${cp.label}.`);
}

function updateCheckpoints() {
  const p = playerSys.player;
  if (p.flipped) return;
  for (let i = checkpointIndex + 1; i < world.checkpoints.length; i++) {
    const cp = world.checkpoints[i];
    if (Math.hypot(p.x - cp.cx, p.z - cp.cz) <= cp.r && Math.abs(p.y - cp.y) < 3) {
      checkpointIndex = i;
      refreshHud();
      toast(`Checkpoint: ${cp.label}`);
      sfx.shard();
      break;
    }
  }
}

function updateEntities(dt) {
  const p = playerSys.player;
  const c = playerSys.center();

  for (const crystal of world.crystals) {
    if (crystal.taken) continue;
    if (Math.hypot(c.x - crystal.x, c.y - crystal.y, c.z - crystal.z) < 1.45) {
      crystal.taken = true;
      crystals += 1;
      addParticles(crystal.x, crystal.y, crystal.z, [0.5, 0.95, 1], 18, 4);
      sfx.crystal();
      refreshHud();
      toast(`Sky-crystal ${crystals}/5`);
      if (crystals >= 5) winGame();
    }
  }

  for (const shard of world.shards) {
    if (shard.taken) continue;
    if (Math.hypot(c.x - shard.x, c.y - shard.y, c.z - shard.z) < 1.3) {
      shard.taken = true;
      shards += 1;
      addParticles(shard.x, shard.y, shard.z, [1, 0.86, 0.4], 10, 3);
      sfx.shard();
      refreshHud();
    }
  }

  if (sporeSoundCooldown > 0) sporeSoundCooldown -= dt;
  for (const spore of world.spores) {
    const sx = spore.x + Math.sin(clock * 1.1 + spore.phase) * 0.6;
    const sy = spore.y + Math.sin(clock * 1.7 + spore.phase) * 0.35;
    const sz = spore.z + Math.cos(clock * 0.9 + spore.phase) * 0.6;
    const dx = c.x - sx;
    const dy = c.y - sy;
    const dz = c.z - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1.9 && dist > 0.001) {
      const push = (1 - dist / 1.9) * 9;
      p.vx += (dx / dist) * push;
      p.vy += (dy / dist) * push * 0.5;
      p.vz += (dz / dist) * push;
      if (sporeSoundCooldown <= 0) {
        sfx.tone(140, 90, 0.18, 'sawtooth', 0.18);
        sporeSoundCooldown = 0.4;
      }
    }
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    q.z += q.vz * dt;
    q.vy -= 9 * dt;
    q.life -= dt;
    if (q.life <= 0) particles.splice(i, 1);
  }
}

// ---------------------------------------------------------------- input

const MOVE_KEYS = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (state === 'playing') pauseGame();
    else if (state === 'paused') resumeGame();
    return;
  }
  if (state !== 'playing') return;
  if (MOVE_KEYS[event.code] || event.code === 'Space' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
    keys.add(event.code);
    if (event.code !== 'ShiftLeft' && event.code !== 'ShiftRight') event.preventDefault();
    return;
  }
  if (event.code === 'KeyF') {
    doFlip();
    return;
  }
  if (event.code === 'Digit1' || event.code === 'Digit2' || event.code === 'Digit3') {
    selected = Number(event.code.slice(5)) - 1;
    refreshHud();
    sfx.tone(520 + selected * 90, 520 + selected * 90, 0.06, 'triangle', 0.12);
  }
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
});

window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('mousedown', (event) => {
  if (state !== 'playing') return;
  event.preventDefault();
  if (document.pointerLockElement !== canvas) {
    canvas.requestPointerLock?.();
    return;
  }
  if (event.button === 0) mineBlock();
  else if (event.button === 2) placeBlock();
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas || state !== 'playing') return;
  const sens = 0.0022;
  playerSys.player.yaw -= event.movementX * sens;
  playerSys.player.pitch = clamp(playerSys.player.pitch - event.movementY * sens, -1.5, 1.5);
});

document.addEventListener('pointerlockchange', () => {
  if (state === 'playing') {
    ui.prompt.classList.toggle('hidden', document.pointerLockElement === canvas);
  }
});

window.addEventListener('resize', resize);

function resize() {
  const scale = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.floor(canvas.clientWidth * scale);
  const h = Math.floor(canvas.clientHeight * scale);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

// ---------------------------------------------------------------- overlays

document.getElementById('btn-start').addEventListener('click', startGame);
document.getElementById('btn-resume').addEventListener('click', resumeGame);
document.getElementById('btn-again').addEventListener('click', startGame);
document.getElementById('btn-retry').addEventListener('click', startGame);
canvas.addEventListener('click', () => {
  if (state === 'playing' && !document.pointerLockElement) canvas.requestPointerLock?.();
});
ui.hud.classList.add('hidden');

// ---------------------------------------------------------------- simulation + render

function intent() {
  return {
    forward: keys.has('KeyW') || keys.has('ArrowUp'),
    back: keys.has('KeyS') || keys.has('ArrowDown'),
    left: keys.has('KeyA') || keys.has('ArrowLeft'),
    right: keys.has('KeyD') || keys.has('ArrowRight'),
    jump: keys.has('Space'),
    sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
}

function simulate(dt) {
  const events = playerSys.update(dt, intent());
  for (const event of events) {
    if (event === 'jump') sfx.jump();
    else if (event === 'land') sfx.land();
    else if (event === 'step') sfx.step(playerSys.player.flipped ? 1 : 0);
    else if (event === 'void') damage();
  }
  updateEntities(dt);
  updateParticles(dt);
  updateCheckpoints();
  if (state !== 'playing') return;
  if (playerSys.player.invuln > 0) ui.crosshair.classList.add('hurt');
  else ui.crosshair.classList.remove('hurt');
}

function render() {
  resize();
  const day = dayState(clock);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(day.sky[0], day.sky[1], day.sky[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const aspect = canvas.width / Math.max(1, canvas.height);
  const p = playerSys.player;
  let eye = playerSys.eye();
  let f = playerSys.forward();
  let flippedView = p.flipped;
  if (cameraOverride) {
    eye = { x: cameraOverride.x, y: cameraOverride.y, z: cameraOverride.z };
    const cp = Math.cos(cameraOverride.pitch);
    f = {
      x: Math.sin(cameraOverride.yaw) * cp,
      y: Math.sin(cameraOverride.pitch),
      z: -Math.cos(cameraOverride.yaw) * cp,
    };
    flippedView = cameraOverride.flipped;
  }
  const up = flippedView ? [0, -1, 0] : [0, 1, 0];
  const view = M4.lookAt(eye, { x: eye.x + f.x, y: eye.y + f.y, z: eye.z + f.z }, up);
  const proj = M4.perspective((70 * Math.PI) / 180, aspect, 0.05, 240);
  const vp = M4.multiply(proj, view);
  gl.uniformMatrix4fv(LOC.vp, false, vp);
  gl.uniform3fv(LOC.cam, [eye.x, eye.y, eye.z]);
  gl.uniform3fv(LOC.fog, day.sky);

  // Terrain, with a hurt vignette dimming the tint briefly.
  const tintMul = hurtFlash > 0 ? 1 - hurtFlash * 0.35 : 1;
  gl.uniform3fv(LOC.tint, [day.light[0] * tintMul, day.light[1] * tintMul, day.light[2] * tintMul]);
  drawMesh(terrainMesh, IDENTITY, [1, 1, 1]);

  // Cloud volume: slow-drifting slabs far from the islands. They are drawn after
  // the terrain so the fog blends them into the sky, and they never collide.
  const cloudLight = [
    mix(0.72, 1.08, day.light[0]),
    mix(0.74, 1.06, day.light[1]),
    mix(0.80, 1.02, day.light[2]),
  ];
  for (const c of world.clouds) {
    const drift = Math.sin(clock * 0.05 + c.x * 0.05) * 3.2;
    const m = M4.box(c.x + drift, c.y, c.z, c.sx, c.sy, c.sz, clock * 0.01);
    drawMesh(cubeMesh, m, [
      cloudLight[0] * c.tone,
      cloudLight[1] * c.tone,
      cloudLight[2] * c.tone,
    ]);
  }

  // Hovered block outline (only for the real camera, not capture poses).
  hoverHit = null;
  if (!cameraOverride && state === 'playing') {
    const look = playerSys.forward();
    hoverHit = world.raycast(eye.x, eye.y, eye.z, look.x, look.y, look.z, 6.5);
    if (hoverHit) {
      const m = M4.model(hoverHit.x + 0.5, hoverHit.y + 0.5, hoverHit.z + 0.5, 1.0, 0);
      drawLineMesh(edgeMesh, m, [0.5, 1.6, 1.9]);
    }
  }

  const bob = Math.sin(clock * 2) * 0.12;
  // Sky-crystals: spinning octahedra, cyan.
  for (const crystal of world.crystals) {
    if (crystal.taken) continue;
    const m = M4.model(crystal.x, crystal.y + bob, crystal.z, 0.55, clock * 1.4);
    drawMesh(octaMesh, m, [0.55, 1.0, 1.1]);
  }
  // Star shards: small gold cubes.
  for (const shard of world.shards) {
    if (shard.taken) continue;
    const m = M4.model(shard.x, shard.y + Math.sin(clock * 2.6 + shard.x) * 0.1, shard.z, 0.24, clock * 2.4);
    drawMesh(cubeMesh, m, [1.25, 1.0, 0.4]);
  }
  // Spore hazards: pulsing magenta bulbs.
  for (const spore of world.spores) {
    const sx = spore.x + Math.sin(clock * 1.1 + spore.phase) * 0.6;
    const sy = spore.y + Math.sin(clock * 1.7 + spore.phase) * 0.35;
    const sz = spore.z + Math.cos(clock * 0.9 + spore.phase) * 0.6;
    const pulse = 0.95 + Math.sin(clock * 4 + spore.phase) * 0.12;
    const m = M4.model(sx, sy, sz, 0.5 * pulse, clock * 0.7);
    drawMesh(cubeMesh, m, [1.0, 0.35, 0.85]);
  }
  // Mining particles.
  for (const q of particles) {
    const fade = clamp(q.life / q.max, 0, 1);
    const m = M4.model(q.x, q.y, q.z, q.size * (0.5 + fade), clock);
    drawMesh(cubeMesh, m, [q.color[0] * fade, q.color[1] * fade, q.color[2] * fade]);
  }

  hurtFlash = Math.max(0, hurtFlash - 0.03);
  const day2 = dayState(clock);
  ui.dayGlyph.textContent = day2.glyph;
  ui.dayLabel.textContent = day2.label;
  if (ui.altitude) {
    const alt = p.y - 1;
    ui.altitude.textContent = `${alt >= 0 ? '+' : ''}${alt.toFixed(1)}`;
  }
  if (ui.heading) {
    const deg = ((-p.yaw * 180) / Math.PI) % 360;
    const norm = (deg + 360) % 360;
    const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    ui.heading.textContent = names[Math.round(norm / 45) % 8];
  }
}

// One clock for simulation and rendering. `renderFrame` is only true from the
// animation-frame callback; the timer fallback below keeps physics advancing in
// environments where rAF is throttled (headless browsers render at a few fps).
let lastRender = 0;

/** One simulation step, independent of where the time came from. */
function step(dt) {
  clock += dt;
  frameCount += 1;
  if (state === 'playing') {
    simTime += dt;
    simulate(dt);
  }
}

function tick(now, renderFrame) {
  if (!lastFrame) lastFrame = now;
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (dt > 0) step(dt);
  if (renderFrame) {
    render();
    lastRender = now;
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  tick(now, true);
  if (!booted) {
    booted = true;
    ui.boot.classList.add('hidden');
    showOverlay('title');
  }
}

// Headless Chromium throttles requestAnimationFrame; this timer keeps the
// simulation (and, at a lower rate, the HUD) advancing when no frames arrive.
setInterval(() => {
  const now = performance.now();
  if (now - lastFrame > 25) {
    const stale = now - lastRender > 120;
    tick(now, stale);
  }
}, 16);

// ---------------------------------------------------------------- test API

const api = {
  get ready() {
    return booted;
  },
  state: () => state,
  stats: () => ({ crystals, shards, lives, flipped: playerSys.player.flipped, checkpoint: world.checkpoints[checkpointIndex].label }),
  player: () => {
    const p = playerSys.player;
    return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, flipped: p.flipped, onGround: p.onGround, sprinting: p.sprinting };
  },
  blockCount: () => world.blocks.size,
  crystalSpots: () => world.crystals.map((c) => ({ x: c.x, y: c.y, z: c.z, taken: c.taken })),
  shardSpots: () => world.shards.map((s) => ({ x: s.x, y: s.y, z: s.z, taken: s.taken })),
  start: () => { startGame(); return state; },
  pause: () => { pauseGame(); return state; },
  resume: () => { resumeGame(); return state; },
  flip: () => doFlip(),
  mine: () => mineBlock(),
  place: () => placeBlock(),
  select: (i) => { selected = clamp(i, 0, 2); refreshHud(); return selected; },
  damage: () => { playerSys.player.invuln = 0; damage(); return lives; },
  setLives: (n) => { lives = n; refreshHud(); return lives; },
  teleport: (x, y, z, flipped = false) => {
    playerSys.teleport(x, y, z, flipped);
    refreshHud();
    return api.player();
  },
  setCamera: (x, y, z, yaw, pitch, flipped = false) => {
    cameraOverride = { x, y, z, yaw, pitch, flipped };
    return cameraOverride;
  },
  clearCamera: () => { cameraOverride = null; return true; },
  look: (yaw, pitch) => { playerSys.player.yaw = yaw; playerSys.player.pitch = pitch; return api.player(); },
  lookAt: (x, y, z) => {
    const eye = playerSys.eye();
    const dx = x - eye.x;
    const dy = y - eye.y;
    const dz = z - eye.z;
    playerSys.player.yaw = Math.atan2(dx, -dz);
    playerSys.player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    return api.player();
  },
  setClock: (t) => { clock = t; return clock; },
  // Deterministic fixed-step advance for the headless playtest: consumes the
  // real key state, so input handling is still exercised end to end.
  advance: (seconds) => {
    let left = clamp(Number(seconds) || 0, 0, 12);
    const dt = 1 / 60;
    while (left > 1e-9) {
      const h = Math.min(dt, left);
      step(h);
      left -= h;
    }
    render();
    lastRender = performance.now();
    return api.player();
  },
  perf: () => ({ frames: frameCount, simTime, clock }),
  worldInfo: () => ({
    blocks: world.blocks.size,
    crystals: world.crystals.length,
    shards: world.shards.length,
    spores: world.spores.length,
    clouds: world.clouds.length,
    checkpoints: world.checkpoints.map((cp) => cp.label),
  }),
  hover: () => (hoverHit ? { x: hoverHit.x, y: hoverHit.y, z: hoverHit.z, type: hoverHit.type } : null),
  model: () => ({
    blocks: world.blocks.size,
    height: world.columnSpan(playerSys.player.x, playerSys.player.z),
    jumps: playerSys.player.jumps,
    flipped: playerSys.player.flipped,
  }),
};

window.__skyfall = api;

resetGame();
state = 'title';
showOverlay('title');
resize();
requestAnimationFrame(frame);
