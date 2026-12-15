# Project 86 — 3D Quadrupedal Mech Combat Game (Phase 01: Project Foundation)

A browser-based 3D third-person mech combat game foundation built with native **Three.js**, **Rapier3D**, **React**, **TypeScript (strict mode)**, **Zustand**, **GSAP**, **Howler.js**, and **Tailwind CSS**, inspired by the mechanical warfare and quadrupedal combat machines of _86: Eighty-Six_.

> Press **Defend the fortress** to hold Strongpoint Vesper against six waves of the Legion, or **Free roam** to explore the valley and hunt its garrison. Both work alone or with 2–4 players over WebRTC: open **Squad Co-op** to host or join a room.

## Co-op Multiplayer & Vercel Deployment

Players connect directly browser-to-browser using **WebRTC** data channels (`src/game/net/`) while a lightweight serverless endpoint ([api/rooms.ts](api/rooms.ts)) matches 5-character room codes (`?room=CODE` invite links supported) and exchanges WebRTC offers/answers.

- **Local Development (`npm run dev` / `npm run preview`):** [scripts/roomsDevServer.ts](scripts/roomsDevServer.ts) mounts `/api/rooms` automatically with an in-memory store, so you can test across multiple tabs/windows on `localhost` with zero setup.
- **Deploying to Vercel:**
  1. Deploy the repository to Vercel (Vite preset; `api/rooms.ts` is automatically deployed as `/api/rooms`, and `postinstall` copies decoders into `public/assets/decoders/`).
  2. Connect an **Upstash Redis** database from the Vercel **Storage / Marketplace** tab to your project so serverless instances share room codes. Either `KV_REST_API_URL` + `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` are picked up automatically by `api/rooms.ts`.
  3. _(Optional)_ If players are behind strict symmetric NATs/firewalls that block direct peer-to-peer connections, set `TURN_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in Vercel project environment variables.

## Technology Stack

- **Build & Tooling:** Vite 8, TypeScript 5.9 (strict mode), ESLint, Prettier, Vitest + jsdom
- **3D Graphics:** Native Three.js (`WebGLRenderer`, ACES Filmic tone mapping, dynamic shadows, a multisampled HDR post-processing chain, custom GLSL shader registry)
- **Physics:** Rapier3D (`@dimforge/rapier3d-compat`, deterministic 60 Hz fixed timestep, static/dynamic rigid bodies, collision groups, raycasting, debug wireframe renderer)
- **UI & State:** React 19, Tailwind CSS v4, Zustand (high-level state decoupled from frame simulation)
- **Animation & Audio:** GSAP (managed timeline registry), Howler.js (category volume & lifecycle wrapper)

## Installation

```bash
npm install
```

> `postinstall` automatically runs `node scripts/sync-decoders.mjs` to copy Three.js local Draco and Basis/KTX2 WASM decoders into `public/assets/decoders/` so compressed GLTF/GLB and KTX2 assets load without external CDNs.

## Development & Build Commands

| Command                | Purpose                                                            |
| ---------------------- | ------------------------------------------------------------------ |
| `npm run dev`          | Start Vite development server with HMR                             |
| `npm run build`        | Run TypeScript project build (`tsc -b`) and Vite production bundle |
| `npm run preview`      | Preview the production bundle locally                              |
| `npm run typecheck`    | Run strict TypeScript check (`tsc -b --noEmit`)                    |
| `npm run lint`         | Run ESLint across all TypeScript/TSX files                         |
| `npm run format:check` | Check Prettier formatting                                          |
| `npm run test`         | Run Vitest unit test suite                                         |

## Check the active GPU

The game requests high-performance WebGL 2 when it starts. The browser and operating system choose the adapter. Check its reported name in the hangar, under **System settings → Graphics pipeline**, or with **F3** during play. Some browsers hide the model name.

If the browser rejects the first request, the game retries with the same power preference and allows a slower context. Settings flags this fallback and warns separately about known software renderers. If software rendering appears, check browser graphics acceleration and restart the browser. On multi-GPU Windows laptops, select the browser under **Settings → System → Display → Graphics** and set its GPU preference to **High performance**.

## Explore Vesper Crossing

Free roam begins inside **Godown 07**, a large freight hall beside the south road. Its doors roll open by themselves after a moment. Walk out, turn right onto the road and head north past the fortress into the town. You return here when your mech is destroyed. The hall is built in `src/game/world/environments/Godown.ts`.

The valley spans **2,304 m on each side** (5.31 km²). Press **M** in free roam to see your heading, squadmates and all four road loops. The simulation keeps running while the map is open. The inner roads pass the rail district and the four upland mills. Follow a main road toward the third loop to find a **green cross**. Stand on the pad to repair your hull.

For the ruins of **Eastgate City**, take the east road from the rail district. The city covers 384 × 384 m with 48 ruined buildings, including a 26-storey tower over 100 m tall. Look for a low skywalk spanning the avenue and a second one split in two farther east. Grapple onto the exposed slabs or take the side streets through the collapsed blocks.

The perimeter road connects eight outlying districts. Each has a pair of guards. Clear them to turn the orange diamond on your map into a check mark. Districts stay clear until the sandbox resets.

| Direction from town | District          | Landmark                                     |
| ------------------- | ----------------- | -------------------------------------------- |
| North               | Frostline Array   | Three hillside dishes                        |
| Northeast           | Crown Quarry      | Stone terraces and a yellow crane            |
| East                | Meridian Terminal | Twin freight gantries and sidings            |
| Southeast           | Cinder Works      | Cooling towers and an overhead pipe crossing |
| South               | Southwind Farm    | Wind turbines and silos                      |
| Southwest           | Ashfall Estate    | A courtyard surrounded by ruined apartments  |
| West                | Amber Exchange    | Power lines and transformers                 |
| Northwest           | Cloudwatch        | Observatory domes and a tracking dish        |

## Defend the fortress

The Legion attacks Strongpoint Vesper in six waves: Reconnaissance, Vanguard, Armour and guns, Hunters, Bombardment and Spearhead. You lose when the **command bunker** falls, and win when the last wave is destroyed. More pilots bring more enemies.

- **The fortress:** walls, gate pylons and towers take damage and collapse. The Legion walks through any gap. Guns on the two northern towers help you until their tower falls. Between waves, engineers give every part back 30% of its strength.
- **Repairs:** stand on the round pad beside the bunker to mend your hull.
- **Artillery:** Skorpions shell you and the walls from far behind the front. A red ring marks where a shell will land and closes as it falls. Walk out of it. After a few salvos the guns move, so hunt them down or kill the scouts that spot for them.
- **Tactics:** scouts share what they see, some squads circle to the side walls, damaged machines look for cover, and machines under your gun step aside. Only a few duel you at once; the rest go for the bunker. Later waves react faster and aim better.
- **Map:** the panel at the top left shows the fortress, its damage, enemies (triangles are artillery) and shells in the air.

In free roam, a patrol that keeps you in sight for a few seconds calls in the same artillery.

The mode lives in `src/game/siege/`. Waves are in `SiegePlan.ts`, the layout and strength of the fortress in `FortressPlan.ts`, and the tactics in `LegionCommand.ts`.

## Enemy awareness

Enemies notice the mech within 15 m in any direction. Beyond that, they scan a 120° forward arc, with sight ranges from 38 to 115 m depending on the unit. Cover blocks their attacks. Once you leave close range and break sight, they watch your last known position for three seconds before resuming patrol.

Watch the hull display for **Alert**, **Locked on** and **Incoming**. The enemy core stays red through a burst. Grauwolf fires three pulses and Phönix fires four. Ameise scouts open with a single shot and switch to pairs if they keep you in sight. Hard variants add one pulse per burst. Getting behind cover interrupts the burst.

These three agile machines can also sidestep incoming fire if they have room. They need a few seconds to recover and can still take damage while moving. At zero hull you return to your starting place after three seconds, with a five-second shield. In free roam, destroyed enemies stay down until you reset the sandbox.

## Sandbox Controls

| Input                                          | Action                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| `W / A / S / D` or Arrow Keys                  | Move mech proxy relative to camera heading                                           |
| `Shift`                                        | Boost / sprint maneuver                                                              |
| `M`                                            | Open or close the free roam map                                                      |
| `Q` / `E`                                      | Fire or release the left / right grapple at the crosshair. Press both for two wires. |
| `Space`                                        | Jump and pull toward a latched grapple or the midpoint of two anchors.               |
| `Mouse` (Click canvas to lock cursor, or drag) | Orbit third-person camera & aim independent turret                                   |
| `Left mouse button`                            | Fire the selected weapon. Hold it for the minigun.                                   |
| `F`, or `1` / `2`                              | Swap weapons, or pick the 57 mm cannon / the minigun under the nose                  |
| `Mouse Wheel`                                  | Adjust camera follow distance                                                        |
| `V`                                            | Climb into the cockpit (first person) or back outside                                |
| `C`                                            | Toggle Third-Person Follow Camera / Debug Orbit Camera                               |
| `F3`                                           | Toggle System Telemetry Overlay                                                      |
| `N`                                            | Switch between day and night                                                         |
| `P`                                            | Switch between clear skies and rain                                                  |
| `F4`                                           | Toggle Rapier3D Physics Collider Wireframe                                           |
| `Escape`                                       | Pause / Resume simulation                                                            |

Choose **Time of day** and **Weather** independently in **System Settings** before deployment or from the pause menu. **Cycle** runs a six-minute day and night. **Dynamic** brings a shower every two and a half minutes. Pressing `N` or `P` switches that setting back to manual control. Preferences are saved locally and apply to your battlefield view, including in co-op. The inspection bay keeps its own lighting.

## Engine Architecture

Three.js and Rapier3D run completely outside React's render lifecycle inside `GameEngine` (`src/game/core/GameEngine.ts`). React only mounts the viewport container via `EngineHost` (`src/app/EngineHost.tsx`) and subscribes to low-frequency state transitions and 10 Hz telemetry snapshots via Zustand.

- **Core (`src/game/core/`):** `GameEngine`, `GameLoop` (60 Hz fixed physics accumulator + interpolation alpha + duplicate-loop protection), `Time`, `EventBus`, and `AssetManager`.
- **Rendering (`src/game/rendering/` & `src/game/shaders/`):** `Renderer` (ACES Filmic, sRGB, DPR scaling), `Lighting` (sun shadows + hemisphere fill + GLSL atmospheric sky dome + exponential fog), `PostProcessing` (multisampled HDR target with ambient occlusion, glow, sun shafts, and grading), `atmosphereChunks` (height fog and shadow fade), `detailLevels` (simplified models for distant props), `QualityManager` (`Low`, `Medium`, `High`, `Ultra` presets), and `ShaderRegistry`.
- **Physics (`src/game/physics/`):** `PhysicsWorld`, `CollisionGroups`, and `PhysicsDebugRenderer`.
- **Camera & Input (`src/game/camera/` & `src/game/input/`):** `CameraController` (Third-Person Follow with physics raycast collision avoidance, first-person Cockpit with a modelled cabin and live displays, Debug Orbit), `InputManager` (pointer lock, drag fallback, blur/focus reset, gamepad slot).
- **Entities & World (`src/game/entities/`, `src/game/systems/`, `src/game/world/`):** `KestrelRig`, `LegionRig`, `LegionCatalog`, `EnemyUnit`, `PlayerMechProxy`, `ProxyMovementSystem`, `QuadrupedLocomotionSystem`, `LegionLocomotionSystem`, `SandboxTerrain` (`Valley`, `Footprints`, `Grass`), and `SandboxEnvironment`.
- **Siege (`src/game/siege/`):** `SiegeBattle` (facade), `SiegeDirector` (waves), `LegionCommand` (tactics), `NavGrid` (paths), `LegionBarrage` (artillery), `TowerGuns` and `Fortress` (destructible parts).
- **Audio (`src/game/audio/`):** `AudioManager` (Howler wrapper), `SoundBank` (clips and distances), `BattleAudio` (guns, blasts with the delay of sound) and `MechMovementAudio` (feet, servos, skids).
- **UI & Stores (`src/ui/`, `src/stores/`):** Military-industrial HUD, Inspection Bay (`KestrelBay` with Player & Legion unit switcher), loading screen, main menu, pause menu, settings panel, and F3 telemetry overlay.

## Asset Pipeline

- **Blender Sources:** `assets-source/mech/` (Player mechs) and `assets-source/enemies/` (earlier Legion models).
- **Legion Units:** `node assets-source/enemies/forge/build.mjs [unit…]` generates all 7 enemy models into `public/assets/models/enemies/*.glb`. Do not run `build_legion.py` unless you want the earlier designs back.
- **Sound Effects:** `node assets-source/audio/build.mjs` renders every clip into `public/assets/audio/*.wav`. They are original and synthesized; nothing is taken from the anime.
- See [docs/ASSET_PIPELINE.md](docs/ASSET_PIPELINE.md) for the complete Blender-to-Three.js mechanical rigging, scale (`1 unit = 1 meter`), pivot hierarchy, material naming, KTX2/Draco/Meshopt compression, and LOD specifications.

## Performance Strategy

- **Target:** Stable 60 FPS at 1080p on an NVIDIA RTX 3050 6 GB laptop-class GPU on `High` preset, with `Low`/`Medium` presets scaling pixel ratio, shadow map resolution, and post-processing.
- **Built-in Safeguards:**
  - Fixed-timestep simulation capped at `maxFixedSubSteps = 5` to prevent spiral-of-death stalls.
  - Zero per-frame React state updates (telemetry throttled to 10 Hz).
  - Post-processing bypassed completely (`renderer.render`) on `Low` and `Medium` presets.
  - Texel-snapped directional shadow frustum ahead of the camera (`52m` half-extent).
  - Roadside props and firs switch to simpler models with distance.
  - Adaptive resolution in `QualityManager` lowers the render scale (to 70% at most) while frames stay slow.
  - Scaffolding in `src/game/debug/PerformanceTools.ts` for object pooling (`ObjectPool<T>`).

## Development Roadmap

1. **Phase 01 (Current):** Project foundation, engine lifecycle, physics, camera, input, asset pipeline, sandbox, military UI, and telemetry.
2. **Phase 02:** Procedural quadrupedal IK locomotion, suspension physics, terrain normal alignment, and dust/footstep feedback.
3. **Phase 03:** Final Blender mech asset integration, ballistic/cannon weapon systems, turret recoil, targeting HUD, and autonomous enemy prototypes.
4. **Phase 04:** Large battlefield terrain, destructible cover/props, volumetric/particle effects, spatial combat audio, and mission loop.
