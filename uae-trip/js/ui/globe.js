// Rihla — the globe: direct flights into the UAE, and where Rihla's visitors come from.
// three.js; a dotted-land Earth (Natural Earth), arcs with light flowing toward the Emirates, and visitor glows.
import { $, $$, esc, icons } from "../util.js";
import { K2_BASE } from "../k2.js";

const R = 1;
const UAE = { lat: 24.9, lon: 55.0 };
const AIRPORT_NAME = { DXB: "Dubai International", AUH: "Zayed International, Abu Dhabi", SHJ: "Sharjah", DWC: "Al Maktoum, Dubai World Central", RKT: "Ras Al Khaimah", FJR: "Fujairah" };
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const regionName = (() => { try { const d = new Intl.DisplayNames(["en"], { type: "region" }); return c => { try { return d.of(c); } catch { return c; } }; } catch { return c => c; } })();
const flag = cc => /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map(c => 0x1f1a5 + c.charCodeAt(0))) : "🌐";

function vec(T, lat, lon, r = R) {
  const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new T.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
}
function webglOK() { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } }

export function setupGlobe() {
  const sec = $("#globe");
  if (!sec) return;
  if (!webglOK()) { $("#globe-stage").innerHTML = `<div class="globe-empty">The globe needs WebGL, which this browser does not offer.</div>`; return; }
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start().catch(e => { $("#globe-stage").innerHTML = `<div class="globe-empty">The globe could not load (${esc(e.message)}).</div>`; }); } }, { rootMargin: "300px" });
  io.observe(sec);
}

