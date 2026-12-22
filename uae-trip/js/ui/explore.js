// Rihla — "Explore": browse every place with filters, a map and quick "add to my trip".
import { $, $$, esc, icons, money, moneyRange, toast, EMIRATE, CAT_ICON, store } from "../util.js";
import { galleryFor } from "./gallery.js";
import { openPlace } from "./place.js";

const CATS = ["landmark", "culture", "museum", "desert", "mountain", "beach", "nature", "adventure", "themepark", "shopping", "food", "nightlife", "park", "viewpoint"];
const CAT_LABEL = { landmark: "Landmarks", culture: "Culture", museum: "Museums", desert: "Desert", mountain: "Mountains", beach: "Beaches",
  nature: "Nature", adventure: "Adventure", themepark: "Theme parks", shopping: "Shopping", food: "Food", nightlife: "Nightlife", park: "Parks", viewpoint: "Viewpoints" };
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const hrs = h => (h === "24h" ? "Open 24 hours" : !h ? null : h.length ? h.map(([a, b]) => `${a}–${b > "24:00" ? (String(+b.slice(0, 2) - 24).padStart(2, "0") + b.slice(2)) : b}`).join(", ") : "Closed");

let map = null, markers = new Map();
const f = { emirate: "all", cat: "all", q: "", open: true };

export function setupExplore(state) {
  const el = $("#explore-body");
  if (!el) return;
  $("#ex-emirates").innerHTML = [["all", "All emirates"], ...Object.entries(EMIRATE)].map(([k, v]) => `<button class="chip${k === "all" ? " on" : ""}" data-em="${k}">${esc(v)}</button>`).join("");
  $("#ex-cats").innerHTML = [["all", "Everything"], ...CATS.map(c => [c, CAT_LABEL[c]])].map(([k, v]) => `<button class="chip${k === "all" ? " on" : ""}" data-cat="${k}">${k !== "all" ? `<i data-lucide="${CAT_ICON[k]}"></i>` : ""}${esc(v)}</button>`).join("");
  $$("#ex-emirates [data-em]").forEach(b => b.addEventListener("click", () => { f.emirate = b.dataset.em; $$("#ex-emirates .chip").forEach(x => x.classList.toggle("on", x === b)); render(state); }));
  $$("#ex-cats [data-cat]").forEach(b => b.addEventListener("click", () => { f.cat = b.dataset.cat; $$("#ex-cats .chip").forEach(x => x.classList.toggle("on", x === b)); render(state); }));
  $("#ex-q").addEventListener("input", e => { f.q = e.target.value.trim().toLowerCase(); render(state); });
  $("#ex-open").addEventListener("change", e => { f.open = e.target.checked; render(state); });
  icons();
  // the map is created when the section first scrolls into view
  const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) { io.disconnect(); initMap(state); render(state); } }, { rootMargin: "200px" });
  io.observe(el);
}

function list(state) {
  return state.data.pois.filter(p =>
    (f.emirate === "all" || p.emirate === f.emirate) &&
    (f.cat === "all" || p.category === f.cat || (p.tags[f.cat] || 0) >= 2) &&
    (!f.open || p.status === "open" || p.status === "seasonal") &&
    (!f.q || p.name.toLowerCase().includes(f.q) || p.description.toLowerCase().includes(f.q)))
    .sort((a, b) => b.signature - a.signature || a.name.localeCompare(b.name));
}

function initMap(state) {
  if (!window.L || map) return;
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  map = L.map("ex-map", { scrollWheelZoom: false }).setView([24.9, 55.3], 8);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19, className: dark ? "tiles-dark" : "" }).addTo(map);
  for (const p of state.data.pois) {
    const col = p.status === "open" ? "#b0802a" : p.status === "seasonal" ? "#2b7a78" : "#9a8f80";
    const m = L.circleMarker([p.lat, p.lon], { radius: 5 + p.signature, color: "#fff", weight: 1.5, fillColor: col, fillOpacity: .9 })
      .bindPopup(`<b>${esc(p.name)}</b><br>${esc(EMIRATE[p.emirate])} · ${esc(p.category)}`);
    m.on("click", () => { const card = document.getElementById("ex-" + p.id); card?.scrollIntoView({ behavior: "smooth", block: "nearest" }); card?.classList.add("flash"); setTimeout(() => card?.classList.remove("flash"), 1200); });
    markers.set(p.id, m);
  }
}

