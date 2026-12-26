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
  const focusable = (attrs = {}) => ({
    dataset: { tab: attrs['data-tab'] },
    hasAttribute: name => name in attrs,
    getAttribute: name => attrs[name] ?? null,
    focus() { globalThis.document.activeElement = this; }
  });
  let html = '';
  let retry = null;
  let content = null;
  let tabs = [];
  const body = {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      globalThis.document.activeElement = null;
      retry = html.includes('eruptions-retry') ? focusable({ id: 'eruptions-retry' }) : null;
      tabs = [...html.matchAll(/data-tab="(\w+)"/g)].map(m => focusable({ 'data-tab': m[1] }));
      content = { ...focusable(), contains: el => el !== null && (el === content || el === retry) };
    },
    contains: el => el !== null && (tabs.includes(el) || content.contains(el)),
    querySelector: sel => ({ '#eruptions-retry': retry, '[id="eruptions-retry"]': retry, '.drawer-content': content })[sel]
      ?? tabs.find(tab => sel === `[data-tab="${tab.dataset.tab}"]`) ?? null,
    querySelectorAll: sel => (sel === '[data-tab]' ? tabs : [])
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
  return { inspector, body, status, retry: () => retry, content: () => content, tab: name => tabs.find(el => el.dataset.tab === name), loads: () => loads };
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

test('Inspector: switching tabs keeps the focus on the selected tab, also when its data arrives later', async t => {
  const { inspector, tab } = setup(t, async store => {
    store.eruptions = { type: 'FeatureCollection', features: [eruption] };
  });
  inspector.inspect('volcanoes', volcano);
  assert.equal(document.activeElement, null, 'opening the inspector must not move the focus');

  tab('history').focus();
  tab('history').onclick();
  assert.equal(document.activeElement, tab('history'));
  await settle();
  assert.equal(document.activeElement, tab('history'));
});
