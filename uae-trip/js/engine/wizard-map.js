// Rihla — the guided planner's answers, mapped to and from the request the engine reads.
// Pure functions (no DOM), so tests/wizard.mjs can check them in node.
// The request stays the single source of truth: K2, presets and share links set it, and the
// wizard reads its answers back from it.
import { INTERESTS } from "./dims.js";

export const STEPS = ["when", "who", "loves", "style", "budget", "must", "review"];
export const STEP_LABEL = { when: "When", who: "Who", loves: "Loves", style: "Style", budget: "Budget", must: "Must-sees", review: "Review" };

export const LOVES = [...INTERESTS, "luxury", "local_life"];
const TAGGED = [...INTERESTS, "luxury"];   // loves that places carry as tags
export const LOVE_LABEL = {
  landmark: "Iconic sights", culture: "Culture & heritage", museum: "Museums & art", desert: "The desert",
  mountain: "Mountains & wadis", beach: "Beaches & islands", shopping: "Souks & shopping", food: "Food",
  themepark: "Theme & water parks", nightlife: "Nightlife", nature: "Wildlife & nature", photo: "Photography",
  adventure: "Adventure", luxury: "Luxury", local_life: "Local life",
};
const LOVE_WORD = { landmark: "the iconic sights", culture: "culture and heritage", museum: "museums and art", desert: "the desert",
  mountain: "the mountains", beach: "beaches", shopping: "souks and shopping", food: "food", themepark: "theme parks",
  nightlife: "nightlife", nature: "wildlife and nature", photo: "photography", adventure: "adventure", luxury: "a touch of luxury", local_life: "local life" };

const RANK = { avoid: -1, neutral: 0, important: 1, must: 2 };
export const level = (req, id) => req.prefs?.[id] || "neutral";
const on = (req, id) => RANK[level(req, id)] > 0;
export function setLevel(req, id, lv) { if (!lv || lv === "neutral") delete req.prefs[id]; else req.prefs[id] = lv; }
// raise to Important, keeping a Must; lower only what an answer set (Important), keeping a hand-set Must or Avoid
const raise = (req, id) => { if (level(req, id) !== "must") req.prefs[id] = "important"; };
const lower = (req, id) => { if (level(req, id) === "important") delete req.prefs[id]; };

// ------------------------------------------------------------------ loves
// one tap: love it (Important); two taps: can't miss (Must); three: back to neutral
export function cycleLove(req, id) {
  if (req.wz?.byTier) delete req.wz.byTier[id];   // the traveller owns it now
  const l = level(req, id);
  const next = l === "important" ? "must" : l === "must" ? "neutral" : "important";
  setLevel(req, id, next);
  return next;
}
export function toggleSkip(req, id) { setLevel(req, id, level(req, id) === "avoid" ? "neutral" : "avoid"); return level(req, id); }
export const lovedIds = req => LOVES.filter(id => on(req, id));

// ------------------------------------------------------------------ travel style (this-or-that rows)
export const STYLE = [
  { id: "pace", label: "Pace", opts: [
    { v: "relaxed", t: "Slow and easy", s: "Long lunches, free afternoons", icon: "coffee" },
    { v: "balanced", t: "Balanced", mid: true },
    { v: "packed", t: "Pack it in", s: "See as much as we can", icon: "zap" }] },
  { id: "mornings", label: "Mornings", opts: [
    { v: "late", t: "Sleep in", s: "Nothing before 10:00", icon: "bed-double" },
    { v: "any", t: "Either", mid: true },
    { v: "early", t: "Up early", s: "Sunrise and the cool hours", icon: "sunrise" }] },
  { id: "base", label: "Hotels", opts: [
    { v: "one", t: "One base", s: "Unpack once, take day trips", icon: "house" },
    { v: "any", t: "Either", mid: true },
    { v: "roam", t: "Roam the emirates", s: "Move on and see more", icon: "route" }] },
  { id: "crowds", label: "Sights", opts: [
    { v: "famous", t: "The famous sights", s: "The postcard classics", icon: "landmark" },
    { v: "both", t: "A mix", mid: true },
    { v: "gems", t: "Hidden gems", s: "Quieter, off the beaten path", icon: "compass" }] },
  { id: "drinks", label: "Evenings", opts: [
    { v: "none", t: "Alcohol-free", s: "No bars or licensed venues", icon: "cup-soda" },
    { v: "any", t: "Don't mind", mid: true },
    { v: "some", t: "A drink some evenings", s: "Rooftops and beach clubs", icon: "wine" }] },
];

