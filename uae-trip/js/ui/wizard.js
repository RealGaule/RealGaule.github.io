// Rihla — the guided planner. One question per screen; a "ticket" beside it fills in as you answer,
// with a small map of the places that fit. K2 Horizon is the fast lane: describe the trip in words and
// the wizard skips what K2 already understood.
import { $, $$, esc, store, icons, toast, money, EMIRATE } from "../util.js";
import { DIMENSIONS, PRESETS } from "../engine/dims.js";
import * as W from "../engine/wizard-map.js";
import { parseWishes } from "../k2.js";

let S, H;                 // app state; hooks from app.js
let cur = "intro";
let LOVE = {};            // love id -> { img, credit }
let geo = null;           // terrain.json (emirate outlines) for the ticket map
let prevRows = {};
const iso = d => d.toISOString().slice(0, 10);
const R = () => S.req;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const STAR = "M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z";
const star = (cls = "") => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><path d="${STAR}"/></svg>`;
const SVG = {
  heart: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3 1.7-1.9 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>`,
  ban: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  plane: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 15.5v-2l-8-5V3.8a1.5 1.5 0 0 0-3 0v4.7l-8 5v2l8-2.5v5l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5z"/></svg>`,
};
const TIMES = [{ v: "morning", t: "Morning", icon: "sunrise" }, { v: "afternoon", t: "Afternoon", icon: "sun" }, { v: "evening", t: "Evening", icon: "moon" }];
const TIERS = [
  { v: "budget", ex: "Simple hotels, street food, the metro" },
  { v: "mid", ex: "Comfortable 4-star hotels, good restaurants" },
  { v: "upscale", ex: "Smart hotels, fine dining now and then" },
  { v: "luxury", ex: "Iconic resorts and private tours" },
];
const EXAMPLES = [
  "Honeymoon, 6 days in late January, flying into Abu Dhabi. We love beaches and good food, no early mornings, one desert evening, mid budget.",
  "Family of four with two kids (6 and 9), 5 days in Dubai over the February half-term. Theme parks and the beach, nothing too late, no alcohol.",
  "Solo, 4 days in March, into the culture and food. Old souks, museums, the Grand Mosque. On a budget, happy with the metro.",
];

// ------------------------------------------------------------------ setup
export function setupWizard(state, hooks) {
  S = state; H = hooks;
  S.req.wz = S.req.wz || {};
  $("#wz-prog").addEventListener("click", e => { const b = e.target.closest("[data-wz-go]"); if (b) show(b.dataset.wzGo); });
  $("#wz-ticket").addEventListener("click", e => { const b = e.target.closest("[data-wz-go]"); if (b) show(b.dataset.wzGo); });
  $("#wz-mini").addEventListener("click", () => show("review"));
  $("#wz-next").addEventListener("click", next);
  $("#wz-back").addEventListener("click", back);
  wireIntro();
  wireReview();
  window.addEventListener("rihla-picked", () => { if (cur === "must") syncSugg(); if (cur === "review") renderReview(); updateTicket(); });
  fetch("data/wizard.json").then(r => r.json()).then(j => {
    LOVE = Object.fromEntries(j.loves.map(x => [x.id, x]));
    if (cur === "loves") renderLoves();
    setupPhotoCredits(j.loves);
  }).catch(() => {});
  fetch("data/terrain.json").then(r => r.json()).then(j => { geo = j; buildMap(); updateTicket(true); }).catch(() => {});
  S.syncWizard = () => { RENDER[cur]?.(); updateTicket(); };
  show("intro", { instant: true });
}

const order = ["intro", ...W.STEPS];
export function show(id, { instant = false } = {}) {
  const prev = cur; cur = id;
  const dir = order.indexOf(id) >= order.indexOf(prev) ? 1 : -1;
  $$(".wz-screen").forEach(s => (s.hidden = s.dataset.screen !== id));
  const el = $(`.wz-screen[data-screen="${id}"]`);
  $("#wz").dataset.screen = id;
  RENDER[id]?.();
  renderProgress(); renderNav(); updateTicket();
  if (!instant) {
    if (!reduced()) { el.style.setProperty("--dx", `${dir * 28}px`); el.classList.remove("wz-in"); void el.offsetWidth; el.classList.add("wz-in"); }
    const top = $("#wz").getBoundingClientRect().top;
    if (top < 60 || top > innerHeight * 0.5) $("#planner").scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
    $("h2", el)?.focus({ preventScroll: true });
  }
}
export const current = () => cur;

function next() {
  if (cur === "intro") return show("when");
  W.markDone(R(), cur); H.save();
  show(W.STEPS[W.STEPS.indexOf(cur) + 1] || "review");
}
function back() {
  const i = W.STEPS.indexOf(cur);
  show(i <= 0 ? "intro" : W.STEPS[i - 1]);
}

function renderProgress() {
  const r = R(), i = W.STEPS.indexOf(cur);
  $("#wz-prog").innerHTML = W.STEPS.map((s, k) => {
    const done = W.isDone(r, s), k2 = r.wz?.k2?.includes(s);
    return `<li class="${s === cur ? "cur" : ""} ${done ? "done" : ""} ${k < i ? "past" : ""}">
      <button type="button" data-wz-go="${s}" aria-current="${s === cur ? "step" : "false"}" aria-label="${W.STEP_LABEL[s]}${done ? ", answered" : ""}${k2 ? " by K2" : ""}">
        <span class="node">${star()}${k2 ? `<span class="k2dot" title="Filled in by K2"></span>` : ""}</span><span class="lbl">${W.STEP_LABEL[s]}</span></button></li>`;
  }).join("");
  $("#wz-prog").style.setProperty("--p", i < 0 ? 0 : i / (W.STEPS.length - 1));
}

