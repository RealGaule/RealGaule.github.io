// Rihla — client for the K2 Horizon proxy (Cloudflare Worker). Every call is optional:
// the planner works without it, and K2 output is checked before it is shown.
import { store } from "./util.js";

export const K2_BASE = "https://api.uae-trip.workers.dev";

// requests left today for this connection, as the Worker reports it (null until the first answer)
export const quota = { left: null, limited: false };
function noteQuota(left, limited = false) {
  if (Number.isFinite(left)) quota.left = left;
  if (limited) { quota.left = 0; quota.limited = true; }
  window.dispatchEvent(new CustomEvent("rihla-k2-quota", { detail: { ...quota } }));
}

async function call(path, body, timeoutMs = 90000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(K2_BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) { noteQuota(0, true); const e = new Error(j.error || "daily AI limit reached"); e.limited = true; throw e; }
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    noteQuota(j._left);
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("K2 took too long to answer");
    throw e;
  } finally { clearTimeout(t); }
}

// any language -> English, so the site's own search and routing understand it
export const toEnglish = text => call("/translate", { text }, 25000).catch(e => { if (e.limited) throw e; return call("/translate", { text }, 25000); }).then(r => r.en);   // K2 is sometimes busy: one retry
export const parseWishes = (text, asked = null) => call("/parse", { text, asked }, 45000);
// Rihla's own short lines in the traveler's language; English if K2 cannot
export const localize = (texts, like, strict = true) => call("/translate", { texts, like }, 20000).then(r => (r.texts?.length === texts.length && r.texts.every(x => sameScripts(x, like) && !(strict && /[^\P{L}\p{Script=Latin}]/u.test(like) && /(?<![\w.])[a-z]{4,}/.test(x))) ? r.texts : null)).catch(() => null);
// K2 sometimes slips in a word from another language: such a translation is not used
const SCRIPTS = ["Han", "Hiragana", "Katakana", "Hangul", "Arabic", "Hebrew", "Cyrillic", "Greek", "Devanagari", "Bengali", "Tamil", "Telugu", "Thai"].map(s => new RegExp(`\\p{Script=${s}}`, "u"));
const JA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const sameScripts = (x, like) => SCRIPTS.every(re => !re.test(x) || re.test(like) || (JA.test(like) && (JA.test(x[0]) || re.source.includes("Han") || re.source.includes("kana"))));
// itinerary checker: pasted text -> "date | start | end | place" lines; one step of the agent loop (tools run in the browser)
export const extractItinerary = text => call("/extract", { text }, 60000);
export const agentStep = (task_id, messages, tools, tool_choice) => call("/agent-step", { task_id, messages: messages.filter(m => m.role !== "system"), tools, tool_choice }, 70000);
export const editPlan = (request, plan, catalogue) => call("/edit", { request, plan, catalogue });
export const askK2 = (question, history, trip, facts, page) => call("/chat", { question, history, trip, facts, page }, 60000);

// Narration, cached per plan fingerprint
export async function narrate(compact, fingerprint) {
  const cache = store.get("narr", {});
  if (cache[fingerprint]) return cache[fingerprint];
  const out = await call("/narrate", { plan: compact });
  const keys = Object.keys(cache);
  if (keys.length > 30) delete cache[keys[0]];
  cache[fingerprint] = out;
  store.set("narr", cache);
  return out;
}

// Drop sentences that name a catalogue place not in the plan, or state prices/times (K2 must not invent them).
export function guardText(text, allowedNames, allNames) {
  if (!text) return "";
  const allowed = allowedNames.map(n => n.toLowerCase());
  const others = allNames.filter(n => !allowed.includes(n.toLowerCase()) && n.length > 5).map(n => n.toLowerCase());
  const sentences = String(text).split(/(?<=[.!?])\s+/);
  return sentences.filter(s => {
    const l = s.toLowerCase();
    if (/\b(aed|dh|dhs|dirhams?|usd|\$)\s?\d|\d+\s?(aed|dirhams?)\b/i.test(s)) return false;
    if (/\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s?(am|pm)\b/i.test(s)) return false;
    return !others.some(n => l.includes(n));
  }).join(" ");
}

// Is the proxy online? (cached for the page's lifetime)
let healthP = null;
export function k2Online() {
  if (!healthP) healthP = (async () => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    try { const r = await fetch(K2_BASE + "/health", { signal: ctl.signal }); const j = await r.json(); return !!(r.ok && j.ok && j.key); }
    catch { return false; } finally { clearTimeout(t); }
  })();
  return healthP;
}
