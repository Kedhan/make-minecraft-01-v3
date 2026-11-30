// Skyfall Archipelago — world generation, voxel queries and terrain meshing.
// Plain ES modules, no dependencies. Everything here is deterministic (seeded hash
// noise, no Math.random) so the headless playtest always sees the same archipelago.

export const BLOCK = {
  STONE: 1,
  PLANK: 2,
  CRYSTAL: 3,
  GRASS: 4,
  DIRT: 5,
  DEEP: 6,
};

export const PLACEABLE = [
  { type: BLOCK.STONE, name: 'stone', key: '1' },
  { type: BLOCK.PLANK, name: 'plank', key: '2' },
  { type: BLOCK.CRYSTAL, name: 'crystal', key: '3' },
];

const PALETTE = {
  [BLOCK.STONE]: { side: [0.55, 0.58, 0.66], top: [0.63, 0.66, 0.74] },
  [BLOCK.PLANK]: { side: [0.62, 0.44, 0.27], top: [0.71, 0.53, 0.34] },
  [BLOCK.CRYSTAL]: { side: [0.34, 0.84, 0.96], top: [0.52, 0.95, 1.0] },
  [BLOCK.GRASS]: { side: [0.44, 0.32, 0.22], top: [0.40, 0.73, 0.38] },
  [BLOCK.DIRT]: { side: [0.43, 0.31, 0.22], top: [0.46, 0.34, 0.24] },
  [BLOCK.DEEP]: { side: [0.26, 0.28, 0.34], top: [0.28, 0.30, 0.36] },
};

/** Deterministic ±1 hash from three integer coordinates. */
function hash3(x, y, z) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (z | 0) * 1274126177;
  h = (h ^ (h >>> 13)) * 1103515245;
  h = h ^ (h >>> 16);
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/** Deterministic 0..1 noise from three integer coordinates. */
function noise3(x, y, z) {
  return (hash3(x, y, z) + 1) / 2;
}

const key = (x, y, z) => `${x},${y},${z}`;

/** A face direction: offset and the shading factor the mesher uses. */
const FACES = [
  { d: [1, 0, 0], shade: 0.80, top: false },
  { d: [-1, 0, 0], shade: 0.72, top: false },
  { d: [0, 1, 0], shade: 1.0, top: true },
  { d: [0, -1, 0], shade: 0.64, top: false },
  { d: [0, 0, 1], shade: 0.88, top: false },
  { d: [0, 0, -1], shade: 0.68, top: false },
];

/** The two world axes that run along each face, for the ambient-occlusion tap. */
const TANGENTS = {
  '1,0,0': [1, 2],
  '-1,0,0': [1, 2],
  '0,1,0': [0, 2],
  '0,-1,0': [0, 2],
  '0,0,1': [0, 1],
  '0,0,-1': [0, 1],
};

