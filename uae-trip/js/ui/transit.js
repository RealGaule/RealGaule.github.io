// Rihla — public transport maps of Dubai and Abu Dhabi (GTFS from RTA and ITC; Etihad Rail and the Palm Monorail from OSM).
import { $, $$, esc, icons } from "../util.js";

const STYLE = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const MODES = [
  ["metro", "Metro", "train-front"], ["tram", "Tram", "tram-front"], ["monorail", "Monorail", "train-track"],
  ["rail", "Etihad Rail", "train-front-tunnel"], ["ferry", "Ferry & abra", "ship"], ["bus", "Bus", "bus"],
];
const MODE_COLOR = { metro: "#E91D2F", tram: "#F47922", monorail: "#2f8fbf", rail: "#A6192E", ferry: "#1f9bc4", bus: "#b0802a" };
const isDark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let map = null, ml = null, city = "dxb", data = {}, shown = new Set(MODES.map(m => m[0])), stateRef = null;

export function setupTransit(state) {
  const sec = $("#transit");
  if (!sec) return;
  stateRef = state;
  $("#tr-modes").innerHTML = MODES.map(([k, l, i]) => `<button class="tr-mode" data-mode="${k}" aria-pressed="true"><i style="background:${MODE_COLOR[k]}"></i>${esc(l)}</button>`).join("");
  $$("#tr-city [data-city]").forEach(b => b.addEventListener("click", () => switchCity(b.dataset.city)));
  $$("#tr-modes [data-mode]").forEach(b => b.addEventListener("click", () => {
    const k = b.dataset.mode, on = b.getAttribute("aria-pressed") !== "true";
    b.setAttribute("aria-pressed", String(on)); on ? shown.add(k) : shown.delete(k); applyVisibility();
  }));
  facts();
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); init().catch(e => { $("#tr-map").innerHTML = `<div class="empty">The transport map could not load (${esc(e.message)}).</div>`; }); } }, { rootMargin: "300px" });
  io.observe(sec);
}

async function load(c) {
  if (!data[c]) data[c] = await (await fetch(`data/transit_${c}.json`)).json();
  return data[c];
}

