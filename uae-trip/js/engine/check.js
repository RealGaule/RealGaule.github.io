// Rihla — itinerary checker. Pure (no DOM): checks any day-by-day itinerary against Rihla's data.
// Input:  { start?: "YYYY-MM-DD", days: [{ date?: "YYYY-MM-DD", stops: [{ name, start?: "HH:MM", end?: "HH:MM", type? }] }] }
// Output: { stops: [...matched], issues: [...], summary }
// Severity: "hard" = the plan does not work as written (closed, outside hours, impossible transfer);
//           "soft" = works but costly (midday heat outdoors, very long day); "info" = needs action (booking, dress).
// Every issue carries the evidence (hours, source url, last checked, confidence), so a person can verify it.

import { haversineKm } from "./geo.js";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LONG = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
const HOT = new Set([5, 6, 7, 8, 9]);
const TOL = 15;          // minutes of slack on opening hours
const MIN_STAY = 30;     // assumed minimum visit when only a start time is given
const BUFFER = 5;        // minutes of slack on transfers (drive times are free-flow, i.e. already optimistic)
const LATE = 15;         // a transfer short by more than this many minutes is "hard"; less is "tight" (soft)
const WALK_KM = 1;       // closer than this in a straight line: walking, not driving (Burj Khalifa → Dubai Fountain)
// OSRM is slower than TomTom's no-traffic time on long legs (median ratio 0.86 over 80 km, 0.92 for 30–80 km; E5, 300 legs).
// The checker needs a lower bound, so legs of 30 km or more are scaled by 0.85: then under 2% of legs exceed TomTom's fastest time by 15 min.
const LONG_KM = 30, LONG_F = 0.85;

