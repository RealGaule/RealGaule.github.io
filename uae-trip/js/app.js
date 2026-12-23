// Rihla — app shell: state, the guided planner (ui/wizard.js), fine-tune dimensions, routing, share links.
import { $, $$, esc, store, icons, toast, setCurrency, getCurrency, enc, dec, DIM_ICON, EMIRATE } from "./util.js";
import { DIMENSIONS, GROUPS, PRESETS, defaultPrefs, LEVELS } from "./engine/dims.js";
import { prepareData, plan as runPlanner } from "./engine/plan.js";
import { k2Online } from "./k2.js";
import { setupWizard, ask as askWizard, review as reviewWizard, tripLine } from "./ui/wizard.js";
import * as WM from "./engine/wizard-map.js";
import { openDetail, mine, restoreMine } from "./ui/detail.js";
import { go, view, setupStage, setGuard, fromHash as viewFromHash, reduced } from "./ui/stage.js";
import { setupScene, travel, clockUAE } from "./ui/scene.js";
import { setupExplore } from "./ui/explore.js";
import { setupGallery } from "./ui/gallery.js";
import { setupGlobe, countVisit } from "./ui/globe.js";
import { setupVisitMap } from "./ui/visitmap.js";
import { setupTransit } from "./ui/transit.js";
import { setupAssistant, hasLog } from "./ui/assistant.js";
import { setupPartner } from "./ui/partner.js";

const today = new Date();
const iso = d => d.toISOString().slice(0, 10);
const defaultStart = () => iso(new Date(today.getTime() + 30 * 86400000));

// a trip that has started keeps its dates until its last day is over (UAE time)
const tripOver = r => iso(new Date(Date.parse(r.start + "T12:00:00Z") + (r.days - 1) * 86400000)) < iso(new Date(Date.now() + 4 * 3600000));
const freshReq = () => ({
  start: defaultStart(), days: 5, pace: "balanced",
  arrive: { airport: "DXB", time: "morning" }, depart: { airport: "DXB", time: "evening" },
  party: { adults: 2, children: 0, seniors: 0, wheelchair: false },
  budget: { tier: "mid", perPersonAED: null }, car: false, vegetarian: false,
  prefs: {}, mustSee: [], exclude: [], pins: {}, dayPace: {}, wz: {},
});
export const state = {
  data: null,
  req: store.get("req", null) || freshReq(),
  result: null,
};
if (tripOver(state.req)) state.req.start = defaultStart();
const save = () => store.set("req", state.req);

// ------------------------------------------------------------------ boot
async function boot() {
  $("#currency").value = getCurrency();
  $("#currency").addEventListener("change", e => { setCurrency(e.target.value); rerenderMoney(); });
  $("#theme-btn").addEventListener("click", toggleTheme);
  setupScene();
  setupStage();
  setGuard(v => v !== "work" && (v !== "plan" || !!state.openPlan) && (v !== "talk" || hasLog()));
  const [v0, sub0] = viewFromHash();
  icons();
  try {
    const r = await fetch("data/rihla-data.json");
    state.data = prepareData(await r.json());
  } catch (e) {
    $(".home-in").insertAdjacentHTML("beforeend", `<div class="card panel" role="alert">Could not load the travel data. Please reload the page.</div>`);
    return;
  }
  $("#built-on").textContent = `Data compiled ${state.data.built}`;
  fromHash();
  state.partner = setupPartner(state, save);
  setupFineTune();
  setupWizard(state, {
    save, renderDims, renderPicked, applyPreset,
    build: () => buildPlans(),
    reset: () => { state.req = freshReq(); state.result = null; save(); renderDims(); renderPicked("must", "mustSee"); renderPicked("skip", "exclude"); },
  });
  setupAssistant(state, {
    save, renderPicked, startTrip, working, build: () => buildPlans(),
    fresh: () => { const keep = { stayZone: state.req.stayZone, stayName: state.req.stayName, arrive: state.req.arrive, depart: state.req.depart }; state.req = freshReq(); if (keep.stayZone) Object.assign(state.req, keep); },
    restoreReq: snap => { state.req = snap; save(); renderDims(); renderPicked("must", "mustSee"); renderPicked("skip", "exclude"); state.syncWizard?.(); },
  });
  $("#make-plans").addEventListener("click", () => buildPlans());
  window.addEventListener("rihla-share", share);
  window.addEventListener("rihla-build", () => { save(); buildPlans(); });
  window.addEventListener("rihla-adjust", () => go("ask", { run: () => reviewWizard() }));
  window.addEventListener("rihla-view", e => onView(e.detail));
  $("#home-resume").addEventListener("click", () => buildPlans({ keepEdits: true }));
  setupExploreTabs();
  setupCredits();
  setupExplore(state);
  setupGallery(state);
  setupGlobe();
  setupVisitMap();
  setupTransit(state);
  countVisit();
  k2Online().then(ok => { state.k2 = ok; document.documentElement.classList.toggle("k2-on", ok); document.documentElement.classList.toggle("k2-off", !ok); });
  window.addEventListener("rihla-req", () => { renderPicked("must", "mustSee"); });
  if (state.pendingAutoPlan) { state.pendingAutoPlan = false; buildPlans({ keepEdits: true }); }
  else if (v0 === "plan" && state.req.wz?.done?.length) buildPlans({ keepEdits: true, quick: true });
  else go(["explore", "about"].includes(v0) || (v0 === "talk" && hasLog()) ? v0 : "home", { sub: sub0, push: false, effect: "fade" });
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  store.set("theme", next); try { localStorage.setItem("rihla.theme", next); } catch { /* */ }
  window.dispatchEvent(new Event("rihla-theme"));
}

