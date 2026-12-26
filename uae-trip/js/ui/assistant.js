// Rihla — the one box. It sits in the middle of the first screen, moves aside when there is an answer, and stays at hand for changes.
// It answers questions from Rihla's checked records (K2 Horizon writes the words; times and prices it adds are checked
// against the records), sets up a trip from a sentence, checks a pasted itinerary, and changes the open plan. A change to an
// existing plan is shown as a card first and needs a tap; every applied change can be undone.
import { $, $$, esc, icons, toast, CAT_ICON } from "../util.js";
import * as A from "../engine/assist.js";
import { askK2, parseWishes, toEnglish, localize, quota } from "../k2.js";
import { parsePreview, applyParsed, current as wizardScreen } from "./wizard.js";
import { newIntake, noteSaid, nextQuestion, applyOption, mergeParty, recap } from "../engine/intake.js";
import { proposeEdit, applyEdit, undoEdit } from "./detail.js";
import { runCheck, checkReport, previewReport, reportView, traceHTML, reportAction, checkMap, CHECK_EXAMPLES } from "./checker.js";
import { openPlace } from "./place.js";
import { layoverAnswer } from "../engine/layover.js";
import { go, view, reduced, fromHash } from "./stage.js";

let S, H;                       // app state; hooks { startTrip, build, working, restoreReq, renderPicked, save }
let busy = false;
let intent = null;              // on the first screen: null (three doors), "check" (paste box) or "ask" (question box)
let log = [];                   // [{ who: "me" | "ai", text, places?, note?, card?, follow? }]
const actions = new Map();      // message index -> { apply, undo } (live for this page only)
const SS = {
  get(k, d) { try { const v = sessionStorage.getItem("rihla." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem("rihla." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const STAR = "M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z";
const star = cls => `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><path d="${STAR}"/></svg>`;
const MODES = {
  ask: { icon: "message-circle-question", label: "Ask", ph: "Ask about your UAE trip…" },
  fill: { icon: "wand-sparkles", label: "Fill my trip", ph: "Describe your trip…" },
  edit: { icon: "pencil-line", label: "Change plan", ph: "What should change?" },
  check: { icon: "list-checks", label: "Check", ph: "Paste an itinerary…" },
};
const PH = "Describe your trip, paste an itinerary, or ask…";
const PH_FOR = { check: "Paste an itinerary here: from a chatbot, a blog, a friend…", ask: "Ask anything about visiting the UAE…" };
const TRIP_EXAMPLE = { label: "Family of four, five days in January", mode: "fill", text: "Family of four with two kids (6 and 9), 5 days in Dubai in January. Theme parks and the beach, nothing too late, no alcohol." };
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
  S.intake = SS.get("intake", null);
  $("#host-home").insertAdjacentHTML("beforeend", `
    <section class="ast-panel" id="ast-panel" aria-label="Rihla">
      <header class="ast-head">
        <span class="ast-ava">${star("")}</span><b>Rihla</b>
        <span class="ast-left" id="ast-left" title="AI requests left today from your connection"></span>
        <button type="button" class="ast-icon" id="ast-close" aria-label="Close the conversation" title="Close"><i data-lucide="chevron-down"></i></button>
      </header>
      <div class="ast-log" id="ast-log" aria-live="polite"></div>
      <div class="ast-chips" id="ast-chips"></div>
      <form class="ast-form" id="ast-form">
        <button type="button" class="ast-back" id="ast-back" aria-label="Back to the three choices" hidden><i data-lucide="arrow-left"></i></button>
        <label class="sr-only" for="ast-in">Tell Rihla what you need</label>
        <textarea id="ast-in" rows="1" maxlength="12000"></textarea>
        <button type="submit" class="ast-send" id="ast-send" aria-label="Send"><i data-lucide="arrow-up"></i></button>
      </form>
      <div class="ast-foot">K2 can be wrong. Hours and prices come from Rihla's checked data. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></div>
    </section>`);
  $("#ast-close").addEventListener("click", () => openDock(false));
  $("#ast-back").addEventListener("click", () => setIntent(null));
  $("#ast-panel").addEventListener("keydown", e => { if (e.key === "Escape") { if (docked()) openDock(false); else if (view() === "home") setIntent(null); } });
  const input = $("#ast-in");
  input.placeholder = PH;
  input.addEventListener("input", () => grow());
  input.addEventListener("focus", () => { if (docked() && !busy) { $("#ast-panel").classList.add("peek"); renderChips(); } });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  document.addEventListener("pointerdown", e => { if (docked() && !e.target.closest("#ast-panel")) $("#ast-panel").classList.remove("peek"); });
  $("#ast-form").addEventListener("submit", e => { e.preventDefault(); submit(); });
  $("#ast-log").addEventListener("click", onLogClick);
  window.addEventListener("rihla-k2-quota", renderLeft);
  window.addEventListener("rihla-view", e => dress(e.detail.view));
  dress(fromHash()[0]);                  // a reload keeps the conversation
}
export const hasLog = () => log.length > 0;

// ------------------------------------------------------------------ where the box is
const HOST = { home: "host-home", talk: "host-talk", plan: "host-dock", explore: "host-dock" };
const docked = () => $("#ast-panel").parentElement.id === "host-dock";
function dress(v) {
  const p = $("#ast-panel"), host = $("#" + (HOST[v] || "host-dock"));
  if (p.parentElement !== host) host.append(p);
  $("#host-dock").hidden = !["plan", "explore"].includes(v);
  p.classList.remove("open", "peek");
  if (v === "home") { intent = null; if (!busy) { log = []; actions.clear(); SS.set("chat", log); setIntake(null); } }
  if (v === "ask") { $("#wz").insertBefore($("#wz-ticket"), $("#wz-mini")); if (S.intake) S.intake.on = false; }   // the taps take over
  $("#ast-in").placeholder = v === "plan" ? "Change this plan, or ask about it…" : v === "explore" ? "Ask about anything you see…" : v === "talk" ? (S.intake?.on ? "Answer in your own words, or tell me more…" : "Ask a follow-up, or tell me about your trip…") : PH;
  setIntent(intent);
  renderLog(); renderLeft();
}
function openDock(on) { $("#ast-panel").classList.toggle("open", on); $("#ast-panel").classList.remove("peek"); if (on) { renderLog(); renderLeft(); } }
export const isOpen = () => docked() && $("#ast-panel").classList.contains("open");

// the first screen narrows down: three doors -> one box with examples
function setIntent(k) {
  intent = view() === "home" ? k : null;
  $("#ast-panel").dataset.intent = intent || "";
  $("#ast-back").hidden = !intent;
  if (view() === "home") $("#ast-in").placeholder = PH_FOR[intent] || PH;
  renderChips(); grow();
  if (intent) $("#ast-in").focus({ preventScroll: true });
}

// ------------------------------------------------------------------ context
function openPlan() {
  return view() === "plan" && S.openPlan ? S.result?.plans.find(p => p.key === S.openPlan.key) || S.openPlan : null;
}
function context() {
  const v = view(), sub = document.querySelector(".v-explore")?.dataset.sub;
  const where = v === "plan" ? "plan" : v === "ask" ? "wizard:" + wizardScreen() : v === "explore" ? { flights: "globe", transport: "transit", views: "gallery" }[sub] || "explore" : "top";
  return { where, plan: openPlan(), plans: v === "plan" ? S.result?.plans : null };
}

// ------------------------------------------------------------------ modes and chips
function renderChips() {
  const last = log[log.length - 1];
  const ctx = context();
  let chips = [];
  if (busy) chips = [];
  else if (view() === "home") chips = intent === "check" ? [...CHECK_EXAMPLES.map(x => ({ label: "Try: " + x.label, text: x.text, mode: "check" }))]
    : intent === "ask" ? ["Is the Louvre Abu Dhabi open on Mondays?", "What should I wear to the Grand Mosque?", "Dubai airport to Abu Dhabi, what's easiest?"].map(t => ({ label: t, text: t, mode: "ask" }))
    : [{ door: "plan", icon: "map", title: "Plan my trip", label: "Tell me in your own words" },
       { door: "check", icon: "list-checks", title: "Check my itinerary", label: "Closed days, bad timing, long drives" },
       { door: "ask", icon: "message-circle-question", title: "I have a question", label: "Hours, dress codes, getting around" }];
  else if (view() === "talk" && last?.q) chips = [];              // its options are in the message
  else if (last?.who === "ai" && last.follow?.length && !last.card) chips = last.follow.map(t => (typeof t === "string" ? { label: t, text: t, mode: "ask" } : t));
  else if (view() === "talk" && last?.check) chips = [];
  else chips = A.nudge({ ...ctx, req: S.req }).chips;
  chips = chips.filter(c => c.door || ((c.mode !== "edit" || ctx.plan) && c.text));
  $("#ast-chips").innerHTML = chips.map((c, i) => c.door
    ? `<button type="button" class="door3" data-i="${i}" data-door="${c.door}" style="--i:${i}"><span class="ic"><i data-lucide="${c.icon}"></i></span><b>${esc(c.title)}</b><span>${esc(c.label)}</span></button>`
    : `<button type="button" class="ast-chip ${c.mode}" data-i="${i}" style="--i:${i}">${c.mode !== "ask" ? `<i data-lucide="${MODES[c.mode].icon}"></i>` : ""}${esc(c.label)}</button>`).join("");
  $("#ast-chips").hidden = !chips.length;
  $$("#ast-chips [data-i]").forEach(b => b.addEventListener("click", () => {
    const c = chips[+b.dataset.i];
    if (c.door === "plan") return openIntake();
    if (c.door) return setIntent(c.door);
    say(c.text, ["edit", "check", "fill"].includes(c.mode) ? c.mode : null);
  }));
  icons();
}

function renderLeft() {
  const el = $("#ast-left");
  if (!el) return;
  if (quota.limited) { el.textContent = "Limit reached"; el.title = "Today's AI limit for your connection is used up; answers come from Rihla's records"; el.className = "ast-left low"; el.hidden = false; return; }
  if (quota.left === null || quota.left > 50) { el.hidden = true; return; }        // a count matters only when it is running out
  el.hidden = false;
  el.textContent = `${quota.left} left today`;
  el.className = "ast-left" + (quota.left <= 5 ? " low" : "");
}

// ------------------------------------------------------------------ messages
function grow() { const t = $("#ast-in"); t.style.height = "auto"; t.style.height = Math.min(120, t.scrollHeight + 2) + "px"; }
function submit() {
  const t = $("#ast-in").value.trim();
  if (!t) return;
  say(t, intent === "check" ? "check" : null);
}
const beside = () => ["plan", "explore"].includes(view());     // the box sits under a plan or a map
// a message in another language is put into English first: the search and the routing read English; the answer comes back in the traveler's language
async function say(t, m = null) {
  if (busy) return;
  if (S.intake?.on && layoverAnswer(t, S.data, new Date().toISOString().slice(0, 10))) { setIntake(null); return send(t, "ask"); }
  if (S.intake?.on && view() === "talk" && !A.looksLikeItinerary(t)) return hear(t);        // K2 reads any language here: no translation first
  if (m === "check" || A.looksLikeItinerary(t) || !A.isForeign(t)) return send(t, m || A.route(t, { planOpen: !!openPlan() }));
  busy = true; $("#ast-send").disabled = true;
  if (beside()) { openDock(true); typing("ask"); } else if (view() === "home") H.working("One moment…", "Rihla is reading your message");
  else typing("ask");
  const en = await toEnglish(t).catch(() => null);
  busy = false; typing(null);
  return send(t, m || A.route(en || t, { planOpen: !!openPlan() }), en || t);
}
function push(m) { log.push(m); if (log.length > 40) { log = log.slice(-40); actions.clear(); } SS.set("chat", log); return log.length - 1; }
function save() { SS.set("chat", log); }

function history() {
  return log.filter(m => m.text).slice(-7, -1).map(m => ({ role: m.who === "me" ? "user" : "assistant", text: String(m.text).slice(0, 400) }));
}

async function send(text, m, en = null) {
  if (busy) return;
  if (m === "edit" && !openPlan()) m = "ask";
  text = String(text).trim().slice(0, m === "check" ? 12000 : 600);
  if (!text) return;
  en = en || text;
  // a trip told on the first screen, or in a conversation without a plan, is set up straight away
  const fresh = m === "fill" && !beside();
  if (view() === "home") log = [];
  push({ who: "me", text, mode: m });
  $("#ast-in").value = ""; grow();
  busy = true; $("#ast-send").disabled = true;
  if (fresh) {                               // a trip: listen, ask what is missing, then plan
    log.pop(); busy = false;
    H.fresh(); setIntake(newIntake());
    return hear(text, en);
  }
  if (m === "check") setIntake(null);
  // the answer gets the stage; beside a plan or a map, the conversation opens over the bottom edge
  if (beside() && m !== "check") openDock(true); else if (view() !== "talk") await go("talk");
  renderLog(); renderChips(); typing(m);
  try {
    if (m === "fill") await doFill(en);
    else if (m === "edit") await doEdit(en);
    else if (m === "check") await doCheck(text);
    else await doAsk(text, en);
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

// ------------------------------------------------------------------ planning by conversation: listen, ask what matters, then plan
function setIntake(it) { S.intake = it; SS.set("intake", it); state2ticket(); }
const state2ticket = () => S.syncWizard?.();

function openIntake(places = null) {
  if (S.k2 === false || quota.limited) return H.startTrip();          // no AI: the same questions as taps
  const must = places || [];
  H.fresh(); for (const id of must) S.req.mustSee.push(id);
  const it = newIntake(); if (must.length) it.said.push("loves");
  if (view() === "home") log = [];
  setIntake(it);
  push({ who: "ai", text: must.length ? `Good choice. I'll build your trip around ${must.length > 1 ? "these places" : "this place"}. When would you like to go, for how many days, and who's coming?`
    : "Tell me about your trip in your own words, in any language: when, who's coming, what you love, what worries you. Say as much or as little as you like. I'll ask about anything important that's missing.",
    q: { id: "open", options: [], taps: true, examples: must.length ? [] : ["Family of four, two kids, five days in January. Theme parks and the beach", "First time here, a week in March, we love food and old towns"] } });
  (view() === "talk" ? Promise.resolve() : go("talk")).then(() => { renderLog(); renderChips(); $("#ast-in").focus({ preventScroll: true }); });
}

function questionHTML(q, live) {
  if (!live) return "";
  const n = q.options.length;
  return `<div class="q-opts" ${q.multi ? "data-multi" : ""}>${q.options.map((o, k) => `<button type="button" class="q-opt" data-opt="${k}" aria-pressed="false" style="--i:${k}">${esc(o.label)}</button>`).join("")}
      ${(q.examples || []).map((x, k) => `<button type="button" class="q-opt ex" data-opt="ex${k}" style="--i:${k}">“${esc(x)}”</button>`).join("")}
      ${q.multi ? `<button type="button" class="q-opt q-done" data-opt="done" style="--i:${n}" disabled><i data-lucide="check"></i>${esc(q.done || "That's it")}</button>` : ""}</div>
    <div class="q-foot">${q.taps ? `<button type="button" class="wz-link" data-taps="1"><i data-lucide="list-checks"></i>I'd rather tap through four quick questions</button>`
      : `<button type="button" class="wz-link" data-plannow="1"><i data-lucide="wand-sparkles"></i>${esc(q.now || "Skip the rest and show me a plan")}</button>`}</div>`;
}

// free text during the conversation (or the sentence that starts it)
async function hear(text, en = null) {
  if (busy) return;
  text = String(text).trim().slice(0, 1500);
  const it = S.intake, pending = [...log].reverse().find(m => m.q)?.q;
  if (A.isForeign(text) || !it.like) it.like = A.isForeign(text) ? text.slice(0, 160) : it.like;
  push({ who: "me", text, mode: "fill" });
  $("#ast-in").value = ""; grow();
  busy = true; $("#ast-send").disabled = true;
  if (view() !== "talk") await go("talk");
  renderLog(); renderChips(); typing("fill");
  let got = [], ready = false, asks = false;
  const first = !log.some(m => m.q);
  try {
    const asked = pending && pending.id !== "open" ? pending.en : null;
    const r = await parseWishes(text, asked).catch(e => { if (e.limited) throw e; return parseWishes(text, asked); });     // one retry: K2 is sometimes busy
    if (it.said.includes("who")) r.party = mergeParty(S.req.party, r.party);
    const { changes, steps } = parsePreview(r, en || text);
    ready = r.ready && !first; asks = r.question && !(first && changes.length);
    if (changes.length) { applyParsed(changes, steps); noteSaid(it, changes); got = recap(changes, S.req); }
  } catch (e) {
    busy = false; $("#ast-send").disabled = false; typing(null); setIntake(null);
    H.startTrip();
    toast(e.limited ? "Today's AI limit is used up. These four questions do the same job." : "I couldn't read that one. These four questions do the same job.", 4200);
    return;
  }
  if (S.intake !== it) { busy = false; $("#ast-send").disabled = false; return; }     // the traveler went elsewhere meanwhile
  // a question of their own gets its answer first; then back to the trip
  if (asks && !ready) await doAsk(text, A.isForeign(text) ? await toEnglish(text).catch(() => text) : text);
  await askNext(got, ready);
}

async function tapOption(i, b) {
  const q = log[i]?.q, it = S.intake;
  if (!q || !it?.on || busy) return;
  const k = b.dataset.opt;
  if (k.startsWith("ex")) return hear(q.examples[+k.slice(2)]);
  const box = b.closest(".q-opts");
  if (q.multi && k !== "done") {
    b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
    box.querySelector(".q-done").disabled = !box.querySelector('[aria-pressed="true"]');
    return;
  }
  const picked = q.multi ? [...box.querySelectorAll('[aria-pressed="true"]')].map(x => q.options[+x.dataset.opt]) : [q.options[+k]];
  push({ who: "me", text: picked.map(o => o.label).join(", "), mode: "fill" });
  applyOption(S.req, S.data, it, q.id, q.multi ? picked.map(o => o.v) : picked[0].v);
  H.save();
  busy = true; renderLog();
  await askNext([]);
}

// got: what was just understood, repeated back so the traveler can correct it
async function askNext(got, ready = false) {
  const it = S.intake, q = ready ? null : nextQuestion(S.req, S.data, it);
  setIntake(it);
  if (!q) return finish();
  it.asked.push(...q.ids);
  const lead = got.length ? `Got it: ${got.slice(0, 7).join("; ")}. ` : "";
  let text = lead + q.text, labels = q.options.map(o => o.label), done = "That's it", now = "Skip the rest and show me a plan";
  if (it.like && !quota.limited) {
    const all = [text, done, now, ...labels];
    [text, done, now, ...labels] = await localize(all, it.like) || await localize(all, it.like, false) || all;
  }
  push({ who: "ai", text, q: { id: q.id, en: q.text, multi: q.multi, options: q.options.map((o, k) => ({ v: o.v, label: labels[k] })), done, now } });
  setIntake(it);
  busy = false; $("#ast-send").disabled = false; typing(null); renderLog(); renderChips();
}

function finish() {
  busy = false; $("#ast-send").disabled = false; typing(null);
  const it = S.intake; if (it) { it.on = false; setIntake(it); }
  for (const s of ["when", "who"]) if (!S.req.wz?.done?.includes(s)) (S.req.wz ||= {}).done = [...(S.req.wz.done || []), s];
  H.build();
}

async function doAsk(text, en = text) {
  const lay = layoverAnswer(en, S.data, new Date().toISOString().slice(0, 10));
  if (lay) return push({ who: "ai", text: lay.text, places: lay.places, follow: [], ask: en });
  const ctx = context();
  const facts = A.retrieve(en, S.data, { req: S.req, plan: ctx.plan, plans: ctx.plans });
  // the settings start from defaults: until the traveler has said something, they are not "your trip"
  const known = ctx.plan || ctx.plans || S.req.wz?.done?.length || S.req.mustSee.length;
  const trip = known ? A.tripContext(S.req, S.data, ctx) : { note: "The traveller has not told us about a trip yet. Do not assume dates, days or company.", page: ctx.where };
  const factIds = new Set((facts.places || []).map(p => p.id));
  try {
    if (quota.limited) { const e = new Error("daily limit"); e.limited = true; throw e; }
    const r = await askK2(text, history(), trip, facts, ctx.where);
    const g = A.ground(r.reply, JSON.stringify(facts) + JSON.stringify(trip)), c = A.checkPlaces(g.text, (facts.places || []).map(f => S.data.poisById.get(f.id)).filter(Boolean));
    g.text = c.text; g.dropped.push(...c.dropped);
    const ids = [...new Set([...(r.places || []).filter(id => factIds.has(id)), ...A.placesNamed(g.text, S.data)])].slice(0, 5);
    push({ who: "ai", text: g.text || "I couldn't put together a checked answer to that. Try asking about a specific place, month or way of getting around.",
      places: ids, note: g.dropped.length ? "I left out a detail I couldn't match to Rihla's checked data." : "",
      follow: r.followups || [], suggest: (r.suggest === "fill" && A.tripSigns(en) >= 2) || (r.suggest === "edit" && ctx.plan) ? r.suggest : null, ask: en });
  } catch (e) {
    const L = A.localWords(text), local = A.localAnswer(en, facts, S.data, L);
    const why = e.limited ? L.limited : L.down;
    push({ who: "ai", text: local ? `${why}\n${local}` : `${why} ${L.none}`,
      places: (facts.places || []).slice(0, facts.places?.some(p => p.lesser_known) ? 5 : 3).map(p => p.id), offline: true });
  }
}

async function doFill(text, i0 = null) {
  try {
    const r = await parseWishes(text);
    const { changes, steps } = parsePreview(r, text);
    if (!changes.length) { push({ who: "ai", text: `${r.summary ? r.summary + " " : ""}I couldn't find anything to set from that. Try adding dates, who's coming or what you love.` }); return; }
    const i = push({ who: "ai", text: r.summary || "Here's what I understood:", card: { kind: "fill", title: "Plan again with this", items: changes.map(c => c.text), steps: steps.length, status: "proposed" } });
    actions.set(i, {
      apply() {
        const before = structuredClone(S.req);
        applyParsed(changes, steps);
        setTimeout(() => H.build(), 60);
        return () => { H.restoreReq(before); H.build(); toast("Undone. Your earlier trip is back."); };
      },
    });
  } catch (e) {
    push({ who: "ai", text: e.limited ? "Today's AI limit for your connection is used up. You can still plan with a few taps." : `K2 couldn't read that right now (${e.message}). You can still plan with a few taps.` });
  }
}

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
        const { np, before } = applyEdit(S, cur, r.ops, { reopen: view() === "plan", quiet: true });
        if (np?.missedForced?.length) toast("Some requested places did not fit; see Good to know.");
        else toast("Plan updated. Opening hours, routes and timings were re-checked.");
        return () => { undoEdit(S, key, before); toast("Undone. The plan is back as it was."); };
      },
    });
  } catch (e) {
    push({ who: "ai", text: e.limited ? "Today's AI limit for your connection is used up. You can still tap a stop to swap, move or remove it." : `K2 isn't available right now (${e.message}). You can still tap a stop to swap, move or remove it.` });
  }
}

