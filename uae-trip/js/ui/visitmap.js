// Rihla — flat (2D) visitor map in the footer, in the style of a homepage visitor widget.
// Same data as the globe's "Our visitors": the Worker's daily, per-connection counts by approximate city (no IP addresses).
import { $, esc } from "../util.js";
import { K2_BASE } from "../k2.js";

const LAT_TOP = 80, LAT_BOT = -58;                 // crop Antarctica and the far north
const regionName = c => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c) || c; } catch { return c; } };
const flag = c => /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map(x => 127397 + x.charCodeAt(0))) : "🌐";

export function setupVisitMap() {
  const box = $("#vmap");
  if (!box) return;
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); draw(box).catch(() => { box.querySelector(".vmap-cap").textContent = "Visitor map is not available right now."; }); } }, { rootMargin: "300px" });
  io.observe(box);
  box.querySelector(".vmap-head a")?.addEventListener("click", () => setTimeout(() => document.querySelector('#globe [data-mode="visitors"]')?.click(), 50));
}

async function draw(box) {
  const [dotsRaw, v] = await Promise.all([fetch("data/globe_dots.json").then(r => r.json()), fetch(K2_BASE + "/visitors").then(r => r.json())]);
  const bin = Uint8Array.from(atob(dotsRaw.dots), c => c.charCodeAt(0));
  const ll = new Int16Array(bin.buffer);
  const cv = box.querySelector("canvas"), tip = box.querySelector(".vmap-tip");
  const places = (v.places || []).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const max = Math.max(1, ...places.map(p => p.n));

  const paint = () => {
    const w = cv.clientWidth, h = Math.round(w * (LAT_TOP - LAT_BOT) / 360), dpr = Math.min(2, devicePixelRatio || 1);
    cv.height = h * dpr; cv.width = w * dpr; cv.style.height = h + "px";
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const cs = getComputedStyle(box);
    const X = lon => (lon + 180) / 360 * w, Y = lat => (LAT_TOP - lat) / (LAT_TOP - LAT_BOT) * h;
    // land: snap the Natural Earth dots to a regular grid, one dot per occupied cell, so the texture is even at any width
    g.fillStyle = cs.getPropertyValue("--vmap-land").trim() || "#c9b48a";
    const cell = Math.max(3, w / 230), cols = Math.ceil(w / cell), rows = Math.ceil(h / cell), occ = new Uint8Array(cols * rows);
    for (let i = 0; i < ll.length / 2; i++) {
      const lat = ll[2 * i] / 100, lon = ll[2 * i + 1] / 100;
      if (lat > LAT_TOP || lat < LAT_BOT) continue;
      occ[Math.min(rows - 1, Math.floor(Y(lat) / cell)) * cols + Math.min(cols - 1, Math.floor(X(lon) / cell))] = 1;
    }
    const r = cell * 0.38;
    g.beginPath();
    for (let k = 0; k < occ.length; k++) if (occ[k]) { const cx = (k % cols + 0.5) * cell, cy = (Math.floor(k / cols) + 0.5) * cell; g.moveTo(cx + r, cy); g.arc(cx, cy, r, 0, 7); }
    g.fill();
    // visitors: a soft halo and a solid dot, sized by the square root of the count
    const hot = cs.getPropertyValue("--vmap-dot").trim() || "#d9480f";
    box._pts = places.map(p => ({ p, x: X(p.lon), y: Y(p.lat), r: 2.5 + 6 * Math.sqrt(p.n / max) }));
    for (const q of box._pts) {
      g.globalAlpha = 0.22; g.fillStyle = hot; g.beginPath(); g.arc(q.x, q.y, q.r * 2.2, 0, 7); g.fill();
      g.globalAlpha = 1; g.beginPath(); g.arc(q.x, q.y, q.r, 0, 7); g.fill();
    }
  };
  paint();
  new ResizeObserver(() => paint()).observe(cv);
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", paint);
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  cv.addEventListener("pointermove", e => {
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const hit = (box._pts || []).filter(q => Math.hypot(q.x - x, q.y - y) <= q.r + 6).sort((a, b2) => a.r - b2.r)[0];
    if (!hit) { tip.hidden = true; return; }
    tip.hidden = false;
    tip.innerHTML = `${flag(hit.p.country)} <b>${esc(hit.p.city || regionName(hit.p.country))}</b> · ${hit.p.n} visit${hit.p.n > 1 ? "s" : ""}`;
    tip.style.left = Math.min(b.width - 150, Math.max(0, x + 10)) + "px"; tip.style.top = Math.max(0, y - 30) + "px";
  });
  cv.addEventListener("pointerleave", () => (tip.hidden = true));

  const countries = Object.entries(v.countries || {}).sort((a, b) => b[1] - a[1]);
  box.querySelector(".vmap-cap").innerHTML =
    `<b>${v.total || 0}</b> visits · <b>${countries.length}</b> ${countries.length === 1 ? "country" : "countries"} · <b>${places.length}</b> ${places.length === 1 ? "city" : "cities"}${v.since ? ` since ${esc(v.since)}` : ""}` +
    (countries.length ? `<span class="vmap-top">${countries.slice(0, 5).map(([c, k]) => `${flag(c)} ${k}`).join(" &nbsp; ")}</span>` : "");
}
