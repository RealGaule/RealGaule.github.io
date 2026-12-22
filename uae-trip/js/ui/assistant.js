// Rihla — the assistant: a bubble in the corner that opens a chat panel.
// It answers questions from Rihla's checked records (K2 Horizon writes the words; times and prices it adds are checked
// against the records), fills in the planner from a sentence, and changes the open plan. Anything that changes the trip
// is shown as a card first and needs a tap; every applied change can be undone.
import { $, $$, esc, icons, toast, EMIRATE, CAT_ICON } from "../util.js";
import * as A from "../engine/assist.js";
import { askK2, parseWishes, quota } from "../k2.js";
import { parsePreview, applyParsed, show as showWizard, current as wizardScreen } from "./wizard.js";
import { proposeEdit, applyEdit, undoEdit } from "./detail.js";
import { runCheck, checkReport, previewReport, reportView, traceHTML, reportAction, CHECK_EXAMPLES } from "./checker.js";

let S, H;                       // app state; hooks { go, restoreReq, renderPicked, save }
let mode = "ask", manual = false, busy = false;
let log = [];                   // [{ who: "me" | "ai", text, places?, note?, card?, follow? }]
const actions = new Map();      // message index -> { apply, undo } (live for this page only)
const SS = {
  get(k, d) { try { const v = sessionStorage.getItem("rihla." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem("rihla." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const STAR = "M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z";
const star = cls => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><path d="${STAR}"/></svg>`;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = () => matchMedia("(max-width: 640px)").matches;
const MODES = {
  ask: { icon: "message-circle-question", label: "Ask", ph: "Ask about your UAE trip…" },
  fill: { icon: "wand-sparkles", label: "Fill my trip", ph: "Describe your trip…" },
  edit: { icon: "pencil-line", label: "Change plan", ph: "What should change?" },
  check: { icon: "list-checks", label: "Check", ph: "Paste an itinerary…" },
};
const PH = "Describe your trip, paste an itinerary to check, or ask a question…";
const FILL_EXAMPLES = [
  { label: "Honeymoon in January", mode: "fill", text: "Honeymoon, 6 days in late January, flying into Abu Dhabi. We love beaches and good food, no early mornings, mid budget." },
  { label: "Family with two kids", mode: "fill", text: "Family of four with two kids (6 and 9), 5 days in Dubai in February. Theme parks and the beach, nothing too late, no alcohol." },
  { label: "Solo, culture and food", mode: "fill", text: "Solo, 4 days in March, into culture and food: old souks, museums, the Grand Mosque. On a budget, happy with the metro." },
];
const STAGES = {
  ask: ["Looking through Rihla's checked places…", "K2 Horizon is writing an answer…", "Still thinking, nearly there…"],
  fill: ["K2 Horizon is reading your trip…", "Matching it to the planner's questions…", "Still reading, nearly there…"],
  edit: ["K2 Horizon is reading your plan…", "Choosing what to change…", "Still working, nearly there…"],
  check: ["Reading your itinerary…", "Checking every stop…", "Fixing what does not work…"],
};

// ------------------------------------------------------------------ setup
export function setupAssistant(state, hooks) {
  S = state; H = hooks;
  log = SS.get("chat", []);
  document.body.insertAdjacentHTML("beforeend", `
    <button type="button" class="ast-fab" id="ast-fab" aria-expanded="false" aria-controls="ast-panel" aria-label="Open the Rihla assistant">
      ${star("star")}<span class="k2">K2</span><span class="dot" hidden></span></button>
    <div class="ast-tease" id="ast-tease" hidden>
      <button type="button" class="x" id="ast-tease-x" aria-label="Dismiss">×</button>
      <button type="button" class="body" id="ast-tease-go"><b>Rihla assistant</b><span id="ast-tease-txt"></span></button>
    </div>
    <div class="ast-scrim" id="ast-scrim" hidden></div>`);
  const host = $("#composer-host");
  (host || document.body).insertAdjacentHTML("beforeend", `
    <section class="ast-panel${host ? " inline" : ""}" id="ast-panel" aria-labelledby="ast-title" ${host ? "" : "hidden"}>
      <header class="ast-head">
        <span class="ast-ava">${star("")}</span>
        <div class="ast-title"><b id="ast-title">Rihla assistant</b><span>K2 Horizon · checked data</span></div>
        <span class="ast-left" id="ast-left" title="AI requests left today from your connection"></span>
        <button type="button" class="ast-icon" id="ast-new" aria-label="Start a new conversation" title="New conversation"><i data-lucide="rotate-ccw"></i></button>
        <button type="button" class="ast-icon" id="ast-close" aria-label="Close the assistant" title="Close"><i data-lucide="x"></i></button>
      </header>
      <div class="ast-log" id="ast-log" aria-live="polite"></div>
      <div class="ast-chips" id="ast-chips"></div>
      <form class="ast-form" id="ast-form">
        <label class="sr-only" for="ast-in">Message to the assistant</label>
        <textarea id="ast-in" rows="1" maxlength="12000"></textarea>
        <button type="submit" class="ast-send" id="ast-send" aria-label="Send"><i data-lucide="arrow-up"></i></button>
      </form>
      <div class="ast-foot">K2 can be wrong. Hours and prices come from Rihla's checked data; changes need your OK. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></div>
    </section>`);
  $("#ast-fab").addEventListener("click", () => (isOpen() ? close() : open()));
  $("#ast-close").addEventListener("click", () => close());
  $("#ast-scrim").addEventListener("click", () => close());
  $("#ast-new").addEventListener("click", () => { log = []; actions.clear(); SS.set("chat", log); renderLog(); renderChips(); $("#ast-in").focus(); });
  $("#ast-tease-x").addEventListener("click", e => { e.stopPropagation(); hideTease(); });
  $("#ast-tease-go").addEventListener("click", () => open());
  $("#ast-panel").addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); close(); } });
  const input = $("#ast-in");
  input.placeholder = PH;
  input.addEventListener("input", () => grow());
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  $("#ast-form").addEventListener("submit", e => { e.preventDefault(); submit(); });
  $("#ast-log").addEventListener("click", onLogClick);
  window.addEventListener("rihla-k2-quota", renderLeft);
  window.addEventListener("rihla-open-assistant", e => { open(); const t = $("#ast-in"); if (e.detail?.hint) t.placeholder = e.detail.hint; t.focus(); t.addEventListener("blur", () => (t.placeholder = PH), { once: true }); });
  const lift = () => requestAnimationFrame(placeFab);
  addEventListener("scroll", lift, { passive: true }); addEventListener("resize", lift);
  placeFab();
  scheduleTease();
  if ($("#ast-panel").classList.contains("inline")) {
    renderLog(); renderChips(); renderLeft();
    // the bubble is only a shortcut: hide it while the box itself is on screen
    new IntersectionObserver(es => document.documentElement.classList.toggle("composer-visible", es.some(e => e.isIntersecting) && !isOpen()), { threshold: 0.25 }).observe($("#composer-host"));
  }
  icons();
}

export const isOpen = () => { const p = $("#ast-panel"); return p.classList.contains("inline") ? p.classList.contains("floating") : !p.hidden; };
const inView = el => { const r = el.getBoundingClientRect(); return r.top < innerHeight * 0.8 && r.bottom > innerHeight * 0.25; };
// The bubble: if the conversation is on screen, just focus it; otherwise float the same panel over the page.
function open() {
  const p = $("#ast-panel");
  if (p.classList.contains("inline") && !p.classList.contains("floating") && inView(p)) { $("#ast-in").focus(); hideTease(true); return; }
  if (p.classList.contains("inline")) { p.classList.add("floating"); $("#composer-host")?.classList.add("away"); }
  hideTease(true);
  SS.set("astOpened", true);
  $(".ast-fab .dot").hidden = true;
  p.hidden = false; p.classList.remove("out"); if (!reduced()) { p.classList.remove("in"); void p.offsetWidth; p.classList.add("in"); }
  $("#ast-fab").setAttribute("aria-expanded", "true");
  $("#ast-fab").setAttribute("aria-label", "Close the Rihla assistant");
  document.documentElement.classList.add("ast-open");
  $("#ast-scrim").hidden = !phone();
  renderLog(); renderChips(); renderLeft();
  if (matchMedia("(pointer: fine)").matches) $("#ast-in").focus({ preventScroll: true });
}
function close() {
  const p = $("#ast-panel");
  const done = () => { if (p.classList.contains("inline")) { p.classList.remove("floating", "in"); $("#composer-host")?.classList.remove("away"); } else p.hidden = true; p.classList.remove("out"); renderLog(); };
  if (reduced()) done(); else { p.classList.add("out"); setTimeout(done, 170); }
  $("#ast-fab").setAttribute("aria-expanded", "false");
  $("#ast-fab").setAttribute("aria-label", "Open the Rihla assistant");
  document.documentElement.classList.remove("ast-open");
  $("#ast-scrim").hidden = true;
  $("#ast-fab").focus({ preventScroll: true });
}

// keep the bubble above the phone's sticky "Next" bar
function placeFab() {
  const nav = $("#wz-nav");
  let lift = 0;
  if (phone() && nav && !nav.hidden && nav.offsetParent) {
    const r = nav.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom >= innerHeight - 4) lift = Math.round(r.height + 6);
  }
  document.documentElement.style.setProperty("--ast-lift", lift + "px");
}

// ------------------------------------------------------------------ teaser (once per visit)
let teaseTimer = null, teaseTries = 0;
function scheduleTease() {
  if (SS.get("astTease", false) || SS.get("astOpened", false)) return;
  teaseTimer = setTimeout(tryTease, 8000);
}
function tryTease() {
  const k2box = $("#wz-k2");
  const busyElsewhere = document.hidden || isOpen() || inView($("#ast-panel")) || (k2box && !k2box.hidden) || !document.documentElement.classList.contains("k2-on");
  if (busyElsewhere) { if (++teaseTries < 4) teaseTimer = setTimeout(tryTease, 7000); return; }
  const n = A.nudge({ ...context(), req: S.req });
  $("#ast-tease-txt").textContent = n.tease;
  $("#ast-tease").hidden = false;
  SS.set("astTease", true);
  teaseTimer = setTimeout(() => hideTease(), 16000);
}
function hideTease(opened = false) {
  clearTimeout(teaseTimer);
  const t = $("#ast-tease");
  if (!t.hidden && !opened) $(".ast-fab .dot").hidden = false;
  t.hidden = true;
  SS.set("astTease", true);
}

// ------------------------------------------------------------------ context
function openPlan() {
  if (!S.openPlan || $("#detail")?.hidden) return null;
  return S.result?.plans.find(p => p.key === S.openPlan.key) || S.openPlan;
}
function context() {
  const plan = openPlan();
  let where = "top";
  if (plan) where = "plan";
  else {
    let best = null, area = 0;
    for (const id of ["planner", "explore", "gallery", "globe", "transit", "how"]) {
      const s = document.getElementById(id); if (!s) continue;
      const r = s.getBoundingClientRect();
      const a = Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
      if (a > area) { area = a; best = id; }
    }
    if (best && area > innerHeight * 0.3) where = best;
    if (where === "planner") where = !$("#step3").hidden && S.result ? "results" : "wizard:" + wizardScreen();
  }
  return { where, plan, plans: where === "results" ? S.result?.plans : null };
}

// ------------------------------------------------------------------ modes and chips
function setMode(m) {
  if (m === "edit" && !openPlan()) m = "ask";
  mode = m;
}

function renderChips() {
  const last = log[log.length - 1];
  const ctx = context();
  let chips;
  if (busy) chips = [];
  else if (last?.who === "ai" && last.follow?.length && !last.card) chips = last.follow.map(t => (typeof t === "string" ? { label: t, text: t, mode: "ask" } : t));
  else if (!log.length && (ctx.where === "top" || ctx.where.startsWith("wizard"))) chips = [
    { title: "Plan a trip", label: "Family of four, five days in January", text: FILL_EXAMPLES[1].text.replace("February", "January"), mode: "fill" },
    { title: "Check an itinerary", label: "Ras Al Khaimah at New Year, from a chatbot", text: CHECK_EXAMPLES[1].text, mode: "check" },
    { title: "Ask a question", label: "Is the Louvre Abu Dhabi open on Mondays?", text: "Is the Louvre Abu Dhabi open on Mondays?", mode: "ask" }];
  else chips = A.nudge({ ...ctx, req: S.req }).chips;
  chips = chips.filter(c => (c.mode !== "edit" || ctx.plan) && c.text);   // the box itself takes a sentence: no "plan from one sentence" chip
  $("#ast-chips").innerHTML = chips.map((c, i) => `<button type="button" class="ast-chip ${c.mode}${c.title ? " start" : ""}" data-i="${i}">${c.mode !== "ask" || c.title ? `<i data-lucide="${MODES[c.mode].icon}"></i>` : ""}${c.title ? `<span><b>${esc(c.title)}</b>${esc(c.label)}</span>` : esc(c.label)}</button>`).join("");
  $("#ast-chips").hidden = !chips.length;
  $$("#ast-chips [data-i]").forEach(b => b.addEventListener("click", () => {
    const c = chips[+b.dataset.i];
    if (c.text) return send(c.text, c.mode === "edit" || c.mode === "check" || c.mode === "fill" ? c.mode : A.route(c.text, { planOpen: !!openPlan() }));
    // "Plan from one sentence": the assistant asks for the sentence (no K2 call) and offers two examples
    push({ who: "ai", text: "Tell me about your trip in a sentence or two: when, who's coming, what you love and your budget. I'll fill in the planner's questions and show you what I understood before anything changes.",
      follow: FILL_EXAMPLES });
    renderLog(); renderChips();
    if (matchMedia("(pointer: fine)").matches) $("#ast-in").focus();
  }));
  icons();
}

function renderLeft() {
  const el = $("#ast-left");
  if (!el) return;
  if (quota.limited) { el.textContent = "Limit reached"; el.title = "Today's AI limit for your connection is used up; answers come from Rihla's records"; el.className = "ast-left low"; el.hidden = false; return; }
  if (quota.left === null) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = `${quota.left} left today`;
  el.className = "ast-left" + (quota.left <= 5 ? " low" : "");
}

// ------------------------------------------------------------------ messages
function grow() { const t = $("#ast-in"); t.style.height = "auto"; t.style.height = Math.min(120, t.scrollHeight + 2) + "px"; }
function submit() {
  const t = $("#ast-in").value.trim();
  if (t) send(t, A.route(t, { planOpen: !!openPlan() }));
}
function push(m) { log.push(m); if (log.length > 40) { log = log.slice(-40); actions.clear(); } SS.set("chat", log); return log.length - 1; }
function save() { SS.set("chat", log); }

function history() {
  return log.filter(m => m.text).slice(-7, -1).map(m => ({ role: m.who === "me" ? "user" : "assistant", text: String(m.text).slice(0, 400) }));
}

async function send(text, m) {
  if (busy) return;
  if (m === "edit" && !openPlan()) m = "ask";
  text = String(text).trim().slice(0, m === "check" ? 12000 : 600);
  if (!text) return;
  push({ who: "me", text, mode: m });
  $("#ast-in").value = ""; grow(); manual = false;
  busy = true; $("#ast-send").disabled = true;
  renderLog(); renderChips(); typing(m);
  try {
    if (m === "fill") await doFill(text);
    else if (m === "edit") await doEdit(text);
    else if (m === "check") await doCheck(text);
    else await doAsk(text);
  } finally {
    busy = false; $("#ast-send").disabled = false;
    typing(null); renderLog(); renderChips();
  }
}

let stageTimers = [];
function typing(m) {
  stageTimers.forEach(clearTimeout); stageTimers = [];
  $("#ast-typing")?.remove();
  if (!m) return;
  const lg = $("#ast-log");
  lg.insertAdjacentHTML("beforeend", `<div class="ast-typing" id="ast-typing" role="status">${star("spin")}<span>${STAGES[m][0]}</span></div>`);
  scrollLog();
  [1200, 9000].forEach((ms, i) => stageTimers.push(setTimeout(() => { const s = $("#ast-typing span"); if (s) s.textContent = STAGES[m][i + 1]; }, ms)));
}

async function doAsk(text) {
  const ctx = context();
  const facts = A.retrieve(text, S.data, { req: S.req, plan: ctx.plan, plans: ctx.plans });
  const trip = A.tripContext(S.req, S.data, ctx);
  const factIds = new Set((facts.places || []).map(p => p.id));
  try {
    if (quota.limited) { const e = new Error("daily limit"); e.limited = true; throw e; }
    const r = await askK2(text, history(), trip, facts, ctx.where);
    const g = A.ground(r.reply, JSON.stringify(facts) + JSON.stringify(trip));
    const ids = [...new Set([...(r.places || []).filter(id => factIds.has(id)), ...A.placesNamed(g.text, S.data)])].slice(0, 5);
    push({ who: "ai", text: g.text || "I couldn't put together a checked answer to that. Try asking about a specific place, month or way of getting around.",
      places: ids, note: g.dropped.length ? "I left out a detail I couldn't match to Rihla's checked data." : "",
      follow: r.followups || [], suggest: r.suggest === "fill" || (r.suggest === "edit" && ctx.plan) ? r.suggest : null, ask: text });
  } catch (e) {
    const local = A.localAnswer(text, facts);
    const why = e.limited ? "Today's AI limit for your connection is used up, so this comes straight from Rihla's records." : `K2 isn't answering right now (${e.message}).`;
    push({ who: "ai", text: local ? `${why}\n${local}` : `${why} The planner, maps and place pages all work without it.`,
      places: (facts.places || []).slice(0, 3).map(p => p.id), offline: true });
  }
}

async function doFill(text, i0 = null) {
  try {
    const r = await parseWishes(text);
    const { changes, steps } = parsePreview(r);
    if (!changes.length) { push({ who: "ai", text: `${r.summary ? r.summary + " " : ""}I couldn't find anything to set from that. Try adding dates, who's coming or what you love.` }); return; }
    const i = push({ who: "ai", text: r.summary || "Here's what I understood:", card: { kind: "fill", title: "Fill in your trip", items: changes.map(c => c.text), steps: steps.length, status: "proposed" } });
    actions.set(i, {
      apply() {
        const before = structuredClone(S.req);
        const to = applyParsed(changes, steps);
        H.go(1, false); showWizard(to, { instant: true });
        if (phone()) close();
        // after the chat re-renders: scrolling the chat log would cancel a smooth page scroll already under way
        setTimeout(() => $("#planner").scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }), 90);
        toast(to === "review" ? "Your trip is filled in. Check it and build your plans." : `Filled in ${steps.length} of 6 questions. A few quick ones left.`, 3600);
        return () => { H.restoreReq(before); showWizard(W_SCREEN(), { instant: true }); toast("Undone. Your earlier answers are back."); };
      },
    });
  } catch (e) {
    push({ who: "ai", text: e.limited ? "Today's AI limit for your connection is used up. The six questions in the planner take about a minute without it." : `K2 couldn't read that right now (${e.message}). The six questions in the planner work without it.` });
  }
}
const W_SCREEN = () => { try { return wizardScreen(); } catch { return "intro"; } };

async function doEdit(text) {
  const plan = openPlan();
  if (!plan) { push({ who: "ai", text: "Open one of your plans first, then tell me what to change." }); return; }
  try {
    const r = await proposeEdit(S, plan, text);
    if (!r.ops.length) { push({ who: "ai", text: r.reply || "I couldn't turn that into a change. Try naming a day or a place." }); return; }
    const key = plan.key;
    const i = push({ who: "ai", text: r.reply || "Here's the change I'd make:", card: { kind: "edit", title: `Change “${plan.name}”`, items: r.ops.map(op => A.opText(op, S.data, plan)), status: "proposed" } });
    actions.set(i, {
      apply() {
        const cur = S.result?.plans.find(p => p.key === key) || plan;
        const { np, before } = applyEdit(S, cur, r.ops, { reopen: !$("#detail").hidden, quiet: true });
        if (np?.missedForced?.length) toast("Some requested places did not fit; see Good to know.");
        else toast("Plan updated. Opening hours, routes and timings were re-checked.");
        return () => { undoEdit(S, key, before); toast("Undone. The plan is back as it was."); };
      },
    });
  } catch (e) {
    push({ who: "ai", text: e.limited ? "Today's AI limit for your connection is used up. You can still use Swap, Move and Remove on each stop." : `K2 isn't available right now (${e.message}). You can still use Swap, Move and Remove on each stop.` });
  }
}

async function doCheck(text) {
  typing(null);
  const i = push({ who: "ai", text: "", check: { trace: [], live: "Reading your itinerary…" } });
  renderLog();
  // in the page (not the floating panel) the report grows below the fold: bring its start to the top
  if (!isOpen()) setTimeout(() => $(`#ast-log [data-i="${i}"]`)?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }), 60);
  const res = await runCheck(S, text, (trace, live, itin) => {
    log[i].check = { trace: trace.map(t => ({ ...t })), live };
    const el = $(`#ast-log [data-i="${i}"] .ck-live`);
    if (el) { el.innerHTML = traceHTML(trace, live); if (itin) el.insertAdjacentHTML("afterend", `<div class="ck-early">${previewReport(S, itin)}</div>`); icons(); showMsg(i); }
  });
  log[i].check = res; save(); focusMsg = i;
}