async function doCheck(text) {
  typing(null);
  const i = push({ who: "ai", text: "", check: { trace: [], live: "Reading your itinerary…" } });
  renderLog();
  const res = await runCheck(S, text, (trace, live, itin) => {
    log[i].check = { trace: trace.map(t => ({ ...t })), live };
    const el = $(`#ast-log [data-i="${i}"] .ck-live`);
    if (el) { el.innerHTML = traceHTML(trace, live); if (itin) el.insertAdjacentHTML("afterend", `<div class="ck-early">${previewReport(S, itin)}</div>`); if (itin) checkMap(S, { itin }, "before"); icons(); }
  });
  log[i].check = res; save();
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

function cardHTML(c, i) {
  const live = actions.has(i);
  const status = c.status === "applied" ? `<div class="ast-status ok"><i data-lucide="circle-check"></i>${c.kind === "fill" ? "Planned again" : "Applied and re-checked"}</div>`
    : c.status === "undone" ? `<div class="ast-status"><i data-lucide="undo-2"></i>Undone</div>`
    : c.status === "dismissed" ? `<div class="ast-status"><i data-lucide="x"></i>Not applied</div>` : "";
  let act = "";
  if (c.status === "proposed" && live) act = `<div class="act"><button type="button" class="btn btn-gold btn-sm" data-apply="${i}"><i data-lucide="check"></i>${c.kind === "fill" ? "Plan again" : "Apply change"}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-dismiss="${i}">Not now</button></div>`;
  else if (c.status === "proposed") act = `<div class="ast-status"><i data-lucide="info"></i>Not applied</div>`;
  else if (c.status === "applied" && live && actions.get(i).undo) act = `<div class="act"><button type="button" class="btn btn-ghost btn-sm" data-undo="${i}"><i data-lucide="undo-2"></i>Undo</button></div>`;
  return `<div class="ast-card ${c.status}"><h4><i data-lucide="${c.kind === "fill" ? "wand-sparkles" : "pencil-line"}"></i>${esc(c.title)}</h4>
    <div class="ast-diff">${c.items.map(x => `<span>${esc(x)}</span>`).join("")}</div>${status}${act}</div>`;
}

function placeChip(id, L) {
  const p = S.data.poisById.get(id);
  return p ? `<button type="button" class="ast-place" data-pid="${id}"><i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i><span><b>${esc(A.shortName(p.name))}</b><small>${esc(A.factLine(p, L))}</small></span></button>` : "";
}
function renderLog() {
  const lg = $("#ast-log");
  if (!lg) return;
  const html = [];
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
      ${m.places?.length ? `<div class="ast-places">${m.places.map(id => placeChip(id, A.localWords(log[i - 1]?.text || ""))).join("")}</div>${view() === "talk" && !m.offline ? `<button type="button" class="ast-around" data-around="${i}"><i data-lucide="${S.intake?.on ? "plus" : "map"}"></i> ${S.intake?.on ? "Add" : "Plan a trip with"} ${m.places.length > 1 ? "these" : "this"}${S.intake?.on ? " to my trip" : ""}</button>` : ""}` : ""}
      ${m.q ? questionHTML(m.q, i === log.length - 1 && !busy) : ""}
      ${m.card ? cardHTML(m.card, i) : ""}
      ${m.suggest && i === log.length - 1 ? `<div class="act"><button type="button" class="btn btn-ghost btn-sm" data-suggest="${i}"><i data-lucide="${MODES[m.suggest].icon}"></i>${m.suggest === "fill" ? "Fill in my trip from this" : "Change the plan with this"}</button></div>` : ""}
      ${m.note ? `<div class="ast-note"><i data-lucide="shield-check"></i>${esc(m.note)}</div>` : ""}</div>`);
  });
  lg.innerHTML = html.join("");
  const chk = [...log].reverse().find(m => m.check?.itin);
  const tk = view() === "talk" && !!S.intake?.on;
  $("#talk").classList.toggle("has-ticket", tk);
  if (tk && !$("#talk-ticket").contains($("#wz-ticket"))) $("#talk-ticket").append($("#wz-ticket"));
  $("#talk").classList.toggle("has-map", view() === "talk" && !!chk && !tk);
  if (view() === "talk" && chk) checkMap(S, chk.check, "before");
  if (busy && !log[log.length - 1]?.check) typing(log[log.length - 1]?.mode || "ask");
  icons();
  scrollLog();
}
// instant, not smooth: Chrome cancels a running smooth page scroll when another element starts one
function scrollLog() {
  const lg = $("#ast-log");
  if (view() === "talk") {   // the page itself scrolls: bring the last question to the top
    const q = [...lg.querySelectorAll(".ast-msg.me")].pop();
    if (q && log.length > 2) requestAnimationFrame(() => window.scrollTo({ top: q.getBoundingClientRect().top + scrollY - 84, behavior: "instant" }));
    return;
  }
  lg.scrollTop = lg.scrollHeight; requestAnimationFrame(() => { lg.scrollTop = lg.scrollHeight; }); }

function onLogClick(e) {
  const b = e.target.closest("button, a");
  if (!b) return;
  const d = b.dataset;
  if (d.pid) {
    openPlace(S, d.pid);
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
  if (d.opt !== undefined) return tapOption(+b.closest("[data-i]").dataset.i, b);
  if (d.plannow) return finish();
  if (d.taps) { setIntake(null); return H.startTrip(); }
  if (d.around !== undefined) { for (const id of log[+d.around].places) if (!S.req.mustSee.includes(id)) S.req.mustSee.push(id); H.save(); H.renderPicked("must", "mustSee"); if (S.intake?.on) { state2ticket(); b.disabled = true; toast("Added to your trip."); return; } openIntake(log[+d.around].places); return; }
  if (d.ckv) { const m = b.closest(".ast-msg"); reportView(m, d.ckv); checkMap(S, log[+m.dataset.i].check, d.ckv); return; }
  if (d.ck) { const i = +b.closest("[data-i]")?.dataset.i; reportAction(d.ck, log[i]?.check, S); return; }
  if (d.suggest !== undefined) {
    const m = log[+d.suggest]; const kind = m.suggest; m.suggest = null; save();
    if (busy) return;
    busy = true; $("#ast-send").disabled = true; renderLog(); typing(kind);
    (kind === "fill" ? doFill(m.ask) : doEdit(m.ask)).finally(() => { busy = false; $("#ast-send").disabled = false; typing(null); renderLog(); renderChips(); });
  }
}
