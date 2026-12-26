// Rihla — the trip planner.
// plan(data, request) -> { plans: [...3–5 diverse plans], rejected: [...], context }
// Every plan is built by rules from verified data; the language model only narrates it.

import { Geo, haversineKm } from "./geo.js";
import { DIMENSIONS, INTERESTS, PICK_W, defaultPrefs } from "./dims.js";
import { scorePlan } from "./score.js";

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const HOT_MONTHS = new Set([5, 6, 7, 8, 9]);
export const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
const toMin = s => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };

// typical hours by category when the data has none (flagged in the plan)
const DEFAULT_HOURS = {
  museum: [[600, 1080]], shopping: [[600, 1320]], themepark: [[660, 1140]], landmark: [[540, 1260]],
  culture: [[540, 1140]], food: [[660, 1380]], nightlife: [[1080, 1560]], adventure: [[480, 1020]],
  beach: [[420, 1170]], park: [[480, 1320]], nature: [[420, 1110]], viewpoint: [[420, 1380]],
  desert: [[420, 1140]], mountain: [[360, 1140]],
};
const FOOD_PER_DAY = { budget: [60, 110], mid: [140, 240], upscale: [260, 420], luxury: [450, 800] };
const TIERS = ["budget", "mid", "upscale", "luxury"];

// ------------------------------------------------------------------ context
export function makeContext(data, req) {
  const start = new Date(req.start + "T12:00:00");
  const days = [];
  for (let i = 0; i < req.days; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    days.push({ i, date: iso, dow: DAY_NAMES[d.getDay()], month: d.getMonth() + 1 });
  }
  const cal = data.calendar || {};
  const ram = (cal.ramadan || []).find(r => days.some(d => d.date >= r.start && d.date <= r.end));
  const hot = days.some(d => HOT_MONTHS.has(d.month));
  const clim = m => (cal.climate || []).find(c => c.month === m) || {};
  for (const d of days) {
    const c = clim(d.month);
    d.sunset = c.sunset ? toMin(c.sunset) : 1110;
    d.sunrise = c.sunrise ? toMin(c.sunrise) : 390;
    d.hot = HOT_MONTHS.has(d.month);
    d.high = c.avg_high_c ?? null;
    d.ramadan = !!(ram && d.date >= ram.start && d.date <= ram.end);
    d.events = (cal.events || []).filter(e => e.from && e.to && d.date >= e.from && d.date <= e.to).map(e => e.name);
  }
  return { days, hot, ramadan: ram || null };
}

// ------------------------------------------------------------------ utility of a place
function prefsOf(req) { return { ...defaultPrefs(), ...(req.prefs || {}) }; }

// Most travelers come once. Unless they say they have been before, or ask for quiet or lesser-known places, a plan starts
// from what a first visit is usually for. This short list is an editorial choice; the weights below only use its members.
export const CLASSICS = ["dxb-burj-khalifa", "dxb-dubai-fountain", "auh-sheikh-zayed-grand-mosque", "auh-louvre-abu-dhabi", "dxb-evening-desert-safari", "dxb-al-fahidi", "dxb-abra-creek-crossing"];
const FIRST_TWO = ["dxb-burj-khalifa", "auh-sheikh-zayed-grand-mosque"];
const OUTDOOR = ["mountain", "nature", "adventure", "coverage"];
export function firstVisit(req) {
  const p = req.prefs || {}, up = k => p[k] === "important" || p[k] === "must";
  return !req.been && !up("offbeat") && !up("avoid_crowds") && p.landmark !== "avoid";
}

// on a tight budget a costly icon is not assumed: it comes in only when the traveler asks for landmarks or names it
const TIGHT = 100;   // AED
const costly = (p, req) => req.budget?.tier === "budget" && (p?.price_aed?.min || 0) > TIGHT && !["important", "must"].includes(req.prefs?.landmark);

export function placeUtility(p, req, variant) {
  const pr = prefsOf(req);
  let u = 0.55 * variant.sig * p.signature / 3;
  if (firstVisit(req) && CLASSICS.includes(p.id) && !costly(p, req)) u += (OUTDOOR.some(k => pr[k] === "important" || pr[k] === "must") ? 0.25 : 0.7) * variant.sig;
  for (const k of INTERESTS) u += PICK_W[pr[k]] * (p.tags[k] || 0) / 3;
  u += PICK_W[pr.luxury] * 0.6 * (p.tags.luxury || 0) / 3;
  u += (PICK_W[pr.offbeat] * 0.7 + variant.off) * p.offbeat / 3;
  u -= PICK_W[pr.avoid_crowds] * 0.4 * (p.crowd.level - 1) / 2;
  if (pr.local_life !== "neutral") u += PICK_W[pr.local_life] * 0.5 * (p.tags.food + p.tags.culture) / 6 * (p.tags.luxury ? 0.3 : 1);
  if (pr.alcohol === "important" || pr.alcohol === "must") u += p.alcohol ? 0.4 : 0;
  if (pr.alcohol === "avoid" && p.alcohol && p.category === "nightlife") return -9;
  // price sensitivity
  const price = p.price_aed ? (p.price_aed.min + p.price_aed.max) / 2 : p.kind === "experience" ? 150 : 0;      // a tour without a published price is not free
  const tier = req.budget?.tier || "mid";
  let priceW = { budget: 2.4, mid: 0.45, upscale: 0.15, luxury: 0.02 }[tier] + (pr.value === "important" || pr.value === "must" ? 0.5 : 0);
  // a tight daily budget makes paid places costlier to include
  if (req.budget?.perPersonAED) priceW += Math.min(2.5, 400 / Math.max(80, req.budget.perPersonAED / Math.max(1, req.days))) * (pr.budget_fit === "must" ? 1.5 : 1);
  u -= priceW * Math.log1p(price / 120) * 0.35;
  // suitability multipliers
  const party = req.party || {};
  if (party.children > 0 || pr.kids !== "neutral") u *= [0.15, 0.6, 0.9, 1.1][p.kids];
  if (party.seniors > 0 || pr.seniors !== "neutral") u *= [0.2, 0.6, 0.9, 1.05][p.seniors];
  if (party.wheelchair || pr.wheelchair === "must") u *= { yes: 1, partial: 0.6, unknown: 0.5, no: 0.05 }[p.wheelchair];
  if (p.confidence === "low") u *= 0.9;
  return u;
}