function renderNav() {
  const r = R(), i = W.STEPS.indexOf(cur);
  $("#wz-nav").hidden = cur === "intro" || cur === "review";
  $("#wz-count").textContent = i >= 0 && cur !== "review" ? `${i + 1} of ${W.STEPS.length - 1}` : "";
  let label = "Next";
  if (cur === "loves" && !W.lovedIds(r).length) label = "Skip for now";
  if (cur === "must") label = r.mustSee.length ? "Review" : "Skip";
  $("#wz-next .lbl").textContent = label;
}

// ------------------------------------------------------------------ intro
function wireIntro() {
  $("#wz-go-q").addEventListener("click", () => show("when"));
  $("#wz-go-k2").addEventListener("click", () => {
    const box = $("#wz-k2"); box.hidden = false;
    $("#wz-go-k2").setAttribute("aria-expanded", "true");
    $("#ai-text").focus();
  });
  $("#wz-examples").innerHTML = EXAMPLES.map((t, i) => `<button type="button" class="wz-chip" data-ex="${i}">${["Honeymoon", "Family of four", "Solo, culture & food"][i]}</button>`).join("");
  $$("#wz-examples [data-ex]").forEach(b => b.addEventListener("click", () => { $("#ai-text").value = EXAMPLES[+b.dataset.ex]; $("#ai-text").focus(); }));
  $("#ai-parse").addEventListener("click", aiParse);
  $("#wz-presets").innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button type="button" class="wz-chip" data-wz-preset="${k}">${esc(p.label)}</button>`).join("");
  $$("[data-wz-preset]").forEach(b => b.addEventListener("click", () => startPreset(b.dataset.wzPreset)));
  $("#wz-resume-go").addEventListener("click", () => show("review"));
  $("#wz-resume-new").addEventListener("click", () => { H.reset(); prevRows = {}; show("intro"); toast("Fresh start. Your previous answers are cleared."); });
}

export function startPreset(k) {
  H.applyPreset(k);
  const r = R();
  r.wz = { ...(r.wz || {}), style: {} };
  W.applyParty(r); W.applyDates(r); W.applyBudget(r);
  W.markDone(r, "loves"); W.markDone(r, "style");
  H.save(); H.renderDims();
  show("when");
  toast(`"${PRESETS[k].label}" set what you love and your style. Now: when are you going?`, 3600);
}

function renderIntro() {
  const r = R(), n = r.wz?.done?.length || 0;
  const box = $("#wz-resume");
  box.hidden = n < 2;
  if (n >= 2) {
    const t = W.reviewTokens(r, S.data);
    $("#wz-resume-txt").textContent = [t.days, t.party, [...t.musts, ...t.loves].slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  }
}

async function aiParse() {
  const text = $("#ai-text").value.trim();
  const out = $("#ai-result");
  if (!text) { out.textContent = "Write a sentence or two first, or tap an example."; return; }
  const btn = $("#ai-parse");
  btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Reading…`;
  out.innerHTML = `<div class="wz-k2-wait"><span class="wz-dots"><i></i><i></i><i></i></span> K2 Horizon is reading your trip (usually a few seconds)…</div>`;
  try {
    const r = await parseWishes(text);
    const changes = k2Changes(r);
    const steps = W.stepsFromParse(r);
    out.innerHTML = `<div class="wz-k2-sum">${esc(r.summary || "Here is what K2 understood:")}</div>
      <div class="diff">${changes.map(c => `<span>${esc(c.text)}</span>`).join("") || "<span>Nothing to fill in — try adding dates, who's coming or what you love.</span>"}</div>
      ${changes.length ? `<div class="wz-k2-act"><button class="btn btn-gold" id="ai-apply">Looks right, continue <i data-lucide="arrow-right"></i></button>
        <span class="muted small">${steps.length >= 6 ? "K2 answered all six questions; you'll see them together to check." : `K2 answered ${steps.length} of 6 questions; the rest take a few taps.`}</span></div>` : ""}`;
    icons();
    $("#ai-apply")?.addEventListener("click", () => {
      const to = applyParsed(changes, steps);
      show(to);
      toast(to === "review" ? "K2 filled in everything. Check it and build." : `K2 filled in ${steps.length} of 6. A few quick questions left.`, 3600);
    });
  } catch (e) {
    out.innerHTML = `<span style="color:var(--bad)">K2 could not answer (${esc(e.message)}).</span> <span class="muted">The questions work the same without it.</span> <button class="btn btn-ghost btn-sm" id="ai-fallback">Answer the questions</button>`;
    $("#ai-fallback")?.addEventListener("click", () => show("when"));
  } finally {
    btn.disabled = false; btn.innerHTML = `<i data-lucide="sparkles"></i> Understand`; icons();
  }
}

