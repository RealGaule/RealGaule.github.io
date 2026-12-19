// Rihla — itinerary checker. Pure (no DOM): checks any day-by-day itinerary against Rihla's data.
// Input:  { start?: "YYYY-MM-DD", days: [{ date?: "YYYY-MM-DD", stops: [{ name, start?: "HH:MM", end?: "HH:MM", type? }] }] }
// Output: { stops: [...matched], issues: [...], summary }
// Severity: "hard" = the plan does not work as written (closed, outside hours, impossible transfer);
//           "soft" = works but costly (midday heat outdoors, very long day); "info" = needs action (booking, dress).
// Every issue carries the evidence (hours, source url, last checked, confidence), so a person can verify it.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LONG = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
const HOT = new Set([5, 6, 7, 8, 9]);
const TOL = 15;          // minutes of slack on opening hours
const MIN_STAY = 30;     // assumed minimum visit when only a start time is given
const BUFFER = 5;        // minutes of slack on transfers (drive times are free-flow, i.e. already optimistic)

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
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const dowOf = iso => DAYS[new Date(iso + "T12:00:00Z").getUTCDay()];

// ------------------------------------------------------------------ place matching
export const GENERIC = new Set(["aquarium", "area", "art", "arts", "bay", "beach", "big", "boat", "camel", "castle", "center", "centre", "city", "club", "corniche", "creek", "crossing", "cruise", "cultural", "culture", "dam", "deck", "desert", "dhow", "district", "evening", "fort", "fortress", "gallery", "garden", "grand", "great", "guided", "heritage", "hike", "hotel", "house", "island", "lake", "mall", "marina", "market", "morning", "mosque", "mountain", "museum", "national", "new", "night", "observation", "old", "palace", "park", "pool", "promenade", "resort", "ride", "road", "safari", "show", "sky", "souk", "souq", "spa", "square", "station", "street", "sunset", "theme", "top", "tour", "tower", "trail", "view", "viewpoint", "village", "wadi", "walk", "water", "waterfront", "waterpark", "world", "zoo"]);   // travel words that do not identify a place on their own
const STOP = new Set(["the", "a", "an", "of", "at", "in", "on", "and", "to", "for", "with", "by", "al", "el", "visit", "tour", "trip", "experience"]);
const EMIRATE = { dubai: "dubai", abu: "abu-dhabi", dhabi: "abu-dhabi", sharjah: "sharjah", ajman: "ajman", fujairah: "fujairah", ras: "ras-al-khaimah", khaimah: "ras-al-khaimah", umm: "umm-al-quwain", quwain: "umm-al-quwain", ain: "abu-dhabi" };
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
function phraseCands(text, entries, idf) {
  const seq = seqOf(text), loose = looseOf(text), bag = new Set(loose);
  const em = new Set(words(text).map(w => EMIRATE[w]).filter(Boolean));
  const out = [];
  for (const e of entries) for (const v of e.vs) {
    const dist = v.loose.filter(w => !GENERIC.has(w));
    const dspec = dist.reduce((s, w) => s + idf(w), 0), full = v.loose.reduce((s, w) => s + idf(w), 0);
    if (dist.length && contains(loose, v.loose)) out.push({ p: e.p, spec: full + 1 });
    else if (v.seq.length > v.loose.length && contains(seq, v.seq)) out.push({ p: e.p, spec: full + 1 });
    else if (!dist.length && em.has(e.p.emirate) && contains(loose, v.loose)) out.push({ p: e.p, spec: full + 0.5 });
    else if (dspec >= BAG && dist.every(w => bag.has(w))) out.push({ p: e.p, spec: dspec });
  }
  if (em.size) { const inEm = out.filter(c => em.has(c.p.emirate)); if (inEm.length) return inEm; }
  return out;
}
function pick(cands, text, near, data) {
  if (!cands.length) return null;
  const top = Math.max(...cands.map(c => c.spec));
  let u = [...new Map(cands.filter(c => c.spec >= top - 0.01).map(c => [c.p.id, c])).values()];
  if (u.length > 1) {   // tie: the emirate named in the text, then the place nearest the previous stop
    const em = new Set(words(text).map(w => EMIRATE[w]).filter(Boolean));
    const inEm = u.filter(c => em.has(c.p.emirate));
    if (inEm.length) u = inEm;
  }
  if (u.length > 1 && near && data.geo) u.sort((x, y) => { try { return data.geo.drive(near, x.p.id).km - data.geo.drive(near, y.p.id).km; } catch { return 0; } });
  return u.length === 1 || near ? u[0].p : null;
}

