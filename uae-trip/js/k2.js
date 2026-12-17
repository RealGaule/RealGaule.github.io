// Rihla — client for the K2 Horizon proxy (Cloudflare Worker). Every call is optional:
// the planner works without it, and K2 output is checked before it is shown.
import { store } from "./util.js";

export const K2_BASE = "https://api.uae-trip.workers.dev";

async function call(path, body, timeoutMs = 90000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(K2_BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("K2 took too long to answer");
    throw e;
  } finally { clearTimeout(t); }
}

export const parseWishes = text => call("/parse", { text });
export const editPlan = (request, plan, catalogue) => call("/edit", { request, plan, catalogue });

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
