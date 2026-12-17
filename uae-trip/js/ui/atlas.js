// Rihla — the 3D atlas: every gallery item on one satellite map of the Emirates. Choosing one flies there;
// models stand at their real place and size (three.js inside MapLibre), landscapes get their own camera.
import { $, $$, esc, icons } from "../util.js";

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const narrow = () => matchMedia("(max-width: 700px)").matches;
const OVERVIEW_WIDE = { center: [55.0, 24.55], zoom: 6.9, pitch: 48, bearing: -12 };
const OVERVIEW_NARROW = { center: [55.2, 24.6], zoom: 6.0, pitch: 40, bearing: -12 };
const ov = () => (narrow() ? OVERVIEW_NARROW : OVERVIEW_WIDE);
const CITIES = [["Abu Dhabi", 54.37, 24.47], ["Dubai", 55.27, 25.2], ["Sharjah", 55.42, 25.35], ["Ajman", 55.47, 25.41], ["Umm Al Quwain", 55.6, 25.55],
  ["Ras Al Khaimah", 55.95, 25.79], ["Fujairah", 56.33, 25.12], ["Al Ain", 55.76, 24.21], ["Liwa", 53.8, 23.12]];

let map = null, ml = null, T = null, layer = null, spin = null, selected = null, hooks = {};
const pins = [];   // {it, marker, el}
const MIN_SHOWN = 60;   // tiny finds are shown enlarged to this size (metres)
const shownSize = it => Math.max(it.size_m || 0, MIN_SHOWN);

export function setupAtlas(items, onCloseUp, onMust) {
  const el = $("#g-map");
  if (!el) return;
  hooks = { items, onCloseUp, onMust };
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); init().catch(e => { el.innerHTML = `<div class="empty">The 3D map could not load (${esc(e.message)}). The gallery below still works.</div>`; }); } }, { rootMargin: "250px" });
  io.observe(el);
}

export function atlasReady() { return !!map; }

async function init() {
  const mod = await import("./map3d.js");
  if (!mod.webglOK()) throw new Error("this browser has no WebGL");
  [ml, T] = await Promise.all([mod.lib(), import("../../vendor/three/three-rihla.min.js")]);
  const el = $("#g-map"); el.innerHTML = "";
  map = new ml.Map({
    container: el, style: mod.satStyle(), ...ov(), maxPitch: 80, cooperativeGestures: true,
    attributionControl: { compact: true, customAttribution: 'Relief: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>' },
  });
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new ml.FullscreenControl(), "top-right");
  await mod.ready(map);
  map.addSource("dem", { type: "raster-dem", tiles: [mod.DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  map.addSource("dem-hs", { type: "raster-dem", tiles: [mod.DEM], encoding: "terrarium", tileSize: 256, maxzoom: 13 });
  map.addLayer({ id: "hills", type: "hillshade", source: "dem-hs", paint: { "hillshade-exaggeration": 0.3, "hillshade-shadow-color": "#2a1a10", "hillshade-highlight-color": "#fff6e0" } });
  map.setTerrain({ source: "dem", exaggeration: 1.5 });
  try { map.setSky({ "sky-color": "#2a3a78", "horizon-color": "#f0b27a", "fog-color": "#f6dcae", "sky-horizon-blend": 0.55, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.2 }); } catch { /* */ }
  layer = modelLayer(); map.addLayer(layer);

  for (const [name, lon, lat] of CITIES) {
    const e = document.createElement("div"); e.className = "at-city"; e.textContent = name;
    new ml.Marker({ element: e }).setLngLat([lon, lat]).addTo(map);
  }
  for (const it of hooks.items) {
    const e = document.createElement("button");
    e.type = "button"; e.className = "at-pin"; e.dataset.id = it.id; e.setAttribute("aria-label", `${it.title}, ${it.where}`);
    e.innerHTML = `<span class="at-leader"></span><span class="at-ph"><img src="${esc(it.poster)}" alt=""></span><span class="at-lb">${esc(it.title)}</span>`;
    e.addEventListener("click", ev => { ev.stopPropagation(); select(it.id); });
    const marker = new ml.Marker({ element: e, anchor: "bottom" }).setLngLat(it.pos).addTo(map);
    pins.push({ it, marker, el: e });
  }
  let queued = false;
  const relayout = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; declutter(); }); } };
  map.on("move", relayout); map.on("resize", relayout); declutter();
  for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart", "wheel", "touchstart"]) map.on(ev, e => { if (e.originalEvent) stopSpin(); });
  panel(null);
}