async function start() {
  const [T, dotsRaw, flights] = await Promise.all([
    import("../../vendor/three/three-rihla.min.js"),
    fetch("data/globe_dots.json").then(r => r.json()),
    fetch("data/flights.json").then(r => r.ok ? r.json() : null).catch(() => null),
  ]);
  const stage = $("#globe-stage");
  stage.innerHTML = `<canvas aria-label="Globe" role="img"></canvas><div class="globe-tip" id="globe-tip" hidden></div><div class="globe-hint">Drag to turn · hover a light</div>`;
  const canvas = stage.querySelector("canvas");
  const small = matchMedia("(max-width: 700px)").matches;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(35, 1, 0.1, 100);
  const world = new T.Group(); scene.add(world);

  // ---- the Earth: dark sphere, gold land dots, atmosphere
  world.add(new T.Mesh(new T.SphereGeometry(R * 0.995, 96, 64), new T.MeshBasicMaterial({ color: 0x10163a })));
  const bin = Uint8Array.from(atob(dotsRaw.dots), c => c.charCodeAt(0));
  const ll = new Int16Array(bin.buffer);
  const n = ll.length / 2, pos = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = vec(T, ll[2 * i] / 100, ll[2 * i + 1] / 100, R); pos.set([v.x, v.y, v.z], i * 3); seed[i] = Math.random(); }
  const dg = new T.BufferGeometry();
  dg.setAttribute("position", new T.BufferAttribute(pos, 3)); dg.setAttribute("seed", new T.BufferAttribute(seed, 1));
  const uaeDir = vec(T, UAE.lat, UAE.lon).normalize();
  const dotMat = new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uSize: { value: (small ? 2.2 : 2.6) * renderer.getPixelRatio() }, uUae: { value: uaeDir } },
    vertexShader: `attribute float seed; uniform float uTime; uniform float uSize; uniform vec3 uUae; varying float vA; varying float vNear;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        vec3 n = normalize(mat3(modelMatrix) * position); vec3 view = normalize(cameraPosition - (modelMatrix * vec4(position,1.0)).xyz);
        float facing = dot(n, view); vA = smoothstep(-0.05, 0.35, facing) * (0.55 + 0.45 * sin(uTime * 0.6 + seed * 40.0));
        vNear = smoothstep(0.985, 0.999, dot(normalize(position), uUae));
        gl_PointSize = uSize * (1.0 + vNear * 0.8); }`,
    fragmentShader: `varying float vA; varying float vNear; void main() { vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard;
        vec3 gold = mix(vec3(0.85, 0.66, 0.32), vec3(1.0, 0.86, 0.5), vNear); gl_FragColor = vec4(gold, vA * smoothstep(0.5, 0.2, d)); }`,
  });
  world.add(new T.Points(dg, dotMat));
  const atmo = new T.Mesh(new T.SphereGeometry(R * 1.1, 64, 48), new T.ShaderMaterial({
    side: T.BackSide, transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    vertexShader: `varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vN; void main() { float i = pow(clamp(0.66 - dot(vN, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 4.0); gl_FragColor = vec4(0.98, 0.74, 0.4, 1.0) * i * 0.9; }`,
  }));
  scene.add(atmo);

  // the Emirates: a pulsing ring
  const ring = new T.Mesh(new T.CircleGeometry(0.05, 48), new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv; void main() { float d = length(vUv - 0.5) * 2.0; float t = fract(uTime * 0.5);
      float ring = smoothstep(t - 0.12, t, d) * (1.0 - smoothstep(t, t + 0.02, d)) * (1.0 - t); float core = smoothstep(0.28, 0.0, d);
      gl_FragColor = vec4(1.0, 0.85, 0.5, 1.0) * (ring * 1.4 + core); }`,
  }));
  ring.position.copy(uaeDir.clone().multiplyScalar(R * 1.002)); ring.lookAt(uaeDir.clone().multiplyScalar(2));
  world.add(ring);

  // ---- layers
  const arcGroup = new T.Group(), destGroup = new T.Group(), visGroup = new T.Group();
  world.add(arcGroup, destGroup, visGroup);
  const arcMat = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uTime: { value: 0 }, uFocus: { value: -1 } },
    vertexShader: `attribute float t; attribute float off; attribute float aid; varying float vT; varying float vOff; varying float vSel; uniform float uFocus;
      void main() { vT = t; vOff = off; vSel = uFocus < 0.0 ? 0.5 : (abs(aid - uFocus) < 0.5 ? 3.0 : 0.05); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime; varying float vT; varying float vOff; varying float vSel;
      void main() { float head = fract(uTime * 0.18 + vOff); float d = vT - head; float pulse = smoothstep(-0.18, 0.0, d) * (1.0 - smoothstep(0.0, 0.015, d));
        vec3 col = mix(vec3(0.35, 0.75, 0.85), vec3(1.0, 0.82, 0.45), vT);
        gl_FragColor = vec4(col, min(1.0, (0.16 + pulse * 1.1) * vSel * 2.0)); }`,
  });
  const destMat = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uScale: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float uScale;
      void main() { vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        vec3 n = normalize(mat3(modelMatrix) * position); vec3 view = normalize(cameraPosition - (modelMatrix * vec4(position,1.0)).xyz);
        gl_PointSize = size * uScale * step(0.0, dot(n, view)); }`,
    fragmentShader: `varying vec3 vC; void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vC, smoothstep(0.5, 0.0, d)); }`,
  });

  let pickables = [];     // {v: Vector3 (world group space), html, id}
  let focusId = -1;
  function clear(g) { for (const o of [...g.children]) { o.geometry?.dispose(); g.remove(o); } }

  function showFlights(sel) {
    clear(arcGroup); clear(destGroup); clear(visGroup);
    pickables = [];
    if (!flights) { $("#globe-side").innerHTML = `<p class="muted">Flight data is not available.</p>`; return; }
    const ports = flights.airports;
    const list = flights.destinations.filter(d => sel === "all" ? true : d.from[sel]);
    const P = [], TT = [], OFF = [], AID = [];
    const dpos = [], dsize = [], dcol = [];
    list.forEach((d, idx) => {
      const codes = Object.keys(d.from).filter(c => sel === "all" || c === sel);
      const hub = codes.includes("DXB") ? "DXB" : codes[0];
      const a = vec(T, d.lat, d.lon).normalize(), b = vec(T, ports[hub].lat, ports[hub].lon).normalize();
      const ang = a.angleTo(b), h = 0.04 + 0.32 * ang / Math.PI, N = Math.max(12, Math.round(ang * 40));
      const off = Math.random();
      let prev = null;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const v = new T.Vector3().copy(a).lerp(b, t).normalize().multiplyScalar(R * (1 + h * Math.sin(Math.PI * t)));
        if (prev) { P.push(prev.x, prev.y, prev.z, v.x, v.y, v.z); TT.push((k - 1) / N, t); OFF.push(off, off); AID.push(idx, idx); }
        prev = v;
      }
      const airlines = [...new Set(codes.flatMap(c => d.from[c]))];
      const p = vec(T, d.lat, d.lon, R * 1.003);
      dpos.push(p.x, p.y, p.z); dsize.push(3 + Math.min(9, Math.sqrt(airlines.length) * 2.4)); dcol.push(0.55, 0.85, 0.95);
      pickables.push({ v: p, id: idx, name: d.name, html: `<b>${esc(d.name)}</b>${d.country ? `<span>${esc(d.country)}</span>` : ""}
        ${codes.map(c => `<div class="small"><b>${c}</b> · ${esc(d.from[c].slice(0, 6).join(", "))}${d.from[c].length > 6 ? ` +${d.from[c].length - 6}` : ""}</div>`).join("")}
        ${d.seasonal_only ? `<div class="small muted">Seasonal</div>` : ""}${d.charter_only ? `<div class="small muted">Charter</div>` : ""}`, airlines: airlines.length, d });
    });
    const ag = new T.BufferGeometry();
    ag.setAttribute("position", new T.Float32BufferAttribute(P, 3)); ag.setAttribute("t", new T.Float32BufferAttribute(TT, 1));
    ag.setAttribute("off", new T.Float32BufferAttribute(OFF, 1)); ag.setAttribute("aid", new T.Float32BufferAttribute(AID, 1));
    arcGroup.add(new T.LineSegments(ag, arcMat));
    const dgp = new T.BufferGeometry();
    dgp.setAttribute("position", new T.Float32BufferAttribute(dpos, 3)); dgp.setAttribute("size", new T.Float32BufferAttribute(dsize, 1)); dgp.setAttribute("color", new T.Float32BufferAttribute(dcol, 3));
    destGroup.add(new T.Points(dgp, destMat));
    arcMat.uniforms.uFocus.value = -1; focusId = -1;
    // side panel
    const airlines = new Set(list.flatMap(d => Object.entries(d.from).filter(([c]) => sel === "all" || c === sel).flatMap(([, a]) => a)));
    const countries = new Set(list.map(d => d.country).filter(Boolean));
    const top = [...pickables].sort((a, b) => b.airlines - a.airlines).slice(0, 8);
    $("#globe-side").innerHTML = `
      <div class="globe-stats"><div><b>${list.length}</b><span>destinations</span></div><div><b>${airlines.size}</b><span>airlines</span></div>${countries.size ? `<div><b>${countries.size}</b><span>countries</span></div>` : ""}</div>
      <div class="chips" id="globe-ports">${["all", ...Object.keys(ports).filter(c => flights.destinations.some(d => d.from[c]))].map(c => `<button class="chip${c === sel ? " on" : ""}" data-port="${c}" title="${esc(AIRPORT_NAME[c] || "All airports")}">${c === "all" ? "All airports" : c}</button>`).join("")}</div>
      <label class="l" for="globe-q" style="margin-top:12px">Is there a direct flight from your city?</label>
      <div class="globe-search"><input id="globe-q" type="search" placeholder="e.g. Shanghai, Manchester, Nairobi" autocomplete="off"><div class="globe-res" id="globe-res"></div></div>
      <div class="small muted" style="margin-top:10px">Busiest links (most airlines)</div>
      <ol class="globe-top">${top.map(p => `<li><button data-pick="${p.id}">${esc(p.name)}<span>${p.airlines} airline${p.airlines > 1 ? "s" : ""}</span></button></li>`).join("")}</ol>
      <p class="small muted">From the airlines-and-destinations tables of the English Wikipedia airport articles (CC BY-SA), compiled ${esc(flights.built)}. Schedules change, and in 2026 some routes were suspended: check with the airline.</p>`;
    $$("#globe-ports [data-port]").forEach(b => b.addEventListener("click", () => showFlights(b.dataset.port)));
    $$("#globe-side [data-pick]").forEach(b => b.addEventListener("click", () => focusOn(pickables.find(p => p.id === +b.dataset.pick))));
    const q = $("#globe-q"), res = $("#globe-res");
    q.addEventListener("input", () => {
      const s = q.value.trim().toLowerCase();
      if (s.length < 2) { res.innerHTML = ""; return; }
      const hits = pickables.filter(p => p.name.toLowerCase().includes(s) || (p.d.country || "").toLowerCase().includes(s)).slice(0, 6);
      res.innerHTML = hits.length ? hits.map(p => `<button data-pick="${p.id}">${esc(p.name)}<span>${esc(Object.keys(p.d.from).join(" · "))}</span></button>`).join("")
        : `<div class="small muted" style="padding:8px">No direct flight found in the list; most cities connect with one stop via Dubai or Abu Dhabi.</div>`;
      $$("#globe-res [data-pick]").forEach(b => b.addEventListener("click", () => { focusOn(pickables.find(p => p.id === +b.dataset.pick)); res.innerHTML = ""; }));
    });
  }

  async function showVisitors() {
    clear(arcGroup); clear(destGroup); clear(visGroup);
    pickables = [];
    $("#globe-side").innerHTML = `<div class="muted"><span class="spinner"></span> Loading…</div>`;
    let v;
    try { v = await (await fetch(K2_BASE + "/visitors")).json(); } catch { $("#globe-side").innerHTML = `<p class="muted">Visitor data is not available right now.</p>`; return; }
    const places = v.places || [];
    const vp = [], vs = [], vc = [];
    const max = Math.max(1, ...places.map(p => p.n));
    for (const p of places) {
      const pt = vec(T, p.lat, p.lon, R * 1.004);
      vp.push(pt.x, pt.y, pt.z); vs.push(5 + 12 * Math.sqrt(p.n / max)); vc.push(1.0, 0.62, 0.42);
      pickables.push({ v: pt, name: p.city || regionName(p.country), html: `<b>${esc(p.city || "Somewhere in " + regionName(p.country))}</b><span>${flag(p.country)} ${esc(regionName(p.country))}</span><div class="small">${p.n} visit${p.n > 1 ? "s" : ""}</div>` });
    }
    if (vp.length) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(vp, 3)); g.setAttribute("size", new T.Float32BufferAttribute(vs, 1)); g.setAttribute("color", new T.Float32BufferAttribute(vc, 3));
      visGroup.add(new T.Points(g, destMat));
    }
    const cs = Object.entries(v.countries || {}).sort((a, b) => b[1] - a[1]);
    $("#globe-side").innerHTML = `
      <div class="globe-stats"><div><b>${v.total || 0}</b><span>visits</span></div><div><b>${cs.length}</b><span>countries</span></div><div><b>${places.length}</b><span>cities</span></div></div>
      ${cs.length ? `<ol class="globe-top">${cs.slice(0, 10).map(([c, k]) => `<li><span class="globe-c">${flag(c)} ${esc(regionName(c))}</span><span>${k}</span></li>`).join("")}</ol>` : `<p class="muted">No visits counted yet. You may be the first!</p>`}
      <p class="small muted">${v.since ? `Since ${esc(v.since)}. ` : ""}Each connection is counted once a day. We keep only the approximate city that Cloudflare reports for the connection — never the IP address itself.</p>`;
  }

  // ---- camera, controls, picking
  const controls = new T.OrbitControls(camera, canvas);
  controls.enablePan = false; controls.enableZoom = false; controls.enableDamping = true; controls.rotateSpeed = 0.5;
  controls.autoRotate = !reduce(); controls.autoRotateSpeed = 0.35;
  canvas.style.touchAction = "pan-y";
  const home = vec(T, UAE.lat - 6, UAE.lon - 25, 3.6);
  camera.position.copy(home); controls.update();
  let lastUser = 0;
  controls.addEventListener("start", () => { controls.autoRotate = false; lastUser = performance.now(); stage.classList.add("touched"); });
  function focusOn(p) {
    if (!p) return;
    focusId = p.id ?? -1; arcMat.uniforms.uFocus.value = focusId;
    controls.autoRotate = false; lastUser = performance.now();
    const target = p.v.clone().normalize().lerp(uaeDir, 0.35).normalize().multiplyScalar(camera.position.length());
    const from = camera.position.clone(), t0 = performance.now(), dur = reduce() ? 0 : 1400;
    const step = now => { const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = k * k * (3 - 2 * k);
      camera.position.copy(from).lerp(target, e).normalize().multiplyScalar(from.length()); controls.update(); if (k < 1) requestAnimationFrame(step); else showTip(p); };
    requestAnimationFrame(step);
  }
  const tip = $("#globe-tip"), sv = new T.Vector3();
  function screenOf(v) { sv.copy(v).applyMatrix4(world.matrixWorld).project(camera); const r = canvas.getBoundingClientRect(); return { x: (sv.x + 1) / 2 * r.width, y: (1 - sv.y) / 2 * r.height, front: sv.copy(v).applyMatrix4(world.matrixWorld).normalize().dot(camera.position.clone().normalize()) > 0.1 }; }
  function showTip(p) {
    const s = screenOf(p.v);
    if (!s.front) { tip.hidden = true; return; }
    tip.innerHTML = p.html; tip.hidden = false;
    tip.style.transform = `translate(${Math.round(s.x + 14)}px, ${Math.round(s.y - 10)}px)`;
  }
  canvas.addEventListener("pointermove", e => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 14;
    for (const p of pickables) { const s = screenOf(p.v); if (!s.front) continue; const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = p; } }
    if (best) { showTip(best); if (best.id !== undefined && focusId !== best.id) { arcMat.uniforms.uFocus.value = best.id; } }
    else if (focusId < 0) { tip.hidden = true; arcMat.uniforms.uFocus.value = -1; }
  });
  canvas.addEventListener("pointerleave", () => { if (focusId < 0) { tip.hidden = true; arcMat.uniforms.uFocus.value = -1; } });

  // keep the whole globe and its glow in view whatever the shape of the stage
  function fitDistance() {
    const v = camera.fov * Math.PI / 180, h = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    return 1.2 / Math.sin(Math.min(v, h) / 2);
  }
  function resize() {
    const r = stage.getBoundingClientRect(); if (!r.width) return;
    renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix();
    camera.position.setLength(fitDistance()); controls.update();
  }
  new ResizeObserver(resize).observe(stage); resize();
  let visible = true;
  new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible) requestAnimationFrame(loop); }).observe(stage);
  const t0 = performance.now();
  function loop(now) {
    if (!visible || document.hidden) return;
    const t = (now - t0) / 1000;
    dotMat.uniforms.uTime.value = t; arcMat.uniforms.uTime.value = reduce() ? 0.5 : t; ring.material.uniforms.uTime.value = t;
    if (!reduce() && !controls.autoRotate && focusId < 0 && now - lastUser > 8000) controls.autoRotate = true;
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && visible) requestAnimationFrame(loop); });
  requestAnimationFrame(loop);

  // tabs
  $$("#globe-tabs [data-mode]").forEach(b => b.addEventListener("click", () => {
    $$("#globe-tabs [data-mode]").forEach(x => x.setAttribute("aria-selected", String(x === b)));
    tip.hidden = true; focusId = -1;
    b.dataset.mode === "visitors" ? showVisitors() : showFlights("all");
  }));
  showFlights("all");
  icons();
}

// count this browser's visit once a day (the server also counts each connection once a day)
export function countVisit() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem("rihla.visit") === day || navigator.webdriver) return;
    localStorage.setItem("rihla.visit", day);
    fetch(K2_BASE + "/visit", { method: "POST", keepalive: true }).catch(() => {});
  } catch { /* storage blocked: skip */ }
}