function eligible(p, req, ctx) {
  const pr = prefsOf(req);
  if ((req.exclude || []).includes(p.id)) return false;
  if (p.status !== "open" && p.status !== "seasonal") return false;
  if (!ctx.days.some(d => p.months_open.includes(d.month))) return false;
  if ((req.party?.wheelchair || pr.wheelchair === "must") && p.wheelchair === "no") return false;
  if ((req.party?.children > 0 || pr.kids === "must") && p.kids === 0) return false;
  if (pr.alcohol === "avoid" && p.alcohol && (p.category === "nightlife")) return false;
  if (pr.seniors === "must" && p.seniors === 0) return false;
  return true;
}

// ------------------------------------------------------------------ hours
const hoursCache = new Map();
function hoursOn(p, day) {
  const key = p.id + day.dow + day.sunset + day.sunrise;
  let c = hoursCache.get(key);
  if (!c) { c = hoursRaw(p, day); hoursCache.set(key, c); }
  return c;
}
function hoursRaw(p, day) {
  let h = p.hours?.[day.dow];
  let assumed = false;
  if (h === undefined || h === null) {
    h = DEFAULT_HOURS[p.category] || [[540, 1200]];
    assumed = true;
    if (["beach", "nature", "desert", "mountain"].includes(p.category)) h = [[Math.max(day.sunrise - 30, 360), day.sunset + 40]];
    // sunset / evening tours with no published hours: assume they run around sunset into the evening
    const bt = p.best_time || [];
    if (p.kind === "experience" && (bt.includes("sunset") || bt.includes("evening"))) h = [[day.sunset - 210, day.sunset + 300]];
    return { iv: h, assumed };
  }
  if (h === "24h") return { iv: [[0, 1680]], assumed };
  // best at night, with separate daytime and evening sessions (the Dubai Fountain): plan the evening one
  const bt = p.best_time || [], eve = h.filter(([, b]) => toMin(b) > 18 * 60);
  if (eve.length && eve.length < h.length && bt.includes("night") && !bt.includes("afternoon") && !bt.includes("morning")) h = eve;
  return { iv: h.map(([a, b]) => [toMin(a), toMin(b)]), assumed };
}

function preferredStart(p, day) {
  const bt = p.best_time || [];
  if (bt.includes("sunset")) return p.duration_min >= 180 ? day.sunset - Math.round(p.duration_min / 2) : day.sunset - Math.min(p.duration_min, 90) + 20;
  if (bt.length && bt.every(b => b === "night")) return 20 * 60;
  if (bt.length && bt.every(b => b === "evening" || b === "night")) return 18 * 60 + 30;
  return null;
}

// tours that collect you from the hotel (transport included in the price)
const PICKUP = p => p.kind === "experience" && /safari|balloon|quad|buggy|dune|camel/.test(p.id);
const includesDinner = p => /safari|dhow|dinner|cruise|iftar|cultural-meal/.test(p.id);

// ------------------------------------------------------------------ one day schedule
// Simulates visiting `order` from `base`; returns null if infeasible.
function simulate(order, base, day, opt, geo) {
  const { start, end, maxActive, legOpt, heatStrict, mealLunch, mealDinner, endBase } = opt;
  let t = start, loc = base, active = 0, cost = 0, lunch = false, dinner = false;
  const items = [];
  // meals: lunch once the clock passes 12:30 (until 15:00), dinner after 19:15, either where we are
  const meal = (near, forDinnerOk = true) => {
    if (!lunch && t >= 12 * 60 + 15 && t < 15 * 60) {
      items.push({ type: "meal", meal: "lunch", at: t, dur: mealLunch, near }); t += mealLunch; lunch = true;
    }
    if (!dinner && forDinnerOk && t >= (opt.dinnerFrom || 19 * 60) + 15) {
      items.push({ type: "meal", meal: "dinner", at: t, dur: mealDinner, near }); t += mealDinner; dinner = true;
    }
  };
  let nVisits = 0;
  for (const p of order) {
    // an evening tour with hotel drop-off ends the day
    if (nVisits > 0 && PICKUP(order[nVisits - 1]) && includesDinner(order[nVisits - 1])) return null;
    const leg = PICKUP(p) ? { mode: "pickup", min: geo.drive(loc, p.id).min, aed: 0, km: geo.drive(loc, p.id).km } : geo.leg(loc, p.id, legOpt);
    const pref = preferredStart(p, day);
    const timed = pref !== null && p.kind === "experience";
    // a timed experience first thing in the day: leave the hotel later (free morning), lunch near the hotel
    if (nVisits === 0 && timed && t + leg.min < pref - 60) {
      const leave = pref - leg.min;
      const at = Math.max(t, 12 * 60 + 30);
      if (!lunch && at + mealLunch <= leave) { items.push({ type: "meal", meal: "lunch", at, dur: mealLunch, near: loc }); lunch = true; }
      t = leave;
    }
    // on a hot day, an outdoor place that would fall at midday becomes a late-afternoon outing: rest and lunch near the hotel first
    if (heatStrict && nVisits === 0 && !timed && p.setting === "outdoor" && t + leg.min < 16 * 60 && t + leg.min + p.duration_min > 11 * 60) {
      const leave = 16 * 60 - leg.min, at = Math.max(t, 12 * 60 + 30);
      if (!lunch && at + mealLunch <= leave) { items.push({ type: "meal", meal: "lunch", at, dur: mealLunch, near: loc }); lunch = true; }
      cost += (leave - t) * 0.2; t = leave;
    }
    // eat before a long leg if lunch time falls inside it
    if (!lunch && t < 15 * 60 && t + leg.min >= 13 * 60 && t >= 11 * 60 + 45) { items.push({ type: "meal", meal: "lunch", at: t, dur: mealLunch, near: loc }); t += mealLunch; lunch = true; }
    meal(loc, !includesDinner(p));
    items.push({ type: "travel", from: loc, to: p.id, at: t, ...leg });
    t += leg.min; cost += leg.min + (legOpt.tier === "budget" ? 0.5 * (leg.aed || 0) / legOpt.party : 0);      // a tight budget: AED 2 of fare weighs like a minute
    if (!timed || t + mealLunch <= pref) meal(p.id, !includesDinner(p));
    const { iv, assumed } = hoursOn(p, day);
    if (pref !== null && t < pref && pref - t <= (timed ? 240 : 75)) { cost += (pref - t) * 0.25; t = pref; }
    // evening / sunset / night experiences only make sense at that time
    if (timed && (t > pref + 45 || t < pref - 60)) return null;
    let placed = false;
    for (const [a, b] of iv) {
      const s = Math.max(t, a);
      if (s + p.duration_min <= b + 5) {
        if (s - t > 0) cost += (s - t) * 0.6;
        t = s; placed = true; break;
      }
    }
    if (!placed) return null;
    if (day.hot && p.setting === "outdoor" && t < 16 * 60 && t + p.duration_min > 11 * 60) {
      if (heatStrict) return null;
      cost += 90;
    }
    if (pref !== null && Math.abs(t - pref) > 60) cost += 25;
    items.push({ type: "visit", id: p.id, at: t, dur: p.duration_min, hoursAssumed: assumed });
    t += p.duration_min; active += p.duration_min; loc = p.id; nVisits++;
    if (includesDinner(p) && t >= 19 * 60) dinner = true;
    if (active > maxActive) return null;
  }
  meal(loc);
  if (!lunch && t >= 12 * 60 && t < 15 * 60 + 30) { items.push({ type: "meal", meal: "lunch", at: t, dur: mealLunch, near: loc }); t += mealLunch; lunch = true; }
  if (!dinner && t >= Math.min(17 * 60 + 30, opt.dinnerFrom || 1440) && t <= 21 * 60 + 30) { const at = Math.max(t, opt.dinnerFrom || 19 * 60); items.push({ type: "meal", meal: "dinner", at, dur: mealDinner, near: loc }); t = at + mealDinner; dinner = true; }
  const last = order[order.length - 1];
  const back = last && PICKUP(last) ? { mode: "pickup", min: geo.drive(loc, endBase || base).min, aed: 0, km: geo.drive(loc, endBase || base).km } : geo.leg(loc, endBase || base, legOpt);
  items.push({ type: "travel", from: loc, to: endBase || base, at: t, ...back, home: true });
  t += back.min; cost += back.min;
  const nightOk = order.some(p => (p.best_time || []).includes("night"));
  if (t > end + (opt.fixedEnd ? 0 : nightOk ? 90 : opt.named && order.filter(p => opt.named.has(p.id)).length > (heatStrict ? 0 : 1) ? 60 : 0)) return null;   // named places may end the day an hour later
  return { items, end: t, cost, active };
}

