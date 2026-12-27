// Rihla — the answer to "plan my trip": one plan on one screen. Days are closed until the traveler opens one; the map shows what is open.
// Everything else (a place, a ride, hotels, costs, other plans) opens in the sheet, on a tap.
import { $, $$, esc, icons, money, moneyRange, toast, fmtDate, fmtMin, EMIRATE, CAT_ICON, MODE_ICON, MODE_LABEL, DAY_COLORS, store } from "../util.js";
import { planOne, hhmm, placeUtility, firstVisit, CLASSICS } from "../engine/plan.js";
import { DIMENSIONS } from "../engine/dims.js";
import { whyText, planFacts, openOptions } from "./results.js";
import { dayStrip } from "./timeline.js";
import { openPlace, openRide } from "./place.js";
import { go, view, openSheet, closeSheet, reduced } from "./stage.js";
import { travel } from "./scene.js";
import { basis } from "../engine/intake.js";
import { todo, dayRoute, todayIn, stayDates } from "../engine/trip.js";
import { forecast, inRange, firstForecast, dayArea, areaName, sky, caution } from "../engine/weather.js";
import { narrate, editPlan, guardText, k2Online } from "../k2.js";

let map = null, layers = [], pins = new Map(), ctl3d = null;
let mapMode = "2d";
let openIx = null;          // the open day, or null for the whole trip
const shortName = n => n.split(/\s[—–-]\s|\s\(/)[0].trim();
const colorOf = i => DAY_COLORS[i % DAY_COLORS.length];

export function closeDetail() {
  if (map) { map.remove(); map = null; }
  ctl3d?.destroy(); ctl3d = null;
}

export function openDetail(state, plan, { keepTab = false, quiet = false } = {}) {
  if (!plan) return;
  state.openPlan = plan;
  if (!keepTab) { openIx = todayIn(plan)?.i ?? null; mapMode = "2d"; }      // during the trip: today, open
  if (openIx !== null && openIx >= plan.days.length) openIx = null;
  if (view() === "plan") { render(state, plan, !keepTab && !quiet); if (!keepTab) window.scrollTo({ top: 0, behavior: "instant" }); return; }
  go("plan", { run: () => render(state, plan, true) });
}

// the plan the traveler is on, with their changes: kept for a reload and put into share links
export const mine = (state, plan) => ({ trip: `${state.req.start}/${state.req.days}`, key: plan.key, name: plan.name, edits: state.edits?.[plan.key] || null });
export function restoreMine(state, m) {
  if (!m?.key || m.trip !== `${state.req.start}/${state.req.days}`) return null;
  if (m.edits) (state.edits ||= {})[m.key] = m.edits;
  const { plans } = state.result, i = plans.findIndex(p => p.key === m.key);
  if (i >= 0 && !m.edits) return plans[i];
  const p = planOne(state.data, effectiveReq(state, m.key), m.key);
  if (!p) return null;
  if (i >= 0) { p.rank = plans[i].rank; plans[i] = p; } else plans.unshift(p);
  return p;
}

function render(state, plan, fresh) {
  closeDetail();
  store.set("mine", mine(state, plan));
  const { data, req } = state, el = $("#detail"), f = planFacts(plan, data);
  const edits = (state.edits ||= {})[plan.key], others = state.result.plans.length - 1;
  const list = todo(plan, data, req), left = list.length - doneOf(plan).filter(k => list.some(t => t.k === k)).length;
  const a = plan.days[0].date, b = plan.days[plan.days.length - 1].date;
  travel(1, { instant: !fresh });
  el.classList.toggle("fresh", fresh);
  el.innerHTML = `
    <header class="pa-head">
      <span class="arabic" lang="ar" aria-hidden="true">خطتك</span>
      <button type="button" class="pa-trip" id="adjust" title="Change your trip">${req.days} day${req.days > 1 ? "s" : ""} · ${fmtDate(a)} – ${fmtDate(b)} <i data-lucide="pencil"></i></button>
      <h1 id="plan-title">${esc(plan.name)}</h1>
      <p id="plan-intro">${esc(whyText(plan, data, req.prefs))}</p>
      ${state.intake?.said?.length ? `<p class="pa-told"><span>Built on what you told me</span>${basis(req, data, state.intake).map(x => `<b>${esc(x)}</b>`).join("")}</p>` : ""}
      ${firstVisit(req) && plan.days.some(d => (d.visits || []).some(id => CLASSICS.includes(id))) ? `<p class="pa-first no-print">Includes classics for a first visit. <button type="button" class="pa-link" id="been">Been before? Show me less obvious places</button></p>` : ""}
      ${plan.short ? `<p class="pa-first"><i data-lucide="info"></i> The closest we could get. There is less than you asked for of: ${esc(plan.short.split("; ").map(x => x.split(":")[0].toLowerCase()).join(", "))}. A longer trip or a rental car may help.</p>` : ""}
      ${edits ? `<p class="pa-edited"><span class="tag ok"><i data-lucide="pencil"></i> edited and re-checked</span> <button class="icon-btn no-print" id="undo-edits"><i data-lucide="undo-2"></i> Undo all edits</button></p>` : ""}
      <div class="pa-act no-print">
        ${others > 0 ? `<button class="btn btn-gold btn-sm" id="others"><i data-lucide="shuffle"></i> Show me another way</button>` : ""}
        <button class="btn btn-glass btn-sm" id="share-btn"><i data-lucide="link"></i> Share</button>
        <button class="btn btn-glass btn-sm" id="ics-btn"><i data-lucide="calendar-plus"></i> Calendar</button>
        <button class="btn btn-glass btn-sm" id="print-btn"><i data-lucide="printer"></i> Print</button>
      </div>
    </header>
    <div class="pa-facts">
      <button type="button" data-info="budget"><i data-lucide="wallet"></i><span><b>≈ ${money(plan.cost.perPerson)}</b> per person</span></button>
      <button type="button" data-info="stay"><i data-lucide="bed-double"></i><span><b>${plan.hotel ? "Your hotel" : `${plan.segments.length} area${plan.segments.length > 1 ? "s" : ""}`}</b> to stay</span></button>
      <button type="button" data-info="notes"><i data-lucide="${left ? "list-checks" : "circle-check"}"></i><span id="todo-left">${todoLeft(left)}</span></button>
      <span class="pa-fact"><i data-lucide="map-pin"></i><span><b>${f.visits.length}</b> stops, timed for your dates</span></span>
    </div>
    <div class="pa-body">
      <div class="pa-days"><p class="wx-note" id="wx-note" hidden></p>${itinerary(plan, state)}</div>
      <aside class="side-map no-print"><div class="map-card illum" id="map-panel">
        <div class="map-top"><b id="map-title">The whole trip</b><div class="map-mode" role="group" aria-label="Map type"><button data-mode="2d" aria-pressed="true"><i data-lucide="map"></i>Map</button><button data-mode="3d" aria-pressed="false"><i data-lucide="mountain"></i>3D</button></div></div>
        <div id="map" role="region" aria-label="Map of the plan"></div><div id="map3d" role="region" aria-label="3D terrain map of the plan" hidden></div>
        <div class="map3d-bar" id="map3d-bar" hidden></div></div></aside>
    </div>`;
  icons();
  $("#others")?.addEventListener("click", () => openOptions(state));
  $("#adjust").addEventListener("click", () => window.dispatchEvent(new Event("rihla-adjust")));
  $("#been")?.addEventListener("click", () => { state.req.been = true; window.dispatchEvent(new Event("rihla-build")); });
  $("#share-btn").addEventListener("click", () => window.dispatchEvent(new Event("rihla-share")));
  $("#ics-btn").addEventListener("click", () => downloadICS(plan, state));
  $("#print-btn").addEventListener("click", () => printPlan(plan, state));
  $("#undo-edits")?.addEventListener("click", () => { delete state.edits[plan.key]; rebuild(state, plan); });
  $$("[data-info]").forEach(x => x.addEventListener("click", () => openInfo(x.dataset.info, plan, state)));
  bindDays(state, plan);
  if (openIx !== null) setDay(plan, openIx, true);
  initMap(plan, state);
  loadNarration(state, plan);
  loadWeather(state, plan);
}

const INFO = { budget: ["What it costs", "الميزانية"], stay: ["Where to stay", "الإقامة"], notes: ["Before you go", "قبل السفر"] };
function openInfo(k, plan, state) {
  openSheet({ title: INFO[k][0], ar: INFO[k][1], cls: "sh-info", html: { budget, stay: stays, notes: (p, s) => checklist(p, s) + notes(p, s) }[k](plan, state), onOpen: d => $$("[data-todo]", d).forEach(b => b.addEventListener("change", () => {
    const done = new Set(doneOf(plan)); b.checked ? done.add(b.dataset.todo) : done.delete(b.dataset.todo);
    store.set("todo", { start: plan.days[0].date, done: [...done] });
    const n = $$("[data-todo]", d).filter(x => !x.checked).length;
    $("#todo-left").innerHTML = todoLeft(n);
  })) });
}
const todoLeft = n => (n ? `<b>${n}</b> thing${n > 1 ? "s" : ""} to do before you go` : "<b>All set</b> nothing left to arrange");
// what the traveler ticked; kept per trip start date, so another plan for the same dates keeps the ticks
function doneOf(plan) { const t = store.get("todo", null); return t && t.start === plan.days[0].date ? t.done : []; }
function checklist(plan, state) {
  const done = new Set(doneOf(plan)), G = { hotel: ["Hotels", "bed-double"], book: ["Book ahead", "ticket"], maybe: ["Worth booking", "calendar-check"], check: ["Check the hours", "clock-alert"], pack: ["Pack", "shirt"] };
  const list = todo(plan, state.data, state.req);
  return Object.entries(G).map(([g, [t, ic]]) => {
    const xs = list.filter(x => x.g === g);
    return xs.length ? `<h3 class="td-h"><i data-lucide="${ic}"></i>${t}</h3><ul class="td">${xs.map(x => `<li><label><input type="checkbox" data-todo="${esc(x.k)}" ${done.has(x.k) ? "checked" : ""}><span><b>${esc(x.t)}</b>${x.s ? `<small>${esc(x.s)}</small>` : ""}</span></label>${x.url ? `<a class="btn btn-ghost btn-sm" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.go)} <i data-lucide="external-link"></i></a>` : ""}</li>`).join("")}</ul>` : "";
  }).join("");
}
function printPlan(plan, state) {
  $("#detail").insertAdjacentHTML("beforeend", `<div class="print-only">${stays(plan, state)}${budget(plan, state)}${notes(plan, state)}</div>`);
  icons();
  setTimeout(() => { window.print(); $(".print-only")?.remove(); }, 60);
}

// ------------------------------------------------------------------ days: closed by default, one open at a time
function setDay(plan, day, instant = false) {
  openIx = day;
  $$(".pa-days .day").forEach(s => {
    const on = +s.id.slice(4) === day;
    s.classList.toggle("open", on); s.classList.toggle("faded", day !== null && !on);
    $(".day-head", s).setAttribute("aria-expanded", String(on));
    $(".day-fold", s).inert = !on;
  });
  if (!instant && day !== null && innerWidth > 1000) setTimeout(() => { const h = $(`#day-${day}`); if (h && h.getBoundingClientRect().top < 70) h.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); }, 380);
  if (map) showDay(plan, day);
}
function bindDays(state, plan) {
  $$(".pa-days .day-head").forEach(h => h.addEventListener("click", () => { const d = +h.closest(".day").id.slice(4); setDay(plan, openIx === d ? null : d); }));
  const openStop = id => {
    const d = plan.days.find(x => (x.visits || []).includes(id)), it = d.items.find(x => x.type === "visit" && x.id === id);
    openPlace(state, id, { visit: { date: d.date, at: it.at, dur: it.dur }, edit: stopTools(state, plan, id, d.i) });
  };
  $$("#detail [data-stop], #detail [data-goto]").forEach(b => {
    const id = b.dataset.stop || b.dataset.goto;
    b.addEventListener("click", () => openStop(id));
    b.addEventListener("pointerenter", () => litStop(id, true)); b.addEventListener("pointerleave", () => litStop(id, false));
    b.addEventListener("focus", () => litStop(id, true)); b.addEventListener("blur", () => litStop(id, false));
  });
  $$("#detail [data-ride]").forEach(b => b.addEventListener("click", () => {
    const [i, k] = b.dataset.ride.split(":"), d = plan.days[+i];
    openRide(state, k === "in" ? d.transfer : k === "out" ? d.depTransfer : d.items[+k], { airport: (k === "in" && d.kind.arrival) || k === "out" });
  }));
  pinOpen = openStop;
}
let pinOpen = () => {};
function litStop(id, on) {
  pins.get(id)?.getElement()?.classList.toggle("lit", on);
  pins.get(id)?.setZIndexOffset(on ? 1000 : 0);
}