// K2's reading of a trip description, as a list of changes (shared with the assistant)
export const parsePreview = r => ({ changes: k2Changes(r), steps: W.stepsFromParse(r) });
export function applyParsed(changes, steps) {
  applyK2(changes);
  const q = R();
  W.applyParty(q); W.applyDates(q); W.applyBudget(q);
  steps.forEach(s => W.markDone(q, s, "k2"));
  H.save(); H.renderDims(); H.renderPicked("must", "mustSee"); H.renderPicked("skip", "exclude");
  return W.firstOpen(q);
}

function k2Changes(r) {
  const changes = [];
  const lab = id => W.LOVE_LABEL[id] || DIMENSIONS.find(d => d.id === id)?.label || id;
  const today = iso(new Date());
  for (const [k, v] of Object.entries(r.prefs || {})) changes.push({ kind: "pref", k, v, text: `${lab(k)}: ${v === "important" ? "love it" : v === "must" ? "can't miss" : v}` });
  if (r.days) changes.push({ kind: "days", v: Math.max(1, Math.min(14, r.days)), text: `${r.days} days` });
  if (r.start && /^\d{4}-\d{2}-\d{2}$/.test(r.start) && r.start >= today) changes.push({ kind: "start", v: r.start, text: `from ${new Date(r.start + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${r.start_approx ? " (approx.)" : ""}` });
  const apts = (S.data.transport?.airports || []).map(a => a.code);
  if (r.airport_in && apts.includes(r.airport_in)) changes.push({ kind: "arr", v: r.airport_in, text: `landing at ${r.airport_in}` });
  if (r.airport_out && apts.includes(r.airport_out)) changes.push({ kind: "dep", v: r.airport_out, text: `leaving from ${r.airport_out}` });
  if (["relaxed", "balanced", "packed"].includes(r.pace)) changes.push({ kind: "pace", v: r.pace, text: `${r.pace} pace` });
  if (r.party) changes.push({ kind: "party", v: r.party, text: [r.party.adults ? `${r.party.adults} adults` : "", r.party.children ? `${r.party.children} children` : "", r.party.seniors ? `${r.party.seniors} seniors` : "", r.party.wheelchair ? "wheelchair" : ""].filter(Boolean).join(", ") || "travellers" });
  if (r.car !== null && r.car !== undefined) changes.push({ kind: "car", v: !!r.car, text: r.car ? "rent a car" : "no car" });
  if (r.budget_tier) changes.push({ kind: "tier", v: r.budget_tier, text: `${W.TIER_LABEL[r.budget_tier] || r.budget_tier} budget` });
  if (r.vegetarian) changes.push({ kind: "veg", v: true, text: "vegetarian" });
  const find = n => S.data.pois.find(p => p.name.toLowerCase().includes(String(n).toLowerCase()) || String(n).toLowerCase().includes(p.name.split(/[—(]/)[0].trim().toLowerCase()));
  for (const n of r.must_see || []) { const p = find(n); if (p) changes.push({ kind: "must", v: p.id, text: `must-see: ${p.name}` }); }
  for (const n of r.avoid || []) { const p = find(n); if (p) changes.push({ kind: "skip", v: p.id, text: `skip: ${p.name}` }); }
  return changes;
}

function applyK2(changes) {
  const q = R();
  for (const c of changes) {
    if (c.kind === "pref") W.setLevel(q, c.k, c.v);
    if (c.kind === "days") q.days = c.v;
    if (c.kind === "start") q.start = c.v;
    if (c.kind === "arr") { q.arrive.airport = c.v; if (!changes.some(x => x.kind === "dep")) q.depart.airport = c.v; }
    if (c.kind === "dep") q.depart.airport = c.v;
    if (c.kind === "pace") q.pace = c.v;
    if (c.kind === "party") { for (const k of ["adults", "children", "seniors"]) if (Number.isInteger(c.v[k])) q.party[k] = Math.max(0, Math.min(9, c.v[k])); if (c.v.wheelchair) q.party.wheelchair = true; }
    if (c.kind === "car") q.car = c.v;
    if (c.kind === "tier" && W.TIER_LABEL[c.v]) q.budget.tier = c.v;
    if (c.kind === "veg") q.vegetarian = true;
    if (c.kind === "must" && !q.mustSee.includes(c.v)) q.mustSee.push(c.v);
    if (c.kind === "skip" && !q.exclude.includes(c.v)) q.exclude.push(c.v);
  }
}

// ------------------------------------------------------------------ when
function renderWhen() {
  const r = R();
  const apts = (S.data.transport?.airports || [{ code: "DXB", name: "Dubai International" }, { code: "AUH", name: "Zayed International" }]);
  const opt = apts.map(a => `<option value="${esc(a.code)}">${esc(a.code)} · ${esc(a.name)}</option>`).join("");
  $("#wz-when").innerHTML = `
    <div class="wz-when">
      <label class="wz-field"><span class="wz-k">First day</span>
        <span class="wz-date"><input type="date" id="wz-start" min="${iso(new Date())}" value="${r.start}"></span></label>
      <div class="wz-field"><span class="wz-k" id="wz-days-l">How many days</span>
        <div class="wz-days">
          <button type="button" class="wz-round" data-days="-1" aria-label="One day fewer">−</button>
          <output id="wz-days" aria-labelledby="wz-days-l"></output>
          <button type="button" class="wz-round" data-days="1" aria-label="One day more">+</button>
        </div>
        <input type="range" class="wz-slider" id="wz-days-range" min="1" max="14" aria-labelledby="wz-days-l"></div>
    </div>
    <div class="wz-range" id="wz-range" aria-live="polite"></div>
    <div class="wz-climate" id="wz-climate"></div>
    <details class="wz-flights" id="wz-flights">
      <summary><span class="ic"><i data-lucide="plane-landing"></i></span><span><b>Flights</b> <span id="wz-fl-sum" class="muted"></span></span><span class="wz-link">Change</span></summary>
      <div class="wz-fl-grid">${["arrive", "depart"].map(k => `
        <div class="wz-fl"><label class="wz-k" for="wz-apt-${k}">${k === "arrive" ? "Landing at" : "Flying home from"}</label>
          <select id="wz-apt-${k}" data-apt="${k}">${opt}</select>
          <div class="wz-chips" role="group" aria-label="${k === "arrive" ? "Landing time" : "Departure time"}">${TIMES.map(t =>
            `<button type="button" class="wz-chip" data-time="${k}" data-v="${t.v}"><i data-lucide="${t.icon}"></i>${t.t}</button>`).join("")}</div></div>`).join("")}
      </div></details>`;
  $("#wz-start").addEventListener("change", e => { if (e.target.value) { r.start = e.target.value; W.applyDates(r); H.save(); syncWhen(); } });
  $$("#wz-when [data-days]").forEach(b => b.addEventListener("click", () => setDays(r.days + +b.dataset.days)));
  $("#wz-days-range").addEventListener("input", e => setDays(+e.target.value));
  $$("#wz-when [data-apt]").forEach(s => s.addEventListener("change", () => { r[s.dataset.apt].airport = s.value; H.save(); syncWhen(); }));
  $$("#wz-when [data-time]").forEach(b => b.addEventListener("click", () => { r[b.dataset.time].time = b.dataset.v; H.save(); syncWhen(); }));
  icons();
  syncWhen();
}
function setDays(n) { const r = R(); r.days = Math.max(1, Math.min(14, n)); W.applyDates(r); H.save(); syncWhen(); }

function syncWhen() {
  const r = R();
  $("#wz-days").innerHTML = `${r.days}<small>${r.days === 1 ? "day" : "days"}</small>`;
  const rg = $("#wz-days-range"); rg.value = r.days; rg.style.setProperty("--v", (r.days - 1) / 13);
  $("#wz-start").value = r.start;
  const end = new Date(new Date(r.start + "T12:00:00").getTime() + (r.days - 1) * 86400000);
  const f = d => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  $("#wz-range").innerHTML = r.days === 1 ? `<b>${f(new Date(r.start + "T12:00:00"))}</b> · a day trip`
    : `<b>${f(new Date(r.start + "T12:00:00"))}</b><span class="arrow">${SVG.plane}</span><b>${f(end)}</b> · ${r.days - 1} night${r.days > 2 ? "s" : ""}`;
  // climate for the first month of the trip
  const m = new Date(r.start + "T12:00:00").getMonth() + 1;
  const c = (S.data.calendar?.climate || []).find(x => x.month === m);
  const ram = (S.data.calendar?.ramadan || []).find(x => r.start <= x.end && iso(end) >= x.start);
  if (c) {
    const hi = c.avg_high_c;
    const v = hi >= 38 ? { t: "Very hot", k: "hot", n: "Plans keep you indoors from late morning to late afternoon." }
      : hi >= 33 ? { t: "Hot", k: "warm", n: "Outdoors early and late; museums, malls and the sea at midday." }
      : hi >= 29 ? { t: "Warm and sunny", k: "warm", n: "Beach weather; the desert is best late in the day." }
      : { t: "Perfect weather", k: "good", n: "The best season to be outdoors." };
    const month = new Date(r.start + "T12:00:00").toLocaleDateString("en-GB", { month: "long" });
    $("#wz-climate").innerHTML = `
      <div class="wz-clim-head"><span class="ic"><i data-lucide="thermometer-sun"></i></span><b>${month} in the UAE</b><span class="wz-pill ${v.k}">${v.t}</span></div>
      <div class="wz-clim-stats"><div><b>${Math.round(hi)}°</b><span>by day</span></div><div><b>${Math.round(c.avg_low_c)}°</b><span>at night</span></div>
        ${c.sea_c ? `<div><b>${Math.round(c.sea_c)}°</b><span>sea</span></div>` : ""}<div><b>${esc(c.sunset)}</b><span>sunset</span></div></div>
      <p>${v.n}${ram ? ` <b>Ramadan</b> ${ram.approx ? "(approx.) " : ""}runs ${esc(ram.start)} – ${esc(ram.end)}: hours change and eating in public by day is discouraged.` : ""}</p>`;
    icons();
  }
  const tl = v => TIMES.find(t => t.v === v)?.t.toLowerCase() || v;
  $("#wz-fl-sum").textContent = `${r.arrive.airport}, ${tl(r.arrive.time)} → ${r.depart.airport}, ${tl(r.depart.time)}`;
  for (const k of ["arrive", "depart"]) {
    $(`#wz-apt-${k}`).value = r[k].airport;
    $$(`#wz-when [data-time="${k}"]`).forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === r[k].time)));
  }
  updateTicket();
}

