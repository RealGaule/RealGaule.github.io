// Rihla — plan detail: itinerary, map, stays, budget, notes, editing (manual + K2), export.
import { $, $$, esc, icons, money, moneyRange, toast, fmtDate, fmtMin, EMIRATE, CAT_ICON, MODE_ICON, MODE_LABEL, DAY_COLORS, store } from "../util.js";
import { planOne, hhmm, placeUtility } from "../engine/plan.js";
import { DIMENSIONS, defaultPrefs } from "../engine/dims.js";
import { radarDims, scoreBars, whyText, planFacts } from "./results.js";
import { dayStrip } from "./timeline.js";
import { openIntervals } from "../engine/check.js";
import { narrate, editPlan, guardText, k2Online } from "../k2.js";

let map = null, layers = [], pins = new Map(), ctl3d = null;
let focusDay = null, follow = true, spy = null;   // the day the map shows; whether it follows the itinerary as you scroll
const wide = matchMedia("(min-width: 1001px)");
let mapMode = store.get("mapMode", "2d");
let tab = "itinerary";
const shortName = n => n.split(/\s[—–-]\s|\s\(/)[0].trim();

// ------------------------------------------------------------------ open / close
export function closeDetail() {
  const d = $("#detail");
  if (d && !d.hidden) { d.hidden = true; d.innerHTML = ""; if (map) { map.remove(); map = null; } spy?.disconnect(); ctl3d?.destroy(); ctl3d = null; }
}

export function openDetail(state, plan, { keepTab = false, quiet = false } = {}) {
  if (!plan) return;
  state.openPlan = plan;
  if (!keepTab) tab = "itinerary";
  $$("[data-step-panel]").forEach(p => (p.hidden = true));
  const el = $("#detail");
  el.hidden = false;
  if (map) { map.remove(); map = null; }
  ctl3d?.destroy(); ctl3d = null;
  const { data, req } = state;
  const f = planFacts(plan, data);
  const edits = (state.edits ||= {})[plan.key];
  el.innerHTML = `
    <div class="detail-head">
      <div>
        <button class="btn btn-ghost btn-sm no-print" id="back-plans"><i data-lucide="arrow-left"></i> All plans</button>
        <div class="eyebrow" style="margin-top:12px">Plan ${plan.rank} · ${req.days} days · ${fmtDate(plan.days[0].date)} – ${fmtDate(plan.days[plan.days.length - 1].date)}</div>
        <h2 id="plan-title" style="margin-top:4px">${esc(plan.name)}</h2>
        <p class="muted" id="plan-intro" style="max-width:52em">${esc(whyText(plan, data, req.prefs))}</p>
        ${edits ? `<span class="tag ok"><i data-lucide="pencil"></i> edited</span> <button class="icon-btn no-print" id="undo-edits"><i data-lucide="undo-2"></i> Undo all edits</button>` : ""}
      </div>
      <div class="no-print" style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" id="print-btn"><i data-lucide="printer"></i> Print / PDF</button>
        <button class="btn btn-ghost btn-sm" id="ics-btn"><i data-lucide="calendar-plus"></i> Calendar</button>
      </div>
    </div>
    <div class="fact-strip">
      <details class="fs-match"><summary><b>${plan.scores.overall}</b><span>match <i data-lucide="chevron-down"></i></span></summary><div class="fs-pop card">${scoreBars(plan.scores.metrics, radarDims(req.prefs))}<p class="small muted">Computed from this plan; higher is better.</p></div></details>
      <div><b>${f.visits.length}</b><span>stops</span></div>
      <div><b>${fmtMin(f.travel)}</b><span>on the road</span></div>
      <div><b>≈ ${money(plan.cost.perPerson)}</b><span>per person</span></div>
      <div><b>${moneyRange(plan.cost.min, plan.cost.max)}</b><span>total, without flights</span></div>
    </div>
    <div class="tabs no-print" role="tablist">
      ${[["itinerary", "list-ordered", "Itinerary"], ["map", "map", "Map"], ["stay", "bed-double", "Where to stay"], ["budget", "wallet", "Budget"], ["notes", "info", "Good to know"]]
        .map(([k, i, l]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}"><i data-lucide="${i}"></i>${l}</button>`).join("")}
    </div>
    <div class="detail-layout">
      <div>
        <div data-tabpanel="itinerary" ${tab !== "itinerary" ? "hidden" : ""}>${itinerary(plan, state)}</div>
        <div data-tabpanel="map" ${tab !== "map" ? "hidden" : ""}></div>
        <div data-tabpanel="stay" ${tab !== "stay" ? "hidden" : ""}>${stays(plan, state)}</div>
        <div data-tabpanel="budget" ${tab !== "budget" ? "hidden" : ""}>${budget(plan, state)}</div>
        <div data-tabpanel="notes" ${tab !== "notes" ? "hidden" : ""}>${notes(plan, state)}</div>
      </div>
      <aside class="side-map no-print">
        <div class="card map-card" id="map-panel">
          <div class="map-top"><div class="map-mode" role="group" aria-label="Map type"><button data-mode="2d" aria-pressed="true"><i data-lucide="map"></i>Map</button><button data-mode="3d" aria-pressed="false"><i data-lucide="mountain"></i>3D terrain</button></div>
            <button type="button" class="btn btn-indigo btn-sm" id="ask-change"><i data-lucide="message-square"></i> Change this plan</button></div>
          <div id="map" role="region" aria-label="Map of the plan"></div><div id="map3d" role="region" aria-label="3D terrain map of the plan" hidden></div>
          <div class="map3d-bar" id="map3d-bar" hidden></div><div class="map-legend" id="map-legend"></div></div>
      </aside>
    </div>`;
  icons();
  $("#back-plans").addEventListener("click", () => { closeDetail(); $$("[data-step-panel]").forEach(p => (p.hidden = +p.dataset.stepPanel !== 3)); $("#step3").scrollIntoView({ behavior: "smooth" }); });
  $$(".tabs [data-tab]").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab, plan, state)));
  $("#print-btn").addEventListener("click", () => { $$("[data-tabpanel]").forEach(p => (p.hidden = false)); setTimeout(() => { window.print(); showTab(tab, plan, state); }, 50); });
  $("#ics-btn").addEventListener("click", () => downloadICS(plan, state));
  $("#undo-edits")?.addEventListener("click", () => { delete state.edits[plan.key]; rebuild(state, plan); });
  $("#ask-change").addEventListener("click", () => window.dispatchEvent(new CustomEvent("rihla-open-assistant", { detail: { hint: "What should change in this plan?" } })));
  bindStopTools(state, plan);
  if (wide.matches && tab === "map") tab = "itinerary";
  if (!keepTab) { focusDay = null; follow = true; }
  if (focusDay >= plan.days.length) focusDay = null;
  placeMap(plan, state);
  wide.onchange = () => { if (!el.hidden) { if (wide.matches && tab === "map") showTab("itinerary", plan, state); placeMap(plan, state); } };
  watchDays(plan);
  if (!quiet) $("#detail").scrollIntoView({ behavior: keepTab ? "auto" : "smooth", block: "start" });
  loadNarration(state, plan);
}

function showTab(k, plan, state) {
  tab = k; setTimeout(() => watchDays(plan));
  $$(".tabs [data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === k)));
  $$("[data-tabpanel]").forEach(p => (p.hidden = p.dataset.tabpanel !== k));
  if (k === "map") { if (!map) initMap(plan, state); else setTimeout(() => { map.invalidateSize(); showDay(plan, focusDay); }, 50); }
}

// ------------------------------------------------------------------ the map beside the itinerary
// wide screens: the map stays next to every tab; phones: it is a tab of its own. One panel, moved between the two places.
function placeMap(plan, state) {
  const panel = $("#map-panel"), home = wide.matches ? $(".side-map") : $('[data-tabpanel="map"]');
  if (panel.parentElement !== home) home.prepend(panel);
  if (!map && (wide.matches || tab === "map")) initMap(plan, state);
  else if (map) setTimeout(() => map?.invalidateSize(), 60);
}
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// day: a day index, or null for the whole trip
function showDay(plan, day) {
  focusDay = day;
  $$("#map-legend [data-layer]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.layer === (day === null ? "all" : String(day)))));
  if (!map) return;
  layers.forEach((g, i) => { if (day === null || i === day) g.addTo(map); else map.removeLayer(g); });
  const pts = (day === null ? layers : [layers[day]]).flatMap(g => g._pts);
  if (pts.length && $("#map").offsetWidth) map.fitBounds(pts, { padding: [36, 36], maxZoom: 14, animate: !still(), duration: .5 });
}
function watchDays(plan) {
  spy?.disconnect();
  if (!wide.matches || tab !== "itinerary") return;
  let last = focusDay, timer;
  // the day crossing the upper third of the window is the one being read
  spy = new IntersectionObserver(es => {
    const e = es.filter(x => x.isIntersecting).pop();
    if (!e || !follow) return;
    const day = +e.target.id.slice(4);
    clearTimeout(timer);
    timer = setTimeout(() => { if (day !== last || focusDay !== day) { last = day; showDay(plan, day); } }, 160);
  }, { rootMargin: "-30% 0px -65% 0px" });
  $$('[data-tabpanel="itinerary"] .day').forEach(x => spy.observe(x));
}
function litStop(id, on) {
  pins.get(id)?.getElement()?.classList.toggle("lit", on);
  pins.get(id)?.setZIndexOffset(on ? 1000 : 0);
}
function gotoStop(id) {
  const el = document.getElementById("stop-" + id);
  if (!el) return;
  el.scrollIntoView({ behavior: still() ? "auto" : "smooth", block: "center" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

// ------------------------------------------------------------------ 3D terrain view
async function setMapMode(m, plan, state) {
  mapMode = m; store.set("mapMode", m);
  $$(".map-mode [data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
  const two = m === "2d";
  $("#map").hidden = !two; $("#map-legend").hidden = !two;
  $("#map3d").hidden = two; $("#map3d-bar").hidden = two;
  if (two) { ctl3d?.destroy(); ctl3d = null; setTimeout(() => map?.invalidateSize(), 50); return; }
  if (ctl3d) return;
  const box = $("#map3d");
  box.innerHTML = `<div class="empty"><span class="spinner"></span> Loading the 3D terrain…</div>`;
  try {
    const mod = await import("./map3d.js");
    if (!mod.webglOK()) throw new Error("this browser has no WebGL");
    box.innerHTML = "";
    const c = await mod.mount3D(box, $("#map3d-bar"), plan, state);
    if (state.openPlan !== plan || mapMode !== "3d" || !box.isConnected) { c.destroy(); return; }
    ctl3d = c;
  } catch (e) {
    if (!box.isConnected) return;
    toast(`3D view unavailable (${e.message}); showing the flat map.`);
    store.set("mapMode", "2d");
    setMapMode("2d", plan, state);
    mapMode = "2d";
  }
}

// ------------------------------------------------------------------ itinerary
function placeLink(p) { return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`; }

