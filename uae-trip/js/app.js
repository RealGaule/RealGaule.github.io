// Rihla — app shell: state, the guided planner (ui/wizard.js), fine-tune dimensions, routing, share links.
import { $, $$, esc, store, icons, toast, setCurrency, getCurrency, enc, dec, DIM_ICON, EMIRATE } from "./util.js";
import { DIMENSIONS, GROUPS, PRESETS, defaultPrefs, LEVELS } from "./engine/dims.js";
import { prepareData, plan as runPlanner } from "./engine/plan.js";
import { k2Online } from "./k2.js";
import { setupWizard, show as showWizard, startPreset } from "./ui/wizard.js";
import * as WM from "./engine/wizard-map.js";
import { renderResults } from "./ui/results.js";
import { openDetail, closeDetail } from "./ui/detail.js";
import { setupExplore } from "./ui/explore.js";
import { setupGallery } from "./ui/gallery.js";
import { setupGlobe, countVisit } from "./ui/globe.js";
import { setupVisitMap } from "./ui/visitmap.js";
import { setupChecker } from "./ui/checker.js";
import { setupTransit } from "./ui/transit.js";
import { setupAssistant } from "./ui/assistant.js";

const today = new Date();
const iso = d => d.toISOString().slice(0, 10);
const defaultStart = () => iso(new Date(today.getTime() + 30 * 86400000));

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
  step: 1,
};
if (state.req.start < iso(today)) state.req.start = defaultStart();
const save = () => store.set("req", state.req);

// ------------------------------------------------------------------ boot
async function boot() {
  $("#currency").value = getCurrency();
  $("#currency").addEventListener("change", e => { setCurrency(e.target.value); rerenderMoney(); });
  $("#theme-btn").addEventListener("click", toggleTheme);
  if (store.get("advisoryHidden", "") === iso(today)) $("#advisory").hidden = true;
  $("#advisory-close").addEventListener("click", () => { $("#advisory").hidden = true; store.set("advisoryHidden", iso(today)); });
  icons();
  try {
    const r = await fetch("data/rihla-data.json");
    state.data = prepareData(await r.json());
  } catch (e) {
    $("#planner .wrap").insertAdjacentHTML("afterbegin", `<div class="card panel" role="alert">Could not load the travel data. Please reload the page.</div>`);
    return;
  }
  $("#built-on").textContent = `Data compiled ${state.data.built}`;
  heroStats();
  fromHash();
  setupFineTune();
  setupWizard(state, {
    save, renderDims, renderPicked, applyPreset,
    reset: () => { state.req = freshReq(); state.result = null; save(); renderDims(); renderPicked("must", "mustSee"); renderPicked("skip", "exclude"); },
  });
  setupAssistant(state, {
    go, save, renderPicked,
    restoreReq: snap => { state.req = snap; save(); renderDims(); renderPicked("must", "mustSee"); renderPicked("skip", "exclude"); state.syncWizard?.(); },
  });
  wireSteps();
  setupCredits();
  setupExplore(state);
  setupGallery(state);
  setupGlobe();
  setupVisitMap();
  setupChecker(state);
  setupTransit(state);
  countVisit();
  k2Online().then(ok => { state.k2 = ok; document.documentElement.classList.toggle("k2-on", ok); document.documentElement.classList.toggle("k2-off", !ok); });
  // the 3D relief loads after the page is usable; the painted scene stays if it cannot
  const idle = window.requestIdleCallback || (f => setTimeout(f, 600));
  idle(() => import("./ui/hero3d.js").then(m => m.initHero3D()).catch(e => console.warn("3D hero:", e.message)), { timeout: 2500 });
  window.addEventListener("rihla-req", () => { renderPicked("must", "mustSee"); });
  if (state.pendingAutoPlan) { state.pendingAutoPlan = false; buildPlans(); }
  else go(state.step || 1, false);
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  store.set("theme", next); try { localStorage.setItem("rihla.theme", next); } catch { /* */ }
  window.dispatchEvent(new Event("rihla-theme"));
}