// ------------------------------------------------------------------ rendering
function richText(t) {
  const out = []; let list = [];
  const flush = () => { if (list.length) { out.push(`<ul>${list.map(x => `<li>${x}</li>`).join("")}</ul>`); list = []; } };
  for (const line of String(t || "").split(/\n+/)) {
    const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    const html = esc(m ? m[1] : line).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    if (m) list.push(html); else { flush(); if (line.trim()) out.push(`<p>${html}</p>`); }
  }
  flush();
  return out.join("");
}

function welcome() {
  const n = S.data.pois.filter(p => p.status === "open" || p.status === "seasonal").length;
  return `<div class="ast-welcome">
    <div class="ar" lang="ar" aria-hidden="true">مرحبا</div>
    <b>Marhaba! Tell me about your trip.</b>
    <p>Describe it in a sentence and I'll set up your plans, paste an itinerary from anywhere and I'll check every stop, or ask anything. I work from Rihla's checked records on ${n} places${openPlan() ? ", and I can change the plan you have open" : ""}.</p>
  </div>`;
}

function cardHTML(c, i) {
  const live = actions.has(i);
  const status = c.status === "applied" ? `<div class="ast-status ok"><i data-lucide="circle-check"></i>${c.kind === "fill" ? `Applied to your trip${c.steps ? ` · ${c.steps} of 6 questions answered` : ""}` : "Applied and re-checked"}</div>`
    : c.status === "undone" ? `<div class="ast-status"><i data-lucide="undo-2"></i>Undone</div>`
    : c.status === "dismissed" ? `<div class="ast-status"><i data-lucide="x"></i>Not applied</div>` : "";
  let act = "";
  if (c.status === "proposed" && live) act = `<div class="act"><button type="button" class="btn btn-gold btn-sm" data-apply="${i}"><i data-lucide="check"></i>${c.kind === "fill" ? "Apply to my trip" : "Apply change"}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-dismiss="${i}">Not now</button></div>`;
  else if (c.status === "proposed") act = `<div class="ast-status"><i data-lucide="info"></i>Not applied</div>`;
  else if (c.status === "applied" && live && actions.get(i).undo) act = `<div class="act"><button type="button" class="btn btn-ghost btn-sm" data-undo="${i}"><i data-lucide="undo-2"></i>Undo</button>
      ${c.kind === "fill" ? `<button type="button" class="btn btn-ghost btn-sm" data-goplan="1"><i data-lucide="arrow-down"></i>See the planner</button>` : ""}</div>`;
  return `<div class="ast-card ${c.status}"><h4><i data-lucide="${c.kind === "fill" ? "wand-sparkles" : "pencil-line"}"></i>${esc(c.title)}</h4>
    <div class="ast-diff">${c.items.map(x => `<span>${esc(x)}</span>`).join("")}</div>${status}${act}</div>`;
}

