// Rihla — what to ask next. The traveler talks first, in any form; this decides, from the trip so far and the checked data,
// which one question is worth asking: the basics they left out, then what they may not have thought of (Ramadan, heat,
// too many cities, tired legs, how to reach the mountains). Only questions whose answer changes the plan. Pure functions, no DOM.
import * as W from "./wizard-map.js";
import { firstVisit } from "./plan.js";

export const newIntake = () => ({ on: true, said: [], asked: [], told: [], like: "" });
const MAX_HINTS = 4;            // after the basics and what they love
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s + "T12:00:00Z") + n * 864e5));
const nice = s => { const d = new Date(s + "T12:00:00Z"); return `${MONTH[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`; };

// what a reading of the traveler's words settled (kinds from wizard.js k2Changes)
export function noteSaid(it, changes) {
  const add = k => { if (!it.said.includes(k)) it.said.push(k); };
  for (const c of changes) {
    if (c.kind === "party") add("who"); else if (c.kind === "tier") add("budget"); else if (c.kind === "must" || c.kind === "waterpark") add("loves");
    else if (c.kind === "times") add("times");
    else if (c.kind === "pref") { if (W.LOVES.includes(c.k)) { if (c.v !== "avoid") add("loves"); } else add(c.k); }
    else add(c.kind);           // start, days, where, car, pace, veg, arr, dep, skip
  }
  it.told = [...new Set([...it.told, ...changes.map(c => c.text)])];
}

// "four of us" after "with my parents" is a total, not four other people: keep the parents and the children already named
export function mergeParty(old, now) {
  if (!now) return now;
  const kept = (old.seniors || 0) + (old.children || 0), total = (now.adults || 0) + (now.children || 0) + (now.seniors || 0);
  if (!kept || now.seniors || now.children || total <= kept) return { ...now, seniors: now.seniors || old.seniors, children: now.children || old.children, adults: now.adults || old.adults };
  return { ...now, adults: total - kept, seniors: old.seniors, children: old.children };
}
// what was just understood, said back in plain words so the traveler can correct it
export function recap(changes, req) {
  const has = k => changes.some(c => c.kind === k), txt = k => changes.filter(c => c.kind === k).map(c => c.text), out = [];
  if (has("days") || has("where")) out.push([has("days") ? `a ${req.days}-day trip` : "", has("where") ? `staying in ${W.whereText(req)}` : ""].filter(Boolean).join(" "));
  if (has("start")) out.push(`starting ${/approx/.test(txt("start")[0]) ? "around " : ""}${nice(req.start)}, ${req.start.slice(0, 4)}`);
  if (has("party")) { const p = req.party, w = (n, a, b) => (n ? `${n} ${n > 1 ? b : a}` : ""); out.push([w(p.adults, "adult", "adults"), w(p.children, "child", "children"), w(p.seniors, "older traveler", "older travelers")].filter(Boolean).join(" and ") + (p.wheelchair ? ", with step-free access" : "")); }
  const t = v => changes.filter(c => c.kind === "pref" && W.LOVE_LABEL[c.k] && v.includes(c.v)).map(c => W.LOVE_LABEL[c.k].toLowerCase());
  if (t(["important", "must"]).length) out.push(`you love ${W.listText(t(["important", "must"]))}`);
  if (t(["avoid"]).length) out.push(`you'd rather skip ${W.listText(t(["avoid"]))}`);
  if (has("pace") || changes.some(c => c.k === "relaxed" && c.v !== "avoid")) out.push({ relaxed: "easy days", packed: "full days" }[req.pace] || (changes.some(c => c.k === "relaxed") ? "easy days" : "balanced days"));
  if (changes.some(c => c.k === "alcohol" && c.v === "avoid")) out.push("no alcohol");
  if (changes.some(c => c.k === "low_transit" && c.v !== "avoid")) out.push("no long drives");
  if (changes.some(c => c.k === "avoid_crowds")) out.push("away from the crowds");
  for (const k of ["waterpark", "been", "car", "tier", "times", "veg", "must", "skip", "arr", "dep"]) out.push(...txt(k));
  return out.filter(Boolean);
}

// ------------------------------------------------------------------ what the traveler may not have thought of
export function ramadanClash(req, data) {
  const end = addDays(req.start, req.days - 1);
  return (data.calendar?.ramadan || []).find(r => req.start <= r.end && end >= r.start) || null;
}
const highOf = (req, data) => Math.max(...W.tripMonths(req).map(m => data.calendar.climate.find(c => c.month === m && c.place === "Dubai")?.avg_high_c || 0));
const loves = (req, ids) => ids.some(id => ["important", "must"].includes(W.level(req, id)));
const cityName = c => W.CITIES.find(x => x[0] === c)?.[1] || c;