// day: a day index, or null for the whole trip
function showDay(plan, day) {
  $("#map-title").textContent = day === null ? "The whole trip" : `Day ${day + 1}`;
  layers.forEach((g, i) => { if (day === null || i === day) g.addTo(map); else map.removeLayer(g); });
  const pts = (day === null ? layers : [layers[day]]).flatMap(g => g._pts);
  if (!pts.length || !$("#map").offsetWidth) return;
  if (reduced()) map.fitBounds(pts, { padding: [40, 40], maxZoom: 14, animate: false });
  else map.flyToBounds(pts, { padding: [40, 40], maxZoom: 14, duration: .9 });
  drawLines(day === null ? 0 : 500);
}
// each day's route draws itself, one after the other
function drawLines(wait) {
  if (reduced()) return;
  let k = 0;
  layers.forEach(g => {
    const p = g._line?.getElement?.();
    if (!p || !map.hasLayer(g)) return;
    p.setAttribute("pathLength", "1"); p.classList.remove("draw"); void p.getBoundingClientRect();
    p.style.setProperty("--w", `${wait + 260 * k++}ms`); p.classList.add("draw");
  });
}

// ------------------------------------------------------------------ 3D terrain view
async function setMapMode(m, plan, state) {
  mapMode = m;
  $$(".map-mode [data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
  const two = m === "2d";
  $("#map").hidden = !two;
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
    setMapMode("2d", plan, state);
    mapMode = "2d";
  }
}