function travelLine(it, data) {
  const to = data.geo.point(it.to);
  const label = it.home ? `back to ${to?.name ? shortName(to.name) : "hotel"}` : "";
  const extra = it.mode === "metro" ? ` · ${esc(it.via_from)} → ${esc(it.via_to)}` : it.mode === "train" ? ` · ${esc(it.via_from)} → ${esc(it.via_to)} (incl. taxis to and from the stations; book ahead)` : it.mode === "bus" && it.route ? ` · bus ${esc(it.route)}` : "";
  return `<li class="travel"><span class="time">${hhmm(it.at)}</span><span class="dot"></span>
    <span class="what"><i data-lucide="${MODE_ICON[it.mode] || "navigation"}"></i>${MODE_LABEL[it.mode] || it.mode} ${fmtMin(it.min)}${it.km > 0.6 ? ` · ${it.km} km` : ""}${it.aed ? ` · ≈ ${money(it.aed)}${it.perGroup ? "" : " total"}` : ""} ${label}${extra}</span></li>`;
}

function transferLine(t, data, title) {
  if (!t) return "";
  const a = data.geo.point(t.from), b = data.geo.point(t.to);
  return `<li class="travel"><span class="time"></span><span class="dot"></span><span class="what"><i data-lucide="${title === "arrive" ? "plane-landing" : title === "depart" ? "plane-takeoff" : "luggage"}"></i>
    ${title === "arrive" ? "From the airport" : title === "depart" ? "To the airport" : "Move to the next base"}: ${MODE_LABEL[t.mode] || t.mode} ${fmtMin(t.min)} · ${t.km} km${t.aed ? ` · ≈ ${money(t.aed)}` : ""}${t.mode === "train" ? ` · ${esc(t.via_from)} → ${esc(t.via_to)}. ${esc(t.note || "")}` : ""}
    <span class="muted">(${esc(shortName(a?.name || a?.code || ""))} → ${esc(shortName(b?.name || ""))})</span></span></li>`;
}