function* permutations(arr) {
  if (arr.length <= 1) { yield arr.slice(); return; }
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) yield [arr[i], ...p];
  }
}

function bestOrder(set, base, day, opt, geo) {
  let best = null;
  if (set.length <= 6) {
    for (const ord of permutations(set)) {
      const s = simulate(ord, base, day, opt, geo);
      if (s && (!best || s.cost < best.cost)) best = s;
    }
    return best;
  }
  return null;
}

// cheaper than full permutations: insert q at every position of the current best order
function insertTrial(order, q, base, day, opt, geo) {
  let best = null;
  for (let pos = 0; pos <= order.length; pos++) {
    const ord = order.slice(0, pos).concat([q], order.slice(pos));
    const s = simulate(ord, base, day, opt, geo);
    if (s && (!best || s.cost < best.cost)) best = { ...s, order: ord };
  }
  return best;
}

function dayOptions(req, day, kind, pr, ctx) {
  const pace = req.dayPace?.[day.i] || req.pace || (pr.relaxed === "must" || pr.relaxed === "important" ? "relaxed" : "balanced");
  const lateW = pr.late_starts;
  let start = lateW === "must" || lateW === "important" ? 600 : pace === "packed" ? 510 : 570;
  let end = pace === "relaxed" ? 21 * 60 + 30 : pace === "packed" ? 23 * 60 + 15 : 22 * 60 + 30;
  // children: dinner and bed come earlier ("early nights" means back by about 20:00)
  const kids = req.party?.children > 0;
  if (kids) end = Math.min(end, pace === "relaxed" ? 20 * 60 : 21 * 60 + 15);
  let maxActive = { relaxed: 330, balanced: 480, packed: 600 }[pace];
  // arrival: landing + 60 min at the airport + transfer + 30 min at the hotel
  if (kind.arrival) start = Math.max(start, { morning: 540, afternoon: 840, evening: 1170 }[req.arrive?.time || "afternoon"] + 60 + (kind.transferMin || 30) + 30);
  // moving day: check out ~10:00, then the transfer
  else if (kind.move) start = Math.max(start, 600 + (kind.transferMin || 30) + 20);
  // departure: be at the airport 3 h before the flight
  if (kind.departure) end = Math.min(end, { morning: 600, afternoon: 900, evening: 1260 }[req.depart?.time || "evening"] - 180 - (kind.depMin || 30) - 15);
  if (kind.arrival) maxActive = Math.min(maxActive, 240);
  if (kind.move) maxActive = Math.min(maxActive, 360);
  if (kind.arrival || kind.departure) maxActive = Math.min(maxActive, Math.max(0, end - start - 60));
  if (req.window) { start = req.window.from; end = req.window.to; maxActive = 480; }     // a layover: the hours outside the airport
  return {
    start, end, maxActive, pace, fixedEnd: kids || !!req.window, dinnerFrom: kids ? (pace === "relaxed" ? 17 * 60 + 30 : 18 * 60 + 15) : 0,
    heatStrict: day.hot && (pr.heat_safe === "must" || pr.heat_safe === "important"),
    legOpt: { mode: req.car ? "car" : "nocar", tier: req.budget?.tier || "mid", party: partySize(req), easy: !!(req.party?.seniors || req.party?.wheelchair) },
    mealLunch: pace === "relaxed" ? 75 : 60, mealDinner: pace === "relaxed" ? 90 : 75,
  };
}

const partySize = req => Math.max(1, (req.party?.adults || 0) + (req.party?.children || 0) + (req.party?.seniors || 0));

