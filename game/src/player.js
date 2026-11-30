// Skyfall Archipelago — player physics: AABB voxel collision, gravity flip and void falls.
// The player's position is the bottom of a 0.6 x 1.7 x 0.6 box (feet, world Y).
//
// The controller is deliberately small but forgiving: a short coyote window after
// walking off an edge, a jump buffer so an early Space press still fires on landing,
// and a sprint (Shift) with its own acceleration. Everything is frame-rate
// independent because every velocity change is scaled by dt.

const HALF = 0.3;
const HEIGHT = 1.7;
const EYE = 1.5;
const GRAVITY = 26;
const JUMP = 10.5;
const WALK = 5.6;
const SPRINT = 8.1;
const TERMINAL = 34;
const COYOTE = 0.11;
const BUFFER = 0.13;
const STEP = 0.2;
const VOID_LOW = -26;
const VOID_HIGH = 30;

export const PLAYER_BOX = { half: HALF, height: HEIGHT, eye: EYE };
export const MOVE = { walk: WALK, sprint: SPRINT, jump: JUMP, gravity: GRAVITY };

export function createPlayer(world, spawn) {
  const player = {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    flipped: false,
    onGround: false,
    coyote: 0,
    buffer: 0,
    invuln: 0,
    flipCooldown: 0,
    stride: 0,
    sprinting: false,
    jumps: 0,
    falls: 0,
  };

  let lastJumpHeld = false;

  /** Whether the player's box at a candidate position overlaps a solid block. */
  function intersects(x, y, z) {
    const x0 = Math.floor(x - HALF);
    const x1 = Math.floor(x + HALF);
    const y0 = Math.floor(y);
    const y1 = Math.floor(y + HEIGHT);
    const z0 = Math.floor(z - HALF);
    const z1 = Math.floor(z + HALF);
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        for (let bz = z0; bz <= z1; bz++) {
          if (world.has(bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Advances the simulation. `intent` is { forward, back, left, right, jump, sprint }
   * with booleans. Returns events: 'void' when the player left the world, plus
   * 'jump', 'land' and 'step' (every ~0.45 blocks walked on the ground).
   */
  function update(dt, intent) {
    if (dt <= 0) return [];
    const events = [];
    const groundedBefore = player.onGround;

    // Jump buffering: remember a fresh press for a few frames.
    const jumpHeld = Boolean(intent.jump);
    if (jumpHeld && !lastJumpHeld) player.buffer = BUFFER;
    lastJumpHeld = jumpHeld;
    player.buffer = Math.max(0, player.buffer - dt);

    // Horizontal movement, relative to where the camera looks.
    const sinY = Math.sin(player.yaw);
    const cosY = Math.cos(player.yaw);
    const fwd = (intent.forward ? 1 : 0) - (intent.back ? 1 : 0);
    const strafe = (intent.right ? 1 : 0) - (intent.left ? 1 : 0);
    // The camera's forward projects to (sin yaw, -cos yaw) on the ground plane.
    let wx = sinY * fwd + cosY * strafe;
    let wz = -cosY * fwd + sinY * strafe;
    const wlen = Math.hypot(wx, wz);
    if (wlen > 0) {
      wx /= wlen;
      wz /= wlen;
    }
    player.sprinting = Boolean(intent.sprint) && wlen > 0;
    const speed = player.sprinting ? SPRINT : WALK;
    const control = player.onGround ? 1 : 0.58;
    const response = Math.min(1, control * 17 * dt);
    player.vx += (wx * speed - player.vx) * response;
    player.vz += (wz * speed - player.vz) * response;

    // Gravity along the current gravity direction, applied every frame.
    player.vy += (player.flipped ? 1 : -1) * GRAVITY * dt;
    if (player.vy > TERMINAL) player.vy = TERMINAL;
    if (player.vy < -TERMINAL) player.vy = -TERMINAL;

    // Coyote window: a frame of grace after leaving solid ground.
    player.coyote = player.onGround ? COYOTE : Math.max(0, player.coyote - dt);
    if (player.buffer > 0 && (player.onGround || player.coyote > 0)) {
      player.vy = player.flipped ? -JUMP : JUMP;
      player.onGround = false;
      player.coyote = 0;
      player.buffer = 0;
      player.jumps += 1;
      events.push('jump');
    }

    player.onGround = false;
    const dx = player.vx * dt;
    const dy = player.vy * dt;
    const dz = player.vz * dt;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / STEP));
    const sx = dx / steps;
    const sy = dy / steps;
    const sz = dz / steps;

    for (let i = 0; i < steps; i++) {
      if (sx !== 0) {
        player.x += sx;
        if (intersects(player.x, player.y, player.z)) {
          player.x -= sx;
          player.vx = 0;
        }
      }
      if (sz !== 0) {
        player.z += sz;
        if (intersects(player.x, player.y, player.z)) {
          player.z -= sz;
          player.vz = 0;
        }
      }
      if (sy !== 0) {
        const wasFalling = player.flipped ? sy > 0 : sy < 0;
        player.y += sy;
        if (intersects(player.x, player.y, player.z)) {
          player.y -= sy;
          player.vy = 0;
          // Moving against gravity means we're on a surface.
          if (wasFalling) {
            player.onGround = true;
            if (!groundedBefore && player.falls > 0) events.push('land');
          }
        }
      }
    }

    if (player.onGround) {
      const travelled = Math.hypot(player.vx, player.vz) * dt;
      player.stride += travelled;
      if (player.stride >= 0.55) {
        player.stride = 0;
        events.push('step');
      }
    } else {
      player.falls += dt;
    }

    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);
    if (player.flipCooldown > 0) player.flipCooldown = Math.max(0, player.flipCooldown - dt);

    if (player.y < VOID_LOW || player.y > VOID_HIGH) events.push('void');
    return events;
  }

  /**
   * Flips gravity and teleports the player to the opposite face of the column of
   * blocks they are standing over. Returns false over the void.
   */
  function flip() {
    if (player.flipCooldown > 0) return false;
    const span = world.columnSpan(player.x, player.z);
    if (span === null) return false;
    if (player.flipped) {
      player.flipped = false;
      player.y = span.max + 1 + 0.02;
    } else {
      player.flipped = true;
      player.y = span.min - HEIGHT - 0.02;
    }
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.onGround = false;
    player.coyote = 0;
    player.buffer = 0;
    player.invuln = Math.max(player.invuln, 0.25);
    player.flipCooldown = 0.2;
    // If the far face is somehow inside a block, push out to the nearest air.
    for (let i = 0; i < 6 && intersects(player.x, player.y, player.z); i++) {
      player.y += player.flipped ? 1 : -1;
    }
    return true;
  }

  function teleport(x, y, z, flipped = player.flipped) {
    player.x = x;
    player.y = y;
    player.z = z;
    player.flipped = flipped;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.onGround = false;
    player.coyote = 0;
    player.buffer = 0;
    player.flipCooldown = 0;
  }

  function eye() {
    // A tiny walk bob, disabled while flipped so the camera stays legible.
    const bob = player.onGround && !player.flipped ? Math.sin(player.stride * 9.2) * 0.035 : 0;
    return { x: player.x, y: player.y + EYE + bob, z: player.z };
  }

  function center() {
    return { x: player.x, y: player.y + HEIGHT / 2, z: player.z };
  }

  /** The unit vector the camera is looking along. */
  function forward() {
    const cp = Math.cos(player.pitch);
    return {
      x: Math.sin(player.yaw) * cp,
      y: Math.sin(player.pitch),
      z: -Math.cos(player.yaw) * cp,
    };
  }

  /** Whether a block would overlap the player box if placed at x,y,z. */
  function overlapsBlock(bx, by, bz) {
    return (
      bx + 1 > player.x - HALF &&
      bx < player.x + HALF &&
      bz + 1 > player.z - HALF &&
      bz < player.z + HALF &&
      by + 1 > player.y &&
      by < player.y + HEIGHT
    );
  }

  return { player, update, flip, teleport, eye, center, forward, overlapsBlock, intersects: () => intersects(player.x, player.y, player.z) };
}
