// Rihla — the stage: one screen that changes with what the traveler does. home -> ask -> work -> plan | talk; explore and about on request.
// Every change goes through go(), which animates it (a new screen opens through an arch), keeps Back working and tells the other modules.
import { $, $$, esc, icons } from "../util.js";

let cur = "home";
let guard = () => true;                    // app.js says which views can be shown (a plan view needs a plan)
export const view = () => cur;
export const setGuard = f => (guard = f);
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const urlFor = (v, x) => location.pathname + location.search + (v === "home" ? "" : `#${v}${x ? "/" + x : ""}`);

function apply(v, x) {
  cur = v;
  document.documentElement.dataset.view = v;
  $$(".view").forEach(s => (s.hidden = s.dataset.view !== v));
  window.dispatchEvent(new CustomEvent("rihla-view", { detail: { view: v, sub: x || null } }));
  window.scrollTo({ top: 0, behavior: "instant" });
}

// run: work to do while the old screen is still showing (render the new one), so both are complete in the animation
export function go(v, { sub = null, push = true, run = null, effect = "arch" } = {}) {
  closeSheet(true);
  const same = v === cur && !run;
  if (push && v !== "work") {
    const st = { v, sub };
    if (history.state?.v === v) history.replaceState(st, "", urlFor(v, sub)); else history.pushState(st, "", urlFor(v, sub));
  }
  const update = () => { run?.(); apply(v, sub); };
  if (same || !document.startViewTransition || reduced() || document.hidden) { update(); return Promise.resolve(); }
  document.documentElement.dataset.fx = effect;
  const t = document.startViewTransition(update);
  t.finished.finally(() => { if (document.documentElement.dataset.fx === effect) delete document.documentElement.dataset.fx; });
  t.ready.catch(() => {});                 // a newer change replaced this one
  return t.updateCallbackDone;
}

export function setupStage() {
  addEventListener("popstate", e => {
    const [v, sub] = e.state?.v ? [e.state.v, e.state.sub] : fromHash();
    go(guard(v) ? v : "home", { sub, push: false, effect: "fade" });
  });
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-goview]");
    if (!b) return;
    e.preventDefault();
    const [v, sub] = b.dataset.goview.split("/");
    go(v, { sub: sub || null, effect: v === "home" ? "fade" : "arch" });
  });
  const d = $("#sheet");
  d.addEventListener("cancel", e => { e.preventDefault(); closeSheet(); });
  d.addEventListener("click", e => { if (e.target === d || e.target.closest("[data-close]")) closeSheet(); });
}
export function fromHash() {
  const m = location.hash.match(/^#(home|ask|plan|talk|explore|about)(?:\/([\w-]+))?$/);
  return m ? [m[1], m[2] || null] : ["home", null];
}

// ------------------------------------------------------------------ the sheet: details slide in from the side, over the answer
let onClose = null;
export function openSheet({ title = "", ar = "", html = "", wide = false, cls = "", onOpen = null, onClosed = null }) {
  const d = $("#sheet");
  onClose = onClosed;
  d.className = `sheet ${wide ? "wide" : ""} ${cls}`;
  d.innerHTML = `<div class="sh-in"><header class="sh-head">${ar ? `<span class="arabic" lang="ar" aria-hidden="true">${ar}</span>` : ""}<h2 id="sheet-title" tabindex="-1">${esc(title)}</h2>
    <button type="button" class="sh-x" data-close aria-label="Close"><i data-lucide="x"></i></button></header><div class="sh-body">${html}</div></div>`;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  onOpen?.(d);
  icons();
  $("#sheet-title").focus({ preventScroll: true });
  return d;
}
export function closeSheet(now = false) {
  const d = $("#sheet");
  if (!d?.open) return;
  const done = () => { d.classList.remove("out"); d.close(); d.innerHTML = ""; onClose?.(); onClose = null; };
  if (now || reduced()) return done();
  if (d.classList.contains("out")) return;
  d.classList.add("out");
  setTimeout(() => d.classList.contains("out") && done(), 210);
}