// Build one day around the best reachable anchor.
function planDay(ctx, req, geo, pool, used, base, day, kind, util, catCount, forced, lowTransitW, seg, later = []) {
  const pr = prefsOf(req);
  const opt = dayOptions(req, day, kind, pr, ctx);
  opt.named = forced;
  if (opt.end - opt.start < 120 || opt.maxActive < 60) return { items: [], visits: [], opt, empty: true };
  // radius: arrival, departure and moving days stay close; one long day trip per segment of 3+ nights
  const FAR = 65;
  const maxOneWay = kind.arrival || kind.departure ? 40 : kind.move ? 55 : seg.farLeft > 0 ? (opt.pace === "relaxed" ? 95 : 130) : FAR;
  const lam = { must: 1.4, important: 1.0, neutral: 0.6, avoid: 0.3 }[lowTransitW];
  const avail = pool.filter(p => !used.has(p.id) && p.months_open.includes(day.month) && geo.drive(base, p.id).min <= (forced.has(p.id) && maxOneWay === FAR ? 95 : maxOneWay) &&   // a named place may take a second long day
    (req.pins?.[p.id] === undefined || req.pins[p.id] === day.i) &&
    // no long trip today to a place the traveler will be sleeping near in a few days
    !(geo.drive(base, p.id).min > 50 && later.some(z => geo.drive("stay:" + z, p.id).min <= 40)));
  const dimRet = p => Math.pow(0.72, catCount.get(p.category) || 0);
  const boost = SEG_BOOST[seg.city] || {};
  const themed = p => geo.drive(base, p.id).min <= 60 ? Object.entries(boost).reduce((a, [k, w]) => a + w * (p.tags[k] || 0) / 3, 0) : 0;
  const value = p => (util.get(p.id) + themed(p)) * dimRet(p);
  const forcedHere = avail.filter(p => forced.has(p.id));
  // anchor: best value net of distance from base
  const ranked = avail.map(p => ({ p, s: value(p) + (forced.has(p.id) ? 5 : 0) - lam * geo.drive(base, p.id).min / 60 }))
    .filter(x => x.s > 0.05).sort((a, b) => b.s - a.s);
  // pinned places for this day (from edits) form the start of the day
  // explicit pins (the stop the user just moved or added) come before frozen ones, so they win if not all fit
  const explicit = new Set(req.explicitPins || []);
  const pinned = pool.filter(p => req.pins?.[p.id] === day.i && !used.has(p.id)).sort((a, b) => explicit.has(b.id) - explicit.has(a.id));
  let bestDay = null, tried = 0;
  const anchors = pinned.length ? [{ p: pinned[0] }] : ranked.slice(0, 30);
  for (const { p: anchor } of anchors) {
    if (tried >= 4) break;           // the four best that can be done that day
    let set = pinned.length ? pinned.slice(0, 6) : [anchor];
    let sched = bestOrder(set, base, day, opt, geo);
    if (!sched && pinned.length) {
      // relax: keep the pins that fit
      set = [];
      for (const q of pinned) { const t = bestOrder([...set, q], base, day, opt, geo); if (t) { set.push(q); sched = t; } }
      if (!set.length) continue;
    }
    if (!sched) continue;
    tried++;
    // a hotel-pickup experience (desert safari etc.) leaves from the hotel: fill the rest of the day near the base
    const hub = PICKUP(anchor) ? base : anchor.id;
    const near = avail.filter(q => q !== anchor && geo.drive(hub, q.id).min <= (forced.has(q.id) ? 45 : lam > 0.9 ? 25 : 35))
      .map(q => ({ q, v: value(q) + (forced.has(q.id) ? 5 : 0) }))
      .filter(x => x.v > 0.08)
      .sort((a, b) => forced.has(b.q.id) - forced.has(a.q.id) || b.v / Math.sqrt(b.q.duration_min) - a.v / Math.sqrt(a.q.duration_min));   // named places first
    let order = sched.items.filter(i => i.type === "visit").map(i => set.find(p => p.id === i.id));
    // after a user edit, days keep exactly their pinned stops
    for (const { q } of (req.lockPinned && pinned.length ? [] : near)) {
      if (order.length >= (opt.pace === "packed" ? 6 : 5)) break;
      if (order.some(s => s.category === q.category && q.tags.landmark < 3 && s.category !== "food") && order.length >= 3) continue;
      const trial = insertTrial(order, q, base, day, opt, geo);
      if (trial) { order = trial.order; sched = trial; }
    }
    set = order;
    if (set.length >= 3) { const polished = bestOrder(set, base, day, opt, geo); if (polished && polished.cost < sched.cost) sched = polished; }
    const total = set.reduce((s, p) => s + value(p) + (forced.has(p.id) ? 5 : 0), 0) - lam * sched.cost / 60;
    if (!bestDay || total > bestDay.total) bestDay = { set, sched, total };
  }
  if (!bestDay) return { items: [], visits: [], opt, empty: true };
  for (const p of bestDay.set) { used.add(p.id); catCount.set(p.category, (catCount.get(p.category) || 0) + 1); }
  if (bestDay.set.some(p => geo.drive(base, p.id).min > FAR)) seg.farLeft--;
  return { items: bestDay.sched.items, visits: bestDay.sched.items.filter(i => i.type === "visit").map(i => i.id), opt, end: bestDay.sched.end };
}

// ------------------------------------------------------------------ skeletons
function zoneMass(geo, zone, pool, util) {
  let m = 0;
  for (const p of pool) {
    const d = geo.drive("stay:" + zone, p.id).min;
    if (d <= 70) m += Math.max(0, util.get(p.id)) * Math.exp(-d / 40);
  }
  return m;
}

function chooseZone(geo, data, candidates, pool, util, req) {
  const tier = req.budget?.tier || "mid";
  const pr = prefsOf(req);
  let best = null;
  for (const z of candidates) {
    const s = data.stays.find(x => x.zone === z);
    if (!s) continue;
    let sc = zoneMass(geo, z, pool, util);
    if (!s.tiers?.[tier]) sc *= 0.75;
    if (!req.car) sc *= 0.75 + 0.1 * (s.transit_score ?? 1);
    if (pr.luxury === "must" || pr.luxury === "important") sc *= s.tiers?.luxury ? 1.15 : 0.85;
    if (req.budget?.perPersonAED) {
      const night = stayPrice(s, tier, 1)?.range;
      if (night) {
        const rooms = Math.max(1, Math.ceil(((req.party?.adults || 1) + (req.party?.seniors || 0)) / 2));
        const people = partySize(req);
        const nightBudget = 0.5 * req.budget.perPersonAED * people / Math.max(1, req.days - 1);   // ~half the budget for rooms
        sc *= Math.max(0.3, Math.min(1.15, nightBudget / (rooms * (night[0] + night[1]) / 2)));
      }
    }
    if (!best || sc > best.sc) best = { z, sc };
  }
  return best?.z;
}