// ------------------------------------------------------------------ selection
export async function select(id) {
  if (!map) return;
  const it = hooks.items.find(x => x.id === id);
  if (!it) return;
  selected = it; stopSpin();
  $$("#g-map .at-pin").forEach(p => p.classList.toggle("on", p.dataset.id === id));
  declutter();
  panel(it);
  const dur = reduce() ? 0 : 3800;
  const tv = it.kind === "terrain" ? it.view : it.atlas_view;
  if (tv) {
    layer.clear();
    if (map.setCenterClampedToGround) map.setCenterClampedToGround(true);
    map.setTerrain({ source: "dem", exaggeration: tv.exaggeration || 1.5 });
    map.flyTo({ center: tv.center, zoom: tv.zoom, pitch: tv.pitch, bearing: tv.bearing, duration: dur, essential: true });
  } else {
    map.setTerrain({ source: "dem", exaggeration: 1.0 });
    const lat = it.pos[1], c = map.getContainer(), h = Math.min(c.clientHeight || 600, (c.clientWidth || 800) * 0.9);
    // zoom so the object spans about 45% of the view (the narrower side on phones)
    const mpp = shownSize(it) / (0.45 * h);
    const zoom = Math.min(21.5, Math.log2(156543.03 * Math.cos(lat * Math.PI / 180) / mpp));
    // tall towers: aim the camera at mid-height instead of the ground
    const tall = it.size_m > 500;
    if (map.setCenterClampedToGround) map.setCenterClampedToGround(!tall);
    map.flyTo({ center: it.pos, zoom: tall ? zoom - 1.25 : zoom, pitch: tall ? 64 : 62, bearing: (it.view?.azimuth ?? 30) - 180,
      ...(tall ? { elevation: it.size_m * 0.45 } : {}), duration: dur, essential: true });
    layer.load(it).catch(e => { $("#at-status") && ($("#at-status").textContent = `The model could not load (${e.message}).`); });
  }
  map.once("moveend", () => { if (selected === it) startSpin(); });
}

export function overview() {
  if (!map) return;
  selected = null; stopSpin(); layer.clear();
  if (map.setCenterClampedToGround) map.setCenterClampedToGround(true);
  $$("#g-map .at-pin").forEach(p => p.classList.remove("on"));
  declutter();
  map.setTerrain({ source: "dem", exaggeration: 1.5 });
  map.flyTo({ ...ov(), duration: reduce() ? 0 : 3000, essential: true });
  panel(null);
}

// Pins that would overlap are fanned out around their spot, each with a thin line back to its true place.
function declutter() {
  const R = narrow() ? 34 : 44, placed = [];
  for (const p of pins) {
    if (p.it === selected) { p.el.style.visibility = "hidden"; continue; }
    p.el.style.visibility = "";
    const pt = map.project(p.it.pos);
    let off = [0, 0];
    const free = (x, y) => placed.every(q => Math.hypot(q[0] - x, q[1] - y) > R);
    if (!free(pt.x, pt.y)) {
      search: for (const ring of [1, 2, 3]) for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + k * Math.PI / 5 + ring * 0.3, dx = Math.cos(a) * R * ring * 0.95, dy = Math.sin(a) * R * ring * 0.95;
        if (free(pt.x + dx, pt.y + dy)) { off = [dx, dy]; break search; }
      }
    }
    placed.push([pt.x + off[0], pt.y + off[1]]);
    p.marker.setOffset(off);
    const L = p.el.querySelector(".at-leader"), len = Math.hypot(off[0], off[1]);
    L.style.width = `${len}px`; L.style.display = len > 1 ? "" : "none";
    L.style.transform = `rotate(${Math.atan2(-off[1], -off[0])}rad)`;
  }
}