function openText(p, date) {
  const iv = openIntervals(p, date);
  if (!iv?.length) return "";
  return iv.some(([a, b]) => b - a >= 1440) ? "Open 24 hours" : `Open ${iv.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(", ")}`;
}

function stopCard(p, it, d, state) {
  const tags = [];
  if (p.booking === "required") tags.push(`<span class="tag warn"><i data-lucide="ticket"></i>Book ahead</span>`);
  else if (p.booking === "recommended") tags.push(`<span class="tag"><i data-lucide="ticket"></i>Booking recommended</span>`);
  if (p.dress_code) tags.push(`<span class="tag"><i data-lucide="shirt"></i>Dress code</span>`);
  if (it.hoursAssumed) tags.push(`<span class="tag warn" title="Hours not published in our data"><i data-lucide="clock-alert"></i>Check hours</span>`);
  if (p.confidence === "low") tags.push(`<span class="tag warn" title="Some details could not be verified"><i data-lucide="circle-help"></i>Verify details</span>`);
  if (p.status === "seasonal") tags.push(`<span class="tag"><i data-lucide="calendar-range"></i>Seasonal</span>`);
  if (p.setting === "outdoor") tags.push(`<span class="tag"><i data-lucide="sun"></i>Outdoors</span>`);
  if (p.wheelchair === "yes") tags.push(`<span class="tag ok"><i data-lucide="accessibility"></i>Step-free</span>`);
  const price = p.price_aed ? (p.price_aed.max === 0 ? "Free" : moneyRange(p.price_aed.min, p.price_aed.max)) : "Price not published";
  const n = d.visits.indexOf(p.id) + 1, open = it.hoursAssumed ? "" : openText(p, d.date);
  return `<li class="visit" id="stop-${p.id}" data-stop="${p.id}"><span class="time">${hhmm(it.at)}</span><span class="dot num" style="background:${DAY_COLORS[d.i % DAY_COLORS.length]}">${n}</span>
    <div class="stop">
      <div class="thumb">${p.photo ? `<img src="${esc(p.photo.thumb)}" alt="" loading="lazy">` : `<i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i>`}</div>
      <div>
        <h4>${esc(p.name)}</h4>
        <div class="sub"><span>${esc(EMIRATE[p.emirate])}</span><span>${fmtMin(it.dur)}</span><span>${esc(price)}${p.price_aed?.note ? ` <span title="${esc(p.price_aed.note)}">ⓘ</span>` : ""}</span><span>until ${hhmm(it.at + it.dur)}</span>${open ? `<span class="open-hrs"><i data-lucide="clock"></i>${open}</span>` : ""}</div>
        <div class="desc">${esc(p.description)}</div>
        ${p.tips?.length ? `<div class="small muted">Tip: ${esc(p.tips[0])}</div>` : ""}
        <div class="tags">${tags.join("")}</div>
        <div class="tools no-print">
          ${p.url ? `<a class="icon-btn" href="${esc(p.url)}" target="_blank" rel="noopener"><i data-lucide="external-link"></i>Website</a>` : ""}
          <a class="icon-btn" href="${placeLink(p)}" target="_blank" rel="noopener"><i data-lucide="navigation"></i>Map</a>
          <button class="icon-btn" data-swap="${p.id}" data-day="${d.i}"><i data-lucide="replace"></i>Swap</button>
          <button class="icon-btn" data-move="${p.id}"><i data-lucide="calendar-days"></i>Move</button>
          <button class="icon-btn" data-remove="${p.id}"><i data-lucide="trash-2"></i>Remove</button>
        </div>
        <div class="swap-box" id="swap-${p.id}"></div>
      </div></div></li>`;
}

