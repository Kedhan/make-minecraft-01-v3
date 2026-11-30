# Skyfall Archipelago

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/Kedhan/make-minecraft-01-v3/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/Kedhan/make-minecraft-01-v3/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

A gravity-flip voxel sandbox across three floating islands: walk their crowns, flip gravity to walk their bellies, mine and build, and pry five sky-crystals loose before the void takes your last life.

Built for the [make.fun `make-minecraft-01` bounty](https://make.fun/bounty/make-minecraft-01?ref=b7ptf3wv) — referral code **`b7ptf3wv`**.

![Skyfall Archipelago title screen](screenshots/01-title.png)

## The run

| | |
| --- | --- |
| **Goal** | Collect all **5 sky-crystals** and the archipelago holds its altitude. |
| **Lives** | **3**. Falling into the void costs one and returns you to the last checkpoint. |
| **Islands** | A home island, a bridge island across a 2-block sky bridge, and a crystal-peak island above a jumping course. |
| **Gravity** | `F` flips it. The underside of every island is a walkable, minable surface — the crystals are hidden up there. |
| **Extras** | 8 star shards to collect, drifting spore hazards that shove you around, a day/night cycle and a cloud deck. |

## Controls

| Key | Action |
| --- | --- |
| `WASD` / arrows | Walk |
| `Shift` | Dash |
| `Space` | Jump |
| Mouse | Look (click the canvas to capture the pointer) |
| `F` | Flip gravity |
| Left mouse | Mine the highlighted block |
| Right mouse | Place the selected block |
| `1` `2` `3` | Select stone / plank / crystal |
| `Esc` | Pause |

## Run it

The game is plain static files — no build step, no libraries, no network calls.

```bash
node tools/serve.mjs 4173
# open http://127.0.0.1:4173/game/
```

You can also open `game/index.html` directly; the modules only use relative paths.

## Development

```bash
npm install          # playwright-core, for the headless tests (the game itself needs nothing)
npm run check        # node --check every JS entry point
npm run playtest     # 42 headless Chromium checks: walk, dash, jump, mine, place, flip, collect, void, win, lose, pause
npm run capture      # rewrite the four dossier screenshots in screenshots/
npm run dossier      # write out/dossier.json with vendor/makefun-game.ts
```

`tools/playtest.mjs` drives the real page. Because headless Chromium throttles `requestAnimationFrame` and background timers, movement is stepped through `window.__skyfall.advance(seconds)`: key events are still dispatched by the browser, the fixed-step hook just makes the result deterministic.

## Layout

```
game/
  index.html        HUD, overlays, block palette
  style.css         all UI chrome
  src/world.js      seeded archipelago, voxel queries, DDA raycast, AO-meshed terrain, clouds
  src/player.js     AABB collision, coyote time, jump buffer, sprint, gravity flip
  src/main.js       WebGL renderer, input, game states, audio, headless test API
tools/
  serve.mjs         zero-dependency static server (GET/HEAD, no traversal)
  playtest.mjs      end-to-end playtest, exit code 1 on any failed check
  capture.mjs       deterministic screenshots, enforces the 262144-byte image cap
main.ts             dossier entry point (Node 22+, erasable TypeScript)
vendor/makefun-game.ts   make.fun's dossier builder, unmodified
screenshots/        cover and three supporting renders
out/dossier.json    generated entry dossier
```

The world is deterministic: a seeded integer hash drives the island coastlines, roots, cloud field and colour variation, so every playtest and every screenshot sees the same archipelago.

## License

MIT — see [LICENSE](LICENSE).