export function readStyle(req, id) {
  const w = req.wz?.style?.[id];
  switch (id) {
    case "pace": return req.pace === "packed" ? "packed" : req.pace === "relaxed" || on(req, "relaxed") ? "relaxed" : "balanced";
    case "mornings": return on(req, "late_starts") ? "late" : w === "early" ? "early" : "any";
    case "base": return on(req, "few_moves") ? "one" : on(req, "coverage") ? "roam" : "any";
    case "crowds": return on(req, "offbeat") ? "gems" : w === "famous" && on(req, "landmark") ? "famous" : "both";
    case "drinks": { const l = level(req, "alcohol"); return l === "avoid" ? "none" : RANK[l] > 0 ? "some" : "any"; }
  }
  return null;
}

export function applyStyle(req, id, v) {
  req.wz = req.wz || {};
  req.wz.style = { ...(req.wz.style || {}), [id]: v };
  const P = req.prefs;
  if (id === "pace") { req.pace = v; if (v === "relaxed") raise(req, "relaxed"); else delete P.relaxed; }
  if (id === "mornings") { if (v === "late") raise(req, "late_starts"); else delete P.late_starts; }
  if (id === "base") {
    if (v === "one") { raise(req, "few_moves"); raise(req, "low_transit"); delete P.coverage; }
    else if (v === "roam") { raise(req, "coverage"); delete P.few_moves; delete P.low_transit; }
    else { delete P.few_moves; delete P.low_transit; delete P.coverage; }
  }
  if (id === "crowds") {
    if (v === "gems") { raise(req, "offbeat"); raise(req, "avoid_crowds"); }
    else { delete P.offbeat; delete P.avoid_crowds; if (v === "famous") raise(req, "landmark"); }
  }
  if (id === "drinks") { if (v === "none") P.alcohol = "avoid"; else if (v === "some") raise(req, "alcohol"); else delete P.alcohol; }
}

// ------------------------------------------------------------------ answers that set dimensions on their own
export const HOT_MONTHS = [5, 6, 7, 8, 9];
export function tripMonths(req) {
  const s = new Date(req.start + "T12:00:00"), e = new Date(s.getTime() + (req.days - 1) * 86400000);
  return [...new Set([s.getMonth() + 1, e.getMonth() + 1])];
}
export const isHot = req => tripMonths(req).some(m => HOT_MONTHS.includes(m));

export function applyDates(req) { if (isHot(req)) raise(req, "heat_safe"); else lower(req, "heat_safe"); }

export function applyParty(req) {
  const p = req.party;
  if (p.adults + p.seniors === 0) p.adults = 1;
  if (p.children > 0) raise(req, "kids"); else lower(req, "kids");
  if (p.seniors > 0) raise(req, "seniors"); else lower(req, "seniors");
  if (p.wheelchair) req.prefs.wheelchair = "must"; else if (level(req, "wheelchair") === "must") delete req.prefs.wheelchair;
}

// the tier sets Luxury / Value for money, and undoes only what it set (a loved "Luxury" card stays)
export function applyBudget(req) {
  req.wz = req.wz || {};
  const t = req.budget.tier, by = req.wz.byTier = req.wz.byTier || {};
  for (const [id, tier] of [["luxury", "luxury"], ["value", "budget"]]) {
    if (t === tier) { if (level(req, id) === "neutral") by[id] = true; raise(req, id); }
    else if (by[id]) { lower(req, id); delete by[id]; }
  }
  if (req.budget.perPersonAED) raise(req, "budget_fit"); else lower(req, "budget_fit");
}

export const QUICK_PARTY = [
  { id: "solo", t: "Solo", icon: "user-round", p: { adults: 1, children: 0, seniors: 0 } },
  { id: "couple", t: "Couple", icon: "heart", p: { adults: 2, children: 0, seniors: 0 } },
  { id: "family", t: "Family", icon: "baby", p: { adults: 2, children: 2, seniors: 0 } },
  { id: "friends", t: "Friends", icon: "users", p: { adults: 4, children: 0, seniors: 0 } },
  { id: "parents", t: "With parents", icon: "armchair", p: { adults: 2, children: 0, seniors: 2 } },
];
export const quickPartyOf = req => QUICK_PARTY.find(q => ["adults", "children", "seniors"].every(k => q.p[k] === req.party[k]))?.id || null;