function mealLine(it, data) {
  const f = it.food ? data.foodById.get(it.food) : null;
  const near = data.geo.point(it.near);
  const label = it.meal === "lunch" ? "Lunch" : "Dinner";
  return `<li class="meal"><span class="time">${hhmm(it.at)}</span><span class="dot"></span><div class="meal-line">
    <i data-lucide="utensils" style="width:15px;height:15px;vertical-align:-2px;color:var(--terracotta)"></i>
    ${f ? `<b>${label}: ${esc(f.name)}</b> <span class="muted small">· ${esc(f.cuisine)} · ${"$".repeat(f.price_level)}${f.emirati ? " · Emirati" : ""}</span>
      <div class="small muted">${esc(f.why || "")} ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">Website</a> · ` : ""}<a href="https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lon}" target="_blank" rel="noopener">Map</a></div>`
      : `<b>${label}</b> <span class="muted small">near ${esc(shortName(near?.name || "your hotel"))}</span>`}
  </div></li>`;
}

function itinerary(plan, state) {
  const { data } = state;
  return plan.days.map(d => {
    const base = data.stays.find(s => s.zone === d.zone);
    const items = (d.items || []).map(it => it.type === "travel" ? travelLine(it, data) : it.type === "meal" ? mealLine(it, data) : stopCard(data.poisById.get(it.id), it, d, state)).join("");
    const wx = d.high ? `${d.high}°C · sunset ${hhmm(d.sunset)}` : `sunset ${hhmm(d.sunset)}`;
    return `<section class="card day" id="day-${d.i}">
      <div class="day-head"><div class="num" style="background:${DAY_COLORS[d.i % DAY_COLORS.length]}">${d.i + 1}</div>
        <div><h3 data-day-title="${d.i}">${esc(dayTitle(d, data))}</h3><div class="meta">${fmtDate(d.date)} · base: ${esc(base?.name || d.zone)}${d.kind.move ? " · moving day" : ""}${d.ramadan ? " · Ramadan" : ""}</div>
        ${d.events?.length ? `<div class="meta">On now: ${d.events.map(esc).join(", ")}</div>` : ""}</div>
        <div class="wx">${wx}</div></div>
      ${dayStrip(d, data, DAY_COLORS[d.i % DAY_COLORS.length], d.hot)}
      <div class="day-body"><div class="day-text" data-day-text="${d.i}" hidden></div>
        <ul class="tl">${transferLine(d.transfer, data, d.kind.arrival ? "arrive" : "move")}${items || `<li><span class="time"></span><span class="dot"></span><div class="muted">${d.kind.departure ? "Departure day — time to pack and get to the airport." : "Free time: rest at the hotel, the pool or the beach."}</div></li>`}${transferLine(d.depTransfer, data, "depart")}</ul>
      </div></section>`;
  }).join("");
}

function dayTitle(d, data) {
  const ps = (d.visits || []).map(id => data.poisById.get(id));
  if (!ps.length) return d.kind.departure ? "Farewell" : "At leisure";
  const top = ps.slice().sort((a, b) => b.signature - a.signature)[0];
  const em = [...new Set(ps.map(p => EMIRATE[p.emirate]))];
  return `${shortName(top.name)}${em.length ? ` · ${em.join(" & ")}` : ""}`;
}

// ------------------------------------------------------------------ stays / budget / notes
function stays(plan, state) {
  const { data, req } = state;
  if (req.stayName) {   // white-label demo: the guest already has a hotel
    const st = data.stays.find(x => x.zone === req.stayZone);
    return `<div class="card stay-card"><h3 style="margin:0">You're staying at ${esc(req.stayName)}</h3>
      <p style="margin:0">Every day of this plan starts and ends at the hotel${st ? `, in ${esc(st.name)}` : ""}. Travel times are measured from that area.</p>
      ${st?.transit ? `<div class="small"><b>Getting around:</b> ${esc(st.transit)}</div>` : ""}
      <p class="small muted">Demo. Not affiliated with or endorsed by ${esc(req.stayName)}.</p></div>`;
  }
  return plan.segments.map(s => {
    const st = data.stays.find(x => x.zone === s.zone);
    if (!st) return "";
    const tierNames = { budget: "Budget", mid: "Mid-range", upscale: "Upscale", luxury: "Luxury" };
    const tiers = Object.entries(st.tiers || {}).map(([t, v]) => `<div style="margin-top:6px"><b>${tierNames[t]}</b> ${v.aed_per_night?.[0] ? `<span class="muted small">${moneyRange(v.aed_per_night[0], v.aed_per_night[1])} / night${v.estimate ? " (estimate from prices across the emirate)" : v.n_listed ? ` · ${v.n_listed} hotels listed` : ""}</span>` : `<span class="muted small">price not verified</span>`}${t === s.stay?.tier ? ` <span class="tag ok">your level</span>` : ""}
      <div class="ex">${(v.examples || []).map(e => `<a class="chip" href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.name)}${e.aed_listed ? ` <span class="muted">· ${money(e.aed_listed)}</span>` : ""} <i data-lucide="external-link"></i></a>`).join("")}</div></div>`).join("");
    return `<div class="card stay-card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3 style="margin:0">${esc(st.name)}</h3><span class="tag">${s.nights} night${s.nights > 1 ? "s" : ""}</span></div>
      <p style="margin:0">${esc(st.vibe || "")}</p>
      <div class="small"><b>Good for:</b> ${esc((st.good_for || []).join(", "))}${st.less_good_for?.length ? ` · <b>Less good for:</b> ${esc(st.less_good_for.join(", "))}` : ""}</div>
      <div class="small"><b>Getting around:</b> ${esc(st.transit || "")}</div>
      ${tiers}
      ${st.tips?.length ? `<div class="small muted" style="margin-top:6px">Tip: ${esc(st.tips[0])}</div>` : ""}
      <div class="small muted">${esc(st.price_note || "")}</div>
      <div><a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://www.booking.com/searchresults.html?ss=${encodeURIComponent(st.name.split(/[&,(]/)[0].trim() + ", United Arab Emirates")}&checkin=${plan.days.find(d => d.zone === s.zone)?.date}&group_adults=${Math.max(1, req.party.adults + req.party.seniors)}&group_children=${req.party.children}"><i data-lucide="search"></i> Search hotels for these dates</a></div>
    </div>`;
  }).join("") + `<p class="small muted">Prices are typical ranges for a standard double room, not live quotes.</p>`;
}

function budget(plan, state) {
  const c = plan.cost;
  const cats = { stay: ["Hotels", "var(--indigo-2)"], tickets: ["Tickets & activities", "var(--gold)"], transport: ["Getting around", "var(--teal)"], food: ["Food", "var(--terracotta)"] };
  const sum = {};
  for (const l of c.lines) { sum[l.cat] = sum[l.cat] || [0, 0]; sum[l.cat][0] += l.min; sum[l.cat][1] += l.max; }
  const max = Math.max(...Object.values(sum).map(v => v[1]), 1);
  return `<div class="card panel">
    <div class="muted small">Estimated total for ${c.people} traveler${c.people > 1 ? "s" : ""}, excluding flights</div>
    <div class="big-num">${moneyRange(c.min, c.max)}</div>
    <div class="muted">≈ ${money(c.perPerson)} per person</div>
    ${state.req.budget.perPersonAED ? `<div style="margin-top:6px">${c.perPerson <= state.req.budget.perPersonAED ? `<span class="tag ok">Within your budget of ${money(state.req.budget.perPersonAED)} per person</span>` : `<span class="tag warn">Above your budget of ${money(state.req.budget.perPersonAED)} per person</span>`}</div>` : ""}
    <div class="cost-bars" style="margin-top:18px">${Object.entries(sum).map(([k, v]) => `<div class="cost-row"><div class="lbl"><span>${cats[k][0]}</span><span>${moneyRange(v[0], v[1])}</span></div><div class="bar"><i style="width:${100 * v[1] / max}%;background:${cats[k][1]}"></i></div></div>`).join("")}</div>
    <div class="divider"><i data-lucide="star"></i></div>
    <table style="width:100%;font-size:.88rem;border-collapse:collapse">${c.lines.map(l => `<tr style="border-bottom:1px solid var(--line)"><td style="padding:6px 0">${esc(l.label)}${l.note ? `<div class="small muted">${esc(l.note)}</div>` : ""}</td><td style="text-align:right;white-space:nowrap">${moneyRange(l.min, l.max)}</td></tr>`).join("")}</table>
    <p class="small muted" style="margin-top:12px">Estimates from published prices and typical spending, not quotes. Taxi fares and tolls are approximate. Children are counted at 60% of adult ticket prices.</p>
  </div>`;
}

function notes(plan, state) {
  const { data, context } = { ...state, context: state.result.context };
  const groups = { book: ["Book ahead", "ticket"], dress: ["Dress codes", "shirt"], hours: ["Check opening hours", "clock-alert"], verify: ["Details to verify", "circle-help"], heat: ["Heat", "sun"], ramadan: ["Ramadan", "moon-star"], free: ["Free time", "coffee"], missed: ["Not included", "circle-slash"] };
  const by = {};
  for (const i of plan.issues) (by[i.kind] ||= []).push(i);
  const general = [
    "The weekend is Saturday–Sunday. Friday prayers (around 12:15–14:00) close mosques to visitors and shift some opening hours.",
    "Dress modestly in malls, souks and heritage sites; cover shoulders and knees at mosques (women also need a headscarf).",
    "Tap water is safe but most people drink bottled water. Carry water for any outdoor stop.",
    "Ride-hailing (Careem, Uber) and metered taxis are everywhere in Dubai and Abu Dhabi; agree fares only for desert or mountain trips.",
  ];
  const ev = [...new Set(plan.days.flatMap(d => d.events || []))];
  return `<div class="card panel">
    ${ev.length ? `<h3>Happening during your trip</h3><ul>${ev.map(e => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
    ${Object.entries(by).map(([k, list]) => `<h3 style="margin-top:14px;display:flex;gap:8px;align-items:center"><i data-lucide="${groups[k]?.[1] || "info"}" style="width:18px"></i>${groups[k]?.[0] || k}</h3>
      <ul class="issues">${list.map(i => `<li><i data-lucide="${groups[k]?.[1] || "info"}"></i><span>${i.day !== undefined ? `<b>Day ${i.day + 1}:</b> ` : ""}${esc(i.text)}</span></li>`).join("")}</ul>`).join("")}
    <h3 style="margin-top:16px">Good to know</h3><ul class="issues">${general.map(g => `<li><i data-lucide="lightbulb"></i><span>${esc(g)}</span></li>`).join("")}</ul>
    <div id="k2-tips"></div>
  </div>`;
}