const HINTS = [
  { id: "ramadan", when: (r, d) => ramadanClash(r, d),
    ask: (r, d) => { const x = ramadanClash(r, d); return {
      text: `One thing to know: your dates fall in Ramadan (about ${nice(x.start)} to ${nice(x.end)}). Many sights and restaurants run shorter or later hours by day, and evenings come alive after sunset. Do you want to keep your dates?`,
      options: [{ label: "Keep my dates", v: "keep" }, { label: "Move to after Ramadan", v: "after" }] }; } },
  { id: "heat", when: (r, d) => highOf(r, d) >= 37,
    ask: (r, d) => ({ text: `${MONTH[+r.start.slice(5, 7) - 1]} is very hot: about ${Math.round(highOf(r, d))}° on a normal day. I'd put outdoor stops early or after sunset and keep midday indoors. How do you want to handle it?`,
      options: [{ label: "That works for me", v: "ok" }, { label: "Mostly indoor places", v: "indoor" }, { label: "Move to November", v: "cool" }] }) },
  { id: "spread", when: r => (r.where || []).length > 1 && r.days < 2 * r.where.length,
    ask: r => ({ text: `${W.whereText(r)} in ${r.days} days means a lot of packing and driving. Which should be the base?`,
      options: [...r.where.map(c => ({ label: cityName(c), v: c })), { label: "Keep them all", v: "all" }] }) },
  { id: "been", when: (r, d, it) => !it.said.includes("been") && firstVisit(r),
    ask: () => ({ text: "Is this your first time in the UAE? If so, I'll make sure you see the classics.",
      options: [{ label: "Yes, first time", v: "no" }, { label: "I've been before", v: "yes" }] }) },
  { id: "legs", when: (r, d, it) => r.party.seniors > 0 && !r.party.wheelchair && !it.said.includes("pace"),
    ask: () => ({ text: "Would anyone in your group be happier with short walks, or need step-free access?",
      options: [{ label: "Short walks, slow pace", v: "short" }, { label: "Step-free access", v: "step" }, { label: "No, we walk a lot", v: "no" }] }) },
  { id: "kids", when: (r, d, it) => r.party.children > 0 && !it.said.includes("pace"),
    ask: () => ({ text: "How much can the children take in a day?",
      options: [{ label: "Easy days, early nights", v: "easy" }, { label: "Normal days are fine", v: "ok" }, { label: "They never get tired", v: "full" }] }) },
  { id: "car", when: (r, d, it) => !it.said.includes("car") && (loves(r, ["desert", "mountain", "nature", "adventure"]) || (r.where || []).some(c => ["rak", "fujairah", "alain"].includes(c))),
    ask: () => ({ text: "Deserts and mountains are hard to reach by public transport. Would someone in your group like to drive?",
      options: [{ label: "Yes, we'll rent a car", v: "yes" }, { label: "No, taxis and tours", v: "no" }] }) },
  { id: "budget", when: (r, d, it) => !it.said.includes("budget"),
    ask: () => ({ text: "Which hotels fit you? It sets most of the cost.",
      options: ["budget", "mid", "upscale", "luxury"].map(v => ({ label: W.TIER_LABEL[v], v })) }) },
  { id: "times", when: (r, d, it) => !it.said.includes("times"),
    ask: () => ({ text: "When do you land and leave? It decides how much fits in the first and last day.",
      options: [{ label: "Land in the morning, leave in the evening", v: "morning-evening" }, { label: "Land in the evening, leave in the morning", v: "evening-morning" }, { label: "Not booked yet", v: "none" }] }) },
];

