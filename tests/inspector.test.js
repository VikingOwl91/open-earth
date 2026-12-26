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
  const status = { textContent: '' };
  globalThis.document = { activeElement: null, querySelector: sel => (sel === '#details-status' ? status : null) };
  globalThis.requestAnimationFrame = () => {};

  // Like the browser, replacing the markup drops the focus of the removed elements.
  const focusable = () => ({ focus() { globalThis.document.activeElement = this; } });
  let html = '';
  let retry = null;
  let content = null;
  const body = {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      globalThis.document.activeElement = null;
      retry = html.includes('eruptions-retry') ? focusable() : null;
      content = { ...focusable(), contains: el => el !== null && (el === content || el === retry) };
    },
    querySelector: sel => ({ '#eruptions-retry': retry, '.drawer-content': content })[sel] ?? null,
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
  return { inspector, body, status, retry: () => retry, content: () => content, loads: () => loads };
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
  retry().onclick();
  await settle();
  assert.equal(loads(), 2);
  assert.match(body.innerHTML, /2024/);
});

test('Inspector: retrying keeps the focus in the tab panel and announces each state', async t => {
  const { inspector, status, retry, content } = setup(t, async (store, n) => {
    if (n < 3) return;
    store.eruptions = { type: 'FeatureCollection', features: [eruption] };
  });
  inspector.inspect('volcanoes', volcano, 'history');
  assert.match(status.textContent, /Loading/);
  await settle();
  assert.match(status.textContent, /currently unavailable/);
  assert.equal(document.activeElement, null, 'a load the user did not retry must not move the focus');

  retry().focus();
  retry().onclick();
  assert.equal(document.activeElement, content());
  assert.match(status.textContent, /Loading/);
  await settle();
  assert.equal(document.activeElement, retry(), 'after another failure the button is focused again');
  assert.match(status.textContent, /currently unavailable/);

  retry().onclick();
  await settle();
  assert.equal(document.activeElement, content());
  assert.match(status.textContent, /loaded/);
});

test('Inspector: a finished load is not announced after the user left the History tab', async t => {
  const { inspector, status } = setup(t, async () => {});
  inspector.inspect('volcanoes', volcano, 'history');
  inspector.inspect('volcanoes', volcano, 'overview');
  await settle();
  assert.equal(status.textContent, '');
});