// ------------------------------------------------------------------ map
function initMap(plan, state) {
  const { data } = state;
  if (!window.L) { $("#map").innerHTML = `<div class="empty">Map unavailable.</div>`; return; }
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  map = L.map("map", { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19, className: dark ? "tiles-dark" : "" }).addTo(map);
  layers = []; pins = new Map();
  const star = '<svg viewBox="0 0 64 64" width="30" height="30"><path fill="#1d2550" stroke="#f3d58a" stroke-width="3" d="M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z"/></svg>';
  plan.days.forEach(d => {
    const col = DAY_COLORS[d.i % DAY_COLORS.length];
    const g = L.layerGroup();
    const base = data.geo.point("stay:" + d.zone);
    const pts = [[base.lat, base.lon]];
    (d.visits || []).forEach((id, k) => {
      const p = data.poisById.get(id);
      pts.push([p.lat, p.lon]);
      const icon = L.divIcon({ className: "pin-box", iconSize: [28, 34], iconAnchor: [14, 32], html: `<svg class="pin" viewBox="0 0 28 34"><path d="M14 33C14 33 2 20 2 12a12 12 0 0 1 24 0c0 8-12 21-12 21z" fill="${col}" stroke="#fff" stroke-width="2"/><text x="14" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="Inter,sans-serif">${k + 1}</text></svg>` });
      const m = L.marker([p.lat, p.lon], { icon, title: p.name, alt: `Day ${d.i + 1}, stop ${k + 1}: ${p.name}` })
        .bindPopup(`<b>${esc(p.name)}</b><br>Day ${d.i + 1}, stop ${k + 1}<br><a href="${placeLink(p)}" target="_blank" rel="noopener">Directions</a>`).addTo(g);
      m.on("click", () => { if (wide.matches && tab === "itinerary") gotoStop(id); });
      pins.set(id, m);
    });
    g._pts = pts.slice();
    if (pts.length > 1) L.polyline([...pts, pts[0]], { color: col, weight: 3, opacity: .8, dashArray: "6 6", interactive: false }).addTo(g);
    layers.push(g);
  });
  plan.segments.forEach(s => {
    const b = data.geo.point("stay:" + s.zone);
    L.marker([b.lat, b.lon], { icon: L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 15], html: star }), title: "Hotel area" })
      .bindPopup(`<b>Stay: ${esc(b.name)}</b><br>${s.nights} night${s.nights > 1 ? "s" : ""}`).addTo(map);
  });
  map.setView([25.2, 55.3], 9, { animate: false });
  $("#map-legend").innerHTML = `<button data-layer="all">Whole trip</button>` + plan.days.map(d => `<button data-layer="${d.i}"><i style="background:${DAY_COLORS[d.i % DAY_COLORS.length]}"></i>Day ${d.i + 1}</button>`).join("") + `<span class="small muted">Lines show the order, not the road.</span>`;
  $$("#map-legend [data-layer]").forEach(b => b.addEventListener("click", () => {
    const day = b.dataset.layer === "all" ? null : +b.dataset.layer;
    follow = day !== null;   // "Whole trip" stays put while you read; a day follows the itinerary again
    showDay(plan, day);
    if (day !== null && wide.matches && tab === "itinerary") $(`#day-${day}`)?.scrollIntoView({ behavior: still() ? "auto" : "smooth", block: "start" });
  }));
  map.on("dragstart", () => { follow = false; });   // someone exploring the map keeps their view
  setTimeout(() => { if (map) { map.invalidateSize(); showDay(plan, focusDay); } }, 80);
  $$(".map-mode [data-mode]").forEach(b => b.addEventListener("click", () => setMapMode(b.dataset.mode, plan, state)));
  if (mapMode === "3d") setMapMode("3d", plan, state);
}