function heroStats() {
  const d = state.data;
  const em = new Set(d.pois.map(p => p.emirate));
  $("#hero-stats").innerHTML = `<div><b>${d.pois.filter(p => p.status === "open" || p.status === "seasonal").length}</b>places checked</div>
    <div><b>${em.size}</b>emirates</div><div><b>${DIMENSIONS.length}</b>dimensions</div><div><b>${d.stays.length}</b>areas to stay</div>`;
  $("#hero-presets").innerHTML = Object.entries(PRESETS).slice(0, 5).map(([k, p]) => `<button class="chip" data-hero-preset="${k}">${esc(p.label)}</button>`).join("");
  $$("[data-hero-preset]").forEach(b => b.addEventListener("click", () => { go(1, false); startPreset(b.dataset.heroPreset); }));
}

// ------------------------------------------------------------------ steps
function wireSteps() {
  $$(".step-tab").forEach(t => t.addEventListener("click", () => {
    const s = +t.dataset.step;
    if (s === 3 && !state.result) return buildPlans();
    go(s);
  }));
  $$("[data-go]").forEach(b => b.addEventListener("click", () => go(+b.dataset.go)));
  $("#make-plans").addEventListener("click", () => buildPlans());
  $("#share-btn").addEventListener("click", share);
}

// step 1 = the guided planner, 2 = its review screen (from "Adjust"), 3 = the plans
export function go(step, scroll = true) {
  const panel = step === 3 ? 3 : 1;
  state.step = panel;
  closeDetail();
  $$("[data-step-panel]").forEach(p => (p.hidden = +p.dataset.stepPanel !== panel));
  $$(".step-tab").forEach(t => {
    const s = +t.dataset.step;
    t.setAttribute("aria-current", s === panel ? "step" : "false");
    t.classList.toggle("done", s < panel);
  });
  if (step === 2) showWizard("review", { instant: !scroll });
  if (scroll) $("#planner").scrollIntoView({ behavior: "smooth", block: "start" });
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
export async function buildPlans({ keepEdits = false } = {}) {
  if (!keepEdits) { state.req.pins = {}; state.req.dayPace = {}; }
  go(3);
  $("#plans").innerHTML = `<div class="empty"><svg class="loading-star" viewBox="0 0 64 64"><path fill="currentColor" d="M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z"/></svg><p>Trying different trip shapes, checking opening hours and routes…</p></div>`;
  $("#rejected").textContent = "";
  await new Promise(r => setTimeout(r, 30));
  const t0 = performance.now();
  try {
    state.result = runPlanner(state.data, state.req);
  } catch (e) {
    console.error(e);
    $("#plans").innerHTML = `<div class="card panel" role="alert">Something went wrong while planning (${esc(e.message)}). Try changing a setting.</div>`;
    return;
  }
  state.result.ms = Math.round(performance.now() - t0);
  save();
  history.replaceState(null, "", "#plans");
  renderResults(state);
}

function rerenderMoney() {
  if (state.result && !$("#step3").hidden) renderResults(state);
  if (state.openPlan && !$("#detail").hidden) openDetail(state, state.openPlan, { keepTab: true });
  state.syncWizard?.();
}

// ------------------------------------------------------------------ share
function share() {
  const r = state.req;
  const url = `${location.origin}${location.pathname}#s=${enc(r)}`;
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast("Link copied. Anyone who opens it gets the same plans."), () => prompt("Copy this link:", url));
}

function fromHash() {
  const m = location.hash.match(/^#s=([\w-]+)/);
  if (!m) return;
  try {
    const r = dec(m[1]);
    if (r && r.days && r.start) {
      state.req = { ...state.req, ...r, party: { ...state.req.party, ...r.party }, budget: { ...state.req.budget, ...r.budget } };
      if (state.req.start < iso(today)) state.req.start = defaultStart();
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