function render(state) {
  const items = list(state);
  $("#ex-count").textContent = `${items.length} place${items.length === 1 ? "" : "s"}`;
  if (map) {
    const ids = new Set(items.map(p => p.id));
    for (const [id, m] of markers) ids.has(id) ? m.addTo(map) : map.removeLayer(m);
    if (items.length) map.fitBounds(items.map(p => [p.lat, p.lon]), { padding: [20, 20], maxZoom: 12 });
  }
  const mine = new Set(state.req.mustSee);
  $("#ex-list").innerHTML = items.slice(0, 80).map(p => {
    const today = hrs(p.hours?.[DAYS[(new Date().getDay() + 6) % 7]]);
    const price = p.price_aed ? (p.price_aed.max === 0 ? "Free" : moneyRange(p.price_aed.min, p.price_aed.max)) : "Price not published";
    const st = p.status === "open" ? "" : `<span class="tag warn">${esc(p.status.replace("_", " "))}</span>`;
    return `<article class="card ex-card" id="ex-${p.id}">
      <button type="button" class="ex-img" data-place-id="${p.id}" aria-label="${esc(p.name)}: details">${p.photo ? `<img src="${esc(p.photo.thumb)}" alt="${esc(p.name)}" loading="lazy">` : `<i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i>`}</button>
      <div class="ex-body">
        <h4><button type="button" data-place-id="${p.id}">${esc(p.name)}</button></h4>
        <div class="sub small muted">${esc(EMIRATE[p.emirate])} · ${esc(CAT_LABEL[p.category] || p.category)} · ${esc(price)}</div>
        <p class="small">${esc(p.description)}</p>
        <div class="tags">${st}${today ? `<span class="tag"><i data-lucide="clock"></i>Today: ${esc(today)}</span>` : `<span class="tag warn"><i data-lucide="clock-alert"></i>Hours not published</span>`}
          ${p.confidence === "high" ? `<span class="tag ok" title="Hours and price from an official page">Verified ${esc(p.last_checked)}</span>` : p.confidence === "low" ? `<span class="tag warn">Check before going</span>` : ""}
          ${p.booking === "required" ? `<span class="tag warn">Book ahead</span>` : ""}</div>
        ${p.status !== "open" && p.hours_note ? `<div class="small muted" style="margin-top:4px">${esc(p.hours_note.slice(0, 220))}${p.hours_note.length > 220 ? "…" : ""}</div>` : ""}
        <div class="tools" style="margin-top:6px">
          ${(p.status === "open" || p.status === "seasonal") ? `<button class="icon-btn" data-add="${p.id}" ${mine.has(p.id) ? "disabled" : ""}><i data-lucide="${mine.has(p.id) ? "check" : "plus"}"></i>${mine.has(p.id) ? "In my must-sees" : "Must-see"}</button>` : ""}
          ${p.url ? `<a class="icon-btn" href="${esc(p.url)}" target="_blank" rel="noopener"><i data-lucide="external-link"></i>Website</a>` : ""}
          ${galleryFor(p.id) ? `<button class="icon-btn" data-g3d="${p.id}"><i data-lucide="box"></i>3D view</button>` : ""}
          <a class="icon-btn" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}" target="_blank" rel="noopener"><i data-lucide="navigation"></i>Map</a>
          ${p.sources?.[0] ? `<a class="icon-btn" href="${esc(p.sources[0].url)}" target="_blank" rel="noopener" title="${esc(p.sources[0].title || "")}"><i data-lucide="book-open"></i>Source</a>` : ""}
        </div>
      </div></article>`;
  }).join("") + (items.length > 80 ? `<p class="muted small">Showing 80 of ${items.length}. Narrow the filters to see more.</p>` : "");
  icons();
  $$("#ex-list [data-place-id]").forEach(b => b.addEventListener("click", () => openPlace(state, b.dataset.placeId)));
  $$("#ex-list [data-g3d]").forEach(b => b.addEventListener("click", () => window.dispatchEvent(new CustomEvent("rihla-open-gallery", { detail: b.dataset.g3d }))));
  $$("#ex-list [data-add]").forEach(b => b.addEventListener("click", () => {
    if (!state.req.mustSee.includes(b.dataset.add)) state.req.mustSee.push(b.dataset.add);
    store.set("req", state.req);
    window.dispatchEvent(new Event("rihla-req"));
    toast(`Added to your must-sees. Build plans to include it.`);
    render(state);
  }));
}