// ------------------------------------------------------------------ itinerary

const rideBtn = (key, icon, html) => `<button type="button" class="ride-b" data-ride="${key}"><i data-lucide="${icon}"></i>${html}<i data-lucide="chevron-right" class="go"></i></button>`;
function travelLine(it, data, d, k) {
  const to = data.geo.point(it.to);
  return `<li class="travel"><span class="time">${hhmm(it.at)}</span><span class="dot"></span>${rideBtn(`${d.i}:${k}`, MODE_ICON[it.mode] || "navigation",
    `${MODE_LABEL[it.mode] || it.mode} ${fmtMin(it.min)}${it.home ? ` back to ${esc(to?.name ? shortName(to.name) : "the hotel")}` : ""}`)}</li>`;
}
function transferLine(t, d, kind) {
  if (!t) return "";
  const icon = kind === "arrive" ? "plane-landing" : kind === "depart" ? "plane-takeoff" : "luggage";
  const what = kind === "arrive" ? "From the airport" : kind === "depart" ? "To the airport" : "Move to the next hotel";
  return `<li class="travel"><span class="time"></span><span class="dot"></span>${rideBtn(`${d.i}:${kind === "depart" ? "out" : "in"}`, icon, `${what}: ${MODE_LABEL[t.mode] || t.mode} ${fmtMin(t.min)}`)}</li>`;
}