async function init() {
  const mod = await import("./map3d.js");
  if (!mod.webglOK()) { $("#tr-map").innerHTML = `<div class="empty">The transport map needs WebGL, which this browser does not offer.</div>`; return; }
  ml = await mod.lib();
  const fc = await load(city);
  $("#tr-map").innerHTML = "";
  map = new ml.Map({ container: "tr-map", style: isDark() ? STYLE.dark : STYLE.light, center: fc.meta.center, zoom: fc.meta.zoom, cooperativeGestures: true,
    attributionControl: { compact: true, customAttribution: "Transit: RTA Dubai, ITC Abu Dhabi (GTFS) · Rail: OpenStreetMap" } });
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
  const blank = id => { if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) }); };
  if (map.setMissingStyleImageResolver) map.setMissingStyleImageResolver(blank); else map.on("styleimagemissing", e => blank(e.id));
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout")), 20000); map.once("load", () => { clearTimeout(t); res(); }); });
  const dark = isDark();
  map.addSource("tr", { type: "geojson", data: fc });
  const lineCol = ["coalesce", ["get", "color"], ["match", ["get", "mode"], "bus", "#b0802a", "ferry", "#1f9bc4", "#888"]];
  const w = (a, b) => ["interpolate", ["linear"], ["zoom"], 9, a, 15, b];
  const isMode = m => ["==", ["get", "mode"], m];
  map.addLayer({ id: "tr-bus", type: "line", source: "tr", filter: isMode("bus"), layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": lineCol, "line-width": w(0.5, 2.2), "line-opacity": dark ? 0.55 : (city === "dxb" ? 0.3 : 0.5) } });
  map.addLayer({ id: "tr-ferry", type: "line", source: "tr", filter: isMode("ferry"), layout: { "line-join": "round" },
    paint: { "line-color": "#1f9bc4", "line-width": w(1.5, 3.5), "line-dasharray": [2, 1.4] } });
  map.addLayer({ id: "tr-rail-base", type: "line", source: "tr", filter: isMode("rail"), paint: { "line-color": "#A6192E", "line-width": w(3, 6) } });
  map.addLayer({ id: "tr-rail", type: "line", source: "tr", filter: isMode("rail"), paint: { "line-color": "#ffffff", "line-width": w(1, 2.2), "line-dasharray": [3, 3] } });
  for (const m of ["monorail", "tram", "metro"]) {
    map.addLayer({ id: `tr-${m}-casing`, type: "line", source: "tr", filter: isMode(m), layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": dark ? "#0b0f26" : "#ffffff", "line-width": m === "metro" ? w(5, 12) : w(4, 9) } });
    map.addLayer({ id: `tr-${m}`, type: "line", source: "tr", filter: isMode(m), layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ["coalesce", ["get", "color"], MODE_COLOR[m]], "line-width": m === "metro" ? w(3, 7.5) : w(2.2, 5) } });
  }
  map.addLayer({ id: "tr-hi", type: "line", source: "tr", filter: ["==", ["get", "id"], "__none__"], layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": lineCol, "line-width": w(4, 9), "line-opacity": 0.95 } });
  map.addLayer({ id: "tr-st", type: "circle", source: "tr", filter: ["==", ["get", "kind"], "station"],
    paint: { "circle-radius": w(2.5, 6.5), "circle-color": "#ffffff", "circle-stroke-width": w(1.4, 2.6),
      "circle-stroke-color": ["case", ["in", "metro", ["get", "modes"]], "#1d2550", ["in", "tram", ["get", "modes"]], "#F47922", "#1f9bc4"] } });
  map.addLayer({ id: "tr-st-label", type: "symbol", source: "tr", filter: ["==", ["get", "kind"], "station"], minzoom: 12,
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.1], "text-anchor": "top", "text-optional": true },
    paint: { "text-color": dark ? "#f3e6c8" : "#1d2550", "text-halo-color": dark ? "#0b0f26" : "#ffffff", "text-halo-width": 1.4 } });

  const lineLayers = ["tr-bus", "tr-ferry", "tr-rail-base", "tr-monorail", "tr-tram", "tr-metro"];
  const pop = new ml.Popup({ closeButton: false, closeOnClick: false, className: "tr-pop", maxWidth: "280px" });
  const label = p => p.kind === "station"
    ? `<b>${esc(p.name)}</b><div class="small">${esc(JSON.parse(p.lines || "[]").join(" · ") || "")}</div>`
    : `<b>${esc(modeLabel(p.mode))} ${esc(p.ref || "")}</b>${p.name ? `<div class="small">${esc(p.name)}</div>` : ""}`;
  map.on("mousemove", e => {
    const f = map.queryRenderedFeatures(e.point, { layers: ["tr-st", ...lineLayers].filter(l => map.getLayer(l)) })[0];
    map.getCanvas().style.cursor = f ? "pointer" : "";
    if (!f) { pop.remove(); map.setFilter("tr-hi", ["==", ["get", "id"], "__none__"]); return; }
    if (f.properties.id) map.setFilter("tr-hi", ["==", ["get", "id"], f.properties.id]);
    pop.setLngLat(e.lngLat).setHTML(label(f.properties)).addTo(map);
  });
  map.on("mouseout", () => pop.remove());
  applyVisibility();
  search();
}

const modeLabel = m => ({ metro: "Metro", tram: "Tram", monorail: "Monorail", rail: "Etihad Rail", ferry: "Ferry", bus: "Bus" })[m] || m;

function applyVisibility() {
  if (!map?.getLayer("tr-bus")) return;
  const vis = m => (shown.has(m) ? "visible" : "none");
  for (const m of ["bus", "ferry", "monorail", "tram", "metro"]) {
    for (const id of [`tr-${m}`, `tr-${m}-casing`]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis(m));
  }
  for (const id of ["tr-rail", "tr-rail-base"]) map.setLayoutProperty(id, "visibility", vis("rail"));
}

async function switchCity(c) {
  if (c === city) return;
  city = c;
  $$("#tr-city [data-city]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.city === c)));
  facts();
  if (!map) return;
  const fc = await load(c);
  map.getSource("tr").setData(fc);
  map.setPaintProperty("tr-bus", "line-opacity", isDark() ? 0.55 : (c === "dxb" ? 0.3 : 0.5));
  map.flyTo({ center: fc.meta.center, zoom: fc.meta.zoom, pitch: 0, bearing: 0, duration: reduce() ? 0 : 1600 });
  search();
}

function search() {
  const input = $("#tr-q"), res = $("#tr-res");
  if (!input) return;
  const fc = data[city];
  input.value = ""; res.innerHTML = "";
  input.oninput = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { res.innerHTML = ""; return; }
    const hits = fc.features.filter(f => f.properties.mode && ((f.properties.ref || "").toLowerCase() === q || (f.properties.ref || "").toLowerCase().startsWith(q) || (f.properties.name || "").toLowerCase().includes(q))).slice(0, 8);
    res.innerHTML = hits.map((f, i) => `<button data-i="${i}"><i style="background:${f.properties.color || MODE_COLOR[f.properties.mode]}"></i><b>${esc(modeLabel(f.properties.mode))} ${esc(f.properties.ref)}</b><span>${esc(f.properties.name || "")}</span></button>`).join("")
      || `<div class="small muted" style="padding:6px">No line matches.</div>`;
    $$("#tr-res [data-i]").forEach(b => b.addEventListener("click", () => {
      const f = hits[+b.dataset.i];
      if (f.properties.id) map.setFilter("tr-hi", ["==", ["get", "id"], f.properties.id]);
      const pts = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
      const bb = pts.reduce((b, p) => [[Math.min(b[0][0], p[0]), Math.min(b[0][1], p[1])], [Math.max(b[1][0], p[0]), Math.max(b[1][1], p[1])]], [[180, 90], [-180, -90]]);
      map.fitBounds(bb, { padding: 60, duration: reduce() ? 0 : 1200, maxZoom: 14 });
    }));
  };
}

function facts() {
  const t = stateRef?.data?.transport || {};
  const el = $("#tr-facts");
  if (!el) return;
  if (city === "dxb") {
    const bus = t.dubai_bus?.fare_aed || {};
    el.innerHTML = `<h4>Getting around Dubai</h4><ul>
      <li><b>nol card</b> for metro, tram, bus and water bus; three free transfers within 30 minutes. Buses take nol only, no cash.</li>
      <li><b>Metro</b> Red and Green lines, about 05:00–midnight (to 01:00 on Friday night; from 08:00 on Sunday). Fares by zone: AED ${bus.tier_1 ?? 3} / ${bus.tier_2 ?? 5} / ${bus.tier_3 ?? 7.5}; Gold class costs double.</li>
      <li><b>Tram</b> along Al Sufouh and Dubai Marina, linking with the metro at DMCC and Dubai Marina, and with the Palm Monorail.</li>
      <li><b>Abra</b> across the Creek: AED 1 (traditional) or AED 2 (modern), about 07:00–23:50.</li>
      <li><b>Etihad Rail</b> from Al Yalayis (Jumeirah Golf Estates) to Abu Dhabi and Fujairah since 2026; feeder bus F38 links it to the metro.</li></ul>
      <p class="small muted">Lines: RTA Dubai GTFS (network of August 2025, Dubai Open Data licence). Fares and hours from Visit Dubai and the press; check RTA before you travel.</p>`;
  } else {
    const f = t.abu_dhabi_bus?.fare_aed || {};
    el.innerHTML = `<h4>Getting around Abu Dhabi</h4><ul>
      <li><b>Hafilat card</b> on every city bus: tap on and off. AED ${f.boarding ?? 2} boarding + ${Math.round((f.per_km ?? 0.05) * 100)} fils per km, capped at AED ${f.max_per_journey ?? 5} per journey, with free transfers.</li>
      <li><b>Passes</b>: 7 days AED 35, 30 days AED 95 (city and suburbs, not intercity).</li>
      <li><b>No metro</b>: buses, taxis and ride-hailing do the work. Water buses link the islands.</li>
      <li><b>To Dubai</b>: Etihad Rail from Mohamed bin Zayed City, or intercity bus E100/E101 (about 2 h).</li></ul>
      <p class="small muted">Lines: ITC Abu Dhabi public GTFS feed, network of 2022 — routes have changed since, so check the Darbi app or itc.gov.ae.</p>`;
  }
}