export const toMin = s => {   // "09:30", "9.30 am", "2:15 PM", "2027-11-08T09:30:00+04:00", "2027-11-08 14:00"
  if (typeof s !== "string") return null;
  const m = s.trim().match(/(?:^|[T\s])(\d{1,2})[:.](\d{2})(?::\d{2})?(?:\.\d+)?\s*(am|pm)?\s*(?:Z|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  let h = +m[1]; const mm = +m[2], ap = m[3]?.toLowerCase();
  if (h > 29 || mm > 59) return null;   // data uses 25:00 for 1 am closing
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h * 60 + mm;
};
export const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// "2027-07-07", "2027‑07‑07 (Wednesday)" (non-ASCII hyphens), "Tuesday, 9 February 2027", "February 9, 2027", "2027-11-08T09:30:00+04:00"
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const isoOf = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
export function normDate(s) {
  if (!s) return null;
  const t = String(s).replace(/[\u2010-\u2015\u2212]/g, "-");
  let m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoOf(+m[1], +m[2], +m[3]);
  m = t.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/);
  if (m && MON[m[2].slice(0, 3).toLowerCase()]) return isoOf(+m[3], MON[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = t.match(/([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (m && MON[m[1].slice(0, 3).toLowerCase()]) return isoOf(+m[3], MON[m[1].slice(0, 3).toLowerCase()], +m[2]);
  return null;
}
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const dowOf = iso => DAYS[new Date(iso + "T12:00:00Z").getUTCDay()];

// ------------------------------------------------------------------ place matching
export const GENERIC = new Set(["aquarium", "area", "art", "arts", "bay", "beach", "big", "boat", "camel", "castle", "center", "centre", "city", "club", "corniche", "creek", "crossing", "cruise", "cultural", "culture", "dam", "deck", "desert", "dhow", "district", "evening", "fort", "fortress", "gallery", "garden", "grand", "great", "guided", "heritage", "hike", "hotel", "house", "island", "lake", "mall", "marina", "market", "morning", "mosque", "mountain", "museum", "national", "new", "night", "observation", "old", "palace", "park", "pool", "promenade", "resort", "ride", "road", "safari", "show", "sky", "souk", "souq", "spa", "square", "station", "street", "sunset", "theme", "top", "tour", "tower", "trail", "view", "viewpoint", "village", "wadi", "walk", "water", "waterfront", "waterpark", "world", "zoo"]);   // travel words that do not identify a place on their own
const STOP = new Set(["the", "a", "an", "of", "at", "in", "on", "and", "to", "for", "with", "by", "al", "el", "visit", "tour", "trip", "experience"]);
const EMIRATE = { dubai: "dubai", abu: "abu-dhabi", dhabi: "abu-dhabi", sharjah: "sharjah", ajman: "ajman", fujairah: "fujairah", ras: "ras-al-khaimah", khaimah: "ras-al-khaimah", umm: "umm-al-quwain", quwain: "umm-al-quwain", ain: "abu-dhabi" };
// City-level regions (Al Ain is its own, though it is in Abu Dhabi emirate). A stop that names a city can only match a place there.
const REGION_WORDS = [[/\bal ain\b/, "ain"], [/\babu dhabi\b/, "auh"], [/\bdubai\b|\bhatta\b/, "dxb"], [/\bsharjah\b|\bkhor fakkan\b|\bkalba\b/, "shj"],
  [/\bajman\b/, "ajm"], [/\bumm al quwain\b|\bquwain\b/, "uaq"], [/\bras al khaimah\b|\bkhaimah\b|\brak\b/, "rak"], [/\bfujairah\b|\bfujairh\b|\bdibba\b/, "fuj"]];
const regionsOf = text => { const t = norm(text); return new Set(REGION_WORDS.filter(([re]) => re.test(t)).map(([, r]) => r)); };
const regionOf = p => p.id.split("-")[0];
// a morning safari is not the evening-safari record
const TIME_WORDS = [/\b(morning|sunrise|breakfast)\b/i, /\b(evening|night|sunset|dinner|overnight)\b/i];
const timeClash = (name, text) => TIME_WORDS.some((re, i) => re.test(name) && !re.test(text) && TIME_WORDS[1 - i].test(text));
const regionOK = (p, regs) => !regs.size || regs.has(regionOf(p)) || (regionOf(p) === "ain" && regs.has("auh"));
const norm = s => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’`]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const stem = w => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const words = s => norm(s).split(" ").filter(Boolean).map(stem);
const seqOf = s => words(s).filter(w => !STOP.has(w));                         // keyword sequence (emirate names kept)
const looseOf = s => seqOf(s).filter(w => !EMIRATE[w] && w !== "uae");          // without emirate names
const short = n => String(n).split(/\s[—–-]\s|\s\(/)[0].trim();
const headOf = s => String(s).split(/\s[—–-]\s|\(|:|\*\*|\s\+\s|\/|,/)[0];

function variants(p) {
  const out = new Set([short(p.name), ...(p.aliases || [])]);
  const par = p.name.match(/\(([^)]*)\)/);                       // "Lost Chambers Aquarium (now Lost World Aquarium)"
  if (par) for (const part of par[1].split(/[\/,;]| or | and /)) {
    const t = part.replace(/^\s*(now|formerly|aka|also|incl\.?|including)\s+/i, "").trim();
    if (/^[A-Z]/.test(t) && looseOf(t).length >= 2) out.add(t);
  }
  return [...out];
}
function index(data) {
  if (data._checkIndex) return data._checkIndex;
  const df = new Map(), entries = [];
  for (const p of data.pois) {
    const vs = variants(p).map(v => ({ full: norm(v), seq: seqOf(v), loose: looseOf(v) })).filter(v => v.loose.length);
    const kw = new Set(vs.flatMap(v => v.loose));
    entries.push({ p, vs, kw, full: new Set([norm(p.name), ...vs.map(v => v.full)]) });
    for (const w of kw) df.set(w, (df.get(w) || 0) + 1);
  }
  const idf = w => Math.log(1 + data.pois.length / (df.get(w) || 0.5));
  return (data._checkIndex = { entries, idf });
}
const contains = (hay, needle) => { outer: for (let i = 0; i + needle.length <= hay.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return true; } return false; };
const BAG = 7;   // names with this much distinctive information (sum of idf of non-generic words) may match in any word order
// A: the whole name as a phrase (it needs at least one distinctive word);
// B: a name made only of generic words counts only next to its emirate ("Abu Dhabi Corniche");
// C: two or more distinctive words, all present in any order ("Hatta kayaking ... Hatta Dam").
function phraseCands(text, entries, idf, regs) {
  const seq = seqOf(text), loose = looseOf(text), bag = new Set(loose), here = regionsOf(text);
  const out = [];
  for (const e of entries) for (const v of e.vs) {
    if (timeClash(e.p.name, text)) continue;
    const dist = v.loose.filter(w => !GENERIC.has(w));
    const dspec = dist.reduce((s, w) => s + idf(w), 0), full = v.loose.reduce((s, w) => s + idf(w), 0);
    // a one-word name left after removing its city ("Al Ain Oasis" → "oasis", "The Foundation Abu Dhabi" → "foundation") needs the city too (rule B)
    const cityBound = v.seq.length > v.loose.length && v.loose.length === 1;
    if (dist.length && !cityBound && contains(loose, v.loose)) out.push({ p: e.p, spec: full + 1 });
    else if (v.seq.length > v.loose.length && contains(seq, v.seq)) out.push({ p: e.p, spec: full + 1 });
    // C: a name made only of travel words counts next to its own city, in a short text ("Corniche, Abu Dhabi"), not inside a description
    else if (!dist.length && here.has(regionOf(e.p)) && loose.length <= v.loose.length + 1 && contains(loose, v.loose)) out.push({ p: e.p, spec: full + 0.5 });
    else if (dspec >= BAG && dist.every(w => bag.has(w))) out.push({ p: e.p, spec: dspec });
  }
  return out.filter(c => regionOK(c.p, regs));   // a stop in another city is not this place, even if nothing else matches
}
function pick(cands, text, near, data) {
  if (!cands.length) return null;
  const top = Math.max(...cands.map(c => c.spec));
  let u = [...new Map(cands.filter(c => c.spec >= top - 0.01).map(c => [c.p.id, c])).values()];
  if (u.length > 1) {   // tie: the city named in the text (strictly), then the place nearest the previous stop
    const regs = regionsOf(text);
    const inReg = u.filter(c => regs.has(regionOf(c.p)));
    if (inReg.length) u = inReg;
  }
  if (u.length > 1 && near && data.geo) u.sort((x, y) => { try { return data.geo.drive(near, x.p.id).km - data.geo.drive(near, y.p.id).km; } catch { return 0; } });
  return u.length === 1 || near ? u[0].p : null;
}

// Returns { p, score, strength } or null. strength: "exact" | "head" (name at the start of the text) | "weak" (only in the description).
export function matchPlace(name, data, { near = null } = {}) {
  const memo = (data._matchMemo ||= new Map()), key = `${name}|${near || ""}`;   // the fixer checks many versions of one plan
  if (!memo.has(key)) { if (memo.size > 5000) memo.clear(); memo.set(key, findPlace(name, data, near)); }
  return memo.get(key);
}
function findPlace(name, data, near) {
  const { entries, idf } = index(data);
  const n = norm(name);
  if (!n) return null;
  const regs = regionsOf(name);   // from the whole text: "Sheikh Zayed Mosque – Fujairah" is not the Abu Dhabi mosque
  for (const e of entries) if ((e.full.has(n) || e.full.has(norm(short(name)))) && regionOK(e.p, regs) && !timeClash(e.p.name, name)) return { p: e.p, score: 1, strength: "exact" };
  const head = headOf(name);
  let p = pick(phraseCands(head, entries, idf, regs), head, near, data);
  if (p) return { p, score: 0.9, strength: "head" };
  p = pick(phraseCands(name, entries, idf, regs), name, near, data);
  if (p) return { p, score: 0.6, strength: "weak" };
  return null;
}

// ------------------------------------------------------------------ hours
function intervals(p, dow) {
  const h = p.hours?.[dow];
  if (h === undefined || h === null) return { iv: null };          // unknown: no hours check
  if (h === "24h") return { iv: [[0, 1440 * 2]] };
  return { iv: h.map(([a, b]) => { const s = toMin(a), e0 = toMin(b); return [s, e0 <= s ? e0 + 1440 : e0]; }) };
}
// opening intervals (minutes) of a place on a date, or null if unknown
export const openIntervals = (p, isoDate) => intervals(p, dowOf(isoDate)).iv;
const fmtIv = iv => iv.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(", ");

function evidence(p) {
  const src = (p.sources || [])[0];
  return { place: p.name, id: p.id, confidence: p.confidence, last_checked: p.last_checked, source: src?.url || p.url || null, note: p.hours_note || "" };
}

// ------------------------------------------------------------------ the check
// A traveler who uses a wheelchair (said anywhere in their text): turns on the step-free checks.
export const WHEELCHAIR_RE = /\b(wheel ?chairs?|step[- ]free|mobility scooter|reduced mobility|can(no|')t (walk far|climb stairs))\b/i;

export function checkItinerary(itin, data, { geo = data.geo, wheelchair = !!itin.wheelchair, today = new Date().toISOString().slice(0, 10), bridge = false } = {}) {   // bridge: drives are counted across a stop we do not know
  const issues = [], stops = [];
  const start = normDate(itin.start) || normDate(itin.days?.[0]?.date) || null;
  let shifted = 0;
  let strength = null, idx = null;   // idx: position of the stop in its day (names can repeat)
  const add = (sev, kind, day, stop, text, p, extra = {}) => issues.push({ severity: sev, kind, day, stop, text, idx, ...(p ? { evidence: evidence(p), match: strength } : {}), ...extra });
  let unmatched = 0, visits = 0;

  (itin.days || []).forEach((d, di) => {
    let date = normDate(d.date) || (start ? addDays(start, di) : null);
    // a trip is in the future: a date in the past means the year is wrong (LLMs often write last year's); check the next one
    if (date && today && date < today) { let y = +date.slice(0, 4), g = 0; while (`${y}${date.slice(4)}` < today && g++ < 3) y++; date = `${y}${date.slice(4)}`; shifted++; }
    const dow = date ? dowOf(date) : null, month = date ? +date.slice(5, 7) : null;
    const items = (d.stops || []).filter(s => (s.type || "visit") === "visit");
    let prev = null, first = null, last = null, prevId = null;
    items.forEach((s, si) => {
      visits++; idx = d.stops.indexOf(s);
      const m = matchPlace(s.place || s.name, data, { near: prevId });
      const st = toMin(s.start), en0 = toMin(s.end);
      const en = st !== null && en0 !== null ? (en0 <= st ? en0 + 1440 : en0) : null;
      const label = s.place || s.name;
      const rec = { day: di + 1, date, name: label, start: s.start || null, end: s.end || null, id: m?.p.id || null, match: m?.strength || null };
      stops.push(rec);
      if (st !== null) { first = first ?? st; last = Math.max(last ?? 0, en ?? st + MIN_STAY); }
      if (!m) { unmatched++; if (!bridge) prev = null; return; }
      const p = m.p; prevId = p.id; strength = m.strength;
      // step-free access, only when the traveler said they use a wheelchair (Rihla's access data is not sourced per place: never "hard")
      if (wheelchair && p.wheelchair === "no") add("soft", "step_free", di + 1, label, `Rihla's data lists ${p.name} as not step-free. Check access with the venue before you go.`, p);
      else if (wheelchair && p.wheelchair !== "yes") add("info", "step_free", di + 1, label, `${p.name} is ${p.wheelchair === "partial" ? "only partly step-free" : "missing step-free access information"} in Rihla's data.`, p);

      // status and season
      if (p.status === "permanently_closed") add("hard", "closed_permanently", di + 1, label, `${p.name} has closed permanently.`, p);
      else if (p.status === "temporarily_closed") {
        // a closure is certain only inside its announced window, or (no date announced) within 90 days of our last check
        const horizon = p.closed_until || addDays(p.last_checked || "2000-01-01", 90);
        if (!date || date < horizon) add("hard", "closed_temporarily", di + 1, label, `${p.name} is temporarily closed${p.closed_until ? ` (expected to reopen around ${p.closed_until.slice(0, 7)})` : ""}.`, p);
        else add("soft", "closed_risk", di + 1, label, `${p.name} was closed when last checked (${p.last_checked}) and no reopening date was announced; it may still be closed on ${date}.`, p);
      }
      else if (p.status === "opening_soon") add("hard", "not_open_yet", di + 1, label, `${p.name} has not opened yet.`, p);
      else if (month && p.months_open && !p.months_open.includes(month)) add("hard", "out_of_season", di + 1, label, `${p.name} is not open in ${new Date(Date.UTC(2000, month - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })}.`, p);
      else if (dow) {
        // weekly closing day and hours
        const { iv } = intervals(p, dow);
        if (iv && iv.length === 0) add("hard", "closed_day", di + 1, label, `${p.name} is closed on ${DAY_LONG[dow]}s.`, p, { date });
        else if (iv && st !== null) {
          const e = en ?? st + Math.min(MIN_STAY, p.duration_min || MIN_STAY);
          const fits = iv.some(([a, b]) => st >= a - TOL && e <= b + TOL);
          // minutes of the stop inside the best opening interval (with the tolerance), and minutes lost
          const inside = Math.max(0, ...iv.map(([a, b]) => Math.min(e, b + TOL) - Math.max(st, a - TOL)));
          const lost = Math.max(0, e - st - inside);
          const when = `the plan has ${hhmm(st)}${en !== null ? "–" + hhmm(en) : ""}`;
          if (p.schedule === "shows") {   // a show venue: being there for any show is enough
            if (!inside) add("soft", "no_show", di + 1, label, `No show at ${p.name} during this stop: shows run ${fmtIv(iv)} on ${DAY_LONG[dow]}s; ${when}.`, p, { date });
          } else if (!fits) {
            const early = iv.every(([a]) => st < a - TOL);
            const txt = `${p.name} is open ${fmtIv(iv)} on ${DAY_LONG[dow]}s; ${when}${early ? " (before it opens)" : ""}.`;
            if (!inside || lost >= 45) add("hard", "outside_hours", di + 1, label, txt, p, { date, lost_min: lost });
            else add("soft", "partly_outside", di + 1, label, txt.replace(/\.$/, `, so about ${lost} min of the visit falls outside opening hours.`), p, { date, lost_min: lost });
          }
        }
      }
      // midday heat outdoors
      if (month && HOT.has(month) && p.setting === "outdoor" && st !== null) {
        const e = en ?? st + (p.duration_min || 60);
        if (st < 16 * 60 && e > 11 * 60) add("soft", "midday_heat", di + 1, label, `${p.name} is outdoors between 11:00 and 16:00 in ${["", "", "", "", "", "May", "June", "July", "August", "September"][month]}, when it is usually over 38 °C.`, p);
      }
      if (p.booking === "required") add("info", "book_ahead", di + 1, label, `${p.name} must be booked in advance.`, p);
      if (p.dress_code) add("info", "dress_code", di + 1, label, `${p.name}: ${p.dress_code}`, p);

      // transfer from the previous checked stop
      if (prev && st !== null && prev.end !== null && geo) {
        try {
          const a = geo.point(prev.id), b = geo.point(p.id);
          const crow = a && b ? haversineKm(a, b) : null;
          const walk = crow !== null && crow < WALK_KM;
          let dr = walk ? { min: Math.max(3, Math.round(crow * 1.3 / 4.8 * 60)), km: crow * 1.3 } : geo.drive(prev.id, p.id);
          if (!walk && dr.km >= LONG_KM) dr = { ...dr, min: Math.round(dr.min * LONG_F) };
          const gap = st - prev.end, short = dr.min - Math.max(0, gap);
          rec.travel = { from: prev.name, leave: prev.end, min: dr.min, km: Math.round(dr.km * 10) / 10, gap, walk, late: Math.max(0, short) };   // for the timeline view
          const how = walk ? `a ${dr.min}-minute walk` : `about ${dr.min} min by car (${Math.round(dr.km)} km) without traffic`;
          if (short > LATE) add("hard", "transfer", di + 1, label, `From ${prev.name} to ${p.name} is ${how}; the plan allows ${Math.max(0, gap)} min.`, p, { need_min: dr.min, gap_min: gap, km: dr.km, walk });
          else if (short > BUFFER) add("soft", "tight_transfer", di + 1, label, `From ${prev.name} to ${p.name} is ${how}; the plan allows ${Math.max(0, gap)} min, so you would arrive about ${short} min late.`, p, { need_min: dr.min, gap_min: gap, km: dr.km, walk });
        } catch { /* point unknown to the matrix */ }
      }
      prev = { id: p.id, name: p.name, end: st !== null ? (en ?? st + Math.min(MIN_STAY, p.duration_min || MIN_STAY)) : null };
    });
    idx = null;
    // two stops at the same time (a warning: a stop inside a longer one next door, e.g. the aquarium in the mall, is fine)
    const timed = stops.filter(x => x.day === di + 1 && x.id).map(x => { const a = toMin(x.start), b = toMin(x.end); return a === null || b === null ? null : { x, a, b: b <= a ? b + 1440 : b }; }).filter(Boolean).sort((p, q) => p.a - q.a || q.b - p.b);
    for (let j = 1; j < timed.length; j++) {
      const q = timed[j], c = timed.slice(0, j).find(t => t.x.id !== q.x.id && Math.min(t.b, q.b) - q.a > TOL);
      if (!c) continue;
      let near = false;
      try { const u = geo.point(c.x.id), v = geo.point(q.x.id); near = !!u && !!v && haversineKm(u, v) < WALK_KM; } catch { /* no point */ }
      if (near && q.b <= c.b) continue;
      strength = q.x.match;
      add("soft", "overlap", di + 1, q.x.name, `${q.x.name} (${q.x.start}–${q.x.end}) overlaps ${c.x.name} (${c.x.start}–${c.x.end}).`, data.poisById?.get(q.x.id) || null);
    }
    if (first !== null && last !== null && last - first > 13 * 60) add("soft", "long_day", di + 1, null, `Day ${di + 1} runs ${Math.round((last - first) / 60)} hours from first to last stop.`, null);
  });

  if (shifted) add("info", "date_past", null, null, `Some dates in the itinerary are in the past, so the year looks wrong; they were checked as the next year.`, null);
  const count = sev => issues.filter(i => i.severity === sev).length;
  const summary = {
    visits, checked: visits - unmatched, unmatched,
    hard: count("hard"), soft: count("soft"), info: count("info"),
    hard_confirmed: issues.filter(i => i.severity === "hard" && i.evidence?.confidence !== "low" && i.match !== "weak").length,
    weak: stops.filter(x => x.match === "weak").length,
    kinds: issues.reduce((o, i) => ((o[i.kind] = (o[i.kind] || 0) + 1), o), {}),
  };
  return { stops, issues, summary };
}
