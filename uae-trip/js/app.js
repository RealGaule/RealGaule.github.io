// Rihla — app shell: state, step 1 (trip), step 2 (dimensions), routing, share links.
import { $, $$, esc, store, icons, toast, setCurrency, getCurrency, enc, dec, DIM_ICON, EMIRATE, money } from "./util.js";
import { DIMENSIONS, GROUPS, PRESETS, defaultPrefs, LEVELS } from "./engine/dims.js";
import { prepareData, plan as runPlanner } from "./engine/plan.js";
import { parseWishes, k2Online } from "./k2.js";
import { renderResults } from "./ui/results.js";
import { openDetail, closeDetail } from "./ui/detail.js";
import { setupExplore } from "./ui/explore.js";
import { setupGallery } from "./ui/gallery.js";
import { setupGlobe, countVisit } from "./ui/globe.js";
import { setupTransit } from "./ui/transit.js";

const today = new Date();
const iso = d => d.toISOString().slice(0, 10);
const defaultStart = () => iso(new Date(today.getTime() + 30 * 86400000));

export const state = {
  data: null,
  req: store.get("req", null) || {
    start: defaultStart(), days: 5, pace: "balanced",
    arrive: { airport: "DXB", time: "morning" }, depart: { airport: "DXB", time: "evening" },
    party: { adults: 2, children: 0, seniors: 0, wheelchair: false },
    budget: { tier: "mid", perPersonAED: null }, car: false, vegetarian: false,
    prefs: {}, mustSee: [], exclude: [], pins: {}, dayPace: {},
  },
  result: null,
  step: 1,
};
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
  setupStep1();
  setupStep2();
  wireSteps();
  setupCredits();
  setupExplore(state);
  setupGallery(state);
  setupGlobe();
  setupTransit(state);
  countVisit();
  k2Online().then(ok => { state.k2 = ok; document.documentElement.classList.toggle("k2-on", ok); });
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
  $$("[data-hero-preset]").forEach(b => b.addEventListener("click", () => {
    applyPreset(b.dataset.heroPreset); go(1); $("#planner").scrollIntoView({ behavior: "smooth" });
    toast(`Preset "${PRESETS[b.dataset.heroPreset].label}" applied. Check your trip details, then build.`);
  }));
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