// a base outside the big cities is chosen for its theme: favour matching places near it
const SEG_BOOST = {
  desert: { desert: 1.2, adventure: 0.4 }, dhafra: { desert: 1.2, nature: 0.3 }, hatta: { mountain: 0.8, adventure: 0.6, nature: 0.5 },
  rak: { mountain: 0.5, beach: 0.3, adventure: 0.3 }, fujairah: { beach: 0.6, nature: 0.4, culture: 0.2 }, shjeast: { beach: 0.5, nature: 0.5 },
  alain: { culture: 0.5, nature: 0.4 }, sharjah: { culture: 0.6, museum: 0.5 },
};

const CITY_ZONES = {
  dubai: ["dxb-downtown", "dxb-marina", "dxb-oldtown", "dxb-jumeirah", "dxb-palm", "dxb-barsha", "dxb-creekeast"],
  abudhabi: ["auh-city", "auh-saadiyat", "auh-yas", "auh-mainland"],
  alain: ["ain-city"], dhafra: ["auh-dhafra"], sharjah: ["shj-city"], rak: ["rak-city", "rak-mountains"],
  fujairah: ["fuj-coast"], shjeast: ["shj-east"], hatta: ["dxb-hatta"], desert: ["dxb-desert"], ajman: ["ajm-city"],
};

const CITY_NAME = { dubai: "Dubai", abudhabi: "Abu Dhabi", alain: "Al Ain", sharjah: "Sharjah", rak: "Ras Al Khaimah", fujairah: "the east coast", hatta: "Hatta" };
function skeletonTemplates(N, pr, req = {}) {
  const T = allTemplates(N, pr, req), where = (req.where || []).filter(c => CITY_NAME[c]);
  if (req.stayZone || !where.length || where.length > N) return T;
  // the traveler said where: sleep there and nowhere else (day trips may still go further out)
  const exact = T.filter(t => t.parts.length === where.length && t.parts.every(([c]) => where.includes(c)));
  return exact.length ? exact : [{ key: "asked", name: where.length > 1 ? where.map(c => CITY_NAME[c]).join(" & ") : `Based in ${CITY_NAME[where[0]]}`, parts: where.map(c => [c, "share"]) }];
}
function allTemplates(N, pr, req) {
  const T = [];
  // a hotel's guest (white-label link): every night at that hotel's area; day trips still go further out
  if (req.stayZone) return [{ key: "hotel", name: req.stayName ? `From ${req.stayName}` : "From your hotel", parts: [["hotel", N]] }];
  const imp = k => pr[k] === "must" || pr[k] === "important";
  T.push({ key: "dubai", name: "Based in Dubai", parts: [["dubai", N]] });
  T.push({ key: "abudhabi", name: "Based in Abu Dhabi", parts: [["abudhabi", N]] });
  if (N >= 2) T.push({ key: "two-cities", name: "Dubai & Abu Dhabi", parts: [["dubai", "share"], ["abudhabi", "share"]] });
  if (N >= 3) T.push({ key: "north", name: "Dubai & the northern emirates", parts: [["dubai", "share"], ["rak", N >= 5 ? 2 : 1], ...(N >= 5 ? [["fujairah", 1]] : [])] });
  if (N >= 3) T.push({ key: "oasis", name: "Capital & oasis", parts: [["abudhabi", "share"], ["alain", N >= 5 ? 2 : 1], ...(N >= 6 && (imp("desert") || imp("offbeat")) ? [["dhafra", 1]] : [])] });
  if (N >= 3) T.push({ key: "culture", name: "Heritage trail", parts: [["sharjah", N >= 5 ? 2 : 1], ["dubai", "share"], ...(N >= 4 ? [["abudhabi", "share"]] : [])] });
  if (N >= 3) T.push({ key: "wild", name: "Desert, wadis & mountains", parts: [["dubai", "share"], ["desert", 1], ...(N >= 4 ? [["hatta", 1]] : []), ...(N >= 5 ? [["rak", 1]] : [])] });
  if (N >= 4) T.push({ key: "east", name: "Mountains & the east coast", parts: [["dubai", "share"], ["fujairah", N >= 6 ? 2 : 1], ["rak", 1], ...(N >= 6 ? [["shjeast", 1]] : [])] });
  if (N >= 6) T.push({ key: "grand", name: "All seven emirates", parts: [["abudhabi", 2], ["alain", 1], ...(N >= 9 ? [["dhafra", 1]] : []), ["fujairah", 1], ["rak", 1], ["dubai", "share"]] });
  return T;
}

function routeOrder(geo, segs, startPt, endPt) {
  if (segs.length <= 1) return segs;
  let best = null;
  for (const ord of permutations(segs)) {
    let c = 0, at = startPt;
    for (const s of ord) { c += geo.drive(at, "stay:" + s.zone).min; at = "stay:" + s.zone; }
    c += geo.drive(at, endPt).min;
    if (!best || c < best.c) best = { ord, c };
  }
  return best.ord;
}

