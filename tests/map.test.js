import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import MapModule from '../src/map.js';
import Data from '../src/data.js';

test('map module: EMPTY is a valid, frozen GeoJSON FeatureCollection', () => {
  const { EMPTY } = MapModule;
  assert.equal(EMPTY.type, 'FeatureCollection');
  assert.ok(Array.isArray(EMPTY.features));
  assert.equal(EMPTY.features.length, 0);
  assert.ok(Object.isFrozen(EMPTY));
  assert.deepEqual(EMPTY, Data.EMPTY);
});

test('map module: DataStore has no EMPTY, so map.js must not read it from the store', () => {
  assert.equal(new Data.DataStore().EMPTY, undefined);
  const src = readFileSync(new URL('../src/map.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(?:ds|dataStore)\.EMPTY\b/);
});

test('map module: every text layer names a font that is shipped in vendor/fonts', () => {
  // MapLibre's default font stack is not shipped.
  const src = readFileSync(new URL('../src/map.js', import.meta.url), 'utf8');
  const textLayers = src.match(/'text-field':/g) || [];
  const fonts = [...src.matchAll(/'text-font': \['([^']+)'\]/g)].map(m => m[1]);
  assert.ok(textLayers.length > 0);
  assert.equal(fonts.length, textLayers.length);
  for (const font of fonts) {
    assert.ok(existsSync(new URL(`../vendor/fonts/${font}/0-255.pbf`, import.meta.url)), font);
  }
});

test('map module: glyph requests always go to vendor/fonts on the own origin', () => {
  const { localGlyphRequest } = MapModule;
  const base = 'https://open-earth.info/app/?v=volcano:211060';
  const local = 'https://open-earth.info/app/vendor/fonts/Noto%20Sans%20Regular/0-255.pbf';
  for (const url of [
    'https://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf',
    'https://demotiles.maplibre.org/font/Noto%20Sans%20Regular/0-255.pbf',
    'https://glyphs.example/any/path/Noto Sans Regular/0-255.pbf?key=1'
  ]) {
    assert.deepEqual(localGlyphRequest(url, 'Glyphs', base), { url: local });
  }
  assert.equal(localGlyphRequest('https://tiles.openfreemap.org/planet/1/2/3.pbf', 'Tile', base), undefined);
});

test('map module: MapLibre is loaded from one pinned version in vendor/maplibre', () => {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url));
  const html = read('index.html').toString();
  const loader = read('src/maplibre.js').toString();
  const readme = read('vendor/maplibre/README.md').toString();
  const refs = [...(html + loader).matchAll(/vendor\/maplibre\/(\d+\.\d+\.\d+)\/([\w.-]+)/g)];
  assert.deepEqual(refs.map(m => m[2]).sort(), ['maplibre-gl.css', 'maplibre-gl.mjs', 'maplibre-gl.mjs']);
  assert.equal(new Set(refs.map(m => m[1])).size, 1);
  for (const name of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) {
    const hash = createHash('sha256').update(read(`vendor/maplibre/${refs[0][1]}/${name}`)).digest('hex');
    assert.ok(readme.includes(hash), `${name} does not match the hash in vendor/maplibre/README.md`);
  }
});

test('page: scripts and styles only come from the own origin', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const urls = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"|<link[^>]*rel="(?:stylesheet|modulepreload|preconnect)"[^>]*href="([^"]+)"/g)].map(m => m[1] || m[2]);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.match(url, /^\.\//);
});
