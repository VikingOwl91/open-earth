# Vendored MapLibre GL JS

Unmodified files from `dist/` of the npm package `maplibre-gl@6.23.0` (BSD-3-Clause, see `LICENSE.txt`). `src/maplibre.js` and `index.html` load them, so visitors do not contact a CDN.

| File | sha256 |
| --- | --- |
| `maplibre-gl.mjs` | `1ce86186e195e19e7c85ca7245183b3d939bd41d393b2345ba77361ddee72361` |
| `maplibre-gl-worker.mjs` (loaded by `maplibre-gl.mjs`) | `a91089b307ec3905be56540fae3468c0ac9e75e603c117d87219424a829922c9` |
| `maplibre-gl.css` | `667ab640451f2e187511a5ae67485c15f7c62dce7b47a0fa28447d67b4859799` |

The server must send `.mjs` files with a JavaScript content type (`text/javascript`), otherwise browsers refuse to run them.

To update: `npm pack maplibre-gl@<version> --ignore-scripts`, copy the three files to a new `vendor/maplibre/<version>/` directory, delete the old one, and change the version in `src/maplibre.js`, `index.html` and the hashes above. The version in the path prevents browsers from mixing cached files of two versions.
