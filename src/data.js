/**
 * Open Earth - Data Store & Loader
 * Centralizes all snapshot and live API fetching. Eliminates duplicate requests,
 * caches data in-memory, and provides fast lookups.
 */
(() => {
  'use strict';

  const SOURCES = {
    earthquakes: { name: 'USGS Earthquake Hazards Program', url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php' },
    volcanoes: { name: 'Smithsonian Global Volcanism Program · VOTW 5.4.0', url: 'https://volcano.si.edu/volcanolist_holocene.cfm' },
    activity: { name: 'Smithsonian / USGS Weekly Volcanic Activity Report', url: 'https://volcano.si.edu/reports_weekly.cfm' },
    plates: { name: 'PB2002 plate boundaries · Peter Bird', url: 'https://github.com/fraxen/tectonicplates' },
    faults: { name: 'GEM Global Active Faults', url: 'https://github.com/GEMScienceTools/gem-global-active-faults' },
    trenches: { name: 'IHO-IOC GEBCO Undersea Feature Names Gazetteer', url: 'https://www.gebco.net/data-products/undersea-feature-names' }
  };

  const FEEDS = {
    hour: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson',
    day: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
    week: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson'
  };

  const SNAPSHOT_BASE = 'https://raw.githubusercontent.com/VikingOwl91/open-earth/main/data';

  // headerMs: time until the response headers arrive (connect plus first byte).
  // bodyMs: time to download and parse the body once the headers are in.
  // A slow but progressing download is not aborted early; the body budget only
  // stops a stalled stream.
  const REMOTE_SNAPSHOT_TIMEOUTS = Object.freeze({ headerMs: 4000, bodyMs: 60000 });
  const LOCAL_SNAPSHOT_TIMEOUTS = Object.freeze({ headerMs: 10000, bodyMs: 60000 });
  const LIVE_TIMEOUTS = Object.freeze({ headerMs: 20000, bodyMs: 60000 });

  const EMPTY = Object.freeze({ type: 'FeatureCollection', features: [] });
  const geoRef = () => (typeof window !== 'undefined' && window.OpenEarth && window.OpenEarth.geo) || null;

  // GVP uses 0 or an empty value for an unknown month or day.
  function compareNewestFirst(a, b) {
    for (const key of ['Start_Year', 'Start_Month', 'Start_Day']) {
      const [x, y] = [a, b].map(f => {
        const raw = f.properties?.[key];
        return raw === '' || raw == null ? -Infinity : Number(raw);
      });
      if (x !== y) return y > x ? 1 : -1;
    }
    return 0;
  }

  class DataStore {
    constructor() {
      this.manifest = null;
      this.earthquakes = EMPTY;
      this.volcanoes = EMPTY;
      this.activity = EMPTY;
      this.plates = EMPTY;
      this.plateSteps = EMPTY;
      this.platePolygons = EMPTY;
      this.trenches = EMPTY;
      this.faults = EMPTY;
      this.eruptions = EMPTY;

      this.historicalMode = false;
      this.historicalData = null;

      this.failures = new Set();
      this.snapshotFallbacks = new Set();
      this.promises = new Map();
      this.listeners = new Set();
    }

    notify(event, data) {
      for (const fn of this.listeners) {
        fn(event, data);
      }
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    async fetchJson(url, label, timeouts = LIVE_TIMEOUTS) {
      const controller = new AbortController();
      let timer = null;
      let expired = null;
      const arm = (ms, phase) => {
        timer = setTimeout(() => {
          expired = `${phase} after ${ms} ms`;
          controller.abort();
        }, ms);
      };
      try {
        arm(timeouts.headerMs, 'timed out waiting for response headers');
        const r = await fetch(url, { cache: 'no-cache', signal: controller.signal });
        clearTimeout(timer);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        arm(timeouts.bodyMs, 'timed out downloading the body');
        this.failures.delete(label);
        return await r.json();
      } catch (e) {
        this.failures.add(label);
        console.warn(`[OpenEarth] Failed fetching ${label} from ${url}${expired ? ` (${expired})` : ''}:`, e);
        return null;
      } finally {
        clearTimeout(timer);
      }
    }

    async fetchSnapshot(file, label) {
      const remote = await this.fetchJson(`${SNAPSHOT_BASE}/${encodeURIComponent(file)}`, label, REMOTE_SNAPSHOT_TIMEOUTS);
      if (remote) {
        this.snapshotFallbacks.delete(file);
        return remote;
      }

      const local = await this.fetchJson(`./data/${encodeURIComponent(file)}`, label, LOCAL_SNAPSHOT_TIMEOUTS);
      if (local) this.snapshotFallbacks.add(file);
      return local;
    }

    // Loaders resolve with null or EMPTY when a fetch fails, so a rejected promise
    // is not the only failure signal. Only results that pass `isLoaded` stay
    // cached; anything else is dropped so that a later call can try again.
    fetchCached(key, fetcher, isLoaded = result => Boolean(result) && result !== EMPTY) {
      if (!this.promises.has(key)) {
        this.promises.set(key, fetcher().then(result => {
          if (!isLoaded(result)) this.promises.delete(key);
          return result;
        }, e => {
          this.promises.delete(key);
          throw e;
        }));
      }
      return this.promises.get(key);
    }

    async loadManifest() {
      return this.fetchCached('manifest', async () => {
        const d = await this.fetchSnapshot('manifest.json', 'manifest');
        if (d) this.manifest = d;
        return this.manifest;
      });
    }

    snapshotAge() {
      const raw = this.manifest?.generatedAt;
      if (!raw) return '';
      const ms = Date.now() - Date.parse(raw);
      if (!Number.isFinite(ms)) return '';
      const h = Math.max(0, Math.floor(ms / 36e5));
      return h < 24 ? `${h}h old` : `${Math.floor(h / 24)}d old`;
    }

    getStatusSummary() {
      const core = ['earthquakes', 'volcanoes', 'plates'];
      const ok = core.filter(x => !this.failures.has(x)).length;
      let text;
      if (ok === core.length) {
        text = `${ok}/${core.length} core sources healthy`;
      } else if (ok === 0) {
        text = 'Live sources unreachable — showing cached snapshots where available';
      } else {
        text = `Source issues: ${[...this.failures].join(', ')} — data may be incomplete`;
      }
      if (this.snapshotFallbacks.size > 0) {
        const files = [...this.snapshotFallbacks];
        text += ` · local snapshot fallback: ${files.length > 3 ? `${files.length} files` : files.join(', ')}`;
      } else if (this.manifest) {
        text += ' · snapshots via GitHub';
      }
      return text;
    }

    async loadEarthquakes(range = 'day') {
      const url = FEEDS[range] || FEEDS.day;
      const d = await this.fetchJson(url, 'earthquakes');
      this.earthquakes = d?.features ? d : EMPTY;
      this.historicalMode = false;
      this.notify('earthquakes', this.earthquakes);
      return this.earthquakes;
    }

    async loadVolcanoes() {
      return this.fetchCached('volcanoes', async () => {
        const d = await this.fetchSnapshot('volcanoes.json', 'volcanoes');
        this.volcanoes = d?.features ? d : EMPTY;
        this.notify('volcanoes', this.volcanoes);
        return this.volcanoes;
      });
    }

    async loadActivity() {
      return this.fetchCached('activity', async () => {
        const d = await this.fetchSnapshot('volcanic-reports.json', 'activity');
        this.activity = d?.features ? d : EMPTY;
        this.notify('activity', this.activity);
        return this.activity;
      });
    }

    async loadPlates() {
      return this.fetchCached('plates', async () => {
        const d = await this.fetchSnapshot('plates.json', 'plates');
        this.plates = d?.features ? d : EMPTY;
        this.notify('plates', this.plates);
        return this.plates;
      });
    }

    async loadTectonics() {
      return this.fetchCached('tectonics', async () => {
        const [steps, poly] = await Promise.all([
          this.fetchSnapshot('plate-steps.json', 'plateSteps'),
          this.fetchSnapshot('plate-polygons.json', 'platePolygons')
        ]);
        this.plateSteps = steps?.features ? steps : EMPTY;
        this.platePolygons = poly?.features ? poly : EMPTY;
        this.notify('tectonics', { steps: this.plateSteps, polygons: this.platePolygons });
        return { steps: this.plateSteps, polygons: this.platePolygons };
      }, ({ steps, polygons }) => steps !== EMPTY && polygons !== EMPTY);
    }

    async loadTrenches() {
      return this.fetchCached('trenches', async () => {
        const d = await this.fetchSnapshot('trenches.json', 'trenches');
        this.trenches = d?.features ? d : EMPTY;
        this.notify('trenches', this.trenches);
        return this.trenches;
      });
    }

    async loadFaults() {
      return this.fetchCached('faults', async () => {
        const d = await this.fetchSnapshot('faults.json', 'faults');
        this.faults = d?.features ? d : EMPTY;
        this.notify('faults', this.faults);
        return this.faults;
      });
    }

    async loadEruptions() {
      return this.fetchCached('eruptions', async () => {
        const d = await this.fetchSnapshot('eruptions.json', 'eruptions');
        this.eruptions = d?.features ? d : EMPTY;
        this.notify('eruptions', this.eruptions);
        return this.eruptions;
      }, d => d.features.length > 0);
    }

    async runHistoricalSearch(params) {
      const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?${params.toString()}`;
      const d = await this.fetchJson(url, 'historicalEarthquakes');
      if (d?.features) {
        this.historicalData = d;
        this.historicalMode = true;
        this.earthquakes = d;
        this.notify('earthquakes', this.earthquakes);
        return d;
      }
      throw new Error('No features returned from USGS catalog');
    }

    /* Fast feature lookups */

    findVolcano(idOrName) {
      if (!idOrName || !this.volcanoes?.features) return null;
      const s = String(idOrName).trim();
      const normS = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(s);
      return this.volcanoes.features.find(f => {
        const p = f.properties || {};
        const vnum = String(p.Volcano_Number || p.volcano_number || '').trim();
        if (vnum && vnum === s) return true;
        const vname = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(p.Volcano_Name || '');
        return vname === normS;
      }) || null;
    }

    findReportForVolcano(p) {
      if (!p || !this.activity?.features) return null;
      const vnum = String(p.Volcano_Number || p.volcano_number || p.VolcanoNumber || '').trim();
      const vname = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(p.Volcano_Name || p.Report_Name || '');
      return this.activity.features.find(f => {
        const q = f.properties || {};
        const qNum = String(q.Volcano_Number || q.volcano_number || '').trim();
        if (vnum && qNum && vnum === qNum) return true;
        const qName = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(q.Volcano_Name || q.Report_Name || '');
        return vname && qName && vname === qName;
      }) || null;
    }

    findEruptionsForVolcano(p) {
      if (!p || !this.eruptions?.features) return [];
      const vnum = String(p.Volcano_Number || p.volcano_number || p.VolcanoNumber || '').trim();
      const vname = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(p.Volcano_Name || '');
      return this.eruptions.features.filter(f => {
        const q = f.properties || {};
        const qNum = String(q.Volcano_Number || q.volcano_number || '').trim();
        if (vnum && qNum && vnum === qNum) return true;
        const qName = (geoRef()?.norm || (s => String(s || '').toLowerCase()))(q.Volcano_Name || '');
        return vname && qName && vname === qName;
      }).sort(compareNewestFirst);
    }

    findTrench(idOrName) {
      if (!idOrName || !this.trenches?.features) return null;
      const s = String(idOrName).toLowerCase().replace(/[-_\s]+/g, '');
      return this.trenches.features.find(f => {
        const n = String(f.properties?.Name || '').toLowerCase().replace(/[-_\s]+/g, '');
        return n === s || s.includes(n);
      }) || null;
    }

    findFault(idOrName) {
      if (!idOrName || !this.faults?.features) return null;
      const s = String(idOrName).trim();
      return this.faults.features.find(f => {
        const p = f.properties || {};
        return (p.catalog_id && String(p.catalog_id).trim() === s) ||
               (p.name && String(p.name).trim().toLowerCase() === s.toLowerCase());
      }) || null;
    }

    findBoundary(seqnumOrCode) {
      if (!seqnumOrCode || !this.plateSteps?.features) return null;
      const s = String(seqnumOrCode).trim();
      return this.plateSteps.features.find(f => {
        const p = f.properties || {};
        if (p.SEQNUM != null && String(Math.round(p.SEQNUM)) === s) return true;
        const key = `${p.Plate_Pair || p.PLATEBOUND}:${p.Boundary_Code || p.STEPCLASS}`;
        if (key === s) return true;
        if (p.Boundary_Code === s || p.STEPCLASS === s) return true;
        if (p.Boundary_Family && p.Boundary_Family.toLowerCase() === s.toLowerCase()) return true;
        return false;
      }) || null;
    }

    findEarthquake(id) {
      if (!id || !this.earthquakes?.features) return null;
      const s = String(id).trim();
      return this.earthquakes.features.find(f => {
        return f.id === s || f.properties?.id === s || f.properties?.code === s;
      }) || null;
    }
  }

  const Data = {
    SOURCES,
    FEEDS,
    EMPTY,
    REMOTE_SNAPSHOT_TIMEOUTS,
    LOCAL_SNAPSHOT_TIMEOUTS,
    LIVE_TIMEOUTS,
    DataStore
  };

  if (typeof window !== 'undefined') {
    window.OpenEarth = window.OpenEarth || {};
    window.OpenEarth.dataStore = new DataStore();
    window.SOURCES = SOURCES;
    window.feeds = FEEDS;
    window.empty = EMPTY;

    // Backward compatibility data accessors
    Object.defineProperty(window, 'quakeData', {
      get: () => window.OpenEarth.dataStore.earthquakes,
      set: d => { window.OpenEarth.dataStore.earthquakes = d; }
    });
    Object.defineProperty(window, 'volcanoData', {
      get: () => window.OpenEarth.dataStore.volcanoes,
      set: d => { window.OpenEarth.dataStore.volcanoes = d; }
    });
    Object.defineProperty(window, 'activityData', {
      get: () => window.OpenEarth.dataStore.activity,
      set: d => { window.OpenEarth.dataStore.activity = d; }
    });
    Object.defineProperty(window, 'plateData', {
      get: () => window.OpenEarth.dataStore.plates,
      set: d => { window.OpenEarth.dataStore.plates = d; }
    });
    Object.defineProperty(window, 'plateStepData', {
      get: () => window.OpenEarth.dataStore.plateSteps,
      set: d => { window.OpenEarth.dataStore.plateSteps = d; }
    });
    Object.defineProperty(window, 'platePolygonData', {
      get: () => window.OpenEarth.dataStore.platePolygons,
      set: d => { window.OpenEarth.dataStore.platePolygons = d; }
    });
    Object.defineProperty(window, 'trenchData', {
      get: () => window.OpenEarth.dataStore.trenches,
      set: d => { window.OpenEarth.dataStore.trenches = d; }
    });
    Object.defineProperty(window, 'faultData', {
      get: () => window.OpenEarth.dataStore.faults,
      set: d => { window.OpenEarth.dataStore.faults = d; }
    });
    Object.defineProperty(window, 'eruptionData', {
      get: () => window.OpenEarth.dataStore.eruptions,
      set: d => { window.OpenEarth.dataStore.eruptions = d; }
    });
    Object.defineProperty(window, 'historicalMode', {
      get: () => window.OpenEarth.dataStore.historicalMode,
      set: v => { window.OpenEarth.dataStore.historicalMode = v; }
    });

    window.snapshotAge = () => window.OpenEarth.dataStore.snapshotAge();
    window.setStatus = () => {
      const el = document.querySelector('#status');
      const ds = window.OpenEarth.dataStore;
      if (el) {
        el.textContent = ds.getStatusSummary();
        el.classList.toggle('status-degraded', ds.failures.size > 0);
      }
      const snapshotInfo = document.querySelector('#snapshot-info');
      if (snapshotInfo) {
        const providers = window.OpenEarth.providers;
        const fetchedAt = Object.values(providers?.providers || {})
          .map(provider => Date.parse(provider.fetchedAt || ''))
          .filter(Number.isFinite);
        const regionalAge = fetchedAt.length
          ? providers.relativeAge(new Date(Math.min(...fetchedAt)).toISOString())
          : 'age unavailable';
        const lines = [
          `Catalog/reports: ${ds.snapshotAge() || 'age unavailable'}`,
          `Regional monitoring: ${regionalAge}`,
          'Update schedule: daily'
        ];
        if (snapshotInfo.dataset.lines !== lines.join('\n')) {
          snapshotInfo.dataset.lines = lines.join('\n');
          snapshotInfo.replaceChildren(...lines.map(line => {
            const span = document.createElement('span');
            span.textContent = line;
            return span;
          }));
        }
      }
    };
    window.sourceLine = s => `<p class="source">Source: <a href="${s.url}" target="_blank" rel="noreferrer">${(geoRef()?.esc || (x => String(x ?? 'Unknown')))(s.name)}</a></p>`;
    window.volcanoCatalogMatch = p => window.OpenEarth.dataStore.findVolcano(p?.Volcano_Number || p?.Volcano_Name);
    window.reportForVolcano = p => window.OpenEarth.dataStore.findReportForVolcano(p);
    window.reportsForVolcano = p => {
      const r = window.OpenEarth.dataStore.findReportForVolcano(p);
      return r ? [r] : [];
    };
    window.localSnapshot = (file, label) => window.OpenEarth.dataStore.fetchSnapshot(file, label);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Data;
  }
})();
