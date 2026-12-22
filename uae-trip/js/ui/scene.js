// Rihla — the living backdrop: a desert evening that follows the clock in the UAE. A caravan crosses the dunes as the traveler
// answers (it is the progress bar) and reaches the city when the plan is ready. SVG and CSS only.
import { $ } from "../util.js";

const CREST = "M-200 742 C 60 700 240 690 430 728 S 780 782 980 736 S 1330 690 1520 724 S 1760 752 1860 736";
const camel = (i, rider) => `<g class="camel" style="--i:${i}">
    <g class="legs back"><path d="M21 48 L19 64 L22 80"/><path d="M62 48 L60 64 L63 80"/></g>
    <g class="legs front"><path d="M28 48 L30 64 L27 80"/><path d="M68 47 L71 63 L68 80"/></g>
    <path class="bd" d="M11 44C12 35 21 31 29 30 33 17 46 15 52 28 60 29 66 32 71 36 77 37 80 31 81 22 82 14 86 10 91 9 97 8 102 11 104 15 101 18 97 19 93 19 91 28 90 41 83 47 77 53 69 52 62 52L24 52C17 52 12 50 11 44Z"/>
    <path class="tl0" d="M11 42 Q6 48 8 57"/>
    ${rider ? `<path class="rd" d="M31 31C31 17 35 9 41 9 48 9 52 18 52 31Z"/><circle class="hd" cx="41.500" cy="5.500" r="4.600"/><path class="gh" d="M36.500 4C37 -1 46 -1 46.500 4L49 13 34.500 13Z"/>`
      : `<path class="bag" d="M27 31 Q40 22 55 31 L56 43 Q41 47 26 43Z"/><path class="bagl" d="M27 36 Q41 41 56 36"/>`}</g>`;
const palm = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-2 0 Q2 -30 0 -62 L4 -62 Q7 -30 4 0Z"/>${[-160, -130, -100, -72, -45, -18].map(a => `<path transform="translate(2 -62) rotate(${a})" d="M0 0 Q16 -9 34 3 Q17 0 0 4Z"/>`).join("")}</g>`;
const windTower = (x, y, h) => `<path d="M${x} ${y}V${y - h}h34V${y}Z"/><path d="M${x - 3} ${y - h}h40v-5h-40z"/><g class="slit">${[5, 14, 23].map(d => `<path d="M${x + d} ${y - h + 34}v-22a3 3 0 0 1 6 0v22z"/>`).join("")}</g>`;
const minaret = (x, y, h) => `<path d="M${x} ${y}V${y - h}h12V${y}Z"/><path d="M${x - 4} ${y - h}h20v-5h-20z"/><path d="M${x + 2} ${y - h - 5}v-22h8v22z"/><path d="M${x} ${y - h - 27}q6 -16 12 0z"/><path d="M${x + 5.2} ${y - h - 48}h1.600v14h-1.600z"/>`;
const dome = (x, y, r) => `<path d="M${x - r} ${y}c${-r * .12} ${-r * .75} ${r * .55} ${-r} ${r} ${-r * 1.5}c${r * .45} ${r * .5} ${r * 1.12} ${r * .75} ${r} ${r * 1.5}z"/><path d="M${x - .8} ${y - r * 1.5 - 13}h1.600v15h-1.600z"/>`;

const lantern = (cls, hue) => `<div class="lantern ${cls}" style="--h:${hue}"><svg viewBox="0 0 80 300">
    <path class="ch" d="M40 0V150"/><circle class="ring" cx="40" cy="156" r="6"/>
    <path class="mt" d="M40 162 Q44 172 60 182 L20 182 Q36 172 40 162Z"/>
    <path class="gl" d="M20 184 L60 184 L70 222 L54 262 L26 262 L10 222Z"/>
    <path class="fr" d="M20 184 L60 184 L70 222 L54 262 L26 262 L10 222Z M10 222H70 M32 184 L26 222 L34 262 M48 184 L54 222 L46 262 M40 196 l5 10 11 -1 -7 9 7 9 -11 -1 -5 10 -5 -10 -11 1 7 -9 -7 -9 11 1z"/>
    <path class="mt" d="M24 262h32l-5 9H29z"/><path class="ch" d="M40 271v16"/><circle class="mt" cx="40" cy="290" r="3.500"/></svg></div>`;

let path = null, van = null, shown = 0, target = 0, raf = 0;