export function go(step, scroll = true) {
  state.step = step;
  closeDetail();
  $$("[data-step-panel]").forEach(p => (p.hidden = +p.dataset.stepPanel !== step));
  $$(".step-tab").forEach(t => {
    const s = +t.dataset.step;
    t.setAttribute("aria-current", s === step ? "step" : "false");
    t.classList.toggle("done", s < step);
  });
  if (scroll) $("#planner").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ------------------------------------------------------------------ step 1
function setupStep1() {
  const r = state.req;
  const apts = (state.data.transport?.airports || []).map(a => `<option value="${esc(a.code)}">${esc(a.code)} · ${esc(a.name)}</option>`).join("") ||
    `<option value="DXB">DXB · Dubai International</option><option value="AUH">AUH · Zayed International</option>`;
  $("#arr-apt").innerHTML = apts; $("#dep-apt").innerHTML = apts;
  $("#start").min = iso(today);
  const sync = () => {
    $("#start").value = r.start; $("#days").textContent = r.days;
    $("#arr-apt").value = r.arrive.airport; $("#arr-time").value = r.arrive.time;
    $("#dep-apt").value = r.depart.airport; $("#dep-time").value = r.depart.time;
    for (const k of ["adults", "children", "seniors"]) $("#" + k).textContent = r.party[k];
    $("#wheelchair").checked = !!r.party.wheelchair; $("#car").checked = !!r.car; $("#vegetarian").checked = !!r.vegetarian;
    $("#ppbudget").value = r.budget.perPersonAED || "";
    setSeg("#pace", r.pace); setSeg("#tier", r.budget.tier);
    summary();
  };
  const summary = () => {
    const end = new Date(new Date(r.start + "T12:00:00").getTime() + (r.days - 1) * 86400000);
    const people = r.party.adults + r.party.children + r.party.seniors;
    $("#trip-summary").textContent = `${r.days} days, ${new Date(r.start + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · ${people} traveller${people > 1 ? "s" : ""} · ${r.budget.tier}${r.car ? " · car" : ""}`;
    const m = new Date(r.start + "T12:00:00").getMonth() + 1;
    const clim = (state.data.calendar?.climate || []).find(c => c.month === m);
    const ram = (state.data.calendar?.ramadan || []).find(x => r.start <= x.end && iso(end) >= x.start);
    $("#start-hint").innerHTML = [clim ? `Typical: ${clim.avg_high_c}° by day, ${clim.avg_low_c}° at night${clim.sea_c ? `, sea ${clim.sea_c}°` : ""}.` : "",
      [5, 6, 7, 8, 9].includes(m) ? "<b>Very hot</b> — plans keep you indoors at midday." : "",
      ram ? `<b>Ramadan</b> ${ram.approx ? "(approx.) " : ""}${ram.start} – ${ram.end}: hours change.` : ""].filter(Boolean).join(" ");
    $("#days-hint").textContent = r.days === 1 ? "A day trip." : `${r.days - 1} night${r.days > 2 ? "s" : ""}.`;
    const pp = r.budget.perPersonAED;
    $("#ppbudget-hint").textContent = pp ? `In AED ≈ ${money(pp)} per person (${getCurrency()}).` : "In AED. Leave empty to skip the budget check.";
    save();
  };
  $$("[data-step-for]").forEach(b => b.addEventListener("click", () => {
    const k = b.dataset.stepFor, d = +b.dataset.d;
    if (k === "days") r.days = Math.max(1, Math.min(14, r.days + d));
    else {
      r.party[k] = Math.max(0, Math.min(9, r.party[k] + d));
      if (r.party.adults + r.party.seniors === 0) r.party[k === "adults" ? "seniors" : "adults"] = 1;
    }
    sync();
  }));
  $("#start").addEventListener("change", e => { if (e.target.value) r.start = e.target.value; sync(); });
  $("#arr-apt").addEventListener("change", e => { r.arrive.airport = e.target.value; summary(); });
  $("#arr-time").addEventListener("change", e => { r.arrive.time = e.target.value; summary(); });
  $("#dep-apt").addEventListener("change", e => { r.depart.airport = e.target.value; summary(); });
  $("#dep-time").addEventListener("change", e => { r.depart.time = e.target.value; summary(); });
  $("#wheelchair").addEventListener("change", e => { r.party.wheelchair = e.target.checked; if (e.target.checked) { r.prefs.wheelchair = "must"; renderDims(); } summary(); });
  $("#car").addEventListener("change", e => { r.car = e.target.checked; summary(); });
  $("#vegetarian").addEventListener("change", e => { r.vegetarian = e.target.checked; summary(); });
  $("#ppbudget").addEventListener("input", e => { const v = +e.target.value; r.budget.perPersonAED = v > 0 ? v : null; summary(); });
  segHandler("#pace", v => { r.pace = v; summary(); });
  segHandler("#tier", v => { r.budget.tier = v; summary(); });
  state.syncStep1 = sync;
  sync();
}

function setSeg(sel, v) { $$(sel + " button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === v))); }
function segHandler(sel, fn) { $$(sel + " button").forEach(b => b.addEventListener("click", () => { setSeg(sel, b.dataset.v); fn(b.dataset.v); })); }

// ------------------------------------------------------------------ step 2
function setupStep2() {
  $("#presets").innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button class="chip" data-preset="${k}">${esc(p.label)}</button>`).join("");
  $$("[data-preset]").forEach(b => b.addEventListener("click", () => { applyPreset(b.dataset.preset); toast(`Preset "${PRESETS[b.dataset.preset].label}" applied`); }));
  $("#reset-dims").addEventListener("click", () => { state.req.prefs = {}; renderDims(); save(); });
  $("#ai-parse").addEventListener("click", aiParse);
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
  state.syncStep1?.();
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

async function aiParse() {
  const text = $("#ai-text").value.trim();
  const out = $("#ai-result");
  if (!text) { out.textContent = "Write a sentence or two first."; return; }
  const btn = $("#ai-parse");
  btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> Reading…`;
  out.innerHTML = `<span class="muted">K2 Horizon is reading your wishes (usually a few seconds)…</span>`;
  try {
    const r = await parseWishes(text);
    const changes = [];
    const lab = id => DIMENSIONS.find(d => d.id === id)?.label || id;
    for (const [k, v] of Object.entries(r.prefs || {})) changes.push({ kind: "pref", k, v, text: `${lab(k)} → ${v}` });
    if (r.days) changes.push({ kind: "days", v: Math.max(1, Math.min(14, r.days)), text: `${r.days} days` });
    if (r.start && /^\d{4}-\d{2}-\d{2}$/.test(r.start) && r.start >= iso(today)) changes.push({ kind: "start", v: r.start, text: `first day ${new Date(r.start + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${r.start_approx ? " (approx., adjust if needed)" : ""}` });
    const aptOk = c => ["DXB", "AUH", "SHJ", "DWC", "RKT", "FJR"].includes(c) && $(`#arr-apt option[value="${c}"]`);
    if (r.airport_in && aptOk(r.airport_in)) changes.push({ kind: "arr", v: r.airport_in, text: `arriving at ${r.airport_in}` });
    if (r.airport_out && aptOk(r.airport_out)) changes.push({ kind: "dep", v: r.airport_out, text: `leaving from ${r.airport_out}` });
    if (["relaxed", "balanced", "packed"].includes(r.pace)) changes.push({ kind: "pace", v: r.pace, text: `pace: ${r.pace}` });
    if (r.party) changes.push({ kind: "party", v: r.party, text: `travellers: ${r.party.adults ?? "?"} adults, ${r.party.children ?? 0} children, ${r.party.seniors ?? 0} seniors${r.party.wheelchair ? ", wheelchair" : ""}` });
    if (r.car !== null && r.car !== undefined) changes.push({ kind: "car", v: !!r.car, text: r.car ? "rent a car" : "no car" });
    if (r.budget_tier) changes.push({ kind: "tier", v: r.budget_tier, text: `budget: ${r.budget_tier}` });
    if (r.vegetarian) changes.push({ kind: "veg", v: true, text: "vegetarian" });
    const find = n => state.data.pois.find(p => p.name.toLowerCase().includes(String(n).toLowerCase()) || String(n).toLowerCase().includes(p.name.split(/[—(]/)[0].trim().toLowerCase()));
    for (const n of r.must_see || []) { const p = find(n); if (p) changes.push({ kind: "must", v: p.id, text: `must-see: ${p.name}` }); }
    for (const n of r.avoid || []) { const p = find(n); if (p) changes.push({ kind: "skip", v: p.id, text: `skip: ${p.name}` }); }
    out.innerHTML = `<div>${esc(r.summary || "Here is what K2 understood:")}</div>
      <div class="diff">${changes.map(c => `<span>${esc(c.text)}</span>`).join("") || "<span>No settings changes found.</span>"}</div>
      ${changes.length ? `<button class="btn btn-gold btn-sm" id="ai-apply"><i data-lucide="check"></i> Apply these</button> <span class="muted small">You can still change everything by hand.</span>` : ""}`;
    icons();
    $("#ai-apply")?.addEventListener("click", () => {
      const q = state.req;
      for (const c of changes) {
        if (c.kind === "pref") { if (c.v === "neutral") delete q.prefs[c.k]; else q.prefs[c.k] = c.v; }
        if (c.kind === "days") q.days = c.v;
        if (c.kind === "start") q.start = c.v;
        if (c.kind === "arr") { q.arrive.airport = c.v; if (!changes.some(x => x.kind === "dep")) q.depart.airport = c.v; }
        if (c.kind === "dep") q.depart.airport = c.v;
        if (c.kind === "pace") q.pace = c.v;
        if (c.kind === "party") { for (const k of ["adults", "children", "seniors"]) if (Number.isInteger(c.v[k])) q.party[k] = Math.max(0, Math.min(9, c.v[k])); if (c.v.wheelchair) q.party.wheelchair = true; if (q.party.adults + q.party.seniors === 0) q.party.adults = 1; }
        if (c.kind === "car") q.car = c.v;
        if (c.kind === "tier" && ["budget", "mid", "upscale", "luxury"].includes(c.v)) q.budget.tier = c.v;
        if (c.kind === "veg") q.vegetarian = true;
        if (c.kind === "must" && !q.mustSee.includes(c.v)) q.mustSee.push(c.v);
        if (c.kind === "skip" && !q.exclude.includes(c.v)) q.exclude.push(c.v);
      }
      state.syncStep1(); renderDims(); renderPicked("must", "mustSee"); renderPicked("skip", "exclude"); save();
      out.innerHTML = `<span class="muted">Applied. Check the details below; your interests are already set in step 2.</span> <button class="btn btn-gold btn-sm" id="ai-next">Next: what matters <i data-lucide="arrow-right"></i></button>`;
      icons(); $("#ai-next")?.addEventListener("click", () => go(2));
    });
  } catch (e) {
    out.innerHTML = `<span style="color:var(--bad)">K2 could not answer (${esc(e.message)}).</span> <span class="muted">Set the dimensions by hand below — the planner works the same.</span>`;
  } finally {
    btn.disabled = false; btn.innerHTML = `<i data-lucide="sparkles"></i> Understand`; icons();
  }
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
  state.syncStep1?.();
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
