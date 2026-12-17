// Rihla — the hero's 3D relief of the UAE (three.js), seen through the arch.
// Loaded lazily after first paint; the SVG scene stays if WebGL is missing or anything fails.
// Data: site/data/terrain.png (R,G = elevation + offset, B = class: 0 sea, 1 other land, 2..8 emirate) + terrain.json.

const EM_KEY = { auh: "abu-dhabi", dxb: "dubai", shj: "sharjah", ajm: "ajman", uaq: "umm-al-quwain", rak: "ras-al-khaimah", fuj: "fujairah" };
const SX = 10;                 // scene width (west-east)
const EXAG = 11;               // vertical exaggeration
const SEA_Y = -0.012;

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}
const isDark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";

export async function initHero3D() {
  const art = document.querySelector(".hero-art");
  if (!art || !webglOK()) return;
  let T, OrbitControls, meta, px, sat;
  try {
    [T, meta, px, sat] = await Promise.all([
      import("../../vendor/three/three-rihla.min.js"),
      fetch("data/terrain.json").then(r => r.json()),
      loadPixels("data/terrain.png"),
      // satellite colour for the land and sea; the painted palette is the fallback
      fetch("data/terrain_sat.webp").then(r => r.ok ? r.blob() : null).then(b => b ? createImageBitmap(b, { imageOrientation: "flipY" }) : null).catch(() => null),
    ]);
    OrbitControls = T.OrbitControls;
  } catch (e) { console.warn("3D hero unavailable:", e.message); return; }
  build(art, T, OrbitControls, meta, px, sat);
}

async function loadPixels(url) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, bmp.width, bmp.height);
}

