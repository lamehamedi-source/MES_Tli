# Building models and textures

The GLB models and textures in this folder come from the
[Open Industry Project](https://github.com/Open-Industry-Project/open-industry-project)
(upstream commit `6b0dbd2`, files under `public/models/building/`), where they are first-party work
by Automation Standard LLC and Contributors, released under the MIT License (see `LICENSE.txt`).

Changes made here:

- Taken from that project's production build (meshes quantized, textures converted to WebP).
- The meshopt mesh compression was decoded, so the models load without a WebAssembly decoder.
- Only the modules used by this scene are included: `Wall_A`, `Wall_B`, `Wall_C`, `Wall_D`, `Roof_A`,
  `Roof_B`, `Dock_Wall_A`, `Personnel_Door`, and their textures.

`src/building.js` lays them out for this scene; its floor shader is adapted from that project's
`src/render/parts/building.ts` (MIT).