function placeChip(id) {
  const p = S.data.poisById.get(id);
  return p ? `<button type="button" class="ast-place" data-pid="${id}" aria-expanded="false"><i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i>${esc(A.shortName(p.name))}</button>` : "";
}
function placeCard(id) {
  const p = S.data.poisById.get(id);
  if (!p) return "";
  const img = p.photo?.thumb ? p.photo.thumb.replace(/\/\d+px-/, "/330px-").replace(/\?.*$/, "") : "";
  const inMust = S.req.mustSee.includes(id);
  const usable = p.status === "open" || p.status === "seasonal";
  return `<div class="ast-pcard" data-card="${id}">
    <div class="ph${img ? "" : " none"}" ${img ? `style="background-image:url('${esc(img)}')"` : ""}>${img ? "" : star("")}</div>
    <div class="bd"><b>${esc(p.name)}</b><span class="where">${esc(EMIRATE[p.emirate] || p.emirate)} · ${esc(p.category)}${usable ? "" : ` · ${esc(p.status.replace(/_/g, " "))}`}</span>
      <p>${esc(String(p.hours_note || p.description || "").slice(0, 150))}${String(p.hours_note || p.description || "").length > 150 ? "…" : ""}</p>
      <div class="act">${usable ? `<button type="button" class="ast-mini" data-must="${id}" ${inMust ? "disabled" : ""}><i data-lucide="${inMust ? "check" : "star"}"></i>${inMust ? "In your must-sees" : "Add to must-sees"}</button>` : ""}
        <a class="ast-mini" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}" target="_blank" rel="noopener"><i data-lucide="map-pin"></i>Map</a></div>
    </div></div>`;
}