function build(art, T, OrbitControls, meta, px, sat) {
  const [LON0, LAT0, LON1, LAT1] = meta.bbox;
  const small = matchMedia("(max-width: 700px)").matches || (navigator.hardwareConcurrency || 8) <= 4;
  const step = small ? 2 : 1;
  const GW = Math.floor((meta.w - 1) / step) + 1, GH = Math.floor((meta.h - 1) / step) + 1;
  const SZ = SX * meta.h / meta.w;
  const yPerM = (SX / ((LON1 - LON0) * 101000)) * EXAG;

  // grid samples
  const elev = new Float32Array(meta.w * meta.h), cls = new Uint8Array(meta.w * meta.h);
  for (let i = 0; i < meta.w * meta.h; i++) {
    elev[i] = px.data[i * 4] * 256 + px.data[i * 4 + 1] - meta.elev_offset;
    cls[i] = px.data[i * 4 + 2];
  }
  const xOf = lon => (lon - LON0) / (LON1 - LON0) * SX - SX / 2;
  const zOf = lat => (LAT1 - lat) / (LAT1 - LAT0) * SZ - SZ / 2;
  const heightAt = (lon, lat) => {
    const gx = (lon - LON0) / (LON1 - LON0) * meta.w - 0.5, gy = (LAT1 - lat) / (LAT1 - LAT0) * meta.h - 0.5;
    const i = Math.max(0, Math.min(meta.w - 2, Math.floor(gx))), j = Math.max(0, Math.min(meta.h - 2, Math.floor(gy)));
    const fx = Math.min(1, Math.max(0, gx - i)), fy = Math.min(1, Math.max(0, gy - j));
    const e = (a, b) => Math.max(0, elev[(j + b) * meta.w + i + a]);
    const h = e(0, 0) * (1 - fx) * (1 - fy) + e(1, 0) * fx * (1 - fy) + e(0, 1) * (1 - fx) * fy + e(1, 1) * fx * fy;
    return h * yPerM;
  };

  // ---- scene
  const wrap = document.createElement("div");
  wrap.className = "hero3d";
  wrap.innerHTML = `<canvas aria-label="3D relief map of the United Arab Emirates" role="img"></canvas><div class="hero3d-labels"></div><div class="hero3d-hint"><span class="hide-sm">Drag to turn · tap an emirate to explore it</span><span class="show-sm">Drag to turn</span></div>`;
  const canvas = wrap.querySelector("canvas"), labelBox = wrap.querySelector(".hero3d-labels");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene();
  scene.fog = new T.Fog(0x8a5468, 9.5, 17);   // dusk haze: the far edge of the land melts into the sky
  const camera = new T.PerspectiveCamera(34, 1, 0.05, 100);

  // terrain mesh
  const geo = new T.PlaneGeometry(SX, SZ, GW - 1, GH - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const vCls = new Uint8Array(GW * GH), vElev = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const k = j * GW + i, src = Math.min(meta.h - 1, j * step) * meta.w + Math.min(meta.w - 1, i * step);
    const e = elev[src], c = cls[src];
    vCls[k] = c; vElev[k] = e;
    pos.setY(k, c === 0 ? SEA_Y : Math.max(0, e) * yPerM);
  }
  geo.computeVertexNormals();
  const colors = new Float32Array(GW * GH * 3);
  geo.setAttribute("color", new T.BufferAttribute(colors, 3));
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.0 });
  if (sat) {
    const tex = new T.CanvasTexture(sat);
    tex.colorSpace = T.SRGBColorSpace; tex.flipY = false; tex.anisotropy = 4; tex.needsUpdate = true;
    mat.map = tex;
  }
  const terrain = new T.Mesh(geo, mat);
  scene.add(terrain);

  // lights
  const hemi = new T.HemisphereLight(0xffe2b8, 0x4a2d1c, 1.1);
  const sun = new T.DirectionalLight(0xffd29a, 2.4);
  sun.position.set(-6, 3.2, 3);
  scene.add(hemi, sun);

  // emirate outlines, draped
  const lineMat = new T.LineBasicMaterial({ color: 0xb0802a, transparent: true, opacity: 0.9 });
  const lines = new T.Group();
  for (const o of meta.outlines) {
    const pts = [];
    for (let k = 0; k < o.pts.length; k++) {
      const [lon, lat] = o.pts[k];
      pts.push(new T.Vector3(xOf(lon), heightAt(lon, lat) + 0.006, zOf(lat)));
      // densify long segments so the line follows the relief
      if (k < o.pts.length - 1) {
        const [lon2, lat2] = o.pts[k + 1];
        const n = Math.floor(Math.hypot(lon2 - lon, lat2 - lat) / 0.02);
        for (let s = 1; s < n; s++) { const a = s / n, lo = lon + (lon2 - lon) * a, la = lat + (lat2 - lat) * a; pts.push(new T.Vector3(xOf(lo), heightAt(lo, la) + 0.006, zOf(la))); }
      }
    }
    lines.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), lineMat));
  }
  scene.add(lines);

  // colours (theme-aware); a hovered emirate glows gold
  let hot = -1;
  const C = (h) => new T.Color(h);
  function paint() {
    const dark = isDark();
    const P = dark ? {
      seaS: C("#35587e"), seaD: C("#16204a"), sand: C("#c49a62"), dune: C("#a87a45"), rock: C("#75513a"), peak: C("#5a4034"),
      other: C("#5d5650"), otherHi: C("#47403a"), glow: C("#e8b65a"),
    } : {
      seaS: C("#6f9fb0"), seaD: C("#2a3a78"), sand: C("#f2d9a2"), dune: C("#e3b56c"), rock: C("#a86c3d"), peak: C("#6e4630"),
      other: C("#d9cdb8"), otherHi: C("#a99a86"), glow: C("#f0b54a"),
    };
    const t = new T.Color();
    if (sat) {
      // with imagery the vertex colour is a tint: the Emirates as they are, neighbours dimmed, the hovered emirate warmed
      const uae = dark ? 0.62 : 1.0, other = dark ? 0.34 : 0.62, sea = dark ? 0.5 : 0.95;
      for (let k = 0; k < GW * GH; k++) {
        const c = vCls[k];
        if (c === 0) t.setRGB(sea * 0.92, sea * 0.97, sea * 1.05);
        else if (c === 1) t.setRGB(other, other * 0.97, other * 0.95);
        else if (c - 2 === hot) t.setRGB(uae * 1.35, uae * 1.12, uae * 0.7);
        else t.setRGB(uae * 1.04, uae, uae * 0.94);
        colors[k * 3] = t.r; colors[k * 3 + 1] = t.g; colors[k * 3 + 2] = t.b;
      }
    } else for (let k = 0; k < GW * GH; k++) {
      const c = vCls[k], e = vElev[k];
      if (c === 0) {
        t.copy(P.seaS).lerp(P.seaD, Math.min(1, Math.max(0, -e) / 120));
      } else if (c === 1) {
        t.copy(P.other).lerp(P.otherHi, Math.min(1, e / 1400));
      } else {
        if (e < 250) t.copy(P.sand).lerp(P.dune, e / 250);
        else if (e < 900) t.copy(P.dune).lerp(P.rock, (e - 250) / 650);
        else t.copy(P.rock).lerp(P.peak, Math.min(1, (e - 900) / 900));
        if (c - 2 === hot) t.lerp(P.glow, 0.45);
      }
      colors[k * 3] = t.r; colors[k * 3 + 1] = t.g; colors[k * 3 + 2] = t.b;
    }
    geo.attributes.color.needsUpdate = true;
    lineMat.color.set(sat ? (dark ? 0xe8c372 : 0xfff1cc) : dark ? 0xe8c372 : 0x9a6c1e);
    hemi.color.set(dark ? 0x8fa0d8 : 0xffe2b8); hemi.groundColor.set(dark ? 0x1a1426 : 0x4a2d1c);
    hemi.intensity = dark ? 1.0 : 1.1;
    sun.color.set(dark ? 0xc8d2ff : 0xffd29a); sun.intensity = dark ? 1.9 : 2.4;
    scene.fog.color.set(dark ? 0x4a3a62 : 0x8a5468);
    need = true;
  }

  // labels: emirates (clickable) and landmarks
  const labels = [];
  meta.emirates.forEach((e, idx) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "h3-em"; b.textContent = e.name;
    b.title = `Explore ${e.name}`;
    b.addEventListener("mouseenter", () => { hot = idx; paint(); });
    b.addEventListener("mouseleave", () => { hot = -1; paint(); });
    b.addEventListener("focus", () => { hot = idx; paint(); });
    b.addEventListener("blur", () => { hot = -1; paint(); });
    b.addEventListener("click", () => {
      const key = EM_KEY[e.id];
      document.querySelector(`#ex-emirates [data-em="${key}"]`)?.click();
      document.getElementById("explore")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
    labelBox.appendChild(b);
    const [lon, lat] = e.label;
    labels.push({ el: b, v: new T.Vector3(xOf(lon), heightAt(lon, lat) + 0.05, zOf(lat)) });
  });
  for (const l of meta.landmarks) {
    const s = document.createElement("span");
    s.className = "h3-lm"; s.innerHTML = `<i></i><span>${l.name.replace(/[<>&]/g, "")}</span>`;
    labelBox.appendChild(s);
    labels.push({ el: s, v: new T.Vector3(xOf(l.lon), heightAt(l.lon, l.lat) + 0.02, zOf(l.lat)), lm: true });
  }

  // ---- camera and controls
  const target = new T.Vector3(xOf(55.05), 0, zOf(24.75));
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableZoom = false; controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minPolarAngle = 0.5; controls.maxPolarAngle = 1.15;
  controls.rotateSpeed = 0.6;
  const R = small ? 12.5 : 11.2, POLAR = 1.02, AZ0 = -0.62;
  const sph = new T.Spherical(R, POLAR, AZ0);
  camera.position.setFromSpherical(sph).add(target);
  camera.lookAt(target);
  controls.update();
  canvas.style.touchAction = "pan-y";   // one finger scrolls the page vertically; horizontal drags turn the model

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let lastUser = -1e9, phase0 = 0, t0 = performance.now(), need = true, visible = true, running = false;
  controls.addEventListener("start", () => { lastUser = performance.now(); art.classList.add("h3-touched"); });
  controls.addEventListener("change", () => { need = true; });

  function resize() {
    const r = wrap.getBoundingClientRect();
    if (!r.width) return;
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
    need = true;
  }
  const v = new T.Vector3();
  // labels in priority order (emirates by size, then landmarks); one that would overlap an earlier one is hidden
  labels.forEach((l, i) => { l.prio = l.lm ? 100 + i : -(meta.emirates[i]?.cells || 0); l.w = 0; });
  const ordered = [...labels].sort((a, b) => a.prio - b.prio);
  function placeLabels() {
    const r = wrap.getBoundingClientRect();
    const boxes = [];
    for (const l of ordered) {
      v.copy(l.v).project(camera);
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
      if (!l.w) { l.w = l.el.offsetWidth || 60; l.h = l.el.offsetHeight || 18; }
      const bx = l.lm ? [x - 6, y - 8, x + l.w, y + 8] : [x - l.w / 2 - 3, y - 13, x + l.w / 2 + 3, y + l.h - 9];
      let hide = v.z > 1 || x < 0 || x > r.width || y < 10 || y > r.height - 46;
      if (!hide) hide = boxes.some(b => bx[0] < b[2] && bx[2] > b[0] && bx[1] < b[3] && bx[3] > b[1]);
      if (!hide) boxes.push(bx);
      l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      l.el.style.visibility = hide ? "hidden" : "";
    }
  }
  function frame(now) {
    if (!visible || document.hidden) { running = false; return; }
    running = true;
    // gentle sway when the visitor is not turning it
    if (!reduce && now - lastUser > 5000) {
      const cur = new T.Spherical().setFromVector3(v.copy(camera.position).sub(controls.target));
      const want = AZ0 + 0.32 * Math.sin((now - t0) / 9000 + phase0);
      if (now - lastUser < 7000) { cur.theta += (want - cur.theta) * 0.02; } else cur.theta = want;
      camera.position.setFromSpherical(cur).add(controls.target);
      need = true;
    }
    controls.update();
    if (need) { renderer.render(scene, camera); placeLabels(); need = false; }
    requestAnimationFrame(frame);
  }
  const kick = () => { if (!running && visible && !document.hidden) requestAnimationFrame(frame); };

  // swap in: the 3D view replaces the painted dunes and skyline inside the arch
  art.appendChild(wrap);
  paint(); resize();
  renderer.render(scene, camera); placeLabels();
  art.classList.add("is-3d");
  new ResizeObserver(resize).observe(wrap);
  new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); kick(); }).observe(wrap);
  document.addEventListener("visibilitychange", kick);
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);
  // phase so the sway starts at the initial angle
  phase0 = 0;
  kick();
}