// ------------------------------------------------------------------ editing
function editsFor(state, plan) {
  const e = ((state.edits ||= {})[plan.key] ||= { exclude: [], pins: {}, dayPace: {}, prefs: {}, frozen: {} });
  // an edit changes only what it touches: every other stop stays on its day, and no new stops are added
  e.frozen = {};
  for (const d of plan.days) for (const id of d.visits || []) e.frozen[id] = d.i;
  return e;
}

function effectiveReq(state, key) {
  const e = state.edits?.[key];
  const r = structuredClone(state.req);
  if (!e) return r;
  r.exclude = [...new Set([...(r.exclude || []), ...e.exclude])];
  r.pins = { ...(e.frozen || {}), ...(r.pins || {}), ...e.pins };
  for (const id of r.exclude) delete r.pins[id];
  r.lockPinned = Object.keys(e.frozen || {}).length > 0;
  r.explicitPins = Object.keys(e.pins);
  r.dayPace = { ...(r.dayPace || {}), ...e.dayPace };
  r.prefs = { ...r.prefs, ...e.prefs };
  return r;
}

function rebuild(state, plan, message, { reopen = true, quiet = false } = {}) {
  let req = effectiveReq(state, plan.key);
  let np = planOne(state.data, req, plan.key);
  if (!np) { toast("That change could not be planned."); return; }
  // a stop the user placed on a day that cannot hold it (too far, too long, closed): undo that placement
  const e = state.edits?.[plan.key];
  const lost = Object.entries(e?.pins || {}).filter(([id, day]) => !(np.days[day]?.visits || []).includes(id));
  if (lost.length) {
    for (const [id] of lost) delete e.pins[id];
    req = effectiveReq(state, plan.key);
    np = planOne(state.data, req, plan.key) || np;
    const nm = id => shortName(state.data.poisById.get(id)?.name || id);
    message = `${lost.map(([id, d]) => `${nm(id)} does not fit on day ${+d + 1}`).join("; ")} (distance, opening hours or time), so it stays where it was.`;
  }
  np.rank = plan.rank;
  const i = state.result.plans.findIndex(p => p.key === plan.key);
  state.result.plans[i] = np;
  if (state.openPlan?.key === np.key) state.openPlan = np;
  if (reopen) openDetail(state, np, { keepTab: true, quiet });
  if (message) toast(message);
  return np;
}

