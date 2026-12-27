// Rihla — the agent: K2 decides which tool to call; the tools run here, on Rihla's checked data.
// Pure module (no DOM). The model is injected (`callModel`), so the same loop runs in the browser (via the Worker)
// and in Node tests (direct API). Every step is reported through `onStep` for the visible trace.
import { checkItinerary, matchPlace, hhmm, toMin, normDate, openIntervals, WHEELCHAIR_RE } from "./check.js";
import { plan } from "./plan.js";
import { INTERESTS } from "./dims.js";
import { ground, domainsIn } from "./assist.js";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const short = n => String(n).split(/\s[—–-]\s|\s\(/)[0].trim();
const hoursText = p => DAYS.map(d => { const h = p.hours?.[d]; return `${d} ${h === undefined || h === null ? "?" : h === "24h" ? "24h" : h.length ? h.map(x => x.join("-")).join(",") : "closed"}`; }).join("; ");

export const SYSTEM = `You are Rihla, a trip-planning agent for visitors to the UAE. You work with tools that read Rihla's checked data (195 places with opening days and hours, closures, seasons, prices, driving times).
Rules:
- Every fact about a place (open or closed, hours, season, price, travel time) must come from a tool result. Never state hours or prices from memory.
- If the user pasted an itinerary: read every visit from it (only places to visit: no meals, hotels, transfers or free time) and call check_itinerary once with all days and stops (place = the venue's name, start/end = HH:MM, date = YYYY-MM-DD; infer dates from the text and today's date). For each problem marked severity "hard", call find_alternatives for that stop. Then call finish with the problems and a corrected itinerary that keeps everything that was fine.
- If the user describes a trip they want: call plan_trip with their dates, party, interests and must-sees (use search_places first if a name is unclear). Then call finish summarising the best plan.
- Say a place is not in Rihla's data only if check_itinerary listed it under not_in_rihla_data or search_places found nothing; do not guess hours for those.
- Do not name a source (website, newspaper) unless a tool result gives it for that place. Do not describe where a place is or how far it is unless a tool result says so (km_away, travel_time).
- Be brief. You must call a tool at every step; the answer goes in finish.`;

const S = (props, req) => ({ type: "object", properties: props, required: req || Object.keys(props), additionalProperties: false });
const STOP = S({ place: { type: "string" }, start: { type: "string", description: "HH:MM" }, end: { type: "string", description: "HH:MM" } }, ["place"]);
const ITIN = S({ days: { type: "array", items: S({ date: { type: "string", description: "YYYY-MM-DD" }, stops: { type: "array", items: STOP } }) } });
export const TOOLS = [
  { name: "search_places", description: "Find places in Rihla's data by name or keyword. Returns ids, names, status.", parameters: S({ query: { type: "string" } }) },
  { name: "get_place", description: "Checked facts for one place: status, opening hours by weekday, season, price, booking, dress code, source and date checked.", parameters: S({ place: { type: "string", description: "id or name" } }) },
  { name: "check_itinerary", description: "Check a day-by-day itinerary against Rihla's data: closures, seasons, weekly closing days, opening hours, impossible transfers, midday heat. Returns problems with evidence.", parameters: ITIN },
  { name: "travel_time", description: "Driving time and distance between two places (free-flow, no traffic).", parameters: S({ from: { type: "string" }, to: { type: "string" } }) },
  { name: "find_alternatives", description: "Up to 3 open places similar to a given place, near it, open on a given date.", parameters: S({ place: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" } }) },
  { name: "plan_trip", description: "Build and check 4 alternative day-by-day plans with Rihla's planner.", parameters: S({
    start_date: { type: "string", description: "YYYY-MM-DD, first day" }, days: { type: "integer", description: "calendar days, 1-14" },
    adults: { type: "integer" }, children: { type: "integer" }, seniors: { type: "integer" },
    interests: { type: "array", items: { type: "string", enum: INTERESTS } }, must_see: { type: "array", items: { type: "string" } },
    pace: { type: "string", enum: ["relaxed", "balanced", "packed"] }, budget: { type: "string", enum: ["budget", "mid", "luxury"] }, car: { type: "boolean" },
    arrive_airport: { type: "string", enum: ["DXB", "AUH", "SHJ", "DWC", "RKT"] } }, ["start_date", "days", "adults"]) },
  { name: "finish", description: "Final answer to the user. Call exactly once, last.", parameters: S({
    summary: { type: "string", description: "2-3 short plain sentences: what was wrong and that it was fixed; the fixes go in problems" },
    problems: { type: "array", items: S({ day: { type: "integer" }, place: { type: "string" }, problem: { type: "string" }, fix: { type: "string" } }) },
    fixed_itinerary: ITIN }, ["summary", "problems"]) },
].map(f => ({ type: "function", function: f }));

// Step 1 of "check": turn pasted text into an itinerary with strict JSON output (more reliable than a forced tool call).
export const EXTRACT_SCHEMA = { type: "object", additionalProperties: false, required: ["days"], properties: { days: { type: "array", items: { type: "object", additionalProperties: false, required: ["date", "stops"],
  properties: { date: { type: "string", description: "YYYY-MM-DD" }, stops: { type: "array", items: { type: "object", additionalProperties: false, required: ["place", "start", "end"],
    properties: { place: { type: "string", description: "venue name only" }, start: { type: "string", description: "HH:MM or empty" }, end: { type: "string", description: "HH:MM or empty" } } } } } } } } };
export const extractPrompt = (text, today) => `Today is ${today}. Read the travel itinerary below and list every place to visit, one per line, in this exact format:
YYYY-MM-DD | HH:MM | HH:MM | venue name
(date; start; end, 24-hour, leave a time empty if not given; the venue's name only, without the activity). Infer the year and dates from the text and today's date. Skip meals, hotels, airports, transfers and free time. Output only the lines.

${text}`;
// parse the extraction lines into an itinerary
export function parseExtract(out) {
  const days = new Map();
  for (const line of String(out || "").split(/\n/)) {
    const m = line.match(/(\d{4}-\d{2}-\d{2})\s*\|\s*([0-9:.apmAPM ]*)\|\s*([0-9:.apmAPM ]*)\|\s*(.+?)\s*$/);
    if (!m) continue;
    if (!days.has(m[1])) days.set(m[1], []);
    days.get(m[1]).push({ place: m[4].replace(/^[-*•\s]+/, ""), start: m[2].trim(), end: m[3].trim() });
  }
  return { days: [...days.entries()].sort().map(([date, stops]) => ({ date, stops })) };
}

const find = (data, q) => (data.poisById.get(q) ? data.poisById.get(q) : matchPlace(String(q), data)?.p || null);

export function makeTools(data, state = {}) {
  return {
    search_places: ({ query }) => {
      const m = matchPlace(query, data);
      const words = String(query).toLowerCase().split(/\W+/).filter(w => w.length > 2);
      const scored = data.pois.map(p => ({ p, s: (m?.p === p ? 10 : 0) + words.filter(w => (p.name + " " + (p.aliases || []).join(" ") + " " + p.category).toLowerCase().includes(w)).length }))
        .filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5);
      const res = scored.map(({ p }) => ({ id: p.id, name: short(p.name), emirate: p.emirate, category: p.category, status: p.status }));
      return { result: res.length ? res : { none: `No place matching "${query}" in Rihla's data.` }, view: `${res.length} match${res.length === 1 ? "" : "es"} for “${query}”${res[0] ? `: ${res[0].name}` : ""}` };
    },
    get_place: ({ place }) => {
      const p = find(data, place);
      if (!p) return { result: { none: `"${place}" is not in Rihla's data.` }, view: `“${place}” is not in Rihla's data` };
      const r = { id: p.id, name: p.name, status: p.status, closed_until: p.closed_until || null, hours: hoursText(p), hours_note: p.hours_note, months_open: p.months_open.length === 12 ? "all year" : p.months_open,
        price_aed: p.price_aed, booking: p.booking, dress_code: p.dress_code, setting: p.setting, typical_visit_min: p.duration_min,
        source: p.sources?.[0]?.url || p.url, last_checked: p.last_checked, confidence: p.confidence };
      return { result: r, view: `${short(p.name)}: ${p.status.replace("_", " ")}, checked ${p.last_checked}`, place: p.id };
    },
    check_itinerary: (itin) => {
      const r = checkItinerary(itin, data, { wheelchair: !!state.wheelchair });
      state.lastCheck = { itinerary: itin, ...r };
      state.firstCheck ||= state.lastCheck;
      if (state.checks = (state.checks || 0) + 1, state.checks > 1 && (!state.best || r.summary.hard < state.best.hard)) state.best = { itinerary: itin, hard: r.summary.hard };
      const issues = r.issues.filter(i => i.severity !== "info").map(i => ({ day: i.day, place: i.stop, severity: i.severity, kind: i.kind, text: i.text, checked: i.evidence?.last_checked, confidence: i.evidence?.confidence, match: i.match }));
      const unmatched = r.stops.filter(s => !s.id).map(s => s.name);
      return { result: { summary: { stops: r.summary.visits, checked: r.summary.checked, hard: r.summary.hard, soft: r.summary.soft }, issues, not_in_rihla_data: unmatched },
        view: `Checked ${r.summary.checked} of ${r.summary.visits} stops against Rihla's data: ${r.summary.hard} problem${r.summary.hard === 1 ? "" : "s"}${r.summary.soft ? `, ${r.summary.soft} warning${r.summary.soft === 1 ? "" : "s"}` : ""}` };
    },
    travel_time: ({ from, to }) => {
      const a = find(data, from), b = find(data, to);
      if (!a || !b) return { result: { none: `Unknown place: ${!a ? from : to}` }, view: `Travel time: unknown place` };
      const d = data.geo.drive(a.id, b.id);
      return { result: { from: short(a.name), to: short(b.name), drive_min: d.min, km: d.km, note: "free-flow; add time at rush hour" }, view: `${short(a.name)} → ${short(b.name)}: ${d.min} min by car` };
    },
    find_alternatives: ({ place, date }) => {
      const p = find(data, place);
      if (!p) return { result: { none: `"${place}" is not in Rihla's data.` }, view: `No alternatives: unknown place` };
      const dow = date ? DAYS[(new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7] : null, month = date ? +date.slice(5, 7) : null;
      const tags = Object.entries(p.tags || {}).filter(([, v]) => v >= 2).map(([k]) => k);
      const alts = data.pois.filter(q => q.id !== p.id && q.status === "open" && !(state.wheelchair && q.wheelchair === "no") && (!month || q.months_open.includes(month)) && (!dow || !Array.isArray(q.hours?.[dow]) || q.hours[dow].length > 0))
        .map(q => { let km; try { km = data.geo.drive(p.id, q.id).km; } catch { km = 999; } return { q, km, s: (q.category === p.category ? 3 : 0) + tags.filter(t => (q.tags?.[t] || 0) >= 2).length + q.signature - km / 25 }; })
        .filter(x => x.km < 60).sort((a, b) => b.s - a.s).slice(0, 3);
      const res = alts.map(({ q, km }) => ({ id: q.id, name: short(q.name), category: q.category, km_away: Math.round(km), ...(state.wheelchair ? { step_free: q.wheelchair } : {}), hours: dow ? (q.hours?.[dow] === "24h" ? "24h" : (q.hours?.[dow] || []).map(x => x.join("-")).join(",") || "?") : undefined, confidence: q.confidence }));
      return { result: res, view: `Alternatives to ${short(p.name)}: ${res.map(r => r.name).join(", ") || "none"}` };
    },
    plan_trip: (a) => {
      const prefs = {};
      for (const i of a.interests || []) prefs[i] = "important";
      const must = (a.must_see || []).map(n => find(data, n)).filter(Boolean);
      const req = { start: a.start_date, days: Math.max(1, Math.min(14, a.days || 4)), pace: a.pace || "balanced",
        arrive: { airport: a.arrive_airport || "DXB", time: "morning" }, depart: { airport: a.arrive_airport || "DXB", time: "evening" },
        party: { adults: Math.max(1, a.adults || 2), children: a.children || 0, seniors: a.seniors || 0, wheelchair: !!state.wheelchair }, budget: { tier: a.budget || "mid" }, car: !!a.car,
        prefs, mustSee: must.filter(p => p.status === "open" || p.status === "seasonal").map(p => p.id), exclude: [], wz: {} };
      const out = plan(data, req);
      state.req = req; state.plans = out.plans;
      const skipped = must.filter(p => !(p.status === "open" || p.status === "seasonal")).map(p => `${short(p.name)} (${p.status.replace("_", " ")})`);
      const res = out.plans.map(p => {
        const itin = { days: p.days.map(d => ({ date: d.date, stops: (d.items || []).filter(i => i.type === "visit").map(i => ({ place: data.poisById.get(i.id).name, start: hhmm(i.at), end: hhmm(i.at + i.dur) })) })) };
        const c = checkItinerary(itin, data);
        return { key: p.key, name: p.name, match_pct: p.scores?.match ?? null, hard_problems: c.summary.hard, days: itin.days.map(d => ({ date: d.date, stops: d.stops.map(s => `${s.start} ${short(s.place)}`) })) };
      });
      return { result: { plans: res, must_see_not_scheduled: skipped }, view: `Built ${res.length} plans; each re-checked: ${res.map(r => r.hard_problems).join("/")} hard problems${skipped.length ? `; left out ${skipped.join(", ")}` : ""}` };
    },
  };
}

// Keep only what the tools said: sentences with a time, an AED amount or a web address that no tool result contains are dropped.
// Web addresses must come from a tool result, never from the user's text: a pasted itinerary can carry an injected link.
const RANGE = /(\d{1,2}:\d{2})\s*(?:[–—-]|to)\s*(\d{1,2}:\d{2})/g;
const rangeKey = (a, b) => [a, b].map(x => x.padStart(5, "0")).join("-");
const hoursClaims = sen => [...String(sen).matchAll(/\b(?:open|opens|opening hours|hours)\b[^.;:]{0,30}?(\d{1,2}:\d{2})\s*(?:[–—-]|to)\s*(\d{1,2}:\d{2})/gi)].map(m => rangeKey(m[1], m[2]));
export function groundFinal(fin, messages) {
  // allowed: what the tools returned, what the user wrote, and the times of the agent's own (re-checked) schedule
  const toolText = messages.filter(m => m.role === "tool").map(m => m.content).join(" \n ");
  const src = toolText + " \n " + messages.filter(m => m.role === "user").map(m => m.content).join(" \n ") + " \n " + JSON.stringify(fin.fixed_itinerary || {});
  const low = toolText.toLowerCase();
  // an opening-hours claim ("open 11:00–15:30") must match a range a tool gave: single times also occur in the user's own schedule
  const toolRanges = new Set([...toolText.matchAll(RANGE)].map(m => rangeKey(m[1], m[2])));
  let dropped = 0;
  const clean = t => {
    if (!t) return t;
    const g = ground(t, src); dropped += g.dropped.length;
    return g.text.split(/(?<=[.!?])\s+/).filter(sen => { const bad = domainsIn(sen).some(d => !low.includes(d)) || hoursClaims(sen).some(r => !toolRanges.has(r)); if (bad) dropped++; return !bad; }).join(" ");
  };
  const final = { ...fin, summary: clean(fin.summary), problems: (Array.isArray(fin.problems) ? fin.problems : []).filter(p => p && typeof p === "object").map(p => ({ ...p, problem: clean(p.problem), fix: clean(p.fix) })) };
  return { final, dropped };
}

// One agent run. callModel(messages, tools, toolChoice) -> { message: {content, tool_calls}, usage }.
// Deterministic timing repair: a stop still outside opening hours, or arriving too late after a drive, is moved
// (same length, or shortened to at least 30 min) into its opening window if that does not overlap its neighbors.
// The model chooses what to visit; code fixes when.
export function repairTimes(itin, data, opts = {}) {
  const out = JSON.parse(JSON.stringify(itin)), changes = [];
  const chk = checkItinerary(out, data, opts);
  for (const i of chk.issues.filter(x => x.severity === "hard" && (x.kind === "outside_hours" || x.kind === "transfer"))) {
    const day = out.days[i.day - 1], date = normDate(day?.date);
    const k = day?.stops.findIndex(s => (s.place || s.name) === i.stop);
    if (!date || k < 0) continue;
    const s = day.stops[k], p = data.poisById.get(i.evidence?.id);
    const st = toMin(s.start), en = toMin(s.end);
    if (!p || st === null) continue;
    const dur = en !== null && en > st ? en - st : 60;
    const prevEnd = k > 0 ? toMin(day.stops[k - 1].end) ?? toMin(day.stops[k - 1].start) : null;
    const nextStart = k + 1 < day.stops.length ? toMin(day.stops[k + 1].start) : null;
    const need = i.kind === "transfer" ? (i.need_min || 0) : 0;
    for (const [a, b] of openIntervals(p, date) || []) {
      const s1 = Math.max(a, i.kind === "transfer" ? (prevEnd ?? st) + need : st, prevEnd ?? 0);
      const e1 = Math.min(b, s1 + dur, nextStart ?? Infinity);
      if (e1 - s1 >= Math.min(30, dur)) { changes.push(`${i.stop}: ${hhmm(st)} → ${hhmm(s1)}`); s.start = hhmm(s1); s.end = hhmm(e1); break; }
    }
  }
  return { itin: out, changes };
}

// A stop on its weekly closing day is moved to a day when it is open, by trading places with a stop of that day, when that
// leaves fewer problems. Only if no trade works does the model look for another place.
export function moveClosed(itin, data, opts = {}) {
  let cur = JSON.parse(JSON.stringify(itin)), chk = checkItinerary(cur, data, opts); const moves = [];
  const nm = s => s.place || s.name, sev = c => c.summary.hard * 100 + c.summary.soft;
  for (const i of chk.issues.filter(x => x.severity === "hard" && x.kind === "closed_day")) {
    const a = i.day - 1, k = cur.days[a]?.stops.findIndex(s => nm(s) === i.stop), p = data.poisById.get(i.evidence?.id);
    if (!p || k < 0) continue;
    let best = null;
    cur.days.forEach((d, b) => {
      const date = normDate(d.date);
      if (b === a || !date || !openIntervals(p, date)?.length) return;
      d.stops.forEach((t, j) => {
        if ((t.type || "visit") !== "visit") return;
        const c = JSON.parse(JSON.stringify(cur)), x = c.days[a].stops[k], y = c.days[b].stops[j];
        c.days[a].stops[k] = { ...y, start: x.start, end: x.end }; c.days[b].stops[j] = { ...x, start: y.start, end: y.end };
        const r = repairTimes(c, data, opts).itin, rc = checkItinerary(r, data, opts);
        if (rc.issues.some(q => q.severity === "hard" && (q.stop === nm(x) || q.stop === nm(y)))) return;
        if (rc.summary.hard < chk.summary.hard && (!best || sev(rc) < sev(best.rc))) best = { r, rc, b, j, other: nm(y) };
      });
    });
    if (!best) continue;
    const s = best.r.days[best.b].stops[best.j], day = n => new Date(normDate(cur.days[n].date) + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
    moves.push({ place: i.stop, day: i.day, problem: i.text, to_day: best.b + 1, traded_with: best.other, fix: `Moved to ${day(best.b)}${s.start ? `, ${s.start}` : ""}, when it is open. ${best.other} takes its place on ${day(a)}.` });
    cur = best.r; chk = best.rc;
  }
  return { itin: cur, moves };
}

// The traveler's good stops stay: one that had no problem but is missing from the fix goes back in at its own time, in place of a
// stop the model added there, unless that brings back a problem.
export function keepGood(base, fixed, data, opts = {}) {
  let cur = JSON.parse(JSON.stringify(fixed)); const back = [];
  const nm = s => s.place || s.name, idOf = s => matchPlace(nm(s), data)?.p.id || nm(s).toLowerCase().trim(), all = it => new Set((it.days || []).flatMap(d => d.stops.map(idOf)));
  const chk = checkItinerary(base, data, opts), own = all(base), bad = new Set(chk.issues.filter(i => i.severity === "hard").map(i => i.day + "|" + i.stop));
  const span = s => { const a = toMin(s.start), b = toMin(s.end); return a === null ? null : [a, b !== null && b > a ? b : a + 60]; };
  let hard = checkItinerary(cur, data, opts).summary.hard;
  (base.days || []).forEach((d, di) => (d.stops || []).forEach(s => {
    if (bad.has(`${di + 1}|${nm(s)}`) || all(cur).has(idOf(s)) || !span(s)) return;
    const c = JSON.parse(JSON.stringify(cur)), day = c.days.find(x => (normDate(x.date) || x.date) === (normDate(d.date) || d.date));
    if (!day) return;
    const [a, b] = span(s), hits = t => { const q = span(t); return q && q[0] < b && a < q[1]; };
    if (day.stops.some(t => hits(t) && own.has(idOf(t)))) return;          // its time now belongs to another of the traveler's own stops
    const put = drop => { const e = JSON.parse(JSON.stringify(c)), y = e.days[c.days.indexOf(day)]; y.stops = [...y.stops.filter(t => !drop(t)), { ...s }].sort((p, q) => (toMin(p.start) ?? 0) - (toMin(q.start) ?? 0)); return e; };
    for (const e of [put(hits), put(t => !own.has(idOf(t)))]) {            // first beside the model's additions, then instead of them
      const h = checkItinerary(e, data, opts).summary.hard;
      if (h <= hard) { cur = e; hard = h; back.push(nm(s)); return; }
    }
  }));
  return { itin: cur, back };
}

// K2 often returns only the days it changed: keep every original day the fix left out, in date order.
export function mergeDays(orig, fixed) {
  const key = d => normDate(d.date) || d.date;
  const have = new Set(fixed.days.map(key));
  const missing = (orig.days || []).filter(d => !have.has(key(d)));
  if (!missing.length) return fixed;
  const days = [...fixed.days, ...missing].sort((a, b) => String(key(a)).localeCompare(String(key(b))));
  return { ...fixed, days };
}

// A plain summary written by code from the check results, used when the model's summary is empty.
function codeSummary(state) {
  const c = state.firstCheck?.summary, f = state.fixCheck?.summary;
  if (!c) return "";
  const n = c.hard;
  return `Rihla checked ${c.checked} of ${c.visits} stops and found ${n || "no"} problem${n === 1 ? "" : "s"}.` +
    (f ? (f.hard ? ` The corrected plan still has ${f.hard} flagged.` : n ? " The corrected plan below fixes them and was re-checked." : "") : "");
}

export async function runAgent({ task, data, callModel, onStep = () => {}, maxSteps = 12, firstTool = null, itinerary = null, today = new Date().toISOString().slice(0, 10) }) {
  const state = { wheelchair: !!itinerary?.wheelchair || WHEELCHAIR_RE.test(task) }, tools = makeTools(data, state), trace = [];
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: `Today is ${today}.\n\n${task}` }];
  let usage = { prompt_tokens: 0, completion_tokens: 0 }, calls = 0;
  if (itinerary) {   // the code makes the first tool call itself; the model continues from its result
    const t0 = Date.now(), out = tools.check_itinerary(itinerary);
    trace.push({ tool: "check_itinerary", args: itinerary, view: out.view, ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: "call_check_0", type: "function", function: { name: "check_itinerary", arguments: JSON.stringify(itinerary) } }] });
    const mv = moveClosed(itinerary, data, { wheelchair: state.wheelchair });
    let result = out.result;
    if (mv.moves.length) {      // the model goes on from the plan with the moves in it
      const first = { ...state };
      result = { ...tools.check_itinerary(mv.itin).result, already_fixed_by_moving: mv.moves.map(({ place, day, problem, fix }) => ({ place, day, problem, fix })), itinerary_now: mv.itin,
        note: "Rihla already moved the stops in already_fixed_by_moving. Work from itinerary_now: keep those stops where they are now, and fix only the issues listed here." };
      state.firstCheck = first.firstCheck; state.lastCheck = first.lastCheck; state.moved = mv;
      trace.push({ tool: "recheck", view: `Kept ${mv.moves.map(m => m.place).join(", ")}: moved to a day when ${mv.moves.length > 1 ? "they are" : "it is"} open`, ms: 0 }); onStep(trace.at(-1), trace);
    }
    messages.push({ role: "tool", tool_call_id: "call_check_0", content: JSON.stringify(result).slice(0, 12000) });
  }
  for (let step = 0; step < maxSteps; step++) {
    const t0 = Date.now();
    if (step === maxSteps - 2 && !state.nudged) { state.nudged = true; messages.push({ role: "user", content: "Please call finish now with what you have." }); }
    const r = await callModel(messages, TOOLS, step === 0 && firstTool ? { type: "function", function: { name: firstTool } } : "required");
    calls++; usage.prompt_tokens += r.usage?.prompt_tokens || 0; usage.completion_tokens += r.usage?.completion_tokens || 0;
    const msg = r.message || {};
    const tcs = msg.tool_calls || [];
    if (!tcs.length && (state.badSteps = (state.badSteps || 0) + 1) <= 3) {   // a tool call was required: retry the step
      trace.push({ tool: "retry", view: "Model reply was not a tool call; asking again", ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
      step--; continue;
    }
    if (!tcs.length) {   // gave up asking: accept clean text as the final answer
      const text = (msg.content || "").trim();
      const fin = { summary: /^<|ifm\|/.test(text) ? "" : text, problems: [] };
      trace.push({ tool: "finish", view: "Answer written", ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
      return { ok: !!fin.summary, final: fin, trace, state, usage, calls, finishedBy: "text" };
    }
    messages.push({ role: "assistant", content: msg.content || "", tool_calls: tcs });
    for (const tc of tcs) {
      const name = tc.function?.name; let args = {};
      try { args = JSON.parse(tc.function?.arguments || "{}"); } catch { args = null; }
      if (name === "finish" && args) {
        if (state.moved && !args.fixed_itinerary?.days?.length && !checkItinerary(state.moved.itin, data, { wheelchair: state.wheelchair }).summary.hard) args.fixed_itinerary = state.moved.itin;   // the moves were the whole fix
        // hard problems but no corrected plan: ask once for one (K2 sometimes describes the fix only in words)
        if (!args.fixed_itinerary?.days?.length && state.firstCheck?.summary.hard > 0 && !state.askedFix) {
          state.askedFix = true;
          trace.push({ tool: "recheck", view: "No corrected plan given; asking for one", ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
          messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ not_accepted: "The itinerary has hard problems. Call finish again with fixed_itinerary: all days, keeping every stop that was fine and changing only the broken ones." }) });
          continue;
        }
        // adapt: re-check the agent's own corrected itinerary; one revision round if it still has hard problems
        if (args.fixed_itinerary?.days?.length && state.firstCheck) args.fixed_itinerary = mergeDays(state.moved?.itin || state.firstCheck.itinerary, args.fixed_itinerary);
        // a moved stop must still be in the plan, on its new day
        if (state.moved && args.fixed_itinerary?.days?.length) {
          const at = (m, it) => (it.days || []).some(d => normDate(d.date) === normDate(state.moved.itin.days[m.to_day - 1].date) && d.stops.some(s => matchPlace(s.place || s.name, data)?.p.id === matchPlace(m.place, data)?.p.id));
          const lost = state.moved.moves.filter(m => !at(m, args.fixed_itinerary));
          if (lost.length && !state.askedMoves) {
            state.askedMoves = true;
            trace.push({ tool: "recheck", view: `${lost.map(m => m.place).join(", ")} was dropped; asking to keep it`, ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
            messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ not_accepted: `Keep ${lost.map(m => `${m.place} on day ${m.to_day}`).join(", ")}, as in itinerary_now. Call finish again.`, itinerary_now: state.moved.itin }) });
            continue;
          }
          // the fix of a moved stop is written by code, so it says what really happened
          const same = (x, m) => matchPlace(x, data)?.p.id === matchPlace(m.place, data)?.p.id, kept = state.moved.moves.filter(m => !lost.includes(m));
          args.problems = [...kept.map(({ day, place, problem, fix }) => ({ day, place, problem, fix })), ...(Array.isArray(args.problems) ? args.problems : []).filter(p => p && !kept.some(m => same(p.place, m)))];
        }
        if (args.fixed_itinerary?.days?.length && state.firstCheck) {
          const k = keepGood(state.moved?.itin || state.firstCheck.itinerary, args.fixed_itinerary, data, { wheelchair: state.wheelchair });
          if (k.back.length) { args.fixed_itinerary = k.itin; trace.push({ tool: "recheck", view: `Put back ${k.back.length} stop${k.back.length > 1 ? "s" : ""} that had no problem: ${k.back.join(", ")}`, ms: 0 }); onStep(trace.at(-1), trace); }
        }
        if (args.fixed_itinerary?.days?.length) {
          let rc = checkItinerary(args.fixed_itinerary, data, { wheelchair: state.wheelchair });
          if (state.best && state.best.hard < rc.summary.hard) {   // the model checked a better version itself: use that one
            args.fixed_itinerary = state.best.itinerary; rc = checkItinerary(args.fixed_itinerary, data, { wheelchair: state.wheelchair });
            trace.push({ tool: "recheck", view: "Used the best version the agent had already checked", ms: 0 }); onStep(trace.at(-1), trace);
          }
          const hard = rc.issues.filter(i => i.severity === "hard");
          state.fixCheck = rc;
          if (hard.length && !state.revised) {
            state.revised = true;
            trace.push({ tool: "recheck", view: `Re-checked the corrected plan: ${hard.length} problem${hard.length > 1 ? "s" : ""} left, revising`, ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
            messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ not_accepted: "Your corrected itinerary still has problems. Fix them and call finish again.", issues: hard.map(i => ({ day: i.day, place: i.stop, text: i.text })) }) });
            continue;
          }
          if (hard.some(h => h.kind === "outside_hours" || h.kind === "transfer")) {   // last resort: move times in code
            const rp = repairTimes(args.fixed_itinerary, data, { wheelchair: state.wheelchair });
            const rc2 = checkItinerary(rp.itin, data, { wheelchair: state.wheelchair });
            const hard2 = rc2.issues.filter(i => i.severity === "hard");
            if (rp.changes.length && hard2.length < hard.length) {
              args.fixed_itinerary = rp.itin; state.fixCheck = rc2; hard.splice(0, hard.length, ...hard2);
              trace.push({ tool: "recheck", view: `Moved ${rp.changes.length} time${rp.changes.length > 1 ? "s" : ""} into opening hours (${rp.changes.join("; ")})`, ms: 0 }); onStep(trace.at(-1), trace);
            }
          }
          trace.push({ tool: "recheck", view: hard.length ? `Re-checked the corrected plan: ${hard.length} problem${hard.length > 1 ? "s" : ""} still flagged` : "Re-checked the corrected plan: no problems", ms: 0 }); onStep(trace.at(-1), trace);
        }
        const g = groundFinal(args, messages);
        if (!String(g.final.summary || "").trim()) g.final.summary = codeSummary(state);   // K2 sometimes leaves it empty
        trace.push({ tool: "finish", view: g.dropped ? `Answer written (${g.dropped} unsupported detail${g.dropped > 1 ? "s" : ""} removed)` : "Answer written", ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
        return { ok: true, final: g.final, dropped: g.dropped, trace, state, usage, calls, finishedBy: "finish" };
      }
      let out;
      if (!tools[name] || !args) out = { result: { error: !args ? "arguments were not valid JSON" : `unknown tool ${name}` }, view: `Tool error (${name})` };
      else { try { out = tools[name](args); } catch (e) { out = { result: { error: String(e.message || e) }, view: `Tool error (${name})` }; } }
      trace.push({ tool: name, args, view: out.view, ms: Date.now() - t0 }); onStep(trace.at(-1), trace);
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(out.result).slice(0, 12000) });
    }
  }
  return { ok: false, final: null, trace, state, usage, calls, finishedBy: "max_steps" };
}