// one line per stop: what, when, and only what needs action. The rest opens on a tap.
function stopCard(p, it, d, n) {
  const flag = p.booking === "required" ? ["ticket", "Book ahead"] : it.hoursAssumed ? ["clock-alert", "Check hours"] : p.confidence === "low" ? ["circle-help", "Check details"] : null;
  return `<li class="visit" id="stop-${p.id}"><span class="time">${hhmm(it.at)}</span><span class="dot num" style="background:${colorOf(d.i)}">${n}</span>
    <button type="button" class="stop-b" data-stop="${p.id}">
      <span class="thumb">${p.photo ? `<img src="${esc(p.photo.thumb.replace("/960px-", "/330px-"))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i>`}</span>
      <span class="tx"><b>${esc(shortName(p.name))}</b><span>${fmtMin(it.dur)} · until ${hhmm(it.at + it.dur)}</span></span>
      ${flag ? `<span class="tag warn"><i data-lucide="${flag[0]}"></i>${flag[1]}</span>` : ""}<i data-lucide="chevron-right" class="go"></i></button></li>`;
}

function mealLine(it, data) {
  const f = it.food ? data.foodById.get(it.food) : null, near = data.geo.point(it.near);
  const label = it.meal === "lunch" ? "Lunch" : "Dinner";
  return `<li class="meal"><span class="time">${hhmm(it.at)}</span><span class="dot"></span><div class="meal-line"><i data-lucide="utensils"></i>
    ${f ? `<span>${label} at <a href="${esc(f.url || `https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lon}`)}" target="_blank" rel="noopener" title="${esc(f.why || "")}">${esc(f.name)}</a> <span class="muted">${esc(f.cuisine)}</span></span>` : `<span>${label} near ${esc(shortName(near?.name || "your hotel"))}</span>`}</div></li>`;
}

function itinerary(plan, state) {
  const { data } = state;
  return plan.days.map(d => {
    let n = 0;
    const items = (d.items || []).map((it, k) => it.type === "travel" ? travelLine(it, data, d, k) : it.type === "meal" ? mealLine(it, data) : stopCard(data.poisById.get(it.id), it, d, ++n)).join("");
    const names = (d.visits || []).map(id => shortName(data.poisById.get(id).name));
    const route = dayRoute(d, data), today = todayIn(plan)?.i === d.i;
    return `<section class="day${today ? " today" : ""}" id="day-${d.i}" style="--c:${colorOf(d.i)};--i:${d.i}">
      <button type="button" class="day-head" aria-expanded="false"><span class="num">${d.i + 1}</span>
        <span class="dh-t"><b data-day-title="${d.i}">${esc(dayTitle(d, data))}</b><span>${fmtDate(d.date)}${d.high ? `<span data-wx="${d.i}" title="Typical high for the month"> · usually ${d.high}°</span>` : ""}${d.kind.move ? " · moving day" : ""}${d.ramadan ? " · Ramadan" : ""}${today ? ` <em class="now">Today</em>` : ""}</span></span>
        <i data-lucide="chevron-down" class="chev"></i></button>
      ${names.length ? dayStrip(d, data, colorOf(d.i), d.hot) : ""}
      <div class="day-fold" inert><div><p class="day-wx" data-wxl="${d.i}" hidden></p><p class="day-text" data-day-text="${d.i}" hidden></p>
        ${route ? `<a class="btn btn-ghost btn-sm day-go no-print" href="${esc(route)}" target="_blank" rel="noopener"><i data-lucide="navigation"></i> Open this day in Google Maps</a>` : ""}
        <ul class="tl">${transferLine(d.transfer, d, d.kind.arrival ? "arrive" : "move")}${items || `<li><span class="time"></span><span class="dot"></span><div class="muted">${d.kind.departure ? "Departure day: time to pack and get to the airport." : "Free time: rest at the hotel, the pool or the beach."}</div></li>`}${transferLine(d.depTransfer, d, "depart")}</ul>
      </div></div></section>`;
  }).join("");
}

// the forecast for days within 16 days; other days keep the month's typical high. If the service fails, nothing changes.
async function loadWeather(state, plan) {
  const { data } = state, near = plan.days.filter(d => inRange(d.date)), note = t => { const n = $("#wx-note"); if (n) { n.innerHTML = t; n.hidden = false; icons(); } };
  if (!near.length) {
    const from = firstForecast(plan.days[0].date);
    if (inRange(plan.days[0].date) || from < new Date().toISOString().slice(0, 10)) return;       // a past trip
    return note(`<i data-lucide="cloud-sun"></i> Temperatures are typical for the month. The daily forecast appears here from ${fmtDate(from)}.`);
  }
  let by; try { by = await forecast(near.map(d => dayArea(d, data))); } catch { return; }
  if (state.openPlan !== plan) return;
  let shown = 0;
  for (const d of near) {
    const area = dayArea(d, data), w = by[area]?.[d.date], head = $(`[data-wx="${d.i}"]`), line = $(`[data-wxl="${d.i}"]`);
    if (!w || !line) continue;
    const [words, icon] = sky(w.code), hi = Math.round(w.hi), lo = Math.round(w.lo), warn = caution(w, (d.visits || []).map(id => data.poisById.get(id)));
    if (head) { head.className = "wx" + (warn ? " warn" : ""); head.title = `Forecast for ${areaName(area)}`; head.innerHTML = `&nbsp;· <i data-lucide="${icon}"></i>${hi}°<span class="sr-only"> forecast, ${words}</span>`; }
    line.innerHTML = `<i data-lucide="${icon}"></i><span><b>${words}, ${lo}–${hi}°C</b> in ${esc(areaName(area))}${w.rain !== null ? ` · ${w.rain}% chance of rain` : ""}${w.gust !== null ? ` · gusts to ${Math.round(w.gust)} km/h` : ""}${warn ? `<em>${esc(warn)}</em>` : ""}</span>`;
    line.classList.toggle("warn", !!warn); line.hidden = false; shown++;
  }
  if (shown) note(`<i data-lucide="cloud-sun"></i> <span>Daily forecast by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>. ${shown < plan.days.length ? "Later days show the usual high for the month. " : ""}Days further ahead are less certain.</span>`);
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
      <div><a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://www.booking.com/searchresults.html?ss=${encodeURIComponent(st.name.split(/[&,(]/)[0].trim() + ", United Arab Emirates")}${stayDates(plan, s)}&group_adults=${Math.max(1, req.party.adults + req.party.seniors)}&group_children=${req.party.children}"><i data-lucide="search"></i> Search hotels for these dates</a></div>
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
  for (const i of plan.issues) if (!["book", "hours", "dress"].includes(i.kind)) (by[i.kind] ||= []).push(i);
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
    ${plan.tips?.length ? `<h3 style="margin-top:16px">Tips for this plan <span class="tag"><i data-lucide="sparkles"></i>K2</span></h3><ul class="issues">${plan.tips.map(t => `<li><i data-lucide="sparkles"></i><span>${esc(t)}</span></li>`).join("")}</ul>` : ""}
  </div>`;
}