/** The four corners of each face, in world coordinates, as [dx, dy, dz] offsets. */
const CORNERS = {
  '1,0,0': [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  '-1,0,0': [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]],
  '0,1,0': [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
  '0,-1,0': [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  '0,0,1': [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  '0,0,-1': [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
};

function edgeJitter(angle, seed) {
  return 1.15 * Math.sin(3 * angle + seed * 1.7) + 0.6 * Math.sin(7 * angle + seed * 3.1);
}

/**
 * Builds the archipelago: three floating islands, two sky bridges, a jump course
 * of stepping platforms, five sky-crystals, eight star shards and spore hazards.
 * Also returns a separate deterministic cloud field (never solid) for the sky.
 */
export function createWorld() {
  const blocks = new Map();
  const set = (x, y, z, t) => blocks.set(key(x, y, z), t);
  const has = (x, y, z) => blocks.has(key(x, y, z));
  const get = (x, y, z) => blocks.get(key(x, y, z)) || 0;

  function island(cx, cz, radius, topY, thickness, seed) {
    for (let x = cx - radius - 2; x <= cx + radius + 2; x++) {
      for (let z = cz - radius - 2; z <= cz + radius + 2; z++) {
        const dx = x - cx;
        const dz = z - cz;
        const dist = Math.hypot(dx, dz);
        const a = Math.atan2(dz, dx);
        if (dist > radius + edgeJitter(a, seed) * 0.9) continue;
        for (let d = 0; d < thickness; d++) {
          const y = topY - d;
          let t = BLOCK.DIRT;
          if (d === 0) t = BLOCK.GRASS;
          else if (d === 1 && noise3(x, y, z) > 0.72) t = BLOCK.STONE;
          else if (d >= thickness - 1) t = BLOCK.DEEP;
          set(x, y, z, t);
        }
        // Ragged underside roots: short tapered spikes of deep stone hanging into
        // the void, so the islands read as torn out of something bigger.
        if (noise3(x * 3, 7, z * 5) > 0.80) {
          const depth = 1 + Math.floor(noise3(x, 11, z) * 4);
          for (let k = 1; k <= depth; k++) set(x, topY - thickness - k, z, BLOCK.DEEP);
        }
      }
    }
  }

  // --- the three islands -----------------------------------------------------
  island(0, 0, 11, 0, 4, 1); // home island: topside spawn and first crystal
  island(30, 0, 8, 0, 4, 2); // bridge island
  island(30, -30, 8, 3, 5, 3); // crystal-peak island, one level higher

  // --- the narrow sky bridge (2 blocks wide) between home and bridge island ---
  for (let x = 9; x <= 22; x++) {
    for (let z = 0; z <= 1; z++) set(x, 0, z, BLOCK.STONE);
    // Plank patches, and a chain of deep stone hanging under every third block.
    if (x % 3 === 1) {
      set(x, -1, 0, BLOCK.DEEP);
      set(x, -2, 1, BLOCK.DEEP);
    }
  }
  set(14, 1, 0, BLOCK.PLANK);
  set(15, 1, 1, BLOCK.PLANK);
  set(19, 1, 0, BLOCK.PLANK);
  set(21, 0, 1, BLOCK.PLANK);

  // --- the jump course up to the crystal-peak island --------------------------
  const platform = (cx, y, cz, half) => {
    for (let x = cx - half; x <= cx + half; x++) {
      for (let z = cz - half; z <= cz + half; z++) set(x, y, z, BLOCK.STONE);
    }
  };
  platform(30, 1, -13, 1); // 3x3, top at y=2
  platform(30, 2, -17, 1); // 3x3, top at y=3
  // ...then a single 4-block leap onto the island's southern cliff at y=4.
  set(30, 2, -14, BLOCK.PLANK);
  set(30, 3, -18, BLOCK.PLANK);
  set(29, 3, -17, BLOCK.PLANK);

  // --- a broken lookout on the home island (cover and a landmark) -------------
  for (let x = 4; x <= 6; x++) {
    for (let z = -5; z <= -3; z++) set(x, 1, z, BLOCK.PLANK);
  }
  for (let y = 2; y <= 4; y++) {
    set(4, y, -5, BLOCK.PLANK);
    set(6, y, -3, BLOCK.PLANK);
    if (y < 4) set(6, y, -5, BLOCK.STONE);
  }
  set(5, 4, -4, BLOCK.PLANK);

  // --- crystal peak on the third island ---------------------------------------
  for (let k = 0; k <= 2; k++) {
    const r = 2 - k;
    for (let x = 30 - r; x <= 30 + r; x++) {
      for (let z = -30 - r; z <= -30 + r; z++) set(x, 4 + k, z, BLOCK.CRYSTAL);
    }
  }
  // A crystal shard wall on the peak's north lip, for a landmark from the bridge.
  set(30, 4, -37, BLOCK.CRYSTAL);
  set(30, 5, -37, BLOCK.CRYSTAL);
  set(30, 6, -37, BLOCK.CRYSTAL);

  // --- decorative floaters: small rocks drifting near the islands -------------
  const floaters = [
    { x: -17, y: 2, z: -8, r: 1.6, seed: 9 },
    { x: 14, y: -6, z: 16, r: 1.2, seed: 12 },
    { x: 40, y: 1, z: -12, r: 2.0, seed: 4 },
    { x: 22, y: 6, z: -24, r: 1.4, seed: 15 },
    { x: -4, y: -7, z: 13, r: 1.7, seed: 6 },
  ];
  for (const f of floaters) {
    const cx = Math.round(f.x);
    const cy = Math.round(f.y);
    const cz = Math.round(f.z);
    for (let x = cx - 3; x <= cx + 3; x++) {
      for (let z = cz - 3; z <= cz + 3; z++) {
        for (let y = cy - 2; y <= cy + 1; y++) {
          const d = Math.hypot(x - cx, y - cy, z - cz);
          if (d > f.r + edgeJitter(Math.atan2(z - cz, x - cx), f.seed) * 0.3) continue;
          set(x, y, z, y === cy + 1 ? BLOCK.GRASS : BLOCK.DEEP);
        }
      }
    }
  }

  // --- collectibles -----------------------------------------------------------
  const crystals = [
    { x: 0.5, y: 2.2, z: 6.5, taken: false, where: 'home topside' },
    { x: 4.5, y: -4.6, z: 0.5, taken: false, where: 'home underside' },
    { x: 30.5, y: 2.2, z: 3.5, taken: false, where: 'bridge island' },
    { x: 26.5, y: -4.6, z: -2.5, taken: false, where: 'bridge underside' },
    { x: 30.5, y: 8.0, z: -29.5, taken: false, where: 'crystal peak' },
  ];

  const shards = [
    { x: 0.5, y: 2.2, z: 9.5, taken: false },
    { x: -6.5, y: 2.2, z: 0.5, taken: false },
    { x: 30.5, y: 2.2, z: -3.5, taken: false },
    { x: 16.5, y: 2.0, z: 1.0, taken: false },
    { x: 30.5, y: 3.2, z: -13.5, taken: false },
    { x: 30.5, y: 4.2, z: -17.5, taken: false },
    { x: 15.5, y: -1.2, z: 0.5, taken: false },
    { x: 36.5, y: 2.2, z: -24.5, taken: false },
  ];

  const spores = [
    { x: 16.0, y: 2.0, z: 1.0, phase: 0.0 },
    { x: 30.5, y: 2.4, z: -6.0, phase: 1.3 },
    { x: 30.5, y: 6.4, z: -25.0, phase: 2.1 },
    { x: 3.0, y: 2.2, z: 3.0, phase: 3.4 },
    { x: 25.0, y: 2.2, z: 0.5, phase: 4.2 },
  ];

  // --- the cloud field (not solid: it never takes part in collision or flips) --
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    const angle = i * 2.399963; // golden angle, deterministic by index
    const radius = 18 + ((i * 37) % 74);
    const cx = Math.cos(angle) * radius;
    const cz = Math.sin(angle) * radius - 8;
    const cy = 12 + ((i * 13) % 9) - 3;
    const puffs = 2 + (i % 3);
    for (let p = 0; p < puffs; p++) {
      clouds.push({
        x: cx + (hash3(i, p, 1) * 4.5),
        y: cy + (hash3(i, p, 2) * 0.9),
        z: cz + (hash3(i, p, 3) * 4.5),
        sx: 5 + noise3(i, p, 4) * 7,
        sy: 1.1 + noise3(i, p, 5) * 1.2,
        sz: 4 + noise3(i, p, 6) * 5,
        tone: 0.72 + noise3(i, p, 7) * 0.2,
      });
    }
  }

  /** The vertical span of solid blocks in one column, or null over the void. */
  function columnSpan(x, z) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    let min = null;
    let max = null;
    for (let y = -20; y <= 20; y++) {
      if (!has(ix, y, iz)) continue;
      if (min === null) min = y;
      max = y;
    }
    return min === null ? null : { min, max };
  }

  /**
   * Voxel DDA ray cast. Returns the hit block and the face normal it was hit from,
   * or null. `maxDist` is in world units.
   */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    let x = Math.floor(ox);
    let y = Math.floor(oy);
    let z = Math.floor(oz);
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const stepZ = Math.sign(dz);
    const invX = dx === 0 ? Infinity : Math.abs(1 / dx);
    const invY = dy === 0 ? Infinity : Math.abs(1 / dy);
    const invZ = dz === 0 ? Infinity : Math.abs(1 / dz);
    let tMaxX = dx === 0 ? Infinity : (stepX > 0 ? x + 1 - ox : ox - x) * invX;
    let tMaxY = dy === 0 ? Infinity : (stepY > 0 ? y + 1 - oy : oy - y) * invY;
    let tMaxZ = dz === 0 ? Infinity : (stepZ > 0 ? z + 1 - oz : oz - z) * invZ;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;
    for (let i = 0; i < 96 && t <= maxDist; i++) {
      if (has(x, y, z)) return { x, y, z, nx, ny, nz, dist: t, type: get(x, y, z) };
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX;
        t = tMaxX;
        tMaxX += invX;
        nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY;
        t = tMaxY;
        tMaxY += invY;
        nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ;
        t = tMaxZ;
        tMaxZ += invZ;
        nx = 0; ny = 0; nz = -stepZ;
      }
    }
    return null;
  }

  /** Replaces a block and returns whether the world changed. */
  function edit(x, y, z, type) {
    const k = key(x, y, z);
    if (type === 0) {
      if (!blocks.has(k)) return false;
      blocks.delete(k);
      return true;
    }
    if (blocks.get(k) === type) return false;
    blocks.set(k, type);
    return true;
  }

  const start = { x: 0.5, y: 1.02, z: 0.5 };
  const checkpoints = [
    { x: 0.5, y: 1.02, z: 0.5, cx: 0, cz: 0, r: 12, label: 'home island' },
    { x: 28.5, y: 1.02, z: 0.5, cx: 30, cz: 0, r: 7, label: 'bridge island' },
    { x: 30.5, y: 4.02, z: -30.5, cx: 30, cz: -30, r: 6, label: 'crystal peak' },
  ];

  return {
    blocks,
    clouds,
    crystals,
    shards,
    spores,
    start,
    checkpoints,
    has,
    get,
    edit,
    columnSpan,
    raycast,
    surfaceAt(x, z) {
      const span = columnSpan(x, z);
      return span === null ? null : span.max + 1;
    },
  };
}