// ------------------------------------------------------------------ the next question, or null when there is enough for a plan
export function nextQuestion(req, data, it, today = iso(new Date())) {
  const times = id => it.asked.filter(x => x === id).length;
  const gaps = ["start", "days", "who"].filter(k => !it.said.includes(k) && times(k) < 2);
  if (gaps.length) {
    const T = { "start,days,who": "When would you like to go, for how many days, and who's coming?", "start,days": "When would you like to go, and for how many days?",
      "start,who": "When would you like to go, and who's coming?", "days,who": "How many days do you have, and who's coming?",
      start: "When would you like to go?", days: "How many days do you have?", who: "Who's coming?" };
    let options = [];
    if (gaps.join() === "start") {
      const y = +today.slice(0, 4), m = +today.slice(5, 7);          // the next three months, and "not sure"
      options = [1, 2, 3].map(i => { const n = m - 1 + i, yy = y + Math.floor(n / 12), mm = n % 12; return { label: `${MONTH[mm]} ${yy}`, v: `${yy}-${String(mm + 1).padStart(2, "0")}-10` }; });
    }
    if (gaps.includes("start")) options.push({ label: "Dates are open", v: "open" });
    if (gaps.join() === "days") options = [3, 4, 5, 7, 10].map(n => ({ label: `${n} days`, v: String(n) }));
    if (gaps.join() === "who") options = W.QUICK_PARTY.map(q => ({ label: q.t, v: q.id }));
    return { id: gaps.join(), ids: gaps, text: T[gaps.join()], options };
  }
  if (!it.said.includes("loves") && !times("loves"))
    return { id: "loves", ids: ["loves"], multi: true, text: "What would make this trip great for you? Pick a few, or tell me in your own words, including anything you'd rather avoid.",
      options: ["landmark", "desert", "beach", "culture", "museum", "food", "themepark", "mountain", "shopping", "nature"].map(v => ({ label: W.LOVE_LABEL[v], v })) };
  const hints = HINTS.filter(h => !it.asked.includes(h.id) && h.when(req, data, it));
  const left = MAX_HINTS - HINTS.filter(h => it.asked.includes(h.id)).length;
  if (!hints.length || left <= 0) return null;
  const q = hints[0].ask(req, data);
  const last = hints.length === 1 || left === 1;
  return { id: hints[0].id, ids: [hints[0].id], hint: true, text: q.text + (last ? " And is there anything else I should know, like must-sees, food or things to avoid?" : ""), options: q.options };
}

// a tapped option changes the trip directly: no AI involved. Returns the wizard steps it answers.
export function applyOption(req, data, it, id, v) {
  const said = k => { if (!it.said.includes(k)) it.said.push(k); };
  const steps = [];
  if (id.split(",").includes("start") && v === "open") { said("start"); steps.push("when"); }
  else if (id === "start") { req.start = v; said("start"); steps.push("when"); }
  if (id === "days") { req.days = +v; said("days"); steps.push("when"); }
  if (id === "who") { Object.assign(req.party, W.QUICK_PARTY.find(q => q.id === v).p); said("who"); steps.push("who"); }
  if (id === "loves") { for (const k of [].concat(v)) W.setLevel(req, k, "important"); said("loves"); steps.push("loves"); }
  if (id === "ramadan" && v === "after") req.start = addDays(ramadanClash(req, data).end, 6);     // past the Eid holiday
  if (id === "heat" && v === "indoor") { W.setLevel(req, "museum", "important"); W.setLevel(req, "heat_safe", "must"); }
  if (id === "heat" && v === "cool") { const y = +req.start.slice(0, 4); req.start = `${y}-11-10`; }
  if (id === "spread" && v !== "all") req.where = [v];
  if (id === "legs" && v === "short") { req.pace = "relaxed"; W.setLevel(req, "relaxed", "important"); said("pace"); }
  if (id === "legs" && v === "step") req.party.wheelchair = true;
  if (id === "kids" && v !== "ok") { req.pace = v === "easy" ? "relaxed" : "packed"; if (v === "easy") W.setLevel(req, "relaxed", "important"); said("pace"); }
  if (id === "been") { req.been = v === "yes"; said("been"); }
  if (id === "car") { req.car = v === "yes"; said("car"); }
  if (id === "budget") { req.budget.tier = v; said("budget"); steps.push("budget"); }
  if (id === "times") { if (v !== "none") { const [a, b] = v.split("-"); req.arrive.time = a; req.depart.time = b; } said("times"); }
  W.applyParty(req); W.applyDates(req); W.applyBudget(req);
  steps.forEach(s => W.markDone(req, s));
  return steps;
}

// one line for the top of the plan: what it was built on
export function basis(req, data, it) {
  const t = W.reviewTokens(req, data), out = [`${t.days}${W.whereText(req) ? ` in ${W.whereText(req)}` : ""}`, t.party, ...[...t.musts, ...t.loves].slice(0, 4)];
  if (it.said.includes("been")) out.push(req.been ? "been before" : "first visit");
  if (it.said.includes("budget")) out.push(`${t.tier.toLowerCase()} hotels`);
  if (it.said.includes("car")) out.push(req.car ? "rental car" : "no car");
  if (req.party.wheelchair) out.push("step-free");
  if (req.pace === "relaxed") out.push("easy pace");
  if (["important", "must"].includes(W.level(req, "low_transit"))) out.push("no long drives");
  if (req.vegetarian) out.push("vegetarian");
  if (ramadanClash(req, data)) out.push("Ramadan hours");
  else if (W.isHot(req)) out.push("outdoors early or late");
  return out;
}