// ------------------------------------------------------------------ who
function renderWho() {
  const r = R();
  $("#wz-who").innerHTML = `
    <div class="wz-quick" role="group" aria-label="Quick choice">${W.QUICK_PARTY.map(q =>
      `<button type="button" class="wz-chip lg" data-quick="${q.id}"><i data-lucide="${q.icon}"></i>${q.t}</button>`).join("")}</div>
    <div class="wz-counters">${[["adults", "Adults", "Ages 12 to 64", "user-round"], ["children", "Children", "Under 12", "baby"], ["seniors", "Seniors", "65 and over", "armchair"]].map(([k, t, s, ic]) => `
      <div class="wz-counter"><span class="ic"><i data-lucide="${ic}"></i></span><span class="tx"><b>${t}</b><span>${s}</span></span>
        <span class="wz-stepper"><button type="button" class="wz-round sm" data-party="${k}" data-d="-1" aria-label="Fewer ${t.toLowerCase()}">−</button>
        <output id="wz-n-${k}"></output><button type="button" class="wz-round sm" data-party="${k}" data-d="1" aria-label="More ${t.toLowerCase()}">+</button></span></div>`).join("")}
    </div>
    <button type="button" class="wz-toggle" id="wz-wheel"><span class="ic"><i data-lucide="accessibility"></i></span>
      <span class="tx"><b>Someone uses a wheelchair</b><span>Rihla then keeps to step-free places</span></span><span class="sw" aria-hidden="true"></span></button>
    <ul class="wz-auto" id="wz-who-auto"></ul>`;
  $$("#wz-who [data-quick]").forEach(b => b.addEventListener("click", () => {
    Object.assign(r.party, W.QUICK_PARTY.find(q => q.id === b.dataset.quick).p); W.applyParty(r); H.save(); syncWho();
  }));
  $$("#wz-who [data-party]").forEach(b => b.addEventListener("click", () => {
    const k = b.dataset.party; r.party[k] = Math.max(0, Math.min(9, r.party[k] + +b.dataset.d)); W.applyParty(r); H.save(); syncWho();
  }));
  $("#wz-wheel").addEventListener("click", () => { r.party.wheelchair = !r.party.wheelchair; W.applyParty(r); H.save(); syncWho(); });
  icons();
  syncWho();
}
function syncWho() {
  const r = R(), q = W.quickPartyOf(r);
  $$("#wz-who [data-quick]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.quick === q)));
  for (const k of ["adults", "children", "seniors"]) {
    const o = $(`#wz-n-${k}`); if (o.textContent !== String(r.party[k])) { o.textContent = r.party[k]; bump(o); }
    $(`#wz-who [data-party="${k}"][data-d="-1"]`).disabled = r.party[k] === 0 || (k !== "children" && r.party.adults + r.party.seniors <= 1 && r.party[k] === 1);
  }
  $("#wz-wheel").setAttribute("aria-pressed", String(!!r.party.wheelchair));
  const notes = [];
  if (r.party.children) notes.push("Favours places that work for children, with shorter days");
  if (r.party.seniors) notes.push("Keeps walks short, with shade and places to sit");
  if (r.party.wheelchair) notes.push("Includes step-free places only");
  $("#wz-who-auto").innerHTML = notes.map(n => `<li>${SVG.check}${n}</li>`).join("");
  $("#wz-who-auto").hidden = !notes.length;
  updateTicket();
}

// ------------------------------------------------------------------ loves
function renderLoves() {
  const r = R();
  $("#wz-loves").innerHTML = W.LOVES.map(id => {
    const im = LOVE[id];
    return `<div class="wz-love" data-love="${id}">
      <button type="button" class="wz-love-main" data-love-main="${id}">
        ${im ? `<img src="${im.img}" alt="" loading="lazy" decoding="async">` : ""}
        <span class="wz-love-name">${esc(W.LOVE_LABEL[id])}</span><span class="wz-badge" aria-hidden="true"></span></button>
      <button type="button" class="wz-love-skip" data-love-skip="${id}" title="Not for us" aria-label="${esc(W.LOVE_LABEL[id])}: not for us">${SVG.ban}</button></div>`;
  }).join("");
  $$("#wz-loves [data-love-main]").forEach(b => b.addEventListener("click", () => { W.cycleLove(r, b.dataset.loveMain); H.save(); syncLoves(b.dataset.loveMain); }));
  $$("#wz-loves [data-love-skip]").forEach(b => b.addEventListener("click", () => { W.toggleSkip(r, b.dataset.loveSkip); H.save(); syncLoves(b.dataset.loveSkip); }));
  syncLoves();
}
function syncLoves(changed) {
  const r = R();
  $$("#wz-loves .wz-love").forEach(el => {
    const id = el.dataset.love, lv = W.level(r, id);
    el.dataset.lv = lv;
    const name = W.LOVE_LABEL[id];
    $(".wz-love-main", el).setAttribute("aria-label", `${name}: ${lv === "important" ? "love it" : lv === "must" ? "can't miss" : lv === "avoid" ? "not for us" : "not picked"}. Tap to change.`);
    $(".wz-love-main", el).setAttribute("aria-pressed", String(lv === "important" || lv === "must"));
    $(".wz-love-skip", el).setAttribute("aria-pressed", String(lv === "avoid"));
    $(".wz-badge", el).innerHTML = lv === "important" ? `${SVG.heart}Love it` : lv === "must" ? `${star()}Can't miss` : lv === "avoid" ? `${SVG.ban}Not for us` : "";
    if (id === changed) bump(el);
  });
  const n = W.lovedIds(r).length;
  $("#wz-love-count").innerHTML = n ? `<b>${n}</b> picked` : "Pick two to four for the best mix";
  renderNav(); updateTicket();
}

// ------------------------------------------------------------------ style
function renderStyle() {
  $("#wz-style").innerHTML = W.STYLE.map(row => `
    <div class="wz-row" data-row="${row.id}">
      <div class="wz-row-l" id="wz-row-${row.id}">${row.label}</div>
      <div class="wz-row-opts" role="radiogroup" aria-labelledby="wz-row-${row.id}">${row.opts.map(o => o.mid
        ? `<button type="button" role="radio" class="wz-mid" data-v="${o.v}">${o.t}</button>`
        : `<button type="button" role="radio" class="wz-opt" data-v="${o.v}"><span class="ic"><i data-lucide="${o.icon}"></i></span><span class="tx"><b>${o.t}</b><span>${o.s}</span></span></button>`).join("")}
      </div></div>`).join("");
  $$("#wz-style .wz-row").forEach(row => $$("button", row).forEach(b => b.addEventListener("click", () => {
    W.applyStyle(R(), row.dataset.row, b.dataset.v); H.save(); syncStyle(); bump(b);
  })));
  icons();
  syncStyle();
}
function syncStyle() {
  $$("#wz-style .wz-row").forEach(row => {
    const v = W.readStyle(R(), row.dataset.row);
    $$("button", row).forEach(b => b.setAttribute("aria-checked", String(b.dataset.v === v)));
  });
  updateTicket();
}

// ------------------------------------------------------------------ budget
function tierPrices() {
  const med = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  return Object.fromEntries(TIERS.map(t => {
    const rs = S.data.stays.map(s => s.tiers?.[t.v]?.aed_per_night).filter(Array.isArray);
    return [t.v, [med(rs.map(x => x[0])), med(rs.map(x => x[1]))]];
  }));
}
function renderBudget() {
  const r = R(), pr = tierPrices();
  $("#wz-budget").innerHTML = `
    <div class="wz-tiers" role="radiogroup" aria-label="Hotels and spending">${TIERS.map((t, i) => `
      <button type="button" role="radio" class="wz-tier" data-tier="${t.v}">
        <span class="stars">${Array.from({ length: i + 1 }, () => star()).join("")}</span>
        <b>${W.TIER_LABEL[t.v]}</b>
        <span class="pr">${pr[t.v][0] ? `${money(pr[t.v][0])}–${money(pr[t.v][1]).replace(/^[^\d]+/, "")}` : ""}<small>per room, a night</small></span>
        <span class="ex">${t.ex}</span></button>`).join("")}</div>
    <div class="wz-cap-row">
      <button type="button" class="wz-link" id="wz-cap-toggle" aria-expanded="${!!r.budget.perPersonAED}"><i data-lucide="wallet"></i> Set a spending limit <span class="muted">(optional)</span></button>
      <div class="wz-cap" id="wz-cap" ${r.budget.perPersonAED ? "" : "hidden"}>
        <label class="wz-k" for="wz-cap-in">Total per person, without flights, in AED</label>
        <input type="number" id="wz-cap-in" min="0" step="100" inputmode="numeric" placeholder="e.g. 5000" value="${r.budget.perPersonAED || ""}">
        <span class="hint" id="wz-cap-hint"></span></div></div>
    <h3 class="wz-sub">Getting around</h3>
    <div class="wz-move" role="radiogroup" aria-label="Getting around">
      <button type="button" role="radio" class="wz-opt" data-car="0"><span class="ic"><i data-lucide="train-front"></i></span><span class="tx"><b>Metro, taxis and trains</b><span>No driving; Rihla plans every ride</span></span></button>
      <button type="button" role="radio" class="wz-opt" data-car="1"><span class="ic"><i data-lucide="car"></i></span><span class="tx"><b>I'll rent a car</b><span>Freedom for mountains and desert</span></span></button>
    </div>
    <button type="button" class="wz-toggle" id="wz-veg"><span class="ic"><i data-lucide="leaf"></i></span>
      <span class="tx"><b>Vegetarian-friendly food</b><span>Only restaurants with good vegetarian choices</span></span><span class="sw" aria-hidden="true"></span></button>`;
  $$("#wz-budget [data-tier]").forEach(b => b.addEventListener("click", () => { r.budget.tier = b.dataset.tier; W.applyBudget(r); H.save(); syncBudget(); bump(b); }));
  $$("#wz-budget [data-car]").forEach(b => b.addEventListener("click", () => { r.car = b.dataset.car === "1"; H.save(); syncBudget(); }));
  $("#wz-veg").addEventListener("click", () => { r.vegetarian = !r.vegetarian; H.save(); syncBudget(); });
  $("#wz-cap-toggle").addEventListener("click", () => {
    const c = $("#wz-cap"); c.hidden = !c.hidden; $("#wz-cap-toggle").setAttribute("aria-expanded", String(!c.hidden));
    if (!c.hidden) $("#wz-cap-in").focus(); else { r.budget.perPersonAED = null; $("#wz-cap-in").value = ""; W.applyBudget(r); H.save(); syncBudget(); }
  });
  $("#wz-cap-in").addEventListener("input", e => { const v = +e.target.value; r.budget.perPersonAED = v > 0 ? v : null; W.applyBudget(r); H.save(); syncBudget(); });
  icons();
  syncBudget();
}
function syncBudget() {
  const r = R();
  $$("#wz-budget [data-tier]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.tier === r.budget.tier)));
  $$("#wz-budget [data-car]").forEach(b => b.setAttribute("aria-checked", String((b.dataset.car === "1") === !!r.car)));
  $("#wz-veg").setAttribute("aria-pressed", String(!!r.vegetarian));
  const pp = r.budget.perPersonAED;
  $("#wz-cap-hint").textContent = pp ? `About ${money(pp)} per person. Plans that go over are marked.` : "Leave empty to skip the budget check.";
  updateTicket();
}

// ------------------------------------------------------------------ must-sees
const thumb = p => (p.photo?.thumb || "").replace("/960px-", "/330px-");
function renderMust() {
  const r = R();
  const list = W.suggestMust(r, S.data, 8);
  $("#wz-sugg").innerHTML = list.map(p => `
    <button type="button" class="wz-place" data-place="${p.id}">
      <img src="${esc(thumb(p))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
      <span class="nm">${esc(p.name.split(/ — | \(/)[0])}</span><span class="em">${esc(EMIRATE[p.emirate] || "")}</span>
      <span class="wz-pin" aria-hidden="true">${star()}</span></button>`).join("");
  $$("#wz-sugg [data-place]").forEach(b => b.addEventListener("click", () => {
    const id = b.dataset.place;
    r.mustSee = r.mustSee.includes(id) ? r.mustSee.filter(x => x !== id) : [...r.mustSee, id];
    H.save(); H.renderPicked("must", "mustSee"); bump(b);
  }));
  $("#wz-sugg-why").textContent = W.lovedIds(r).length ? "Picked for what you love" : "Some of the best-known places";
  syncSugg();
}
function syncSugg() {
  const r = R();
  $$("#wz-sugg [data-place]").forEach(b => b.setAttribute("aria-pressed", String(r.mustSee.includes(b.dataset.place))));
  $$("#wz-sugg [data-place]").forEach(b => b.setAttribute("aria-label", `${S.data.poisById.get(b.dataset.place)?.name}${r.mustSee.includes(b.dataset.place) ? ", on your must-see list" : ""}`));
  renderNav();
}

// ------------------------------------------------------------------ review
function wireReview() {
  $("#wz-sentence").addEventListener("click", e => { const b = e.target.closest("[data-wz-go]"); if (b) show(b.dataset.wzGo); });
  $("#wz-fine").addEventListener("toggle", () => { if (!$("#wz-fine").open) { renderReview(); updateTicket(); } });
  $("#dims").addEventListener("click", () => setTimeout(() => { updateTicket(); }, 0));
}
function renderReview() {
  const r = R(), t = W.reviewTokens(r, S.data);
  const tok = (step, text) => `<button type="button" class="wz-tok" data-wz-go="${step}">${esc(text)}</button>`;
  const join = (step, xs) => W.listText(xs.map(x => tok(step, x)));
  const lines = [];
  lines.push(`${tok("when", t.days)} in the Emirates, ${tok("when", t.dates)}, for ${tok("who", t.party)}${r.party.wheelchair ? ` (${tok("who", "step-free")})` : ""}.`);
  if (t.loves.length || t.musts.length) {
    lines.push(`${t.loves.length ? `You love ${join("loves", t.loves)}` : ""}${t.loves.length && t.musts.length ? ", and " : ""}${t.musts.length ? `${t.loves.length ? "" : "You "}can't miss ${join("loves", t.musts)}` : ""}.`);
  } else lines.push(`You haven't said what you love, so Rihla mixes the classics. ${tok("loves", "Pick a few")}`);
  if (t.skips.length) lines.push(`Rihla leaves out ${join("loves", t.skips)}.`);
  lines.push(`Expect ${join("style", t.style)}; ${tok("budget", t.tier.toLowerCase())} hotels, getting around by ${tok("budget", t.move)}.`);
  if (t.places.length) lines.push(`On the list: ${join("must", t.places)}.`);
  $("#wz-sentence").innerHTML = lines.map(l => `<p>${l}</p>`).join("");
  $("#wz-auto-review").innerHTML = W.autoNotes(r).map(n => `<li>${SVG.check}${esc(n)}</li>`).join("");
  const set = Object.keys(r.prefs).length;
  $("#wz-fine-n").textContent = set ? `${set} of ${DIMENSIONS.length} set by your answers` : "";
}

// ------------------------------------------------------------------ ticket + map
function buildMap() {
  if (!geo) return;
  const pts = geo.outlines.flatMap(o => o.pts);
  const lo0 = Math.min(...pts.map(p => p[0])), lo1 = Math.max(...pts.map(p => p[0]));
  const la0 = Math.min(...pts.map(p => p[1])), la1 = Math.max(...pts.map(p => p[1]));
  const k = Math.cos(24.3 * Math.PI / 180), sc = 100;
  const X = lon => ((lon - lo0) * k * sc).toFixed(1), Y = lat => ((la1 - lat) * sc).toFixed(1);
  const w = (lo1 - lo0) * k * sc, h = (la1 - la0) * sc;
  const land = geo.outlines.map(o => `<path class="tk-land" d="M${o.pts.map(p => `${X(p[0])} ${Y(p[1])}`).join("L")}Z"/>`).join("");
  const CITY = [["Abu Dhabi", 54.37, 24.47, "e"], ["Dubai", 55.27, 25.2, "e"], ["Al Ain", 55.76, 24.2, "e"], ["Ras Al Khaimah", 55.95, 25.79, "w"], ["Fujairah", 56.33, 25.12, "w"], ["Liwa", 53.78, 23.12, "e"]];
  const city = CITY.map(([n, lo, la, a]) => `<text class="tk-city" x="${+X(lo) + (a === "e" ? 7 : -7)}" y="${+Y(la) + 3}" text-anchor="${a === "e" ? "start" : "end"}">${n}</text>`).join("");
  const dots = S.data.pois.filter(p => p.status === "open" || p.status === "seasonal")
    .map(p => `<circle class="tk-dot" data-id="${p.id}" cx="${X(p.lon)}" cy="${Y(p.lat)}" r="2.6"><title>${esc(p.name)}</title></circle>`).join("");
  const svg = $("#tk-map");
  svg.setAttribute("viewBox", `-6 -6 ${(w + 12).toFixed(0)} ${(h + 12).toFixed(0)}`);
  svg.innerHTML = `<g>${land}</g><g>${dots}</g><g id="tk-stars"></g><g>${city}</g>`;
  svg._xy = (lon, lat) => [+X(lon), +Y(lat)];
}

function updateTicket(force = false) {
  if (!S?.data) return;
  const r = R(), t = W.reviewTokens(r, S.data);
  $("#tk-route").innerHTML = `${esc(r.arrive.airport)}<span class="pl">${SVG.plane}</span>${esc(r.depart.airport)}`;
  const loves = W.lovedIds(r);
  const rows = [
    ["when", "When", `${t.dates} · ${t.days}`],
    ["who", "Who", `${t.party}${r.party.wheelchair ? " · step-free" : ""}`],
    ["loves", "Loves", loves.length ? loves.map(id => (W.level(r, id) === "must" ? "★ " : "") + W.LOVE_LABEL[id]).join(", ") : ""],
    ["style", "Style", W.isDone(r, "style") || r.wz?.style && Object.keys(r.wz.style).length ? W.styleWords(r).map(x => x.t).join(" · ") : ""],
    ["budget", "Budget", `${t.tier} · ${r.car ? "rental car" : "metro & taxi"}${r.vegetarian ? " · vegetarian" : ""}`],
    ["must", "Must-see", t.places.length ? (t.places.slice(0, 3).join(", ") + (t.places.length > 3 ? ` +${t.places.length - 3}` : "")) : ""],
  ];
  const PH = { loves: "What do you love?", style: "Your travel style", must: "Anything unmissable?" };
  $("#tk-rows").innerHTML = rows.map(([s, k, v]) => {
    const changed = prevRows[s] !== undefined && prevRows[s] !== v;
    return `<button type="button" class="tk-row ${W.isDone(r, s) ? "done" : ""} ${s === cur ? "cur" : ""} ${changed ? "flash" : ""}" data-wz-go="${s}">
      <span class="k">${k}</span><span class="v ${v ? "" : "ph"}">${esc(v || PH[s] || "")}</span></button>`;
  }).join("");
  prevRows = Object.fromEntries(rows.map(([s, , v]) => [s, v]));
  // the map: places that fit what you love glow; must-sees are stars
  const m = W.matchPlaces(r, S.data);
  const on = new Set(m.ids);
  $$("#tk-map .tk-dot").forEach(c => c.classList.toggle("on", on.has(c.dataset.id)));
  const svg = $("#tk-map");
  if (svg._xy) {
    $("#tk-stars").innerHTML = (r.mustSee || []).map(id => S.data.poisById.get(id)).filter(Boolean).map(p => {
      const [x, y] = svg._xy(p.lon, p.lat);
      return `<path class="tk-star" transform="translate(${x - 8} ${y - 8}) scale(.25)" d="${STAR}"><title>${esc(p.name)}</title></path>`;
    }).join("");
  }
  const n = m.ids.length;
  $("#tk-match").innerHTML = m.loves.length ? `<b data-n="${n}">${n}</b> places fit what you love` : `<b>${m.open}</b> places across the seven emirates`;
  $("#tk-match").classList.toggle("lit", !!m.loves.length);
  // phone: one line
  $("#wz-mini").innerHTML = `<span class="k">Your rihla</span><span class="v">${esc([t.days, t.party, loves.slice(0, 2).map(id => W.LOVE_LABEL[id]).join(", "), t.tier].filter(Boolean).join(" · "))}</span>${m.loves.length ? `<span class="n">${n} places</span>` : ""}`;
  void force;
}

// ------------------------------------------------------------------ helpers
function bump(el) { if (reduced()) return; el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }

function setupPhotoCredits(loves) {
  const el = $("#wz-photo-credits");
  if (!el) return;
  el.innerHTML = "Photos: " + loves.map(x => `<a href="${esc(x.credit.page)}" target="_blank" rel="noopener">${esc(x.credit.where)}</a> (${esc(x.credit.author)}, ${esc(x.credit.license)})`).join("; ") + ". Wikimedia Commons.";
}

const RENDER = { intro: renderIntro, when: renderWhen, who: renderWho, loves: renderLoves, style: renderStyle, budget: renderBudget, must: renderMust, review: renderReview };
