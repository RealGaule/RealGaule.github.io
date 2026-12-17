// Rihla — scoring a plan on every dimension (0..100, higher = more of that quality).
// The overall score weights each dimension by the user's setting; "avoid" scores 100 - metric.
// "must" dimensions below MUST_MIN reject the plan, with the reason.

import { DIMENSIONS, INTERESTS, SCORE_W, defaultPrefs } from "./dims.js";

export const MUST_MIN = 55;
const clamp = x => Math.max(0, Math.min(100, Math.round(x)));
const lin = (x, x0, x1) => clamp(100 * (x - x0) / (x1 - x0));   // 0 at x0, 100 at x1

export function scorePlan(plan, data, req, ctx, geo) {
  const pr = { ...defaultPrefs(), ...(req.prefs || {}) };
  const visits = [];
  let travelMin = 0, activeMin = 0;
  const firstStarts = [], dayActive = [];
  for (const d of plan.days) {
    let act = 0, first = null;
    for (const it of d.items || []) {
      if (it.type === "visit") {
        const p = data.poisById.get(it.id);
        visits.push({ p, it, d });
        act += it.dur;
        if (first === null) first = it.at;
      } else if (it.type === "travel") travelMin += it.min;
    }
    if (d.transfer) travelMin += d.transfer.min;
    activeMin += act;
    if (!d.kind.arrival && !d.kind.departure && first !== null) { firstStarts.push(first); dayActive.push(act); }
  }
  const T = Math.max(1, visits.reduce((s, v) => s + v.it.dur, 0));
  const tw = f => visits.reduce((s, v) => s + v.it.dur * f(v), 0) / T;   // time-weighted mean
  const m = {};

  // cost
  const budget = req.budget?.perPersonAED ? req.budget.perPersonAED * plan.cost.people : null;
  m.budget_fit = budget ? clamp(100 - 200 * Math.max(0, plan.cost.mid / budget - 1)) : 70;
  m.value = clamp(100 * tw(v => {
    const pr_ = v.p.price_aed ? (v.p.price_aed.min + v.p.price_aed.max) / 2 : 60;
    return Math.min(1, (0.35 + 0.65 * v.p.signature / 3) / (1 + pr_ / 200) * 1.25);
  }));
  const tierVal = { budget: 0, mid: 33, upscale: 70, luxury: 100 };
  const stayLux = plan.segments.reduce((s, g) => s + (tierVal[g.stay?.tier] ?? 33) * g.nights, 0) / Math.max(1, plan.segments.reduce((s, g) => s + g.nights, 0));
  m.luxury = clamp(0.6 * stayLux + 0.4 * 100 * tw(v => v.p.tags.luxury / 3) * 2);

  // pace
  const avgAct = dayActive.length ? dayActive.reduce((a, b) => a + b, 0) / dayActive.length : 240;
  m.relaxed = lin(avgAct, 600, 270);
  const avgFirst = firstStarts.length ? firstStarts.reduce((a, b) => a + b, 0) / firstStarts.length : 600;
  m.late_starts = lin(avgFirst, 480, 630);
  const moves = plan.segments.length - 1;
  m.few_moves = clamp(100 - 28 * moves);
  const share = travelMin / Math.max(1, travelMin + activeMin);
  m.low_transit = lin(share, 0.45, 0.12);

  // interests: time share of the tag, 100 when ~35% of visit time serves it strongly
  for (const k of INTERESTS) m[k] = clamp(100 * tw(v => (v.p.tags[k] || 0) / 3) / 0.38);

  // geography
  const emirates = new Set(visits.map(v => v.p.emirate).concat(plan.segments.map(s => data.stays.find(x => x.zone === s.zone)?.emirate)).filter(Boolean));
  m.coverage = [0, 20, 45, 65, 80, 90, 96, 100][Math.min(7, emirates.size)];
  m.offbeat = clamp(100 * tw(v => v.p.offbeat / 3) / 0.55);
  m.avoid_crowds = clamp(100 - 100 * tw(v => (v.p.crowd.level - 1) / 2));

  // who
  m.kids = clamp(100 * tw(v => v.p.kids / 3));
  m.seniors = clamp(100 * (0.75 * tw(v => v.p.seniors / 3) + 0.25 * m.relaxed / 100));
  m.wheelchair = clamp(100 * tw(v => ({ yes: 1, partial: 0.55, unknown: 0.4, no: 0 })[v.p.wheelchair]));

  // customs
  const hotVisits = visits.filter(v => v.d.hot && v.p.setting === "outdoor");
  m.heat_safe = hotVisits.length === 0 ? 100 :
    clamp(100 - 100 * hotVisits.filter(v => v.it.at < 960 && v.it.at + v.it.dur > 660).length / hotVisits.length);
  const nights = plan.days.length;
  const drinkEvenings = plan.days.filter(d => (d.visits || []).some(id => data.poisById.get(id).alcohol) ||
    (d.items || []).some(it => it.food && data.foodById.get(it.food)?.alcohol)).length;
  m.alcohol = clamp(100 * drinkEvenings / Math.max(1, nights * 0.5));
  const foodLocal = (plan.days.flatMap(d => d.items || []).filter(it => it.food).map(it => data.foodById.get(it.food)));
  m.local_life = clamp(50 * tw(v => (v.p.tags.culture + v.p.tags.food) / 6 * (1 - v.p.tags.luxury / 4)) / 0.4 +
    50 * (foodLocal.length ? foodLocal.filter(f => f.emirati || f.price_level <= 2).length / foodLocal.length : 0.3));

  // overall
  let num = 0, den = 0;
  const rejected = [];
  for (const d of DIMENSIONS) {
    const lvl = pr[d.id];
    const v = m[d.id] ?? 50;
    const eff = lvl === "avoid" ? 100 - v : v;
    num += SCORE_W[lvl] * eff; den += SCORE_W[lvl];
    if (lvl === "must" && v < MUST_MIN) rejected.push(`${d.label}: ${v}/100 (needs ${MUST_MIN})`);
  }
  // completeness: empty days and missed must-sees cost points
  const emptyDays = plan.days.filter(d => d.empty && !d.kind.departure).length;
  let overall = den ? num / den : 50;
  overall -= 12 * emptyDays + 8 * (plan.missedForced?.length || 0);
  return { metrics: m, overall: clamp(overall), rejected: rejected.length ? rejected.join("; ") : null };
}