// ------------------------------------------------------------------ what each screen needs when it appears
function onView({ view: v, sub }) {
  if (v === "home") {
    travel(0);
    $("#home-clock").textContent = `It's ${clockUAE()} in the UAE`;
    const back = (state.req.wz?.done?.length || 0) >= 2, b = $("#home-resume");
    b.hidden = !back;
    if (back) b.innerHTML = `<i data-lucide="history"></i><span><b>Back to your trip</b> ${esc(tripLine(state.req).slice(0, 3).join(" · "))}</span><i data-lucide="arrow-right"></i>`;
    icons();
  }
  if (v === "explore") showExplore(sub || "hub");
}

let relief = false;
function showExplore(sub) {
  const sec = $(".v-explore");
  sec.dataset.sub = sub;
  $$(".ex-pane").forEach(p => (p.hidden = p.dataset.pane !== sub));
  $$(".ex-tabs [data-ex]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.ex === sub)));
  if (sub === "hub" && !relief) { relief = true; import("./ui/hero3d.js").then(m => m.initHero3D()).catch(e => console.warn("3D relief:", e.message)); }
}
function setupExploreTabs() {
  $$("[data-ex]").forEach(b => b.addEventListener("click", () => go("explore", { sub: b.dataset.ex, run: () => {} , effect: "fade" })));
}

// steps: the questions still to ask; got: what a sentence already told us
function startTrip(steps = null, got = null) {
  if (!steps) { steps = ["when", "who", "loves", "budget"]; }
  if (!steps.length) return buildPlans();
  if (got?.length) toast(`Got it: ${got.slice(0, 5).join(", ")}.`, 4200);
  go("ask", { run: () => askWizard(steps) });
}

let workTimer = 0;
function working(title, sub = "") {
  clearInterval(workTimer);
  $("#work-t").textContent = title; $("#work-s").textContent = sub;
  if (view() !== "work") go("work", { effect: "fade" });
}

// ------------------------------------------------------------------ fine-tune (all dimensions, inside the review screen)
function setupFineTune() {
  $("#presets").innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button class="chip" data-preset="${k}">${esc(p.label)}</button>`).join("");
  $$("[data-preset]").forEach(b => b.addEventListener("click", () => { applyPreset(b.dataset.preset); toast(`Preset "${PRESETS[b.dataset.preset].label}" applied`); }));
  $("#reset-dims").addEventListener("click", () => { state.req.prefs = {}; renderDims(); save(); });
  renderDims();
  setupTypeahead("must", "mustSee");
  setupTypeahead("skip", "exclude");
}

function applyPreset(k) {
  const p = PRESETS[k];
  state.req.prefs = { ...p.prefs };
  if (k === "family" && state.req.party.children === 0) state.req.party.children = 2;
  if (k === "seniors") { state.req.party.seniors = Math.max(2, state.req.party.seniors); state.req.party.adults = 0; state.req.pace = "relaxed"; }
  if (k === "budget") state.req.budget.tier = "budget";
  if (k === "luxury") state.req.budget.tier = "luxury";
  if (k === "adventure") state.req.car = true;
  const r = state.req;
  r.wz = { ...(r.wz || {}), style: {} };
  WM.applyParty(r); WM.applyDates(r); WM.applyBudget(r);
  state.syncWizard?.();
  renderDims(); save();
  $$("[data-preset]").forEach(b => b.classList.toggle("on", b.dataset.preset === k));
}

function renderDims() {
  const pr = { ...defaultPrefs(), ...state.req.prefs };
  $("#dims").innerHTML = GROUPS.map(g => `
    <div class="dim-group"><h3>${esc(g.label)}</h3><div class="dim-grid">
    ${DIMENSIONS.filter(d => d.group === g.id).map(d => `
      <div class="dim" data-dim="${d.id}" data-level="${pr[d.id]}">
        <div class="top"><div class="ico"><i data-lucide="${DIM_ICON[d.icon] || "circle"}"></i></div>
          <div><div class="t" id="dl-${d.id}">${esc(d.label)}</div><div class="b">${esc(d.blurb)}</div></div></div>
        <div class="lvl" role="radiogroup" aria-labelledby="dl-${d.id}">
          ${LEVELS.map(l => `<button type="button" role="radio" data-v="${l}" aria-checked="${pr[d.id] === l}" aria-pressed="${pr[d.id] === l}">${l === "important" ? "Important" : l[0].toUpperCase() + l.slice(1)}</button>`).join("")}
        </div>
      </div>`).join("")}
    </div></div>`).join("");
  $$("#dims .dim").forEach(el => {
    $$(".lvl button", el).forEach(b => b.addEventListener("click", () => {
      const v = b.dataset.v;
      if (v === "neutral") delete state.req.prefs[el.dataset.dim]; else state.req.prefs[el.dataset.dim] = v;
      el.dataset.level = v;
      $$(".lvl button", el).forEach(x => { x.setAttribute("aria-pressed", String(x === b)); x.setAttribute("aria-checked", String(x === b)); });
      $$("[data-preset]").forEach(c => c.classList.remove("on"));
      save();
    }));
  });
  icons();
}

function setupTypeahead(prefix, key) {
  const input = $(`#${prefix}-input`), list = $(`#${prefix}-list`);
  let hl = -1, items = [];
  const show = () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { list.hidden = true; return; }
    items = state.data.pois.filter(p => (p.status === "open" || p.status === "seasonal") && !state.req[key].includes(p.id) &&
      (p.name.toLowerCase().includes(q) || (EMIRATE[p.emirate] || "").toLowerCase().includes(q))).slice(0, 8);
    hl = -1;
    list.innerHTML = items.map((p, i) => `<button type="button" role="option" data-i="${i}">${esc(p.name)} <small>${esc(EMIRATE[p.emirate])} · ${esc(p.category)}</small></button>`).join("") || `<div class="muted small" style="padding:9px 12px">No match</div>`;
    list.hidden = false;
    $$("button", list).forEach(b => b.addEventListener("mousedown", e => { e.preventDefault(); pick(items[+b.dataset.i]); }));
  };
  const pick = p => { if (!p) return; state.req[key].push(p.id); input.value = ""; list.hidden = true; renderPicked(prefix, key); save(); };
  input.addEventListener("input", show);
  input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 120));
  input.addEventListener("keydown", e => {
    if (list.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); hl = (hl + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; $$("button", list).forEach((b, i) => b.classList.toggle("hl", i === hl)); }
    if (e.key === "Enter") { e.preventDefault(); pick(items[Math.max(0, hl)]); }
    if (e.key === "Escape") list.hidden = true;
  });
  renderPicked(prefix, key);
}

