# Vesper Crossing ground

Select **Enter sandbox** and walk forward from spawn for the muddy stretch. Strafe to the shoulder to see grass bend, or follow the winding lane past the railway to compare the remaining pavement. Use **C** to orbit after stopping.

Each player footfall samples the terrain beneath the solved shoe. Soft ground gets a displaced imprint with a raised lip, and road surfaces keep a shallower dirt stain. The game keeps the last 512 contacts in memory until the sandbox resets. Surface detail follows the player. A 32 m texture window stores nearby contacts at 48 pixels per metre. The central 18 m terrain patch subdivides the original ground triangles to about 4.2 cm spacing. Displacement is visual, with movement and collision queries continuing to use the original ground.

## Valley layout

The 1,152 m square map keeps the rail district at the centre. Both through roads connect to winding loops roughly 234 m and 465 m from spawn. The terrain rises toward the boundary beyond 522 m on each axis.

Ground tiles measure 96 m across. Each tile shares its edge heights and normals with its neighbours. Nine 384 m Rapier heightfields use the same 1.5 m samples and triangle diagonals as the visible ground. The 18 m detail patch replaces the cells under the player, including when it spans multiple tiles.

## Material sources

These [CC0 materials from Poly Haven](https://polyhaven.com/license) are stored in `public/assets/textures/valley`. Runtime loading is local. Diffuse files are sRGB. Normals use the OpenGL convention. ARM maps pack ambient occlusion, roughness and metalness.

| Material                                                           | Maps                                           |
| ------------------------------------------------------------------ | ---------------------------------------------- |
| [Brown Mud 02](https://polyhaven.com/a/brown_mud_02)               | 2K diffuse and normal, 1K ARM and displacement |
| [Brown Mud Leaves 01](https://polyhaven.com/a/brown_mud_leaves_01) | 2K diffuse, 1K normal                          |
| [Leafy Grass](https://polyhaven.com/a/leafy_grass)                 | 2K diffuse, 1K normal and ARM                  |
| [Worn Asphalt](https://polyhaven.com/a/worn_asphalt)               | 2K diffuse, 1K normal and ARM                  |

The individual grass blades, bent vegetation, tread masks, stones, leaves and thrown clods are generated in the game.