function startSpin() {
  if (reduce()) return;
  let last = performance.now();
  const tick = now => { if (!spin) return; map.setBearing(map.getBearing() + (now - last) * 0.006); last = now; spin = requestAnimationFrame(tick); };
  spin = requestAnimationFrame(tick);
}
function stopSpin() { if (spin) cancelAnimationFrame(spin); spin = null; }

function panel(it) {
  const p = $("#g-panel");
  if (!p) return;
  if (!it) {
    p.innerHTML = `<h3>Fifteen places in 3D</h3><p class="small">Choose a picture on the map or below. Landmarks and heritage sites stand where they really are, at their real size; landscapes open with a slow flight around them.</p>
      <p class="small muted">Drag to pan, right-drag or two fingers to turn and tilt, Ctrl + scroll to zoom.</p>`;
    return;
  }
  const c = it.credit;
  p.innerHTML = `<button class="at-back" id="at-back"><i data-lucide="arrow-left"></i> Whole map</button>
    <h3>${esc(it.title)}</h3><div class="small muted">${esc(it.where)}${it.approx ? " · position approximate" : ""}</div>
    <p class="small">${esc(it.caption)}</p>
    ${it.note ? `<p class="g-note small"><i data-lucide="info"></i><span>${esc(it.note)}</span></p>` : ""}
    <div class="g-actions">${it.kind === "model" ? `<button class="btn btn-gold btn-sm" id="at-close"><i data-lucide="box"></i> Close-up viewer</button>` : ""}
      ${it.poi ? `<button class="btn btn-ghost btn-sm" id="at-must"><i data-lucide="plus"></i> Must-see</button>` : ""}</div>
    <div class="small muted" id="at-status"></div>
    <p class="small muted">${it.kind === "model"
      ? `Model: <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a> by <a href="${esc(c.author_url)}" target="_blank" rel="noopener">${esc(c.author)}</a>, <a href="${esc(c.license_url)}" target="_blank" rel="noopener">${esc(c.license)}</a>. ${it.atlas_view ? "On the map you see the real rock in the terrain; the drone scan is in the close-up viewer." : it.size_m >= MIN_SHOWN ? `Shown at its real size, about ${it.size_m} m.` : `About ${it.size_m} m in reality; shown ${Math.round(MIN_SHOWN / it.size_m)}× larger so you can see it from the air.`}`
      : `Imagery: EOxCloudless 2025 (CC BY-NC-SA 4.0). Heights ×${it.view.exaggeration || 1.5}.`}</p>`;
  icons();
  $("#at-back").addEventListener("click", overview);
  $("#at-close")?.addEventListener("click", () => hooks.onCloseUp(it));
  $("#at-must")?.addEventListener("click", () => hooks.onMust(it));
}