// ------------------------------------------------------------------ progress
export function markDone(req, step, by) {
  req.wz = req.wz || {};
  req.wz.done = [...new Set([...(req.wz.done || []), step])];
  if (by === "k2") req.wz.k2 = [...new Set([...(req.wz.k2 || []), step])];
}
export const isDone = (req, step) => !!req.wz?.done?.includes(step);
export const firstOpen = req => ["when", "who", "loves", "style", "budget"].find(s => !isDone(req, s)) || "review";

// which steps a K2 parse answered (so the wizard can skip them)
export function stepsFromParse(r) {
  const s = new Set();
  if (r.start || r.days) s.add("when");
  if (r.party) s.add("who");
  const prefs = Object.keys(r.prefs || {});
  if (prefs.some(k => LOVES.includes(k))) s.add("loves");
  if (r.pace || prefs.some(k => ["relaxed", "late_starts", "few_moves", "low_transit", "coverage", "offbeat", "avoid_crowds", "alcohol"].includes(k))) s.add("style");
  if (r.budget_tier || (r.car !== null && r.car !== undefined)) s.add("budget");
  if ((r.must_see || []).length) s.add("must");
  return [...s];
}

// ------------------------------------------------------------------ places that fit (for the live map)
const isOpen = p => p.status === "open" || p.status === "seasonal";
export function matchPlaces(req, data) {
  const loves = lovedIds(req).filter(id => TAGGED.includes(id));
  const avoid = TAGGED.filter(id => level(req, id) === "avoid");
  const skip = new Set(req.exclude || []);
  const open = data.pois.filter(p => isOpen(p) && !skip.has(p.id));
  if (!loves.length) return { loves, ids: [], open: open.length };
  const ids = open.filter(p => loves.some(t => (p.tags?.[t] || 0) >= 2) && !avoid.some(t => (p.tags?.[t] || 0) >= 2)).map(p => p.id);
  return { loves, ids, open: open.length };
}

// signature places, ranked by how well they fit what the traveller loves
export function suggestMust(req, data, n = 8) {
  const loves = lovedIds(req).filter(id => TAGGED.includes(id));
  const avoid = TAGGED.filter(id => level(req, id) === "avoid");
  const w = id => (level(req, id) === "must" ? 2 : 1);
  return data.pois
    .filter(p => isOpen(p) && p.photo && (p.signature || 0) >= 2 && !(req.exclude || []).includes(p.id))
    .filter(p => !avoid.some(t => (p.tags?.[t] || 0) >= 2))
    .map(p => ({ p, s: loves.reduce((a, t) => a + w(t) * (p.tags?.[t] || 0), 0) * 2 + (p.signature || 0) + (req.mustSee || []).includes(p.id) * 100 }))
    .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name))
    .slice(0, n).map(x => x.p);
}