/**
 * Interleaves every exposed face of every block into one vertex array:
 * position(3), normal(3), color(3) per vertex, six vertices per quad.
 * Corners touching other solid blocks are darkened (a cheap ambient occlusion),
 * which is what gives the islands their craggy, readable silhouette.
 */
export function buildTerrainData(world) {
  const data = [];
  const push = (vx, vy, vz, nx, ny, nz, r, g, b) => {
    data.push(vx, vy, vz, nx, ny, nz, r, g, b);
  };
  const solidSide = (x, y, z) => (world.has(x, y, z) ? 1 : 0);

  for (const [k, type] of world.blocks) {
    const [x, y, z] = k.split(',').map(Number);
    const pal = PALETTE[type] || PALETTE[BLOCK.STONE];
    const tint = 0.93 + hash3(x, y, z) * 0.09;
    for (const face of FACES) {
      const [dx, dy, dz] = face.d;
      if (world.has(x + dx, y + dy, z + dz)) continue;
      const base = face.top ? pal.top : pal.side;
      const shade = face.shade * tint;
      const [u, v] = TANGENTS[`${dx},${dy},${dz}`];
      const corners = CORNERS[`${dx},${dy},${dz}`];
      const [a, bb, c, d] = corners;
      for (const idx of [0, 1, 2, 0, 2, 3]) {
        const corner = [a, bb, c, d][idx];
        const su = corner[u] === 1 ? 1 : -1;
        const sv = corner[v] === 1 ? 1 : -1;
        const du = [0, 0, 0];
        const dv = [0, 0, 0];
        du[u] = su;
        dv[v] = sv;
        const ox = x + dx;
        const oy = y + dy;
        const oz = z + dz;
        const s1 = solidSide(ox + du[0], oy + du[1], oz + du[2]);
        const s2 = solidSide(ox + dv[0], oy + dv[1], oz + dv[2]);
        const sc = solidSide(ox + du[0] + dv[0], oy + du[1] + dv[1], oz + du[2] + dv[2]);
        const occlusion = s1 && s2 ? 0.58 : 1 - 0.14 * (s1 + s2 + sc);
        const ao = shade * occlusion;
        const r = Math.min(1, base[0] * ao + (type === BLOCK.CRYSTAL ? 0.12 : 0));
        const g = Math.min(1, base[1] * ao + (type === BLOCK.CRYSTAL ? 0.12 : 0));
        const b = Math.min(1, base[2] * ao + (type === BLOCK.CRYSTAL ? 0.12 : 0));
        push(x + corner[0], y + corner[1], z + corner[2], dx, dy, dz, r, g, b);
      }
    }
  }
  return new Float32Array(data);
}

