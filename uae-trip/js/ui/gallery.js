// Rihla — 3D gallery: landmark and heritage models (three.js) and terrain views (MapLibre), one viewer at a time.
import { $, $$, esc, icons, toast, store } from "../util.js";
import { setupAtlas, select as atlasSelect, atlasReady } from "./atlas.js";

let items = [], current = null, filter = "all";
const isDark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const GROUPS = [["all", "All"], ["landmark", "Landmarks"], ["heritage", "Heritage"], ["nature", "Mountains, desert & coast"]];

export async function setupGallery(state) {
  const grid = $("#g-grid");
  if (!grid) return;
  try { items = await (await fetch("data/gallery.json")).json(); } catch { $("#gallery").hidden = true; return; }
  $("#g-filters").innerHTML = GROUPS.filter(([k]) => k === "all" || items.some(i => i.group === k)).map(([k, l]) => `<button class="chip${k === "all" ? " on" : ""}" data-g="${k}">${esc(l)}</button>`).join("");
  $$("#g-filters [data-g]").forEach(b => b.addEventListener("click", () => {
    filter = b.dataset.g; $$("#g-filters .chip").forEach(x => x.classList.toggle("on", x === b)); render(state);
  }));
  render(state);
  setupAtlas(items, it => open(it, state), it => addMust(state, it));
  const dlg = $("#g-dialog");
  dlg.addEventListener("close", () => { current?.destroy(); current = null; $("#g-view").innerHTML = ""; if (location.hash.startsWith("#g=")) history.replaceState(null, "", location.pathname + location.search); });
  $("#g-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  // deep link: #g=<id>
  const m = location.hash.match(/^#g=([\w-]+)/);
  if (m) { const it = items.find(x => x.id === m[1]); if (it) open(it, state); }
  window.addEventListener("rihla-open-gallery", e => { const it = items.find(x => x.id === e.detail || x.poi === e.detail); if (it) open(it, state); });
}

function addMust(state, it) {
  const poi = it.poi ? state.data.poisById.get(it.poi) : null;
  if (!poi) return;
  const r = state.req;
  if (!r.mustSee.includes(poi.id)) r.mustSee.push(poi.id);
  store.set("req", r); window.dispatchEvent(new Event("rihla-req"));
  toast(`${poi.name.split(/\s[—–-]\s|\s\(/)[0]} added to your must-see list.`);
}

// which place ids have a 3D item (Explore shows a "3D" button for them)
export const galleryFor = poiId => items.find(x => x.poi === poiId);

function render(state) {
  const list = items.filter(x => filter === "all" || x.group === filter);
  $("#g-grid").innerHTML = list.map(x => `
    <button class="g-card" data-id="${x.id}" aria-label="Open the 3D view of ${esc(x.title)}">
      <span class="g-img">${x.poster ? `<img src="${esc(x.poster)}" alt="" loading="lazy">` : ""}<span class="g-badge"><i data-lucide="${x.kind === "model" ? "box" : "mountain"}"></i>${x.kind === "model" ? "3D model" : "3D terrain"}</span></span>
      <span class="g-txt"><b>${esc(x.title)}</b><span class="muted small">${esc(x.where)}</span></span>
    </button>`).join("");
  icons();
  // on the map when it is there; otherwise straight into the close-up viewer
  $$("#g-grid [data-id]").forEach(b => b.addEventListener("click", () => {
    if (atlasReady()) { $("#g-map").scrollIntoView({ behavior: reduce() ? "auto" : "smooth", block: "center" }); atlasSelect(b.dataset.id); }
    else open(items.find(x => x.id === b.dataset.id), state);
  }));
}

async function open(it, state) {
  const dlg = $("#g-dialog");
  current?.destroy(); current = null;
  const poi = it.poi ? state.data.poisById.get(it.poi) : null;
  $("#g-title").textContent = it.title;
  $("#g-where").textContent = it.where;
  $("#g-caption").textContent = it.caption;
  $("#g-note").innerHTML = it.note ? `<i data-lucide="info"></i><span>${esc(it.note)}</span>` : "";
  $("#g-note").hidden = !it.note;
  const c = it.credit;
  $("#g-credit").innerHTML = it.kind === "model"
    ? `Model: <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a> by <a href="${esc(c.author_url)}" target="_blank" rel="noopener">${esc(c.author)}</a>, <a href="${esc(c.license_url)}" target="_blank" rel="noopener">${esc(c.license)}</a>. Compressed for the web; otherwise unchanged.`
    : `Imagery: <a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025), <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>. Relief: AWS Terrain Tiles, heights ×${it.view.exaggeration || 1.5}.`;
  const acts = [];
  if (poi) {
    acts.push(`<button class="btn btn-gold btn-sm" id="g-must"><i data-lucide="plus"></i> Add to my must-see</button>`);
    acts.push(`<button class="btn btn-ghost btn-sm" id="g-explore"><i data-lucide="compass"></i> Opening hours & prices</button>`);
  }
  $("#g-actions").innerHTML = acts.join("");
  $("#g-must")?.addEventListener("click", () => addMust(state, it));
  $("#g-explore")?.addEventListener("click", () => {
    dlg.close();
    const q = $("#ex-q"); if (q) { q.value = poi.name.split(/\s[—–-]\s|\s\(/)[0]; q.dispatchEvent(new Event("input")); }
    $("#explore")?.scrollIntoView({ behavior: reduce() ? "auto" : "smooth" });
  });
  icons();
  if (!dlg.open) dlg.showModal();
  history.replaceState(null, "", `#g=${it.id}`);
  const view = $("#g-view");
  delete view.dataset.ready;
  view.innerHTML = `<div class="g-loading"><span class="spinner"></span> <span id="g-pct">Loading the 3D view…</span></div>`;
  try {
    current = it.kind === "model" ? await mountModel(view, it) : await mountTerrain(view, it);
    view.__ctl = current;
    view.dataset.ready = "1";
  } catch (e) {
    view.innerHTML = `<div class="g-loading">3D view unavailable (${esc(e.message)}).${it.poster ? `<img src="${esc(it.poster)}" alt="">` : ""}</div>`;
  }
}

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

// ------------------------------------------------------------------ models (three.js)
async function mountModel(view, it) {
  if (!webglOK()) throw new Error("this browser has no WebGL");
  const T = await import("../../vendor/three/three-rihla.min.js");
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = it.view?.exposure || 1.0;
  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
  const sun = new T.DirectionalLight(0xfff1d6, 1.6); sun.position.set(3, 5, 2);
  scene.add(sun, new T.HemisphereLight(0xffe9c4, 0x3a2a20, 0.6));
  const camera = new T.PerspectiveCamera(35, 1, 0.01, 1000);

  const loader = new T.GLTFLoader();
  loader.setMeshoptDecoder(T.MeshoptDecoder);
  const pct = $("#g-pct");
  const gltf = await new Promise((res, rej) => loader.load(it.model, res, e => {
    if (pct && e.total) pct.textContent = `Loading the 3D model… ${Math.round(100 * e.loaded / e.total)}% of ${(e.total / 1e6).toFixed(1)} MB`;
  }, () => rej(new Error("the model could not be loaded"))));
  const root = gltf.scene;
  if (it.view?.rotateX) root.rotation.x = it.view.rotateX * Math.PI / 180;
  if (it.view?.rotateY) root.rotation.y = it.view.rotateY * Math.PI / 180;
  if (it.view?.rotateZ) root.rotation.z = it.view.rotateZ * Math.PI / 180;
  // plain white, untextured models wash out under the environment light: give them a warm stone tone
  // (unlit ones get no shading at all, so they are swapped for a lit material)
  root.traverse(o => {
    if (!o.isMesh) return;
    o.material = [].concat(o.material).map(m => {
      if (m.map || !m.color || m.color.r < 0.9 || m.color.g < 0.9 || m.color.b < 0.9) return m;
      const lit = new T.MeshStandardMaterial({ color: 0xdccbab, roughness: 0.8, metalness: 0, side: m.side, flatShading: true });
      m.dispose(); return lit;
    });
    if (o.material.length === 1) o.material = o.material[0];
  });
  // centre on the ground and scale to a standard size. The box comes from sampled vertices (2nd-98th percentile),
  // so stray helper objects left in some downloads do not throw the framing off.
  root.updateMatrixWorld(true);
  const robustBox = () => {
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
  };
  let box = robustBox();
  const size = box.getSize(new T.Vector3()), centre = box.getCenter(new T.Vector3());
  const s = 2 / Math.max(size.x, size.y, size.z);
  root.scale.multiplyScalar(s);
  root.position.set(-centre.x * s, -box.min.y * s, -centre.z * s);
  scene.add(root);
  root.updateMatrixWorld(true);
  box = robustBox();
  const sph = box.getBoundingSphere(new T.Sphere());

  view.innerHTML = "";
  view.appendChild(renderer.domElement);
  const tools = document.createElement("div");
  tools.className = "g-tools";
  tools.innerHTML = `<button class="btn btn-ghost btn-sm" data-spin aria-pressed="${!reduce()}"><i data-lucide="rotate-3d"></i> Turn</button><button class="btn btn-ghost btn-sm" data-reset><i data-lucide="locate"></i> Reset</button>`;
  view.appendChild(tools);
  icons();

  const controls = new T.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.enablePan = false;
  controls.autoRotate = !reduce(); controls.autoRotateSpeed = 1.1;
  const v0 = it.view || {};
  // fit the model in the narrower of the two view angles (portrait phones are narrow)
  const fitDist = () => {
    const r = view.getBoundingClientRect(), aspect = r.width && r.height ? r.width / r.height : 1.3;
    const v = camera.fov * Math.PI / 180, h = 2 * Math.atan(Math.tan(v / 2) * aspect);
    return sph.radius / Math.sin(Math.min(v, h) / 2) * (v0.distance || 1.05) * (aspect < 1 ? 1.15 : 1);
  };
  let dist = fitDist();
  controls.minDistance = dist * 0.25; controls.maxDistance = dist * 2.6;
  controls.maxPolarAngle = v0.maxPolar ? v0.maxPolar * Math.PI / 180 : Math.PI * 0.52;
  const home = () => {
    dist = fitDist(); controls.maxDistance = Math.max(controls.maxDistance, dist * 1.5);
    const pol = (v0.polar ?? 68) * Math.PI / 180, az = (v0.azimuth ?? 30) * Math.PI / 180;
    controls.target.set(0, sph.center.y * (v0.targetY ?? 1), 0);
    camera.position.set(Math.sin(pol) * Math.sin(az) * dist, controls.target.y + Math.cos(pol) * dist, Math.sin(pol) * Math.cos(az) * dist);
    camera.near = dist / 200; camera.far = dist * 20; camera.updateProjectionMatrix();
    controls.update();
  };
  home();
  tools.querySelector("[data-spin]").addEventListener("click", e => { controls.autoRotate = !controls.autoRotate; e.currentTarget.setAttribute("aria-pressed", String(controls.autoRotate)); });
  tools.querySelector("[data-reset]").addEventListener("click", home);

  let alive = true;
  const resize = () => { const r = view.getBoundingClientRect(); if (!r.width) return; renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); };
  const ro = new ResizeObserver(resize); ro.observe(view); resize();
  const loop = () => { if (!alive) return; controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); };
  loop();
  return {
    destroy() {
      alive = false; ro.disconnect(); controls.dispose();
      root.traverse(o => { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose(); }); });
      scene.environment?.dispose(); pmrem.dispose(); renderer.dispose(); renderer.forceContextLoss();
    },
  };
}

// ------------------------------------------------------------------ terrain views (MapLibre)
async function mountTerrain(view, it) {
  const mod = await import("./map3d.js");
  if (!mod.webglOK()) throw new Error("this browser has no WebGL");
  view.innerHTML = "";
  return mod.mountScene(view, it.view);
}