function bindStopTools(state, plan) {
  const { data } = state;
  $$("[data-goto]").forEach(b => {
    b.addEventListener("click", () => gotoStop(b.dataset.goto));
    b.addEventListener("pointerenter", () => litStop(b.dataset.goto, true)); b.addEventListener("pointerleave", () => litStop(b.dataset.goto, false));
  });
  $$("[data-stop]").forEach(li => { li.addEventListener("pointerenter", () => litStop(li.dataset.stop, true)); li.addEventListener("pointerleave", () => litStop(li.dataset.stop, false)); });
  $$("[data-remove]").forEach(b => b.addEventListener("click", () => {
    const e = editsFor(state, plan); e.exclude.push(b.dataset.remove); delete e.pins[b.dataset.remove];
    rebuild(state, plan, `Removed ${shortName(data.poisById.get(b.dataset.remove).name)}; the rest of the plan is unchanged.`);
  }));
  $$("[data-move]").forEach(b => b.addEventListener("click", () => {
    const box = $(`#swap-${b.dataset.move}`);
    box.innerHTML = `<div class="chips" style="margin-top:6px">${plan.days.map(d => `<button class="chip" data-to="${d.i}">Day ${d.i + 1}</button>`).join("")}</div>`;
    $$("[data-to]", box).forEach(x => x.addEventListener("click", () => {
      const e = editsFor(state, plan); e.pins[b.dataset.move] = +x.dataset.to;
      rebuild(state, plan, `Moved to day ${+x.dataset.to + 1}.`);
    }));
  }));
  $$("[data-swap]").forEach(b => b.addEventListener("click", () => {
    const id = b.dataset.swap, day = +b.dataset.day;
    const p = data.poisById.get(id);
    const inPlan = new Set(plan.days.flatMap(d => d.visits || []));
    const req = effectiveReq(state, plan.key);
    const alts = data.pois.filter(q => !inPlan.has(q.id) && (q.status === "open" || q.status === "seasonal") && !req.exclude.includes(q.id) && q.months_open.includes(plan.days[day].month))
      .map(q => ({ q, d: data.geo.drive(id, q.id).min, u: placeUtility(q, req, { sig: 1, off: 0 }) }))
      .filter(x => x.d <= 40).sort((a, b) => b.u - a.u).slice(0, 6);
    const box = $(`#swap-${id}`);
    box.innerHTML = alts.length ? `<div class="small muted" style="margin-top:6px">Nearby alternatives to ${esc(shortName(p.name))}:</div><div class="chips" style="margin-top:4px">${alts.map(x => `<button class="chip" data-alt="${x.q.id}"><i data-lucide="${CAT_ICON[x.q.category] || "map-pin"}"></i>${esc(shortName(x.q.name))}</button>`).join("")}</div>` : `<div class="small muted">No nearby alternatives.</div>`;
    icons();
    $$("[data-alt]", box).forEach(x => x.addEventListener("click", () => {
      const e = editsFor(state, plan); e.exclude.push(id); e.pins[x.dataset.alt] = day;
      rebuild(state, plan, `Swapped in ${shortName(data.poisById.get(x.dataset.alt).name)}.`);
    }));
  }));
}

function compactPlan(plan, data) {
  return { name: plan.name, days: plan.days.map(d => ({ day: d.i + 1, date: d.date, base: data.stays.find(s => s.zone === d.zone)?.name, stops: (d.visits || []).map(id => ({ id, name: data.poisById.get(id).name })) })) };
}

// K2 turns a change request into checked edit ops (days 0-based). Shared by this panel and the assistant.
export async function proposeEdit(state, plan, text) {
  const { data } = state;
  const inPlan = new Set(plan.days.flatMap(d => d.visits || []));
  const bases = plan.segments.map(s => "stay:" + s.zone);
  const req = effectiveReq(state, plan.key);
  const catalogue = data.pois.filter(p => !inPlan.has(p.id) && (p.status === "open" || p.status === "seasonal") && bases.some(b => data.geo.drive(b, p.id).min <= 120))
    .map(p => ({ p, u: placeUtility(p, req, { sig: 1, off: 0.2 }) })).sort((a, b) => b.u - a.u).slice(0, 70)
    .map(({ p }) => ({ id: p.id, name: p.name, emirate: p.emirate, category: p.category }));
  // places named in the request are always in the catalogue
  for (const p of data.pois) if (!inPlan.has(p.id) && text.toLowerCase().includes(shortName(p.name).toLowerCase()) && !catalogue.some(c => c.id === p.id)) catalogue.push({ id: p.id, name: p.name, emirate: p.emirate, category: p.category });
  const lvl = l => DIMENSIONS.filter(d => req.prefs[d.id] === l).map(d => d.label);
  const r = await editPlan(text, { ...compactPlan(plan, data), wishes: { must: lvl("must"), important: lvl("important"), avoid: lvl("avoid") }, must_see: (req.mustSee || []).map(id => data.poisById.get(id)?.name) }, catalogue);
  const valid = id => data.poisById.has(id), dayOk = d => Number.isInteger(d) && d >= 0 && d < plan.days.length;
  const ops = [];
  for (const raw of r.ops || []) {
    const op = { ...raw };
    if (Number.isInteger(op.day)) op.day -= 1;   // K2 uses day numbers from 1
    if (op.op === "remove" && valid(op.id)) ops.push(op);
    else if ((op.op === "add" || op.op === "move") && valid(op.id) && dayOk(op.day)) ops.push(op);
    else if (op.op === "swap" && valid(op.out) && valid(op.in)) ops.push(op);
    else if (op.op === "pace" && dayOk(op.day) && ["relaxed", "balanced", "packed"].includes(op.value)) ops.push(op);
    else if (op.op === "pref" && DIMENSIONS.some(d => d.id === op.dim) && ["must", "important", "neutral", "avoid"].includes(op.value)) ops.push(op);
  }
  return { reply: r.reply || "", ops };
}