// ------------------------------------------------------------------ a three.js model inside the map
function modelLayer() {
  let renderer, scene, camera, root = null, item = null, scale = 1, token = 0;
  const lights = () => {
    scene.add(new T.HemisphereLight(0xfff1d6, 0x4a3020, 1.6));
    const sun = new T.DirectionalLight(0xffe2b0, 2.2); sun.position.set(-0.6, 1, 0.5); scene.add(sun);
  };
  const disposeRoot = () => {
    if (!root) return;
    scene.remove(root);
    root.traverse(o => { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose?.(); }); });
    root = null;
  };
  return {
    id: "atlas-model", type: "custom", renderingMode: "3d",
    onAdd(m, gl) {
      camera = new T.Camera(); scene = new T.Scene(); lights();
      renderer = new T.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.outputColorSpace = T.SRGBColorSpace;
    },
    render(gl, args) {
      if (!root || !item) return;
      const alt = groundUnder(item);
      const mc = ml.MercatorCoordinate.fromLngLat(item.pos, alt);
      const s = mc.meterInMercatorCoordinateUnits() * scale;
      const l = new T.Matrix4().makeTranslation(mc.x, mc.y, mc.z).scale(new T.Vector3(s, -s, s)).multiply(new T.Matrix4().makeRotationX(Math.PI / 2));
      camera.projectionMatrix = new T.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(l);
      renderer.resetState();
      renderer.render(scene, camera);
    },
    clear() { token++; disposeRoot(); item = null; map?.triggerRepaint(); },
    async load(it) {
      const my = ++token;
      disposeRoot(); item = null;
      const st = $("#at-status"); if (st) st.innerHTML = `<span class="spinner"></span> Loading the model…`;
      const loader = new T.GLTFLoader(); loader.setMeshoptDecoder(T.MeshoptDecoder);
      const gltf = await new Promise((res, rej) => loader.load(it.model, res, e => {
        if (st && e.total) st.innerHTML = `<span class="spinner"></span> Loading the model… ${Math.round(100 * e.loaded / e.total)}%`;
      }, () => rej(new Error("download failed"))));
      if (my !== token) return;
      const r = gltf.scene;
      // white untextured models: a lit stone tone, as in the close-up viewer
      r.traverse(o => { if (!o.isMesh) return; o.material = [].concat(o.material).map(m => (m.map || !m.color || m.color.r < 0.9 || m.color.g < 0.9 || m.color.b < 0.9) ? m
        : new T.MeshStandardMaterial({ color: 0xdccbab, roughness: 0.8, metalness: 0, flatShading: true, side: m.side })); if (o.material.length === 1) o.material = o.material[0]; });
      r.updateMatrixWorld(true);
      const box = robustBox(r);
      const size = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
      const holder = new T.Group();
      r.position.set(-c.x, -box.min.y, -c.z);
      holder.add(r);
      if (it.view?.rotateY) holder.rotation.y = it.view.rotateY * Math.PI / 180;
      scale = shownSize(it) / Math.max(size.x, size.y, size.z);
      root = holder; item = it; scene.add(root);
      if (st) st.textContent = "";
      map.triggerRepaint();
    },
  };
}

// Ground height under a model: the lowest terrain point around its footprint, so scans that include their own
// ground meet the relief at the edges instead of floating above it.
function groundUnder(it) {
  const r = shownSize(it) / 2, lat = it.pos[1];
  const dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180));
  let lo = Infinity;
  for (const [a, b] of [[0, 0], [dLon, 0], [-dLon, 0], [0, dLat], [0, -dLat], [dLon * 0.7, dLat * 0.7], [-dLon * 0.7, -dLat * 0.7], [dLon * 0.7, -dLat * 0.7], [-dLon * 0.7, dLat * 0.7]]) {
    const e = map.queryTerrainElevation([it.pos[0] + a, it.pos[1] + b]);
    if (e !== null && e !== undefined && e < lo) lo = e;
  }
  return Number.isFinite(lo) ? lo : 0;
}

function robustBox(root) {
  const xs = [], ys = [], zs = [], v = new T.Vector3();
  let total = 0;
  root.traverse(o => { if (o.isMesh) total += o.geometry.attributes.position.count; });
  const step = Math.max(1, Math.floor(total / 30000));
  root.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); xs.push(v.x); ys.push(v.y); zs.push(v.z); }
  });
  const q = (a, f) => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.floor(f * (a.length - 1))))]; };
  return new T.Box3(new T.Vector3(q(xs, 0.02), q(ys, 0.01), q(zs, 0.02)), new T.Vector3(q(xs, 0.98), q(ys, 0.99), q(zs, 0.98)));
}