function renderPicked(prefix, key) {
  $(`#${prefix}-picked`).innerHTML = state.req[key].map(id => {
    const p = state.data.poisById.get(id);
    return p ? `<span class="chip">${esc(p.name)} <button type="button" aria-label="Remove ${esc(p.name)}" data-rm="${id}">×</button></span>` : "";
  }).join("");
  $$(`#${prefix}-picked [data-rm]`).forEach(b => b.addEventListener("click", () => { state.req[key] = state.req[key].filter(x => x !== b.dataset.rm); renderPicked(prefix, key); save(); }));
  window.dispatchEvent(new Event("rihla-picked"));
}

// ------------------------------------------------------------------ build plans
export async function buildPlans({ keepEdits = false, quick = false } = {}) {
  if (!keepEdits) { state.req.pins = {}; state.req.dayPace = {}; state.edits = {}; }
  const t0 = performance.now(), open = state.data.pois.filter(p => p.status === "open" || p.status === "seasonal").length;
  working("Planning your rihla", `Checking the hours of ${open} places for your dates`);
  travel(1);
  await new Promise(r => setTimeout(r, 420));          // let the screen settle: the planner blocks for a moment
  try {
    state.result = runPlanner(state.data, state.req);
  } catch (e) {
    console.error(e);
    go("ask", { run: () => reviewWizard(`<b>Something went wrong while planning</b> (${esc(e.message)}). Try changing an answer.`) });
    return;
  }
  save();
  const { plans, rejected, candidates } = state.result;
  let first = null;
  if (keepEdits) { try { first = restoreMine(state, state.sharedMine || store.get("mine", null)); } catch (e) { console.warn("saved plan:", e.message); } state.sharedMine = null; }
  if (!plans.length) {
    go("ask", { run: () => reviewWizard(`<b>No plan meets every Must.</b> ${rejected.slice(0, 2).map(x => esc(x.why)).filter((x, i, a) => a.indexOf(x) === i).join("; ")}. Turn one Must into Important under “Fine-tune”, or add a day.`) });
    return;
  }
  $("#work-s").textContent = `Compared ${candidates} routes, timing every stop`;
  const wait = quick || reduced() ? 0 : Math.max(0, 1700 - (performance.now() - t0));
  setTimeout(() => { if (view() === "work") openDetail(state, first || plans[0]); }, wait);
}