// ------------------------------------------------------------------ build one plan
// Build a plan; if an interest marked important/must got no strong place at all, try again with the
// best reachable place for it forced in, and keep whichever plan scores higher.
export const WATER_PARKS = ["dxb-aquaventure", "dxb-wild-wadi", "auh-yas-waterworld"];
function buildPlan(data, req, ctx, geo, tmpl, variant, pool) {
  let p0 = buildPlanOnce(data, req, ctx, geo, tmpl, variant, pool);
  // "water parks" is a wish of its own: the best one near a hotel of this plan becomes a named place
  if (p0 && req.waterPark && !req.lockPinned && !(req.mustSee || []).some(id => WATER_PARKS.includes(id))) {
    const w = pool.filter(p => WATER_PARKS.includes(p.id) && p0.segments.some(sg => geo.drive("stay:" + sg.zone, p.id).min <= 60)).sort((a, b) => placeUtility(b, req, variant) - placeUtility(a, req, variant))[0];
    if (w) { req = { ...req, mustSee: [...(req.mustSee || []), w.id] }; p0 = buildPlanOnce(data, req, ctx, geo, tmpl, variant, pool); }
  }
  if (!p0 || req.lockPinned) return p0;
  const pr = prefsOf(req);
  const visited = p0.days.flatMap(d => d.visits || []).map(id => data.poisById.get(id));
  const months = new Set(ctx.days.map(d => d.month));
  const extra = [];
  for (const k of INTERESTS) {
    if (pr[k] !== "must" && pr[k] !== "important") continue;
    if (visited.some(p => (p.tags[k] || 0) >= 2) || extra.some(id => (data.poisById.get(id).tags[k] || 0) >= 2)) continue;
    let best = null;
    for (const p of pool) {
      if ((p.tags[k] || 0) < 2 || !p.months_open.some(m => months.has(m))) continue;
      if (!p0.segments.some(sg => geo.drive("stay:" + sg.zone, p.id).min <= 65)) continue;
      const u = placeUtility(p, req, variant) + (p.tags[k] || 0) / 3;
      if (!best || u > best.u) best = { id: p.id, u };
    }
    if (best) extra.push(best.id);
  }
  // a first visit: try to fit the Burj Khalifa and the Grand Mosque, when a night is spent close enough
  const wishes = extra.length;
  if (firstVisit(req) && variant.sig === 1) for (const id of FIRST_TWO)
    if (!costly(data.poisById.get(id), req) && !visited.some(p => p.id === id) && !extra.includes(id) && pool.some(p => p.id === id) && p0.segments.some(sg => geo.drive("stay:" + sg.zone, id).min <= 45)) extra.push(id);
  if (!extra.length) return p0;
  // the traveler's own wishes come before the icons: compare with only the wishes, and with both
  const two = p => (extra.length > wishes ? (req.budget?.tier === "budget" ? 10 : 4) * FIRST_TWO.filter(id => p.days.some(d => (d.visits || []).includes(id))).length : 0);
  const rank = p => (p.scores.rejected ? -1000 : 0) + p.scores.overall + two(p);
  const tries = [wishes ? extra.slice(0, wishes) : null, extra.length > wishes ? extra : null].filter(Boolean).map(x => buildPlanOnce(data, req, ctx, geo, tmpl, variant, pool, x)).filter(Boolean);
  return tries.reduce((a, b) => (rank(b) >= rank(a) ? b : a), p0);
}

function buildPlanOnce(data, req, ctx, geo, tmpl, variant, pool, extraForced = []) {
  const pr = prefsOf(req);
  const util = new Map(pool.map(p => [p.id, placeUtility(p, req, variant)]));
  const N = Math.max(1, req.days - 1);
  // resolve zones and nights
  const segs = [];
  for (const [city, n] of tmpl.parts) {
    const zone = city === "hotel" ? (data.stays.some(x => x.zone === req.stayZone) ? req.stayZone : null) : chooseZone(geo, data, CITY_ZONES[city], pool, util, req);
    if (!zone) return null;
    segs.push({ city, zone, nights: n });
  }
  const fixed = segs.filter(s => s.nights !== "share").reduce((a, s) => a + s.nights, 0);
  const share = segs.filter(s => s.nights === "share");
  if (fixed + share.length > N) return null;
  if (share.length) {
    const masses = share.map(s => zoneMass(geo, s.zone, pool, util) + 1e-6);
    const left = N - fixed;
    let given = share.map((s, i) => Math.max(1, Math.round(left * masses[i] / masses.reduce((a, b) => a + b, 0))));
    while (given.reduce((a, b) => a + b, 0) > left) given[given.indexOf(Math.max(...given))]--;
    while (given.reduce((a, b) => a + b, 0) < left) given[masses.indexOf(Math.max(...masses))]++;
    share.forEach((s, i) => (s.nights = given[i]));
  }
  if (segs.some(s => s.nights < 1)) return null;
  const arr = "apt:" + (req.arrive?.airport || "DXB"), dep = "apt:" + (req.depart?.airport || req.arrive?.airport || "DXB");
  const ordered = routeOrder(geo, segs, arr, dep);
  // days -> base
  const dayBase = [];
  for (const s of ordered) for (let k = 0; k < s.nights; k++) dayBase.push(s);
  while (dayBase.length < req.days) dayBase.push(ordered[ordered.length - 1]);
  const used = new Set(), catCount = new Map();
  const forced = new Set((req.mustSee || []).filter(id => pool.some(p => p.id === id)).concat(extraForced));
  const days = [];
  for (const day of ctx.days) {
    const seg = dayBase[day.i];
    const prevSeg = day.i > 0 ? dayBase[day.i - 1] : null;
    const kind = { arrival: day.i === 0, departure: day.i === req.days - 1, move: prevSeg && prevSeg !== seg };
    const base = "stay:" + seg.zone;
    if (seg.farLeft === undefined) seg.farLeft = seg.nights >= 6 ? 2 : seg.nights >= 3 ? 1 : 0;
    const legOpt = { mode: req.car ? "car" : "nocar", tier: req.budget?.tier || "mid", party: partySize(req), easy: !!(req.party?.seniors || req.party?.wheelchair), luggage: true };
    const transfer = kind.arrival ? { from: arr, to: base, ...geo.leg(arr, base, legOpt) }
      : kind.move ? { from: "stay:" + prevSeg.zone, to: base, ...geo.leg("stay:" + prevSeg.zone, base, legOpt) } : null;
    const depTransfer = kind.departure ? { from: base, to: dep, ...geo.leg(base, dep, legOpt) } : null;
    kind.transferMin = transfer?.min; kind.depMin = depTransfer?.min;
    const res = planDay(ctx, req, geo, pool, used, base, day, kind, util, catCount, forced, pr.low_transit, seg, [...new Set(dayBase.slice(day.i + 1, req.days).filter(s => s !== seg).map(s => s.zone))]);
    days.push({ ...day, zone: seg.zone, kind, ...res, transfer, depTransfer });
  }
  const missedForced = [...forced].filter(id => !used.has(id) && !extraForced.includes(id));
  const hotel = tmpl.key === "hotel" ? tmpl.name.replace(/^From /, "") : null;   // two plans from one hotel: name them apart
  const plan = { key: `${tmpl.key}:${variant.key}`, template: tmpl.key, name: hotel ? `${variant.key === "deeper" ? "Beyond the classics" : "The classics"} from ${hotel}` : tmpl.name, hotel, variant: variant.key, segments: ordered, days, missedForced };
  attachMeals(plan, data, req, geo);
  plan.cost = costPlan(plan, data, req, geo);
  plan.issues = issuesFor(plan, data, req, ctx);
  plan.scores = scorePlan(plan, data, req, ctx, geo);
  return plan;
}