/** A unit cube centred on the origin, for entities, clouds and particles. */
export function buildCubeData() {
  const data = [];
  const faces = [
    [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [1, 0, 0]],
    [[-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5], [-1, 0, 0]],
    [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [0, 1, 0]],
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5], [0, -1, 0]],
    [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [0, 0, 1]],
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [0, 0, -1]],
  ];
  for (const [a, b, c, d, n] of faces) {
    for (const p of [a, b, c, a, c, d]) {
      data.push(p[0], p[1], p[2], n[0], n[1], n[2], 1, 1, 1);
    }
  }
  return new Float32Array(data);
}

/** An octahedron, for the floating sky-crystals. */
export function buildOctaData() {
  const v = [
    [0, 1, 0], [1, 0, 0], [0, 0, 1],
    [0, 1, 0], [0, 0, 1], [-1, 0, 0],
    [0, 1, 0], [-1, 0, 0], [0, 0, -1],
    [0, 1, 0], [0, 0, -1], [1, 0, 0],
    [0, -1, 0], [0, 0, 1], [1, 0, 0],
    [0, -1, 0], [-1, 0, 0], [0, 0, 1],
    [0, -1, 0], [0, 0, -1], [-1, 0, 0],
    [0, -1, 0], [1, 0, 0], [0, 0, -1],
  ];
  const data = [];
  for (const p of v) {
    const len = Math.hypot(p[0], p[1], p[2]);
    data.push(p[0], p[1], p[2], p[0] / len, p[1] / len, p[2] / len, 1, 1, 1);
  }
  return new Float32Array(data);
}

/** Twelve edges of a unit cube, as GL_LINES pairs, for the hovered-block outline. */
export function buildEdgeData() {
  const e = 1.002;
  const lo = -e / 2;
  const hi = e / 2;
  const corners = [
    [lo, lo, lo], [hi, lo, lo], [hi, lo, hi], [lo, lo, hi],
    [lo, hi, lo], [hi, hi, lo], [hi, hi, hi], [lo, hi, hi],
  ];
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const data = [];
  for (const [a, b] of edges) {
    for (const i of [a, b]) {
      data.push(corners[i][0], corners[i][1], corners[i][2], 0, 1, 0, 1, 1, 1);
    }
  }
  return new Float32Array(data);
}
