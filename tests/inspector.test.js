import test from 'node:test';
import assert from 'node:assert/strict';
import Geo from '../src/geo.js';
import Data from '../src/data.js';
import Inspector from '../src/inspector.js';

const volcano = { properties: { Volcano_Number: '211060', Volcano_Name: 'Etna' }, geometry: { type: 'Point', coordinates: [15, 37.7] } };
const eruption = { properties: { Volcano_Number: '211060', Volcano_Name: 'Etna', Start_Year: 2024, Eruption_Category: 'Confirmed Eruption' } };

function setup(t, loadEruptions) {
  const saved = ['window', 'document', 'requestAnimationFrame'].map(k => [k, globalThis[k]]);
  t.after(() => saved.forEach(([k, v]) => { globalThis[k] = v; }));
  globalThis.window = { OpenEarth: { geo: Geo }, SOURCES: Data.SOURCES, matchMedia: () => ({ matches: false }) };
  globalThis.document = { querySelector: () => null };
  globalThis.requestAnimationFrame = () => {};

  const retry = {};
  const body = {
    innerHTML: '',
    querySelector: sel => (sel === '#eruptions-retry' && body.innerHTML.includes('eruptions-retry') ? retry : null),
    querySelectorAll: () => []
  };
  const store = new Data.DataStore();
  store.volcanoes = { type: 'FeatureCollection', features: [volcano] };
  let loads = 0;
  store.loadEruptions = async () => {
    // Break a render/load loop here so that it fails the test instead of hanging it.
    if (++loads > 10) return new Promise(() => {});
    return loadEruptions(store, loads);
  };
  const inspector = new Inspector.InspectorController({ hidden: true }, body, {}, store, null);
  return { inspector, body, retry, loads: () => loads };
}

const settle = () => new Promise(resolve => { setTimeout(resolve, 5); });

test('Inspector: an empty eruption snapshot settles as unavailable after one load', async t => {
  const { inspector, body, loads } = setup(t, async () => {});
  inspector.inspect('volcanoes', volcano, 'history');
  assert.match(body.innerHTML, /Loading eruption history/);
  await settle();
  assert.equal(loads(), 1);
  assert.match(body.innerHTML, /currently unavailable/);
});

test('Inspector: retrying eruption history loads again and renders the result', async t => {
  const { inspector, body, retry, loads } = setup(t, async (store, n) => {
    if (n === 1) throw new Error('offline');
    store.eruptions = { type: 'FeatureCollection', features: [eruption] };
  });
  t.mock.method(console, 'warn', () => {});
  inspector.inspect('volcanoes', volcano, 'history');
  await settle();
  assert.match(body.innerHTML, /currently unavailable/);
  retry.onclick();
  await settle();
  assert.equal(loads(), 2);
  assert.match(body.innerHTML, /2024/);
});