// ------------------------------------------------------------------ meals
function attachMeals(plan, data, req, geo) {
  const tier = req.budget?.tier || "mid";
  const pr = prefsOf(req);
  const wantLevel = { budget: [1, 2], mid: [1, 3], upscale: [2, 4], luxury: [3, 4] }[tier];
  const usedFood = new Set();
  for (const d of plan.days) for (const it of d.items || []) {
    if (it.type !== "meal") continue;
    const near = it.near;
    let best = null;
    for (const f of data.food || []) {
      if (f.status && f.status !== "open") continue;
      if (usedFood.has(f.id)) continue;
      if (f.price_level < wantLevel[0] || f.price_level > wantLevel[1]) continue;
      if (pr.alcohol === "avoid" && f.alcohol) continue;
      if (req.vegetarian && !f.vegetarian_ok) continue;
      const dm = geo.drive(near, f.id).min;
      if (dm > 20) continue;
      let s = -dm / 10 + (f.emirati && (pr.local_life !== "neutral" || pr.culture !== "neutral") ? 1 : 0) +
        (pr.food === "important" || pr.food === "must" ? 0.5 : 0) + (it.meal === "dinner" && f.price_level >= 3 && tier !== "budget" ? 0.3 : 0);
      if (!best || s > best.s) best = { f, s };
    }
    if (best) { it.food = best.f.id; usedFood.add(best.f.id); }
  }
}

// ------------------------------------------------------------------ cost
function stayPrice(s, tier, month) {
  const order = [tier, ...TIERS.filter(t => t !== tier).sort((a, b) => Math.abs(TIERS.indexOf(a) - TIERS.indexOf(tier)) - Math.abs(TIERS.indexOf(b) - TIERS.indexOf(tier)))];
  for (const t of order) {
    const r = s.tiers?.[t]?.aed_per_night;
    if (r && r[0]) {
      const low = s.season_factor?.low?.includes(month) ? 0.7 : 1;
      return { tier: t, range: [Math.round(r[0] * low), Math.round(r[1] * low)], examples: s.tiers[t].examples || [] };
    }
  }
  return null;
}

function costPlan(plan, data, req, geo) {
  const tier = req.budget?.tier || "mid";
  const people = partySize(req);
  const kids = req.party?.children || 0;
  const rooms = Math.max(1, Math.ceil(((req.party?.adults || 1) + (req.party?.seniors || 0)) / 2));
  const lines = [];
  let lo = 0, hi = 0;
  const add = (cat, label, a, b, note) => { lines.push({ cat, label, min: Math.round(a), max: Math.round(b), note }); lo += a; hi += b; };
  for (const s of plan.segments) {
    const st = data.stays.find(x => x.zone === s.zone);
    const month = plan.days.find(d => d.zone === s.zone)?.month || 1;
    const pr = st && stayPrice(st, tier, month);
    s.stay = pr ? { ...pr, name: st.name } : null;
    if (pr) add("stay", `${st.name}: ${s.nights} night${s.nights > 1 ? "s" : ""} × ${rooms} room${rooms > 1 ? "s" : ""}`, pr.range[0] * s.nights * rooms, pr.range[1] * s.nights * rooms, pr.tier !== tier ? `no ${tier} hotels listed here; ${pr.tier} prices used` : "");
  }
  let tickets = [0, 0], unknown = 0;
  for (const d of plan.days) for (const id of d.visits || []) {
    const p = data.poisById.get(id);
    if (!p.price_aed) { unknown++; continue; }
    tickets[0] += p.price_aed.min * ((req.party?.adults || 1) + (req.party?.seniors || 0) + kids * 0.6);
    tickets[1] += p.price_aed.max * ((req.party?.adults || 1) + (req.party?.seniors || 0) + kids * 0.6);
  }
  add("tickets", "Tickets and activities", tickets[0], tickets[1], unknown ? `${unknown} place${unknown > 1 ? "s" : ""} without a published price not included` : "");
  let trans = 0;
  const legs = [];
  for (const d of plan.days) {
    for (const it of d.items || []) if (it.type === "travel") legs.push(it);
    if (d.transfer) legs.push(d.transfer);
    if (d.depTransfer) legs.push(d.depTransfer);
  }
  for (const l of legs) trans += l.aed || 0;
  if (req.car) {
    const r = data.transport?.car_rental?.economy_aed_per_day || [90, 160];
    add("transport", `Rental car, ${req.days} days`, r[0] * req.days, r[1] * req.days, "economy class; insurance extras not included");
    add("transport", "Fuel and tolls (estimate)", trans * 0.85, trans * 1.25, "");
  } else {
    add("transport", "Taxis, metro and buses (estimate)", trans * 0.85, trans * 1.3, "");
  }
  const f = FOOD_PER_DAY[tier];
  add("food", `Food, ${req.days} days`, f[0] * req.days * (people - kids * 0.4), f[1] * req.days * (people - kids * 0.4), "typical spend; varies a lot");
  return { lines, min: Math.round(lo), max: Math.round(hi), mid: Math.round((lo + hi) / 2), perPerson: Math.round((lo + hi) / 2 / people), people };
}

// ------------------------------------------------------------------ issues
function issuesFor(plan, data, req, ctx) {
  const out = [];
  for (const d of plan.days) {
    for (const it of d.items || []) {
      if (it.type !== "visit") continue;
      const p = data.poisById.get(it.id);
      if (it.hoursAssumed) out.push({ day: d.i, id: p.id, kind: "hours", text: `Opening hours of ${p.name} are not published in our data; check before going.` });
      if (p.confidence === "low") out.push({ day: d.i, id: p.id, kind: "verify", text: `Details for ${p.name} could not be fully verified (${p.last_checked}).` });
      if (p.booking === "required") out.push({ day: d.i, id: p.id, kind: "book", text: `Book ${p.name} in advance.` });
      if (p.dress_code) out.push({ day: d.i, id: p.id, kind: "dress", text: `${p.name}: ${p.dress_code}` });
      if (d.hot && p.setting === "outdoor" && it.at < 16 * 60 && it.at + it.dur > 11 * 60) out.push({ day: d.i, id: p.id, kind: "heat", text: `${p.name} is outdoors in the midday heat; take water and shade.` });
    }
    if (d.ramadan) out.push({ day: d.i, kind: "ramadan", text: "Ramadan: opening hours change, and eating or drinking in public in daytime should be discreet." });
    if (d.empty && !d.kind.departure) out.push({ day: d.i, kind: "free", text: "Free day: nothing fitted the time window." });
  }
  for (const id of plan.missedForced || []) out.push({ kind: "missed", id, text: `${data.poisById.get(id)?.name} could not be fitted into this plan.` });
  // de-duplicate
  const seen = new Set();
  return out.filter(x => { const k = x.kind + (x.id || "") + (x.kind === "ramadan" ? "" : x.day); if (seen.has(k)) return false; seen.add(k); return true; });
}