function renderLog() {
  const lg = $("#ast-log");
  if (!lg) return;
  const html = [welcome()];
  log.forEach((m, i) => {
    if (m.who === "me") {
      const lines = String(m.text).split(/\n/).filter(x => x.trim());
      html.push(`<div class="ast-msg me">${m.mode === "check" && lines.length > 4 ? `<span class="ast-paste"><i data-lucide="clipboard-list"></i> Itinerary, ${lines.length} lines</span>${esc(lines.slice(0, 3).join("\n"))}\n…` : esc(m.text)}</div>`);
      return;
    }
    if (m.check) {
      const done = !m.check.live && m.check.trace?.length && (m.check.itin !== undefined || m.check.trace.some(t => t.err));
      html.push(`<div class="ast-msg ai ast-check" data-i="${i}">
        ${done ? `<details class="ck-trace"><summary><i data-lucide="activity"></i> The agent's ${m.check.trace.length} steps</summary>${traceHTML(m.check.trace)}</details>${checkReport(S, m.check)}`
          : `<div class="ck-live">${traceHTML(m.check.trace || [], m.check.live || "Working…")}</div>`}</div>`);
      return;
    }
    html.push(`<div class="ast-msg ai${m.offline ? " offline" : ""}" data-i="${i}">${richText(m.text)}
      ${m.places?.length ? `<div class="ast-places">${m.places.map(placeChip).join("")}</div><div class="ast-pslot"></div>` : ""}
      ${m.card ? cardHTML(m.card, i) : ""}
      ${m.suggest && i === log.length - 1 ? `<div class="act"><button type="button" class="btn btn-ghost btn-sm" data-suggest="${i}"><i data-lucide="${MODES[m.suggest].icon}"></i>${m.suggest === "fill" ? "Fill in my trip from this" : "Change the plan with this"}</button></div>` : ""}
      ${m.note ? `<div class="ast-note"><i data-lucide="shield-check"></i>${esc(m.note)}</div>` : ""}</div>`);
  });
  lg.innerHTML = html.join("");
  $("#ast-panel").classList.toggle("has-report", log.some(m => m.check));
  $("#ast-panel").classList.toggle("has-log", log.length > 0);
  if (busy && !log[log.length - 1]?.check) typing(log[log.length - 1]?.mode || "ask");
  icons();
  if (focusMsg !== null && focusMsg === log.length - 1) { const i = focusMsg; showMsg(i); requestAnimationFrame(() => showMsg(i)); } else { focusMsg = null; scrollLog(); }
}
// a report is read from its top, not from its last line
let focusMsg = null;
function showMsg(i) { const lg = $("#ast-log"), el = $(`#ast-log [data-i="${i}"]`); if (el) lg.scrollTop = el.offsetTop - lg.offsetTop - 8; }
// instant, not smooth: Chrome cancels a running smooth page scroll when another element starts one
function scrollLog() { const lg = $("#ast-log"); lg.scrollTop = lg.scrollHeight; requestAnimationFrame(() => { lg.scrollTop = lg.scrollHeight; }); }

function onLogClick(e) {
  const b = e.target.closest("button, a");
  if (!b) return;
  const d = b.dataset;
  if (d.pid) {
    const msg = b.closest(".ast-msg"), slot = $(".ast-pslot", msg);
    const was = b.getAttribute("aria-expanded") === "true";
    $$(".ast-place", msg).forEach(x => x.setAttribute("aria-expanded", "false"));
    slot.innerHTML = was ? "" : placeCard(d.pid);
    if (!was) b.setAttribute("aria-expanded", "true");
    icons();
    return;
  }
  if (d.must) {
    if (!S.req.mustSee.includes(d.must)) { S.req.mustSee.push(d.must); H.save(); H.renderPicked("must", "mustSee"); }
    toast(`${A.shortName(S.data.poisById.get(d.must).name)} is in your must-sees. Your next plans will include it.`);
    b.disabled = true; b.innerHTML = `<i data-lucide="check"></i>In your must-sees`; icons();
    return;
  }
  if (d.apply !== undefined) {
    const i = +d.apply, a = actions.get(i);
    if (!a || log[i].card.status !== "proposed") return;
    a.undo = a.apply();
    log[i].card.status = "applied"; save(); renderLog();
    return;
  }
  if (d.dismiss !== undefined) { log[+d.dismiss].card.status = "dismissed"; save(); renderLog(); return; }
  if (d.undo !== undefined) {
    const i = +d.undo, a = actions.get(i);
    a?.undo?.(); if (a) a.undo = null;
    log[i].card.status = "undone"; save(); renderLog();
    return;
  }
  if (d.goplan) { if (phone()) close(); H.go(1); return; }
  if (d.ckv) { reportView(b.closest(".ast-msg"), d.ckv); return; }
  if (d.ck) { const i = +b.closest("[data-i]")?.dataset.i; reportAction(d.ck, log[i]?.check, S); return; }
  if (d.suggest !== undefined) {
    const m = log[+d.suggest]; const kind = m.suggest; m.suggest = null; save();
    if (busy) return;
    busy = true; $("#ast-send").disabled = true; renderLog(); typing(kind);
    (kind === "fill" ? doFill(m.ask) : doEdit(m.ask)).finally(() => { busy = false; $("#ast-send").disabled = false; typing(null); renderLog(); renderChips(); });
  }
}