const hourUAE = () => { const d = new Date(Date.now() + 4 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; };
export const phase = (h = hourUAE()) => (h >= 5.3 && h < 7.5 ? "dawn" : h >= 7.5 && h < 16.3 ? "day" : h >= 16.3 && h < 19 ? "dusk" : "night");
export const clockUAE = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Dubai" });

function setPhase() {
  const t = document.documentElement.dataset.theme, dark = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.phase = dark ? "night" : phase();
}

export function setupScene() {
  const el = $("#scene");
  let r = 7; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);   // the same sky every time
  const stars = Array.from({ length: 110 }, (_, i) => `<circle cx="${(rnd() * 1600).toFixed(0)}" cy="${(rnd() ** 1.4 * 560).toFixed(0)}" r="${(.6 + rnd() * 1.3).toFixed(1)}"${i % 4 === 0 ? ` class="tw" style="animation-delay:${(-rnd() * 5).toFixed(1)}s"` : ""}/>`).join("");
  setPhase();
  el.innerHTML = `<svg class="land" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
      <defs><linearGradient id="sd1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--d1a)"/><stop offset="1" stop-color="var(--d1b)"/></linearGradient>
        <linearGradient id="sd2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--d2a)"/><stop offset="1" stop-color="var(--d2b)"/></linearGradient>
        <linearGradient id="sd3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--d3a)"/><stop offset="1" stop-color="var(--d3b)"/></linearGradient>
        <radialGradient id="sun"><stop offset="0" stop-color="#fff3cf"/><stop offset=".35" stop-color="#ffd98a"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient></defs>
      <g class="stars" data-depth="4">${stars}</g>
      <path class="meteor" d="M0 0L-120 46"/>
      <g class="moon" data-depth="8"><path d="M1330 96a46 46 0 1 0 38 72 38 38 0 1 1 -38 -72z"/></g>
      <circle class="sun" cx="1130" cy="640" r="120" fill="url(#sun)"/>
      <g class="city" data-depth="14"><g class="far"><path d="M1016 700V520l5 -60 5 60v180z"/><path d="M1060 700V560h26v140zM1100 700V590l22 -16v126zM952 700V600h24v100z"/></g>
        <g class="near">${windTower(850, 712, 92)}${dome(960, 700, 40)}<path d="M912 712v-14h96v14z"/>${minaret(1040, 712, 128)}
          <path d="M1062 712v-46h70v46zM1140 712v-34h54v34zM800 712v-30h46v30z"/>${dome(1097, 666, 24)}${windTower(1206, 712, 74)}${dome(1282, 700, 22)}<path d="M1256 712v-13h52v13z"/></g>
        <g class="lit">${[[1074, 684], [1090, 684], [1106, 684], [1152, 692], [1170, 692], [812, 694], [826, 694], [936, 704], [960, 704], [984, 704]].map(([x, y], i) => `<path style="animation-delay:${i * .7}s" d="M${x} ${y + 9}v-7a3.500 3.500 0 0 1 7 0v7z"/>`).join("")}</g></g>
      <path class="dune" data-depth="18" fill="url(#sd1)" d="M-60 716 C 160 660 360 700 560 712 S 900 716 1080 702 S 1450 700 1660 690 V960H-60Z"/>
      <g data-depth="22"><path id="crest" fill="url(#sd2)" d="${CREST} V960 H-200Z"/><g class="palms">${palm(560, 728, 1)}${palm(592, 730, .72)}${palm(1240, 700, .9)}</g>
        <g id="van">${camel(0, true)}${camel(1, false)}${camel(2, true)}</g></g>
      <path class="dune" data-depth="34" fill="url(#sd3)" d="M-60 846 C 200 780 420 800 640 836 S 1080 880 1260 830 S 1540 800 1660 822 V960H-60Z"/></svg>
    ${lantern("l1", 38)}${lantern("l2", 12)}${lantern("l3", 172)}`;
  path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", CREST);
  van = $("#van");
  place(0);
  addEventListener("resize", () => place(shown));
  setInterval(setPhase, 60000);
  addEventListener("rihla-theme", setPhase);
  addEventListener("rihla-view", () => place(shown));   // the scene is a banner on the answer screens
  if (matchMedia("(pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    addEventListener("pointermove", e => {
      if (!["home", "ask", "work"].includes(document.documentElement.dataset.view)) return;
      el.style.setProperty("--px", (e.clientX / innerWidth - .5).toFixed(3)); el.style.setProperty("--py", (e.clientY / innerHeight - .5).toFixed(3));
    }, { passive: true });
    el.querySelectorAll("[data-depth]").forEach(g => g.style.setProperty("--dz", g.dataset.depth));
  }
}

// x on the crest -> y and slope (the crest runs left to right, so a binary search on length works)
let L = 0;
function at(x) {
  L ||= path.getTotalLength();
  let a = 0, b = L;
  for (let i = 0; i < 18; i++) { const m = (a + b) / 2; path.getPointAtLength(m).x < x ? (a = m) : (b = m); }
  const p = path.getPointAtLength(a), q = path.getPointAtLength(Math.min(L, a + 6));
  return { y: p.y, rot: Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI };
}
function place(p) {
  if (!van) return;
  shown = p;
  const el = $("#scene"), w = el.clientWidth || 1600, h = $(".land", el).clientHeight || 900;
  const vis = Math.min(1600, w / Math.max(w / 1600, h / 900)), x0 = 800 - vis / 2;
  const s = vis < 700 ? .72 : .92;
  [...van.children].forEach((c, i) => {
    const x = x0 + vis * (.13 + .56 * p) - i * 118 * s, a = at(x + 45 * s);
    c.setAttribute("transform", `translate(${x.toFixed(1)} ${(a.y - 78 * s).toFixed(1)}) rotate(${a.rot.toFixed(1)} ${45 * s} ${78 * s}) scale(${s})`);
  });
}
// 0 = setting out, 1 = at the city gate; the camels walk only while they move
export function travel(p, { instant = false } = {}) {
  target = p;
  if (instant || matchMedia("(prefers-reduced-motion: reduce)").matches) { place(p); return; }
  if (raf) return;
  $("#scene").classList.add("walking");
  let last = performance.now();
  const step = now => {
    const dt = Math.min(50, now - last) / 1000; last = now;
    const d = target - shown;
    if (Math.abs(d) < .002) { place(target); raf = 0; $("#scene").classList.remove("walking"); return; }
    place(shown + Math.sign(d) * Math.min(Math.abs(d), Math.max(.05, Math.abs(d) * 1.6) * dt));
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