// ------------------------------------------------------------------ diversity selection
function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  const inter = [...A].filter(x => B.has(x)).length;
  return inter / Math.max(1, new Set([...A, ...B]).size);
}
const visitsOf = p => p.days.flatMap(d => d.visits || []);

export function selectDiverse(plans, k = 4, bonus = () => 0) {
  const ok = plans.filter(p => !p.scores.rejected).sort((a, b) => b.scores.overall + bonus(b) - a.scores.overall - bonus(a));
  const chosen = [];
  while (chosen.length < k && ok.length) {
    let best = null;
    for (const p of ok) {
      if (chosen.includes(p)) continue;
      const sim = chosen.length ? Math.max(...chosen.map(c => 0.65 * jaccard(visitsOf(p), visitsOf(c)) + 0.35 * jaccard(p.segments.map(s => s.zone), c.segments.map(s => s.zone)))) : 0;
      if (sim > 0.8) continue;
      const mmr = p.scores.overall + bonus(p) - 38 * sim;
      if (!best || mmr > best.mmr) best = { p, mmr };
    }
    if (!best) break;
    chosen.push(best.p);
  }
  return chosen;
}

// ------------------------------------------------------------------ entry point
export function prepareData(raw) {
  const data = { ...raw };
  data.poisById = new Map(raw.pois.map(p => [p.id, p]));
  data.foodById = new Map((raw.food || []).map(f => [f.id, f]));
  data.geo = new Geo(raw);
  return data;
}

const VARIANTS = { classic: { key: "classic", sig: 1.0, off: 0 }, deeper: { key: "deeper", sig: 0.45, off: 0.7 } };

// Rebuild one plan (after an edit) with the same template and variant.
export function planOne(data, req, key) {
  const [tk, vk] = key.split(":");
  const ctx = makeContext(data, req);
  const pool = data.pois.filter(p => eligible(p, req, ctx) || req.pins?.[p.id] !== undefined);
  const n1 = Math.max(1, req.days - 1);
  const t = [...skeletonTemplates(n1, prefsOf(req), req), ...allTemplates(n1, prefsOf(req), req)].find(x => x.key === tk);
  if (!t) return null;
  const p = buildPlan(data, req, ctx, data.geo, t, VARIANTS[vk] || VARIANTS.classic, pool);
  if (p) p.rank = 1;
  return p;
}

// A few hours between two flights: one timed loop that starts and ends at the airport.
// from, to: minutes of the day when the traveler can leave the airport and must be back there.
export function layoverDay(data, { airport = "DXB", date, from, to, party = 1, prefs = {} }) {
  const req = { start: date, days: 1, pace: "balanced", party: { adults: party }, budget: { tier: "mid" }, prefs, window: { from, to } };
  const ctx = makeContext(data, req), pool = data.pois.filter(p => eligible(p, req, ctx) && p.confidence !== "low");
  const util = new Map(pool.map(p => [p.id, placeUtility(p, req, VARIANTS.classic)]));
  const day = ctx.days[0], res = planDay(ctx, req, data.geo, pool, new Set(), "apt:" + airport, day, {}, util, new Map(), new Set(), "important", { city: "", farLeft: 0 });
  const p = { days: [{ ...day, ...res }] };
  attachMeals(p, data, req, data.geo);
  return p.days[0];
}

export function plan(data, req, { k = 4 } = {}) {
  const ctx = makeContext(data, req);
  const geo = data.geo;
  const pr = prefsOf(req);
  const pool = data.pois.filter(p => eligible(p, req, ctx));
  const N = Math.max(1, req.days - 1);
  const variants = Object.values(VARIANTS);
  const all = [], rejected = [];
  for (const t of skeletonTemplates(N, pr, req)) for (const v of variants) {
    const p = buildPlan(data, req, ctx, geo, t, v, pool);
    if (!p) continue;
    (p.scores.rejected ? rejected : all).push(p);
    if (p.scores.rejected) all.push(p);
  }
  if (!all.length && req.where?.length) return plan(data, { ...req, where: null }, { k });
  // up to 38 points: a first plan without the icons needs a strong reason; each hotel after the second costs 8 (a short first trip should not be spent packing)
  // the first two (Burj Khalifa and the Grand Mosque) together are worth 10 more: most first visitors expect both
  // someone who came for mountains, nature or adventure is not pulled to the two cities
  const pull = OUTDOOR.some(k => pr[k] === "important" || pr[k] === "must") ? 0 : 1;
  const classic = p => pull * (4 * visitsOf(p).filter(id => CLASSICS.includes(id) && !costly(data.poisById.get(id), req)).length + (FIRST_TWO.every(id => visitsOf(p).includes(id) || costly(data.poisById.get(id), req)) ? 10 : 0) - 8 * Math.max(0, p.segments.length - 2));
  let plans = selectDiverse(all, k, firstVisit(req) ? classic : undefined);
  // no plan meets every Must: show the closest one and say what is short, rather than nothing
  if (!plans.length && rejected.length) {
    const musts = Object.keys(pr).filter(id => pr[id] === "must"), miss = p => musts.reduce((a, id) => a + Math.max(0, 55 - (p.scores.metrics[id] ?? 55)), 0);
    plans = [...rejected].sort((a, b) => miss(a) - miss(b) || b.scores.overall - a.scores.overall).slice(0, 2);
    plans.forEach(p => (p.short = p.scores.rejected));
  }
  plans.forEach((p, i) => (p.rank = i + 1));
  return { plans, rejected: rejected.map(p => ({ key: p.key, name: p.name, why: p.scores.rejected })), context: ctx, candidates: all.length };
}