// Returns { p, score, strength } or null. strength: "exact" | "head" (name at the start of the text) | "weak" (only in the description).
export function matchPlace(name, data, { near = null } = {}) {
  const { entries, idf } = index(data);
  const n = norm(name);
  if (!n) return null;
  for (const e of entries) if (e.full.has(n) || e.full.has(norm(short(name)))) return { p: e.p, score: 1, strength: "exact" };
  const head = headOf(name);
  let p = pick(phraseCands(head, entries, idf), head, near, data);
  if (p) return { p, score: 0.9, strength: "head" };
  p = pick(phraseCands(name, entries, idf), name, near, data);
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
const fmtIv = iv => iv.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(", ");

function evidence(p) {
  const src = (p.sources || [])[0];
  return { place: p.name, id: p.id, confidence: p.confidence, last_checked: p.last_checked, source: src?.url || p.url || null, note: p.hours_note || "" };
}

// ------------------------------------------------------------------ the check
export function checkItinerary(itin, data, { geo = data.geo } = {}) {
  const issues = [], stops = [];
  const start = itin.start || itin.days?.[0]?.date || null;
  let strength = null;
  const add = (sev, kind, day, stop, text, p, extra = {}) => issues.push({ severity: sev, kind, day, stop, text, ...(p ? { evidence: evidence(p), match: strength } : {}), ...extra });
  let unmatched = 0, visits = 0;

  (itin.days || []).forEach((d, di) => {
    const date = d.date || (start ? addDays(start, di) : null);
    const dow = date ? dowOf(date) : null, month = date ? +date.slice(5, 7) : null;
    const items = (d.stops || []).filter(s => (s.type || "visit") === "visit");
    let prev = null, first = null, last = null, prevId = null;
    items.forEach((s, si) => {
      visits++;
      const m = matchPlace(s.place || s.name, data, { near: prevId });
      const st = toMin(s.start), en0 = toMin(s.end);
      const en = st !== null && en0 !== null ? (en0 <= st ? en0 + 1440 : en0) : null;
      const label = s.place || s.name;
      const rec = { day: di + 1, date, name: label, start: s.start || null, end: s.end || null, id: m?.p.id || null, match: m?.strength || null };
      stops.push(rec);
      if (st !== null) { first = first ?? st; last = Math.max(last ?? 0, en ?? st + MIN_STAY); }
      if (!m) { unmatched++; prev = null; return; }
      const p = m.p; prevId = p.id; strength = m.strength;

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
          if (!fits) {
            const early = iv.every(([a]) => st < a - TOL);
            add("hard", "outside_hours", di + 1, label, `${p.name} is open ${fmtIv(iv)} on ${DAY_LONG[dow]}s; the plan has ${hhmm(st)}${en !== null ? "–" + hhmm(en) : ""}${early ? " (before it opens)" : ""}.`, p, { date });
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
          const dr = geo.drive(prev.id, p.id);
          const gap = st - prev.end;
          if (dr.km >= 1 && gap + BUFFER < dr.min) add("hard", "transfer", di + 1, label, `From ${prev.name} to ${p.name} is about ${dr.min} min by car (${Math.round(dr.km)} km) without traffic; the plan allows ${Math.max(0, gap)} min.`, p, { need_min: dr.min, gap_min: gap, km: dr.km });
        } catch { /* point unknown to the matrix */ }
      }
      prev = { id: p.id, name: p.name, end: st !== null ? (en ?? st + Math.min(MIN_STAY, p.duration_min || MIN_STAY)) : null };
    });
    if (first !== null && last !== null && last - first > 13 * 60) add("soft", "long_day", di + 1, null, `Day ${di + 1} runs ${Math.round((last - first) / 60)} hours from first to last stop.`, null);
  });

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
