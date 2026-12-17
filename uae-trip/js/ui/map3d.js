// Rihla — 3D terrain view of a plan (MapLibre GL, loaded only when the visitor asks for it).
// Base map: OpenFreeMap (OpenStreetMap data, no key). Relief: AWS Terrain Tiles (terrarium). Buildings come from the style.
import { esc, DAY_COLORS } from "../util.js";
import { hhmm } from "../engine/plan.js";

const STYLE = { light: "https://tiles.openfreemap.org/styles/liberty", dark: "https://tiles.openfreemap.org/styles/dark" };
export const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const shortName = n => n.split(/\s[—–-]\s|\s\(/)[0].trim();
const isDark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Wait for the map: "load" waits for the first tiles too, which can be slow on a phone; carry on once the style is in.
export function ready(map) {
  return new Promise((res, rej) => {
    let done = false;
    // compact attribution starts folded (it covers much of a phone screen); the (i) button opens it
    const ok = () => { if (!done) { done = true; clearInterval(iv); map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"); res(); } };
    map.once("load", ok);
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (Date.now() - t0 > 6000 && map.isStyleLoaded()) ok();
      else if (Date.now() - t0 > 40000) { done = true; clearInterval(iv); rej(new Error("the map took too long to load")); }
    }, 500);
  });
}

export function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

let libP = null;
export function lib() {
  if (!libP) {
    if (!document.querySelector("link[data-maplibre]")) {
      const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "vendor/maplibre/maplibre-gl.css"; l.dataset.maplibre = "1";
      document.head.appendChild(l);
    }
    libP = import("../../vendor/maplibre/maplibre-gl.mjs").then(m => m.default || m);
  }
  return libP;
}

// Build the 3D map in `el` for `plan`. Returns a controller, or throws if it cannot.
export async function mount3D(el, bar, plan, state) {
  const ml = await lib();
  const { data } = state;
  const dark = isDark();
  const ll = p => [p.lon, p.lat];
  const days = plan.days.map(d => {
    const base = data.geo.point("stay:" + d.zone);
    const stops = (d.items || []).filter(i => i.type === "visit").map((it, k) => ({ it, k, p: data.poisById.get(it.id) }));
    return { d, base, stops, color: DAY_COLORS[d.i % DAY_COLORS.length] };
  });
  const allPts = days.flatMap(x => [ll(x.base), ...x.stops.map(s => ll(s.p))]);
  const bounds = allPts.reduce((b, p) => [[Math.min(b[0][0], p[0]), Math.min(b[0][1], p[1])], [Math.max(b[1][0], p[0]), Math.max(b[1][1], p[1])]],
    [[180, 90], [-180, -90]]);

  const map = new ml.Map({
    container: el, style: dark ? STYLE.dark : STYLE.light, bounds, fitBoundsOptions: { padding: 50 },
    pitch: 50, bearing: -12, maxPitch: 78, cooperativeGestures: true,
    attributionControl: { compact: true, customAttribution: 'Relief: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a> · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>' },
  });
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new ml.FullscreenControl(), "top-right");

  // the base style references a few icons its sprite lacks: give them an empty image instead of console noise
  const blank = id => { if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) }); };
  if (map.setMissingStyleImageResolver) map.setMissingStyleImageResolver(blank);
  else map.on("styleimagemissing", e => blank(e.id));
  await ready(map);

  // relief: one source for the terrain mesh, another for hillshading
  map.addSource("dem", { type: "raster-dem", tiles: [DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  map.addSource("dem-hs", { type: "raster-dem", tiles: [DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  const firstSymbol = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addLayer({ id: "rihla-hills", type: "hillshade", source: "dem-hs",
    paint: { "hillshade-exaggeration": 0.7, "hillshade-shadow-color": dark ? "#05060c" : "#6e4630", "hillshade-highlight-color": dark ? "#3a4270" : "#fff3d1", "hillshade-accent-color": dark ? "#141a33" : "#a86c3d" } }, firstSymbol);
  // relief is subtle at country scale: exaggerate more when zoomed out
  let exBand = -1;
  const relief = () => {
    const z = map.getZoom(), band = z < 9 ? 0 : z < 12 ? 1 : 2;
    if (band !== exBand) { exBand = band; map.setTerrain({ source: "dem", exaggeration: [3.2, 2.0, 1.4][band] }); }
  };
  relief();
  map.on("zoomend", relief);
  try {
    map.setSky(dark
      ? { "sky-color": "#0d1430", "horizon-color": "#3a3a6a", "fog-color": "#1a1f3a", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.5, "fog-ground-blend": 0.3 }
      : { "sky-color": "#2a3a78", "horizon-color": "#f0b27a", "fog-color": "#f6dcae", "sky-horizon-blend": 0.55, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.25 });
  } catch { /* older styles without sky support */ }

  // satellite imagery under the labels (and over the drawn roads), off until the visitor asks
  map.addSource("rihla-sat", { type: "raster", tiles: [SAT], tileSize: 256, maxzoom: 14, attribution: SAT_CREDIT });
  map.addLayer({ id: "rihla-sat", type: "raster", source: "rihla-sat", layout: { visibility: "none" }, paint: { "raster-contrast": 0.06, "raster-saturation": 0.05 } }, firstSymbol);
  let satOn = false;

  // the order of each day (base -> stops -> base), draped on the relief
  map.addSource("rihla-route", { type: "geojson", data: { type: "FeatureCollection", features: days.filter(x => x.stops.length).map(x => ({
    type: "Feature", properties: { day: x.d.i, color: x.color },
    geometry: { type: "LineString", coordinates: [ll(x.base), ...x.stops.map(s => ll(s.p)), ll(x.base)] } })) } });
  map.addLayer({ id: "rihla-route-casing", type: "line", source: "rihla-route", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": dark ? "#0d1430" : "#ffffff", "line-width": 6, "line-opacity": 0.7 } });
  map.addLayer({ id: "rihla-route", type: "line", source: "rihla-route", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 3.2, "line-dasharray": [1.6, 1.2] } });

  // pins
  const markers = [];
  const popup = new ml.Popup({ offset: 30, closeButton: true, maxWidth: "260px", className: "rihla-pop" });
  const popHTML = (x, s) => `${s.p.photo ? `<img src="${esc(s.p.photo.thumb)}" alt="" loading="lazy">` : ""}
    <b>${esc(shortName(s.p.name))}</b><div class="small">Day ${x.d.i + 1} · ${hhmm(s.it.at)} · ${Math.round(s.it.dur / 15) * 15 >= 60 ? (s.it.dur / 60).toFixed(1).replace(".0", "") + " h" : s.it.dur + " min"}</div>
    <a href="https://www.google.com/maps/search/?api=1&query=${s.p.lat},${s.p.lon}" target="_blank" rel="noopener">Directions</a>`;
  for (const x of days) for (const s of x.stops) {
    const e = document.createElement("button");
    e.type = "button"; e.className = "m3-pin"; e.setAttribute("aria-label", `${s.p.name}, day ${x.d.i + 1}`);
    e.innerHTML = `<svg viewBox="0 0 28 34" width="28" height="34"><path d="M14 33C14 33 2 20 2 12a12 12 0 0 1 24 0c0 8-12 21-12 21z" fill="${x.color}" stroke="#fff" stroke-width="2"/><text x="14" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="Inter,sans-serif">${x.d.i + 1}</text></svg>`;
    const m = new ml.Marker({ element: e, anchor: "bottom" }).setLngLat(ll(s.p)).addTo(map);
    e.addEventListener("click", ev => { ev.stopPropagation(); popup.setLngLat(ll(s.p)).setHTML(popHTML(x, s)).addTo(map); });
    markers.push({ m, e, day: x.d.i, s, x });
  }
  const seenBase = new Set();
  for (const sg of plan.segments) {
    if (seenBase.has(sg.zone)) continue; seenBase.add(sg.zone);
    const b = data.geo.point("stay:" + sg.zone);
    const e = document.createElement("div");
    e.className = "m3-stay"; e.title = `Stay: ${b.name}`;
    e.innerHTML = `<svg viewBox="0 0 64 64" width="28" height="28"><path fill="#1d2550" stroke="#f3d58a" stroke-width="3" d="M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z"/></svg>`;
    new ml.Marker({ element: e }).setLngLat(ll(b)).setPopup(new ml.Popup({ offset: 16 }).setHTML(`<b>Stay: ${esc(b.name)}</b><div class="small">${sg.nights} night${sg.nights > 1 ? "s" : ""}</div>`)).addTo(map);
  }

  // ---- day focus and fly-through
  let focus = null, flying = null;
  const fitOpts = (extra = {}) => ({ padding: { top: 60, bottom: 60, left: 50, right: 50 }, pitch: 58, bearing: -18, duration: reduce() ? 0 : 1600, maxZoom: 13.5, ...extra });
  function setFocus(i) {
    focus = i;
    map.setPaintProperty("rihla-route", "line-opacity", i === null ? 1 : ["case", ["==", ["get", "day"], i], 1, 0.15]);
    map.setPaintProperty("rihla-route-casing", "line-opacity", i === null ? 0.7 : ["case", ["==", ["get", "day"], i], 0.7, 0.1]);
    for (const k of markers) k.e.classList.toggle("dim", i !== null && k.day !== i);
    const pts = i === null ? allPts : [ll(days[i].base), ...days[i].stops.map(s => ll(s.p))];
    const b = pts.reduce((b, p) => [[Math.min(b[0][0], p[0]), Math.min(b[0][1], p[1])], [Math.max(b[1][0], p[0]), Math.max(b[1][1], p[1])]], [[180, 90], [-180, -90]]);
    // fitBounds flattens the camera: compute the framing, then tilt (a tilted view shows more, so step back a little)
    const o = fitOpts(i === null ? { pitch: 62, bearing: -15 } : { pitch: 60 });
    const cam = map.cameraForBounds(b, { padding: o.padding, bearing: o.bearing, maxZoom: o.maxZoom });
    if (cam) map.easeTo({ center: cam.center, zoom: Math.max(5, cam.zoom - (i === null ? 0.35 : 0.6)), bearing: o.bearing, pitch: o.pitch, duration: o.duration });
    renderBar();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function fly(i) {
    const x = days[i]; if (!x?.stops.length) return;
    const token = flying = {};
    setFocus(i); renderBar();
    await sleep(reduce() ? 0 : 1700);
    let bearing = -30;
    for (const s of x.stops) {
      if (flying !== token) return;
      bearing += 40;
      map.flyTo({ center: ll(s.p), zoom: 14.6, pitch: 64, bearing, duration: reduce() ? 0 : 3200, essential: false });
      await new Promise(r => map.once("moveend", r));
      if (flying !== token) return;
      popup.setLngLat(ll(s.p)).setHTML(popHTML(x, s)).addTo(map);
      await sleep(2600);
    }
    if (flying === token) { flying = null; popup.remove(); setFocus(i); }
  }
  function stop() { flying = null; map.stop(); renderBar(); }
  map.on("dragstart", () => { if (flying) stop(); });

  function renderBar() {
    if (!bar) return;
    bar.innerHTML = `<button class="chip${satOn ? " on" : ""}" data-sat title="Satellite imagery"><i style="background:linear-gradient(135deg,#c98a3c,#2a5a6e)"></i>Satellite</button><span class="m3-sep"></span><button class="chip${focus === null ? " on" : ""}" data-f="all">Whole trip</button>` +
      days.map(x => `<button class="chip${focus === x.d.i ? " on" : ""}" data-f="${x.d.i}"><i style="background:${x.color}"></i>Day ${x.d.i + 1}</button>`).join("") +
      (flying ? `<button class="btn btn-ghost btn-sm" data-stop>Stop</button>`
        : `<button class="btn btn-gold btn-sm" data-fly ${days[focus ?? 0]?.stops.length ? "" : "disabled"}>Fly through day ${(focus ?? 0) + 1}</button>`);
    bar.querySelectorAll("[data-f]").forEach(b => b.addEventListener("click", () => { stop(); setFocus(b.dataset.f === "all" ? null : +b.dataset.f); }));
    bar.querySelector("[data-fly]")?.addEventListener("click", () => fly(focus ?? 0));
    bar.querySelector("[data-sat]")?.addEventListener("click", () => { satOn = !satOn; map.setLayoutProperty("rihla-sat", "visibility", satOn ? "visible" : "none"); renderBar(); });
    bar.querySelector("[data-stop]")?.addEventListener("click", stop);
  }
  renderBar();
  setFocus(null);
  return { map, destroy() { flying = null; try { map.remove(); } catch { /* already gone */ } } };
}

// A single place seen in 3D: the camera circles slowly until the visitor takes over (gallery).
const SAT = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg";
export const SAT_CREDIT = 'Imagery: <a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0';
// satellite imagery draped on the relief, no roads or labels: the landscape as it looks
export const satStyle = () => ({
  version: 8,
  sources: { sat: { type: "raster", tiles: [SAT], tileSize: 256, maxzoom: 14, attribution: SAT_CREDIT } },
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#cdb488" } },
    { id: "sat", type: "raster", source: "sat", paint: { "raster-contrast": 0.08, "raster-saturation": 0.08, "raster-fade-duration": 200 } }],
});

export async function mountScene(el, v) {
  const ml = await lib();
  const dark = isDark();
  const sat = v.style !== "map";
  const map = new ml.Map({
    container: el, style: sat ? satStyle() : dark ? STYLE.dark : STYLE.light, center: v.center, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing, maxPitch: 80,
    attributionControl: { compact: true, customAttribution: 'Relief: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>' + (sat ? "" : ' · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>') },
  });
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
  const blank = id => { if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) }); };
  if (map.setMissingStyleImageResolver) map.setMissingStyleImageResolver(blank); else map.on("styleimagemissing", e => blank(e.id));
  await ready(map);
  map.addSource("dem", { type: "raster-dem", tiles: [DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  map.addSource("dem-hs", { type: "raster-dem", tiles: [DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  const firstSymbol = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addLayer({ id: "rihla-hills", type: "hillshade", source: "dem-hs",
    paint: sat ? { "hillshade-exaggeration": 0.3, "hillshade-shadow-color": "#2a1a10", "hillshade-highlight-color": "#fff6e0", "hillshade-accent-color": "#5b3a29" }
      : { "hillshade-exaggeration": 0.75, "hillshade-shadow-color": dark ? "#05060c" : "#5b3a29", "hillshade-highlight-color": dark ? "#3a4270" : "#fff3d1", "hillshade-accent-color": dark ? "#141a33" : "#a86c3d" } }, firstSymbol);
  map.setTerrain({ source: "dem", exaggeration: v.exaggeration || 1.5 });
  try {
    map.setSky(dark
      ? { "sky-color": "#0d1430", "horizon-color": "#3a3a6a", "fog-color": "#1a1f3a", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.5, "fog-ground-blend": 0.3 }
      : { "sky-color": "#2a3a78", "horizon-color": "#f0b27a", "fog-color": "#f6dcae", "sky-horizon-blend": 0.55, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.25 });
  } catch { /* style without sky */ }
  // slow orbit; stops for good once the visitor drags, zooms or rotates
  let spinning = !reduce(), alive = true, last = performance.now();
  const stopSpin = () => { spinning = false; };
  for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart", "wheel", "touchstart"]) map.on(ev, e => { if (e.originalEvent) stopSpin(); });
  const tick = now => {
    if (!alive) return;
    if (spinning && !document.hidden) { map.setBearing(map.getBearing() + (now - last) * 0.004); }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return { map, destroy() { alive = false; try { map.remove(); } catch { /* gone */ } } };
}