// apply checked ops; returns the rebuilt plan and what to restore for an undo
export function applyEdit(state, plan, ops, { reopen = true, quiet = false } = {}) {
  const before = state.edits?.[plan.key] ? structuredClone(state.edits[plan.key]) : null;
  const e = editsFor(state, plan);
  for (const op of ops) {
    if (op.op === "remove") { e.exclude.push(op.id); delete e.pins[op.id]; }
    else if (op.op === "add") { e.pins[op.id] = op.day; e.exclude = e.exclude.filter(x => x !== op.id); }
    else if (op.op === "move") e.pins[op.id] = op.day;
    else if (op.op === "swap") { const day = plan.days.find(d => (d.visits || []).includes(op.out))?.i ?? 0; e.exclude.push(op.out); e.pins[op.in] = day; }
    else if (op.op === "pace") e.dayPace[op.day] = op.value;
    else if (op.op === "pref") { e.prefs[op.dim] = op.value; e.frozen = {}; }
  }
  const np = rebuild(state, plan, undefined, { reopen, quiet });
  return { np, before };
}
export function undoEdit(state, planKey, before) {
  state.edits ||= {};
  if (before) state.edits[planKey] = before; else delete state.edits[planKey];
  const plan = state.result?.plans.find(p => p.key === planKey);
  return plan ? rebuild(state, plan, undefined, { reopen: !$("#detail").hidden, quiet: true }) : null;
}


// ------------------------------------------------------------------ narration
async function loadNarration(state, plan) {
  const { data } = state;
  if (!(await k2Online())) return;
  const lvl = l => DIMENSIONS.filter(d => state.req.prefs[d.id] === l).map(d => d.label);
  const compact = {
    plan_name: plan.name, month: plan.days[0].date.slice(0, 7),
    wishes: { must: lvl("must"), important: lvl("important"), avoid: lvl("avoid") },
    travellers: state.req.party, budget: state.req.budget.tier,
    bases: plan.segments.map(s => ({ area: data.stays.find(x => x.zone === s.zone)?.name, nights: s.nights })),
    days: plan.days.map(d => ({ i: d.i, stops: (d.items || []).filter(i => i.type === "visit").map(i => {
      const p = data.poisById.get(i.id);
      return { name: shortName(p.name), category: p.category, part_of_day: i.at < 720 ? "morning" : i.at < 1020 ? "afternoon" : "evening", about: p.description };
    }), meals: (d.items || []).filter(i => i.food).map(i => shortName(data.foodById.get(i.food).name)) })),
  };
  const fp = plan.key + ":" + plan.days.map(d => (d.visits || []).join(",")).join("|");
  let out;
  const intro = $("#plan-intro");
  intro?.insertAdjacentHTML("beforeend", ` <span class="k2-wait muted small" id="k2-wait"><span class="spinner"></span> K2 Horizon is writing notes for this plan…</span>`);
  try { out = await narrate(compact, fp); } catch { $("#k2-wait")?.remove(); return; }
  $("#k2-wait")?.remove();
  if (state.openPlan?.key !== plan.key || $("#detail").hidden) return;
  const allowed = [...plan.days.flatMap(d => (d.visits || []).map(id => shortName(data.poisById.get(id).name))),
    ...plan.days.flatMap(d => (d.items || []).filter(i => i.food).map(i => shortName(data.foodById.get(i.food).name))),
    ...plan.segments.map(s => data.stays.find(x => x.zone === s.zone)?.name || "")];
  const allNames = [...data.pois.map(p => shortName(p.name)), ...(data.food || []).map(f => shortName(f.name))];
  const g = t => guardText(t, allowed, allNames);
  if (out.intro && g(out.intro)) $("#plan-intro").innerHTML = `${esc(g(out.intro))} <span class="tag" title="Written by K2 Horizon from this plan"><i data-lucide="sparkles"></i>K2</span>`;
  for (const d of out.days || []) {
    const t = $(`[data-day-text="${d.i}"]`), h = $(`[data-day-title="${d.i}"]`);
    if (t && g(d.text)) { t.textContent = g(d.text); t.hidden = false; }
    if (h && d.title && g(d.title) === d.title.trim()) h.textContent = d.title;
  }
  const tips = (out.tips || []).map(g).filter(Boolean);
  if (tips.length && $("#k2-tips")) $("#k2-tips").innerHTML = `<h3 style="margin-top:16px">Tips for this plan <span class="tag"><i data-lucide="sparkles"></i>K2</span></h3><ul class="issues">${tips.map(t => `<li><i data-lucide="sparkles"></i><span>${esc(t)}</span></li>`).join("")}</ul>`;
  icons();
}

// ------------------------------------------------------------------ calendar export
function downloadICS(plan, state) {
  const { data } = state;
  const pad = n => String(n).padStart(2, "0");
  const stamp = (date, min) => { // local Dubai time (UTC+4) -> UTC
    const t = new Date(`${date}T00:00:00Z`).getTime() + (min - 240) * 60000;
    const d = new Date(t);
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
  };
  const escI = s => String(s).replace(/[,;\\]/g, m => "\\" + m).replace(/\n/g, "\\n");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rihla//UAE Trip Planner//EN", "CALSCALE:GREGORIAN"];
  for (const d of plan.days) for (const it of d.items || []) {
    if (it.type !== "visit") continue;
    const p = data.poisById.get(it.id);
    lines.push("BEGIN:VEVENT", `UID:${plan.key}-${d.i}-${p.id}@rihla`, `DTSTAMP:${stamp(d.date, 0)}`, `DTSTART:${stamp(d.date, it.at)}`, `DTEND:${stamp(d.date, it.at + it.dur)}`,
      `SUMMARY:${escI(p.name)}`, `LOCATION:${escI(p.name + ", " + EMIRATE[p.emirate])}`, `GEO:${p.lat};${p.lon}`,
      `DESCRIPTION:${escI(p.description + (p.url ? "\n" + p.url : ""))}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `rihla-${plan.template}.ics`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