// ------------------------------------------------------------------ map
function initMap(plan, state) {
  const { data } = state;
  if (!window.L) { $("#map").innerHTML = `<div class="empty">Map unavailable.</div>`; return; }
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  map = L.map("map", { scrollWheelZoom: false, zoomSnap: .25 });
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
      const icon = L.divIcon({ className: "pin-box drop", iconSize: [28, 34], iconAnchor: [14, 32], html: `<svg class="pin" viewBox="0 0 28 34"><path d="M14 33C14 33 2 20 2 12a12 12 0 0 1 24 0c0 8-12 21-12 21z" fill="${col}" stroke="#fff" stroke-width="2"/><text x="14" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="Inter,sans-serif">${k + 1}</text></svg>` });
      const m = L.marker([p.lat, p.lon], { icon, title: p.name, alt: `Day ${d.i + 1}, stop ${k + 1}: ${p.name}` })
        .addTo(g);
      m.on("click", () => pinOpen(id));
      pins.set(id, m);
    });
    g._pts = pts.slice();
    if (pts.length > 1) g._line = L.polyline([...pts, pts[0]], { color: col, weight: 3.5, opacity: .85, interactive: false, className: "route" }).addTo(g);
    layers.push(g);
  });
  plan.segments.forEach(s => {
    const b = data.geo.point("stay:" + s.zone);
    L.marker([b.lat, b.lon], { icon: L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 15], html: star }), title: "Hotel area" })
      .bindPopup(`<b>Stay: ${esc(b.name)}</b><br>${s.nights} night${s.nights > 1 ? "s" : ""}`).addTo(map);
  });
  map.setView([25.2, 55.3], 9, { animate: false });
  setTimeout(() => { if (map) { map.invalidateSize(); showDay(plan, openIx); } }, 80);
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