// ------------------------------------------------------------------ words
const fmt = (iso, o) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", o);
export function dateRange(req) {
  const end = new Date(new Date(req.start + "T12:00:00").getTime() + (req.days - 1) * 86400000).toISOString().slice(0, 10);
  const sameMonth = req.start.slice(0, 7) === end.slice(0, 7);
  const a = fmt(req.start, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" });
  return req.days === 1 ? fmt(req.start, { day: "numeric", month: "short", year: "numeric" }) : `${a} – ${fmt(end, { day: "numeric", month: "short", year: "numeric" })}`;
}
const plural = (n, w, ws = w + "s") => `${n} ${n === 1 ? w : ws}`;
export function partyText(req) {
  const p = req.party, bits = [];
  if (p.adults) bits.push(plural(p.adults, "adult"));
  if (p.children) bits.push(plural(p.children, "child", "children"));
  if (p.seniors) bits.push(plural(p.seniors, "senior"));
  return bits.join(", ");
}
export const TIER_LABEL = { budget: "Budget", mid: "Mid-range", upscale: "Upscale", luxury: "Luxury" };
export const listText = xs => xs.length <= 1 ? (xs[0] || "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

export function styleWords(req) {
  const w = [];
  const pace = readStyle(req, "pace");
  w.push({ step: "style", t: pace === "relaxed" ? "slow and easy days" : pace === "packed" ? "packed days" : "balanced days" });
  const m = readStyle(req, "mornings"); if (m === "late") w.push({ step: "style", t: "late starts" }); if (m === "early") w.push({ step: "style", t: "early starts" });
  const b = readStyle(req, "base"); if (b === "one") w.push({ step: "style", t: "one base" }); if (b === "roam") w.push({ step: "style", t: "several emirates" });
  const c = readStyle(req, "crowds"); if (c === "gems") w.push({ step: "style", t: "hidden gems" }); if (c === "famous") w.push({ step: "style", t: "the famous sights" });
  const d = readStyle(req, "drinks"); if (d === "none") w.push({ step: "style", t: "alcohol-free evenings" }); if (d === "some") w.push({ step: "style", t: "a drink some evenings" });
  return w;
}

// what Rihla will do because of the answers, shown on the review screen
export function autoNotes(req) {
  const n = [];
  if (req.party.children) n.push("Favour places that work for children");
  if (req.party.seniors) n.push("Keep walks short, with shade and seating");
  if (req.party.wheelchair) n.push("Only include step-free places");
  if (isHot(req)) n.push("Keep you indoors between 11:00 and 16:00 (hot months)");
  if (req.car) n.push("Drive between places, with parking and tolls in the costs");
  else n.push("Use the metro, taxis, buses and Etihad Rail");
  if (req.vegetarian) n.push("Choose vegetarian-friendly restaurants");
  return n;
}

// tokens for the review sentence; each one links back to its step
// where the traveler wants to stay, read from their own words: "4 days in Abu Dhabi" yes; "flying into Dubai", "Dubai Mall", "a day trip to Al Ain" no
export const CITIES = [["dubai", "Dubai", "dubai"], ["abudhabi", "Abu Dhabi", "abu dhabi"], ["sharjah", "Sharjah", "sharjah"], ["alain", "Al Ain", "al ain"], ["rak", "Ras Al Khaimah", "ras al[- ]khaimah|rak"], ["fujairah", "Fujairah", "fujairah"]];
const NOT_BEFORE = /\b(into|from|via|through|not|no|skip|avoid|without|near|louvre|guggenheim|land(ing)? (at|in)|arriv\w+ (at|in)|day ?trips? (to|in)|side trips? to|a day in|visited|been to) (the )?$/;
const NOT_AFTER = /^( international)?( airport| mall| frame| fountain| creek| marina| aquarium| opera| museum| parks| miracle| safari| zoo| oasis| corniche| metro| already)\b/;
export function whereFrom(text) {
  const t = " " + String(text).toLowerCase().replace(/\s+/g, " ") + " ";
  if (/\b(all (seven|7) emirates|whole (uae|country)|across the (uae|emirates)|road ?trip)\b/.test(t)) return [];
  const named = re => [...t.matchAll(new RegExp("\\b(" + re + ")\\b", "g"))];
  return CITIES.filter(([, , re]) => named(re).some(m => !NOT_BEFORE.test(t.slice(0, m.index)) && !NOT_AFTER.test(t.slice(m.index + m[0].length)))).map(c => c[0]);
}
export const whereText = req => (req.where || []).map(c => CITIES.find(x => x[0] === c)?.[1]).filter(Boolean).join(" & ");

export function reviewTokens(req, data) {
  const loves = lovedIds(req);
  const musts = loves.filter(id => level(req, id) === "must");
  const places = (req.mustSee || []).map(id => data.poisById?.get?.(id)?.name || (data.pois || []).find(p => p.id === id)?.name).filter(Boolean);
  return {
    days: plural(req.days, "day"), dates: dateRange(req), party: partyText(req),
    loves: loves.filter(id => !musts.includes(id)).map(id => LOVE_WORD[id]),
    musts: musts.map(id => LOVE_WORD[id]),
    skips: LOVES.filter(id => level(req, id) === "avoid").map(id => LOVE_WORD[id]),
    style: styleWords(req).map(x => x.t),
    tier: TIER_LABEL[req.budget.tier] || "Mid-range",
    move: req.car ? "a rental car" : "metro, taxi and train",
    places,
  };
}
