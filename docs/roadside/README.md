# Alder Bend · one 10 × 12 metre roadside patch

Open `docs/roadside/Alder-Bend.glb` in Blender or a glTF 2.0 viewer for the complete static section. It has a wet soil surface, still water, wood, rocks, plants and seed grasses. The file embeds its 21 textures. Turn on world lighting and shadows for the glossy water. The editor view is in `docs/roadside/editor.jpg`.

The game places the centre at **X 5, Z −3**, immediately right of spawn. All transforms use metres and Y up. The root of the export is at the centre of its ground rectangle, with 5 metres on each side in X and 6 metres on each side in Z. The pool is offset by (−1.74, −0.18) in XZ. The bank rises along its positive X shore. Leave the negative X approach open.

## Reusing this look

Use `docs/roadside/tread.jpg` as the visual target for the live material and `stump.jpg` for vegetation scale. These in-engine previews use test foot contacts. Reuse the individual meshes from `assets-source/roadside`. Cluster small, irregular stones near the water. Plant ferns in the lee of the stump and log, mix dry seed heads with green broad leaves and sink rock bases slightly. Change the clump positions and rotate the large forms when building a second section.

The game loads `public/assets/roadside/bank.glb` with 343 placements drawn from 29 meshes. This file omits the static ground and water. Attach it to existing terrain through the two modules in `src/game/world/roadside`. The supplied source snapshot is for one patch. Merge it into the host game while preserving any newer map work.

```ts
const patch = new AlderBend({ x: 5, z: -3, heightAt, tracks: surface.tracks })
scene.add(patch.root)
await patch.ready
// Every frame, with dt in seconds
patch.update(player.position, dt)
// Once per foot contact, in world space
surface.tracks.add(foot)
patch.plant(foot)
```

The optional `tracks` texture uses alpha for plant compression. Keep its centre in sync with `surface.follow(x, z)`. The sample application calls `patch.reset()` on restart and `patch.dispose()` during teardown. Three optional solid obstacles in `bankColliders` specify local X, Z, radius and height. Water uses a planar reflection near the player. Use a fairly level area and share meshes across copies. For distant repetitions, use lower detail and disable the reflection pass.

The included `src/game/world/terrain` files show how the host supplies soil displacement, crushed grass, foot contacts, dust and collision. They reference the game's physics, input types and utilities. This is an asset kit with integration examples. It does not contain a standalone game. See `docs/battleground/ground.md` for surface sources and the difference between visual displacement and collision.

## Rebuild

Use Node.js with Three.js 0.187.0. Run the following commands in the extracted kit directory.

```sh
npm install --no-save three@0.187.0
node assets-source/roadside/build.mjs
```

The placement seed and object layout live in `build.mjs`. The generator in `botany.mjs` shapes the grass and seed heads. The separate editor surface is in `studio.mjs`. Rebuilding writes both GLBs.

## Source models

The [Poly Haven CC0 library](https://polyhaven.com/license) supplied the [stump](https://polyhaven.com/a/tree_stump_01), [dead trunk](https://polyhaven.com/a/dead_tree_trunk), [moss rocks](https://polyhaven.com/a/rock_moss_set_01), [fern](https://polyhaven.com/a/fern_02), [periwinkle](https://polyhaven.com/a/periwinkle_plant) and [broadleaf weeds](https://polyhaven.com/a/weed_plant_02). Each source GLB embeds its own maps.
