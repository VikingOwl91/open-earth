/**
 * Open Earth - MapLibre GL loader
 * MapLibre 6 is only published as an ES module. This module makes it available to
 * the classic scripts as `window.maplibregl`. Module scripts run before
 * DOMContentLoaded, and app.js creates the map on that event.
 */
import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';

window.maplibregl = maplibregl;