function rerenderMoney() {
  if (view() === "plan" && state.openPlan) openDetail(state, state.openPlan, { keepTab: true });
  state.syncWizard?.();
}

// ------------------------------------------------------------------ share
function share() {
  const r = state.req;
  const url = `${location.origin}${location.pathname}#s=${enc(state.openPlan ? { ...r, _mine: mine(state, state.openPlan) } : r)}`;
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast("Link copied. Anyone who opens it sees this plan."), () => prompt("Copy this link:", url));
}

function fromHash() {
  const m = location.hash.match(/^#s=([\w-]+)/);
  if (!m) return;
  try {
    const r = dec(m[1]);
    if (r && r.days && r.start) {
      state.sharedMine = r._mine || { key: null }; delete r._mine;       // a link without a plan must not pick up this browser's own
      state.req = { ...state.req, ...r, party: { ...state.req.party, ...r.party }, budget: { ...state.req.budget, ...r.budget } };
      if (tripOver(state.req)) state.req.start = defaultStart();
      state.pendingAutoPlan = true;
    }
  } catch { toast("That share link could not be read."); }
}

// ------------------------------------------------------------------ photo credits
function setupCredits() {
  $("#credits-btn").addEventListener("click", () => {
    const el = $("#credits");
    if (!el.hidden) { el.hidden = true; return; }
    const rows = state.data.pois.filter(p => p.photo).map(p => `<div>${esc(p.name)}: <a href="${esc(p.photo.page)}" target="_blank" rel="noopener">photo</a> by ${esc(p.photo.author)}, ${p.photo.license_url ? `<a href="${esc(p.photo.license_url)}" target="_blank" rel="noopener">${esc(p.photo.license)}</a>` : esc(p.photo.license)}</div>`);
    el.innerHTML = rows.join("") || "No photos.";
    el.hidden = false;
  });
}

boot();
