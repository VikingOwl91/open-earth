# Vendored map fonts

Glyph files (signed distance fields, `.pbf`) for the text on the map. `src/map.js` (`localGlyphRequest`) sends every glyph request of every basemap here, so visitors load no fonts from the basemap providers.

| Font | Used by | License |
| --- | --- | --- |
| Noto Sans Regular, Bold, Italic (patched by Klokan Technologies) | Dark, Positron, Liberty and Fiord basemaps, trench labels | SIL OFL 1.1, `LICENSE-NotoSans.txt` |
| Open Sans Semibold | Classic basemap | Apache 2.0, `LICENSE-OpenSans.txt` |

- Source: `v2.0.zip` of [openmaptiles/fonts v2.0](https://github.com/openmaptiles/fonts/releases/tag/v2.0), sha256 `3a7a6c2dcd940a840aa6ffac8f39758252a667a0b329945b071fb44bf00e7f47`. The files are unmodified.
- On 2026-12-26 they were byte-identical to the files on `tiles.openfreemap.org` (Noto Sans) and `demotiles.maplibre.org` (Open Sans Semibold).
- Left out: ranges in which every glyph is one that MapLibre 6 draws from a system font anyway, and ranges without glyphs. These are Chinese, Japanese and Korean (`codePointUsesLocalIdeographFontFamily` in MapLibre) and scripts with complex shaping such as Devanagari, Thai and Khmer (`codePointIsInComplexShapingScript`). This reduces about 105 MB to 10 MB.

If a basemap starts to use another font, MapLibre logs "Unable to load glyph range" and draws the text with a system font. Add the font here in that case.
