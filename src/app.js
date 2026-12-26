/**
 * Open Earth - Main Application Orchestrator
 * Integrates state, data store, map controller, feature inspector, search, and modals.
 */
(() => {
  'use strict';

  async function init() {
    wireResponsiveControls();
    wireModalButtons(); // Impressum and Privacy must also open when the map cannot start
    const detailsPanel = document.querySelector('#details');
    const detailsBody = document.querySelector('#details-body');
    const searchInput = document.querySelector('#search');
    const searchResults = document.querySelector('#search-results');

    // 1. Initialize State
    const stateManager = new window.OpenEarth.state.StateManager();
    window.OpenEarth.appState = stateManager;

    // 2. Data Store
    const dataStore = window.OpenEarth.dataStore;

    // 3. Map Controller
    let mapController;
    try {
      mapController = new window.OpenEarth.mapModule.MapController('map', stateManager, dataStore);
    } catch (e) {
      console.error('[OpenEarth] Map could not start:', e);
      showMapError(e);
      return;
    }
    window.OpenEarth.mapController = mapController;
    window.map = mapController.map; // Backward compatibility

    // 4. Feature Inspector
    const inspector = new window.OpenEarth.inspectorModule.InspectorController(
      detailsPanel,
      detailsBody,
      stateManager,
      dataStore,
      mapController
    );
    window.OpenEarth.inspector = inspector;

    // 5. Search Controller
    const searchController = new window.OpenEarth.searchModule.SearchController(
      searchInput,
      searchResults,
      stateManager,
      dataStore,
      mapController,
      inspector
    );
    window.OpenEarth.searchController = searchController;

    // 6. UI Controls Binding
    syncControls(stateManager.get());
    wireControls(stateManager, mapController, dataStore, inspector);

    // 7. Subscribe to State Changes (Popstate Back/Forward Restoration)
    window.OpenEarth.onStateRestored = restoredState => {
      syncControls(restoredState);
      mapController.applyVisibility();
      mapController.setProjection(restoredState.projection, false);
      if (restoredState.basemap !== mapController.stateManager.get().basemap) {
        mapController.changeBasemap(restoredState.basemap);
      }
      if (restoredState.selectedFeature) {
        restoreSelectedFeature(restoredState.selectedFeature, dataStore, inspector);
      } else {
        inspector.close();
      }
    };

    // 8. Bootstrap Data Pipeline
    try {
      await dataStore.loadManifest();
      window.setStatus();

      const state = stateManager.get();
      const loadTasks = [
        dataStore.loadEarthquakes(state.earthquakeRange),
        dataStore.loadVolcanoes(),
        dataStore.loadActivity(),
        dataStore.loadPlates(),
        dataStore.loadTectonics(),
        dataStore.loadTrenches(),
        window.OpenEarth.providers.loadAll()
      ];

      if (state.layers.faults) {
        loadTasks.push(dataStore.loadFaults());
      }

      await Promise.all(loadTasks);

      window.setInterval(() => window.setStatus(), 60_000);

      // Rehydrate all layers on the map
      mapController.rehydrateLayers();

      // Update layer counts in sidebar
      updateLayerCounts(dataStore);
      window.setStatus();

      // Check for deep-linked feature in URL
      if (state.selectedFeature) {
        restoreSelectedFeature(state.selectedFeature, dataStore, inspector);
      }
    } catch (e) {
      console.error('[OpenEarth] Bootstrap error:', e);
    }
  }

  function wireResponsiveControls() {
    const panel = document.querySelector('.controls');
    const toggle = document.querySelector('#controls-toggle');
    const action = document.querySelector('#controls-toggle-action');
    const app = document.querySelector('#app');
    const phone = window.matchMedia('(max-width: 600px)');
    const compact = window.matchMedia('(max-width: 1024px)');
    let collapsed = phone.matches;

    const updateClearance = () => {
      const mapBottom = document.querySelector('#map').getBoundingClientRect().bottom;
      const clearance = phone.matches ? Math.max(0, mapBottom - panel.getBoundingClientRect().top + 8) : 0;
      app.style.setProperty('--controls-clearance', `${clearance}px`);
    };

    const render = () => {
      const isCollapsed = compact.matches && collapsed;
      panel.classList.toggle('is-collapsed', isCollapsed);
      toggle.setAttribute('aria-expanded', String(!isCollapsed));
      action.textContent = isCollapsed ? 'Show' : 'Hide';
      updateClearance();
    };

    toggle.addEventListener('click', () => {
      collapsed = !collapsed;
      render();
    });
    const resetLayout = () => {
      collapsed = phone.matches;
      render();
    };
    phone.addEventListener('change', resetLayout);
    compact.addEventListener('change', resetLayout);
    new ResizeObserver(updateClearance).observe(panel);
    window.addEventListener('resize', updateClearance);
    window.visualViewport?.addEventListener('resize', updateClearance);
    render();
  }

  function restoreSelectedFeature(identity, dataStore, inspector) {
    if (!identity?.type || !identity?.id) return;
    const { type, id } = identity;

    let feature = null;
    let layer = null;

    if (type === 'volcano') {
      feature = dataStore.findVolcano(id);
      layer = 'volcanoes';
    } else if (type === 'earthquake') {
      feature = dataStore.findEarthquake(id);
      layer = 'earthquakes';
    } else if (type === 'trench') {
      feature = dataStore.findTrench(id);
      layer = 'trenches';
    } else if (type === 'fault') {
      feature = dataStore.findFault(id);
      layer = 'faults';
    } else if (type === 'boundary') {
      feature = dataStore.findBoundary(id);
      layer = 'plates';
    }

    if (feature && layer) {
      inspector.inspect(layer, feature, 'overview', false);
    }
  }

  function syncControls(state) {
    const baseSel = document.querySelector('#basemap');
    if (baseSel) baseSel.value = state.basemap || 'dark';

    const projSel = document.querySelector('#projection');
    if (projSel) projSel.value = state.projection || 'mercator';

    for (const [id, on] of Object.entries(state.layers || {})) {
      const el = document.querySelector(`#${id}`);
      if (el) el.checked = on;
    }

    document.querySelectorAll('#range button').forEach(b => {
      b.classList.toggle('active', b.dataset.range === state.earthquakeRange);
    });
  }

  function updateLayerCounts(ds) {
    const qEl = document.querySelector('#quake-count');
    if (qEl) qEl.textContent = ds.earthquakes?.features?.length ?? '0';

    const vEl = document.querySelector('#volcano-count');
    if (vEl) vEl.textContent = ds.volcanoes?.features?.length ?? '0';

    const aEl = document.querySelector('#activity-count');
    if (aEl) aEl.textContent = ds.activity?.features?.length ?? '0';

    const tEl = document.querySelector('#trench-count');
    if (tEl) tEl.textContent = ds.trenches?.features?.length ?? '0';

    const fEl = document.querySelector('#fault-count');
    if (fEl) fEl.textContent = ds.faults?.features?.length ? ds.faults.features.length : (ds.faults?.features ? 'off' : '…');
  }

  function wireControls(stateManager, mapController, dataStore, inspector) {
    // Layer checkboxes
    const layerIds = ['earthquakes', 'activity', 'volcanoes', 'plates', 'trenches', 'faults', 'bathymetry'];
    for (const id of layerIds) {
      const el = document.querySelector(`#${id}`);
      if (el) {
        el.addEventListener('change', async e => {
          const checked = e.target.checked;
          const currentLayers = { ...stateManager.get().layers, [id]: checked };
          stateManager.update({ layers: currentLayers }, { pushHistory: false, replaceHistory: true });

          if (id === 'faults' && checked && !dataStore.faults.features.length) {
            const fCount = document.querySelector('#fault-count');
            if (fCount) fCount.textContent = '…';
            await dataStore.loadFaults();
            mapController.rehydrateLayers();
            if (fCount) fCount.textContent = dataStore.faults.features.length;
          }

          mapController.applyVisibility();
        });
      }
    }

    // Earthquake range pills (1h, 24h, 7d)
    const rangeContainer = document.querySelector('#range');
    if (rangeContainer) {
      rangeContainer.addEventListener('click', async e => {
        const r = e.target.dataset.range;
        if (!r) return;
        document.querySelectorAll('#range button').forEach(b => b.classList.toggle('active', b === e.target));
        stateManager.update({ earthquakeRange: r }, { pushHistory: false, replaceHistory: true });
        await dataStore.loadEarthquakes(r);
        mapController.rehydrateLayers();
        const qEl = document.querySelector('#quake-count');
        if (qEl) qEl.textContent = dataStore.earthquakes.features?.length ?? '0';
      });
    }

    // Projection dropdown
    const projSel = document.querySelector('#projection');
    if (projSel) {
      projSel.addEventListener('change', e => {
        mapController.setProjection(e.target.value);
      });
    }

    // Basemap dropdown
    const baseSel = document.querySelector('#basemap');
    if (baseSel) {
      baseSel.addEventListener('change', e => {
        mapController.changeBasemap(e.target.value);
      });
    }

    // Reset view button
    const resetBtn = document.querySelector('#reset-view');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        localStorage.removeItem('open-earth:view:v1');
        window.location.href = window.location.pathname;
      });
    }

    document.querySelector('#refresh-data')?.addEventListener('click', e => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = 'Refreshing…';
      window.location.reload();
    });
  }

  function wireModalButtons() {
    for (const [id, modal] of [['#open-about', 'about'], ['#open-imprint', 'imprint'], ['#open-privacy', 'privacy']]) {
      document.querySelector(id)?.addEventListener('click', () => {
        window.OpenEarth.modalController?.open(modal);
      });
    }
  }

  function showMapError(error) {
    const { GPUInitializationError } = window.maplibregl || {};
    const noWebGl = Boolean(GPUInitializationError) && error instanceof GPUInitializationError;
    const box = document.createElement('div');
    box.className = 'map-error panel';
    box.setAttribute('role', 'alert');
    const title = document.createElement('strong');
    title.textContent = 'The map cannot be displayed';
    const text = document.createElement('p');
    text.textContent = noWebGl
      ? 'Open Earth needs WebGL 2, which this browser does not support or has turned off. Please use a current version of Firefox, Chrome, Edge or Safari, or enable hardware acceleration in the browser settings.'
      : 'A part of the page could not be loaded. Please check your connection and reload the page.';
    box.append(title, text);
    document.querySelector('#app').append(box);
    const status = document.querySelector('#status');
    if (status) status.textContent = 'Map unavailable';
  }

  // Self-start on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