function stopTools(state, plan, id, day) {
  const { data } = state, p = data.poisById.get(id);
  return {
    remove() {
      const e = editsFor(state, plan); e.exclude.push(id); delete e.pins[id];
      rebuild(state, plan, `Removed ${shortName(p.name)}; the rest of the plan is unchanged.`);
    },
    move(box) {
      box.innerHTML = `<p class="small muted">Move it to</p><div class="chips">${plan.days.filter(d => d.i !== day).map(d => `<button type="button" class="chip" data-to="${d.i}">Day ${d.i + 1}</button>`).join("")}</div>`;
      $$("[data-to]", box).forEach(x => x.addEventListener("click", () => {
        const e = editsFor(state, plan); e.pins[id] = +x.dataset.to;
        closeSheet(true); rebuild(state, plan, `Moved to day ${+x.dataset.to + 1}.`);
      }));
    },
    swap(box) {
      const inPlan = new Set(plan.days.flatMap(d => d.visits || []));
      const req = effectiveReq(state, plan.key);
      const alts = data.pois.filter(q => !inPlan.has(q.id) && (q.status === "open" || q.status === "seasonal") && !req.exclude.includes(q.id) && q.months_open.includes(plan.days[day].month))
        .map(q => ({ q, d: data.geo.drive(id, q.id).min, u: placeUtility(q, req, { sig: 1, off: 0 }) }))
        .filter(x => x.d <= 40).sort((a, b) => b.u - a.u).slice(0, 6);
      box.innerHTML = alts.length ? `<p class="small muted">Nearby, and a good fit for you</p><div class="chips">${alts.map(x => `<button type="button" class="chip" data-alt="${x.q.id}"><i data-lucide="${CAT_ICON[x.q.category] || "map-pin"}"></i>${esc(shortName(x.q.name))}</button>`).join("")}</div>` : `<p class="small muted">No nearby alternatives.</p>`;
      icons();
      $$("[data-alt]", box).forEach(x => x.addEventListener("click", () => {
        const e = editsFor(state, plan); e.exclude.push(id); e.pins[x.dataset.alt] = day;
        closeSheet(true); rebuild(state, plan, `Swapped in ${shortName(data.poisById.get(x.dataset.alt).name)}.`);
      }));
    },
  };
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
  return plan ? rebuild(state, plan, undefined, { reopen: view() === "plan", quiet: true }) : null;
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
  intro?.insertAdjacentHTML("beforeend", ` <span class="k2-wait small" id="k2-wait"><span class="spinner"></span> K2 is adding notes…</span>`);
  try { out = await narrate(compact, fp); } catch { $("#k2-wait")?.remove(); return; }
  $("#k2-wait")?.remove();
  if (state.openPlan?.key !== plan.key || view() !== "plan") return;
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
  plan.tips = tips;   // shown in "Good to know"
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
