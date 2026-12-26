// Rihla — the assistant's logic, without any DOM (so it can be tested in node).
//   route():     is a message a question, a trip description ("fill") or a change to the open plan ("edit")?
//   retrieve():  the checked records a question needs (places, restaurants, areas, climate, rules, transport),
//                found with BM25 over Rihla's own data; K2 answers from these and nothing else.
//   tripContext(): the traveller's current settings and plan, in words.
//   ground():    drops sentences whose clock times or prices do not appear in what K2 was given.
//   localAnswer(): a plain answer straight from the records, for when K2 is offline or over its daily limit.
//   nudge():     the teaser line and the quick questions for the part of the site the traveller is on.
import { parseLayover, dateIn } from "./layover.js";
import { DIMENSIONS } from "./dims.js";
import * as W from "./wizard-map.js";

const EMIRATE = { dubai: "Dubai", "abu-dhabi": "Abu Dhabi", sharjah: "Sharjah", ajman: "Ajman", "umm-al-quwain": "Umm Al Quwain",
  "ras-al-khaimah": "Ras Al Khaimah", fujairah: "Fujairah" };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_RE = new RegExp(`\\b(${MONTHS.join("|")}|${MON.map(m => m.toLowerCase()).join("|")})\\b`, "i");
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const shortName = n => String(n).split(/\s[—–-]\s|\s\(/)[0].trim();

// ------------------------------------------------------------------ routing
const Q_START = /^(what|what's|whats|which|when|where|who|why|how|is|are|was|do|does|did|can i|can we|could i|could we|should|shall|will|would i|would we|any|tell me|recommend|suggest|explain|compare|difference)\b/;
const EDIT_VERB = /\b(swap|replace|remove|drop|add|move|switch|change|put|cut|take out|get rid of|skip|instead|lighter|busier|less busy|more relaxed|more time|shorter|fewer|more stops|another)\b/;
const EDIT_TARGET = /\b(day\s*\d+|first day|last day|morning|afternoon|evening|stop|stops|plan|itinerary|this|that|it)\b/;
const COMMAND = /^(please\s+)?((can|could|would|will) you\s+(please\s+)?)?(make|swap|replace|remove|drop|add|move|switch|change|put|cut|take|get rid|skip|give|lighten|shorten|plan|set|fill|build|use)\b/;
const TRIP_SIGNS = [
  /\b\d+\s*(-|to)?\s*\d*\s*(days?|nights?|weeks?)\b|\ba (week|weekend|fortnight)\b/,
  MONTH_RE,
  /\b(with (my|our)|we are|we're|i'm|i am|my (wife|husband|partner|kids|children|son|daughter|parents|mum|mom|dad|family|friends|girlfriend|boyfriend)|family|kids|children|toddler|baby|couple|honeymoon|solo|friends|parents|grandparents|wheelchair|elderly)\b/,
  /\b(budget|luxury|cheap|splurge|mid-range|upscale|backpack)\b/,
  /\b(we|i) (love|like|enjoy|want|prefer|hate|don't like)\b|\b(love|loves|into|interested in)\b/,
  /\b(fly(ing)? (in|into|to)|land(ing)? (in|at)|arriv(e|ing)|flight)\b/,
  /\b(trip|holiday|vacation|visit(ing)?|travel(l?ing)?)\b/,
];

export function tripSigns(text) {
  const t = String(text).toLowerCase();
  return TRIP_SIGNS.filter(re => re.test(t)).length;
}

// A pasted itinerary: several lines, several clock times, or day headings.
export function looksLikeItinerary(text) {
  const s = String(text || "");
  const lines = s.split(/\n/).filter(l => l.trim()).length;
  const times = (s.match(/\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s?(am|pm)\b/gi) || []).length;
  const days = (s.match(/\b(day\s*\d+|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi) || []).length;
  return (lines >= 3 && times >= 3) || (times >= 4) || (lines >= 4 && days >= 2);
}

// ctx: { planOpen: bool }. Returns "ask" | "fill" | "edit" | "check".
export function route(text, ctx = {}) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return "ask";
  if (looksLikeItinerary(text)) return "check";
  if (parseLayover(text, "2026-01-01")) return "ask";          // hours between two flights: answered with a timed loop, not a trip
  const question = /\?\s*$/.test(t) || Q_START.test(t);
  const command = COMMAND.test(t);
  if (ctx.planOpen && EDIT_VERB.test(t) && (command || !question) && (EDIT_TARGET.test(t) || command)) return "edit";
  const signs = tripSigns(t);
  if (command && /\b(plan|set|fill|build)\b/.test(t) && signs >= 1) return "fill";
  if (!question && signs >= 2) return "fill";
  if (!question && signs >= 1 && (!ctx.planOpen || t.split(/\s+/).length >= 8)) return "fill";
  if (!ctx.planOpen && question && signs >= 2 && /\b(itinerary|plan|trip|route)\b/.test(t) && /\d+[- ](days?|nights?)|\b(a|one|two) weeks?\b/.test(t)) return "fill";
  return "ask";
}

// ------------------------------------------------------------------ retrieval (BM25)
const STOP = new Set(("a an the is are was were be been am to of in on at for and or but with without what whats which when where who why how " +
  "do does did can could should shall will would i we you me us my our your it its this that these those there here any some " +
  "about from by as if into than then so too very just also get go going visit visiting see seeing place places thing things " +
  "good best nice great worth really much many more most less me tell please know need want like uae emirates trip " +
  "open opened opening closed close hours hour time times ticket tickets price prices cost costs entry fee fees everything anything " +
  "mon tue wed thu fri sat sun monday tuesday wednesday thursday friday saturday sunday today tomorrow tonight").split(" "));
const SYN = {
  waterpark: "themepark rides", rides: "themepark", rollercoaster: "themepark", theme: "themepark",
  hike: "mountain hiking trail", hiking: "mountain trail", trek: "mountain hiking", wadi: "mountain nature",
  dune: "desert dunes", dunes: "desert", safari: "desert", bashing: "desert", camel: "desert camels", sandboard: "desert",
  souq: "souk market", souk: "souq market", bazaar: "souk market", market: "souk", mall: "shopping", malls: "shopping",
  art: "museum gallery", gallery: "museum art", history: "culture heritage museum", historic: "culture heritage", heritage: "culture",
  old: "heritage culture", swim: "beach", swimming: "beach", snorkel: "beach", snorkelling: "beach", diving: "beach",
  sunset: "viewpoint photo", view: "viewpoint photo", views: "viewpoint photo", skyline: "viewpoint landmark", instagram: "photo",
  eat: "food restaurant", dinner: "food restaurant", lunch: "food restaurant", breakfast: "food restaurant", brunch: "food restaurant",
  restaurant: "food", restaurants: "food", cuisine: "food", emirati: "emirati local", wildlife: "nature animals", birds: "nature flamingos",
  flamingo: "nature flamingos", mangrove: "nature mangroves", mangroves: "nature", kayak: "adventure mangroves", zipline: "adventure",
  bar: "nightlife", bars: "nightlife", club: "nightlife", party: "nightlife", mosque: "mosque culture", mosques: "mosque culture",
  tower: "landmark", burj: "burj landmark", hotel: "stay area", hotels: "stay area", stay: "area", neighbourhood: "area", neighborhood: "area",
};
const stem = w => (w.length > 4 && /(ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w);
export function tokens(text, { expand = false } = {}) {
  const raw = String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w));
  const out = [];
  for (const w of raw) { out.push(stem(w)); if (expand && SYN[w]) for (const s of SYN[w].split(" ")) out.push(stem(s)); }
  return out;
}

const TAG_WORDS = { landmark: "landmark icon", culture: "culture heritage", museum: "museum", desert: "desert dunes", mountain: "mountain",
  beach: "beach sea swim", shopping: "shopping", food: "food", themepark: "themepark rides", nightlife: "nightlife", nature: "nature",
  photo: "photo viewpoint", adventure: "adventure", luxury: "luxury" };

function makeIndex(docs) {
  const tf = docs.map(d => { const m = new Map(); for (const w of d.words) m.set(w, (m.get(w) || 0) + 1); return m; });
  const df = new Map();
  for (const m of tf) for (const w of m.keys()) df.set(w, (df.get(w) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.words.length, 0) / Math.max(1, docs.length);
  return { docs, tf, df, avg, n: docs.length };
}
function bm25(ix, q) {
  const k1 = 1.2, b = 0.75;
  return ix.docs.map((d, i) => {
    let s = 0;
    for (const w of q) {
      const f = ix.tf[i].get(w); if (!f) continue;
      const idf = Math.log(1 + (ix.n - ix.df.get(w) + 0.5) / (ix.df.get(w) + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.words.length / ix.avg));
    }
    return s;
  });
}

const cache = new WeakMap();
function indexes(data) {
  if (cache.has(data)) return cache.get(data);
  const rep = (s, n) => Array(n).fill(s).join(" ");
  const pois = makeIndex(data.pois.map(p => ({ p, words: tokens([
    rep(shortName(p.name), 3), rep(p.category, 2), EMIRATE[p.emirate] || "",
    ...Object.entries(p.tags || {}).filter(([, v]) => v >= 2).map(([k]) => TAG_WORDS[k] || k), (p.best_time || []).join(" ").replace(/_/g, " "), p.description].join(" ")) })));
  pois.names = pois.docs.map(d => new Set(tokens(shortName(d.p.name))));
  const food = makeIndex((data.food || []).map(f => ({ p: f, words: tokens([rep(f.name, 3), rep(f.cuisine || "", 2), f.why || "",
    EMIRATE[f.emirate] || "", f.emirati ? "emirati local" : "", f.vegetarian_ok ? "vegetarian" : "", "food restaurant"].join(" ")) })));
  const stays = makeIndex((data.stays || []).map(s => ({ p: s, words: tokens([rep(s.name, 3), s.vibe || "", (s.good_for || []).join(" "),
    EMIRATE[s.emirate] || "", "stay area hotel"].join(" ")) })));
  const ix = { pois, food, stays };
  cache.set(data, ix);
  return ix;
}

const TOPICS = {
  climate: /\b(weather|hot|heat|cold|cool|warm|temperature|rain|humid|humidity|season|sea temp|water temp|sunset time|sunrise|best time|good time|when to (go|visit))\b/,
  calendar: /\b(ramadan|eid|holiday|holidays|public holiday|weekend|friday|national day|festival|festivals|event|events|what's on|whats on|concert|f1|grand prix)\b/,
  rules: /\b(dress|wear|wearing|cover|covered|clothes|clothing|shorts|skirt|modest|headscarf|abaya|alcohol|drink|drinking|beer|wine|kiss|pda|law|laws|rules|allowed|illegal|fine|fines|photo of people|drone)\b/,
  transport: /\b(metro|tram|bus|buses|taxi|taxis|uber|careem|cab|car|drive|driving|rent|rental|toll|salik|airport|airports|dxb|auh|shj|dwc|train|rail|etihad rail|ferry|abra|boat|transport|get around|getting around|get from|get to|nol|hafilat|transfer|parking)\b/,
  food: /\b(eat|eating|food|restaurant|restaurants|dinner|lunch|breakfast|brunch|cafe|coffee|cuisine|vegetarian|vegan|halal|emirati food|local food|street food|dish|dishes|try)\b/,
  stays: /\b(stay|staying|hotel|hotels|area|areas|neighbourhood|neighborhood|where to sleep|base|resort|resorts|accommodation)\b/,
};

const kidsWord = ["not suited", "possible", "good", "great"];
function poiRecord(p, { full = true } = {}) {
  const r = { id: p.id, name: p.name, emirate: EMIRATE[p.emirate] || p.emirate, category: p.category };
  if (p.status !== "open") r.status = p.status.replace(/_/g, " ");
  r.about = String(p.description || "").slice(0, full ? 280 : 160);
  if (p.hours_note) r.hours = String(p.hours_note).slice(0, 240);
  if (p.price_aed) {
    const a = p.price_aed.min, b = p.price_aed.max, range = a === b ? (a ? `AED ${a}` : "free") : `AED ${a}–${b}`;
    r.price = p.price_aed.note ? `${range}; ${String(p.price_aed.note).slice(0, 200)}` : range;
  }
  if (p.booking && p.booking !== "no") r.booking = p.booking;
  if (full) {
    if (p.dress_code) r.dress_code = String(p.dress_code).slice(0, 180);
    if (Array.isArray(p.tips) && p.tips.length) r.tips = p.tips.slice(0, 2).map(t => String(t).slice(0, 160));
    r.suits = `kids: ${kidsWord[p.kids] ?? "?"}, seniors: ${kidsWord[p.seniors] ?? "?"}, wheelchair: ${p.wheelchair}`;
    if (p.months_open && p.months_open.length < 12) r.months_open = p.months_open.map(m => MON[m - 1]).join(", ");
    if (p.crowd?.quiet_times) r.quiet_times = String(p.crowd.quiet_times).slice(0, 140);
    if (p.duration_min) r.typical_visit_min = p.duration_min;
    if (p.setting) r.setting = p.setting;
    r.alcohol = !!p.alcohol;
  }
  return r;
}
const foodRecord = f => ({ name: f.name, emirate: EMIRATE[f.emirate] || f.emirate, cuisine: f.cuisine, price_level: f.price_level,
  ...(f.price_aed_per_person ? { aed_per_person: f.price_aed_per_person } : {}), halal: f.halal, alcohol: f.alcohol, vegetarian_ok: f.vegetarian_ok,
  hours: String(f.hours_note || "").slice(0, 200), why: String(f.why || "").slice(0, 200) });
function stayRecord(s, tier) {
  const t = s.tiers?.[tier] || s.tiers?.mid;
  return { name: s.name, emirate: EMIRATE[s.emirate] || s.emirate, vibe: String(s.vibe || "").slice(0, 220), good_for: s.good_for, less_good_for: s.less_good_for,
    transit: String(s.transit || "").slice(0, 200), ...(t?.aed_per_night ? { [`aed_per_night_${s.tiers?.[tier] ? tier : "mid"}`]: t.aed_per_night } : {}) };
}

function monthsAsked(text, req) {
  const out = new Set();
  const t = String(text).toLowerCase();
  MONTHS.forEach((m, i) => { if (new RegExp(`\\b(${m}|${MON[i].toLowerCase()})\\b`).test(t)) out.add(i + 1); });
  if (!out.size && req?.start) {
    const a = new Date(req.start + "T12:00:00"), b = new Date(a.getTime() + ((req.days || 1) - 1) * 86400000);
    out.add(a.getMonth() + 1); out.add(b.getMonth() + 1);
  }
  return [...out].slice(0, 3);
}

// ctx: { req, plan (open plan or null), plans }
// the question names this place: its short name, or one of its reviewed aliases ("Jebel Jais Zipline" → Jais Flight), as a whole phrase
const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function namedIn(p, t) {
  const names = (p._names ||= [shortName(p.name), ...(p.aliases || [])].map(n => String(n).toLowerCase()).filter(n => n.length >= 5)
    .map(n => new RegExp(`(^|[^a-z0-9])${esc(n)}($|[^a-z0-9])`)));
  return names.some(re => re.test(t));
}

// "somewhere less touristy": answered from each place's off-the-beaten-path score, not from the words
const OFFBEAT = /\b(hidden (gems?|places?|spots?|corners?)|(lesser|less|little|not (so |very |well[- ]?)?)[- ]?known|unknown (places?|spots?)|off[- ]the[- ]beaten[- ](path|track)|off ?beat|under ?rated|unusual|undiscovered|secret|niche|(less|not|non|without)[- ](so )?(too )?(touristy|crowded|crowds|popular|mainstream)|(away from|avoid(ing)?|no|fewer) (the )?(crowds?|tourists)|locals? (go|love|secret)|unique (places?|spots?))\b/g;
export const wantsOffbeat = text => String(text || "").toLowerCase().search(OFFBEAT) >= 0 || /小众|冷门|人少|鲜为人知|غير معروفة|غير مشهورة|أماكن مخفية/.test(text || "");
// written in another language (the search below knows English only)
const FOREIGN = /(?<!\p{L})(qué|que|dónde|cómo|cuál|cuándo|hay|días|où|quels?|quelles?|comment|est-ce|jours|avec|wo|welche|gibt|wie|und|tage|dove|quali|giorni|onde|quais|dias|nerede|hangi|gün|apa|dimana|hari|lugares|playa|museos?)(?!\p{L})/giu;
export const isForeign = text => /[^\P{L}\p{Script=Latin}]|[¿¡]/u.test(text) || (String(text).match(FOREIGN) || []).length >= 2;

export function retrieve(text, data, ctx = {}) {
  const offbeat = wantsOffbeat(text);
  if (offbeat) text = String(text).toLowerCase().replace(OFFBEAT, " ").replace(/\b(attractions?|sights?|sightseeing|spots?|destinations?|tourists?|touristy|recommend\w*|suggest\w*)\b/g, " ");
  const t = String(text || "").toLowerCase();
  const q = tokens(text, { expand: true });
  const ix = indexes(data);
  const facts = {};
  const topic = Object.fromEntries(Object.entries(TOPICS).map(([k, re]) => [k, re.test(t)]));

  // places. A distinctive name in the question ("Louvre", "Jebel Jais") narrows the search to that place;
  // a topical question (weather, transport, rules, areas) with no place or category in it gets no places at all.
  const kids = /\b(kid|kids|child|children|toddler|family|families)\b/.test(t), seniors = /\b(senior|seniors|elderly|parents|grandparents|older)\b/.test(t);
  const chair = /\bwheelchair|accessib/.test(t);
  const P = ix.pois, qSet = new Set(tokens(text));
  const idf = w => Math.log(1 + (P.n - (P.df.get(w) || 0) + 0.5) / ((P.df.get(w) || 0) + 0.5));
  const nameScore = P.names.map(ns => [...qSet].reduce((a, w) => a + (ns.has(w) ? idf(w) : 0), 0));
  const maxName = Math.max(0, ...nameScore);
  const catWords = new Set(q);
  const hasCat = P.docs.some(d => catWords.has(stem(d.p.category)));
  const topical = topic.climate || topic.calendar || topic.transport || topic.stays || topic.rules;
  const planDays = ctx.plan && /\bday\s*\d{1,2}\b|\b(first|last) day\b/.test(t);
  const base = bm25(P, q);
  let scored = P.docs.map((d, i) => {
    const p = d.p;
    const exact = namedIn(p, t);
    let x = maxName >= 3 ? nameScore[i] + 0.3 * base[i] : base[i];
    if (exact) x += 12;
    if (x <= 0) return { p, x: 0 };
    if (maxName < 3 && catWords.has(stem(p.category))) x += 2.5;
    x += 0.25 * (p.signature || 0);
    if (kids) x += 0.4 * (p.kids || 0);
    if (seniors) x += 0.4 * (p.seniors || 0);
    if (chair) x += p.wheelchair === "yes" ? 1 : p.wheelchair === "no" ? -1 : 0;
    if (!(p.status === "open" || p.status === "seasonal") && !exact) x *= 0.3;
    return { p, x, n: nameScore[i] };
  }).filter(r => r.x > 0);
  const exactIds = new Set(P.docs.filter(d => namedIn(d.p, t)).map(d => d.p.id));
  if (exactIds.size) scored = scored.filter(r => exactIds.has(r.p.id) || r.n >= 0.95 * maxName);
  else if (maxName >= 3) scored = scored.filter(r => r.n >= 0.6 * maxName);
  else if ((topical && !hasCat) || planDays) scored = [];
  scored.sort((a, b) => b.x - a.x);
  if (offbeat && maxName < 3 && !exactIds.size) {
    const kinds = new Set([...Object.values(TAG_WORDS).join(" ").split(" ").map(stem), ...P.docs.map(d => stem(d.p.category))]), own = q.some(w => kinds.has(w)), em = Object.keys(EMIRATE).find(k => t.includes(EMIRATE[k].toLowerCase())), n = {};
    scored = P.docs.map((d, i) => ({ p: d.p, x: 2 * (d.p.offbeat || 0) + (own ? 0.6 * base[i] : 0) + 0.3 * (d.p.signature || 0) - 0.5 * (d.p.crowd?.level || 0) + (d.p.confidence === "low" ? -1 : 0), hit: base[i] > 0 }))
      .filter(r => r.p.offbeat >= 2 && r.p.status === "open" && (!em || r.p.emirate === em) && (!own || r.hit)).sort((a, b) => b.x - a.x)
      .filter(r => em || (n[r.p.emirate] = (n[r.p.emirate] || 0) + 1) <= 2);   // spread over the country
  }
  const top = scored[0]?.x || 0;
  let places = scored.filter(r => r.x >= Math.max(1.5, top * 0.38)).slice(0, maxName >= 3 ? 4 : 6).map(r => r.p);

  // the open plan: "day 2" brings that day's stops; "my plan", "book", "wear" bring all of them
  const plan = ctx.plan;
  if (plan) {
    const ids = [];
    const days = [...t.matchAll(/\bday\s*(\d{1,2})\b/g)].map(m => +m[1] - 1);
    if (/\bfirst day\b/.test(t)) days.push(0);
    if (/\blast day\b/.test(t)) days.push(plan.days.length - 1);
    for (const d of days) ids.push(...(plan.days[d]?.visits || []));
    if (!days.length && maxName < 3 && /\b(my|this|the) (plan|trip|itinerary)\b|\bbook|\bwear|\bdress|\bticket|\bopen\b|\bclosed\b|\bkids?\b/.test(t))
      ids.push(...plan.days.flatMap(d => d.visits || []));
    const have = new Set(places.map(p => p.id));
    for (const id of ids) { const p = data.poisById?.get(id) || data.pois.find(x => x.id === id); if (p && !have.has(id)) { places.push(p); have.add(id); } }
    places = places.slice(0, 10);
  }
  if (places.length) facts.places = places.map((p, i) => ({ ...poiRecord(p, { full: i < 7 }), ...(offbeat && p.offbeat >= 2 ? { lesser_known: true } : {}) }));

  // restaurants
  if (topic.food || (ix.food.docs.some(d => t.includes(shortName(d.p.name).toLowerCase())))) {
    const fs = bm25(ix.food, q).map((s, i) => ({ f: ix.food.docs[i].p, s: s + (ctx.req?.vegetarian && ix.food.docs[i].p.vegetarian_ok ? 0.5 : 0) }))
      .filter(r => r.s > 0 && r.f.status !== "closed").sort((a, b) => b.s - a.s).slice(0, 4).map(r => foodRecord(r.f));
    if (fs.length) facts.restaurants = fs;
  }
  // areas to stay
  if (topic.stays) {
    const tier = ctx.req?.budget?.tier || "mid";
    const want = staysWanted(ctx);
    const ss = bm25(ix.stays, q).map((s, i) => { const x = ix.stays.docs[i].p; return { x, s: s + (want.zones.has(x.zone) ? 2 : 0) + (x.good_for || []).filter(g => want.tags.has(g)).length * 0.8 }; })
      .sort((a, b) => b.s - a.s).slice(0, 4).map(r => stayRecord(r.x, tier));
    facts.stays = ss;
  }
  // notes
  const cal = data.calendar || {}, tr = data.transport || {};
  const notes = {};
  if (topic.climate || (MONTH_RE.test(t) && !topic.calendar)) {
    const ms = monthsAsked(t, ctx.req);
    notes.climate = (cal.climate || []).filter(c => ms.includes(c.month)).map(c => ({ month: MON[c.month - 1], avg_high_c: c.avg_high_c, avg_low_c: c.avg_low_c,
      sea_c: c.sea_c, rain_days: c.rain_days, humidity_pct: c.humidity_pct, sunrise: c.sunrise, sunset: c.sunset, place: c.place }));
    if (cal.climate_note) notes.climate_note = String(cal.climate_note).slice(0, 300);
    if (/\b(al ain|mountain|jebel|hatta|jais)\b/.test(t) && cal.climate_ain_or_mountains_note) notes.mountains_note = String(cal.climate_ain_or_mountains_note).slice(0, 300);
  }
  if (topic.calendar || topic.rules && /\b(ramadan|eat|drink)\b/.test(t)) {
    if (/ramadan|eid/.test(t) || ctx.req) {
      notes.ramadan = cal.ramadan;
      if (cal.ramadan_rules) notes.ramadan_rules = cal.ramadan_rules;
      if (cal.ramadan_rules_note) notes.ramadan_rules_note = String(cal.ramadan_rules_note).slice(0, 300);
    }
    if (/\b(weekend|friday)\b/.test(t)) notes.weekend = cal.weekend;
    if (/\b(holiday|holidays|national day|eid)\b/.test(t)) { notes.public_holidays = cal.public_holidays; if (cal.public_holidays_note) notes.public_holidays_note = String(cal.public_holidays_note).slice(0, 240); }
    if (/\b(festival|festivals|event|events|what's on|whats on|concert|f1|grand prix)\b/.test(t)) {
      const ms = monthsAsked(t, ctx.req);
      notes.events = (cal.events || []).filter(e => { const a = +e.from.slice(5, 7), b = +e.to.slice(5, 7); return ms.some(m => (a <= b ? m >= a && m <= b : m >= a || m <= b)); })
        .slice(0, 6).map(e => ({ name: e.name, from: e.from, to: e.to, where: e.where, note: String(e.note || "").slice(0, 160) }));
    }
  }
  if (topic.rules) {
    notes.rules = (tr.dress_and_rules_notes || []).slice(0, 9);
    const withDress = (facts.places || []).filter(p => p.dress_code).length;
    if (!withDress) {
      const mosque = data.pois.find(p => p.id === "auh-sheikh-zayed-grand-mosque");
      if (/\b(dress|wear|cover|clothes|clothing|modest|headscarf|abaya)\b/.test(t) && mosque) (facts.places ||= []).push(poiRecord(mosque));
    }
  }
  if (topic.transport) {
    const tw = {
      dubai_metro: /\bmetro|nol\b/, dubai_tram: /\btram\b/, dubai_ferry_abra: /\bferry|abra|boat\b/, dubai_bus: /\bbus/, abu_dhabi_bus: /\bbus|hafilat\b/,
      intercity_buses: /\bbus|abu dhabi|sharjah|al ain|between|from dubai|to dubai\b/, taxi: /\btaxi|uber|careem|cab\b/, car_rental: /\bcar|drive|driving|rent|rental|parking\b/,
      tolls: /\btoll|salik|drive|driving|car\b/, airports: /\bairport|dxb|auh|shj|dwc|land|arriv|fly\b/, etihad_rail: /\btrain|rail\b/,
    };
    const pick = Object.keys(tw).filter(k => tr[k] && tw[k].test(t));
    const use = pick.length ? pick : ["dubai_metro", "taxi"];
    notes.transport = Object.fromEntries(use.slice(0, 4).map(k => [k, clip(tr[k], 2200)]));
  }
  // a date inside Ramadan: say so even when nobody asked
  if (!notes.ramadan) { const d = dateIn(t, new Date().toISOString().slice(0, 10)), r = d && (cal.ramadan || []).find(x => d >= x.start && d <= x.end); if (r) { notes.ramadan = [r]; if (cal.ramadan_rules) notes.ramadan_rules = cal.ramadan_rules; } }
  if (Object.keys(notes).length) facts.notes = notes;
  return fitFacts(facts, 13000);
}

// what an area should be good for, from the traveller's settings; and the bases of their plans
const LOVE_STAY = { beach: ["beach", "resorts"], culture: ["culture", "souks"], museum: ["museums", "art", "culture"], desert: ["desert", "stargazing"],
  mountain: ["mountains", "mountain", "hiking"], shopping: ["shopping"], food: ["food", "dining", "cafes"], themepark: ["themeparks"], nightlife: ["nightlife"],
  nature: ["nature", "wildlife", "mangroves"], adventure: ["adventure", "adventure-base", "outdoors"], luxury: ["luxury", "resort-stay"], landmark: ["landmark", "first-timers"] };
function staysWanted(ctx) {
  const req = ctx.req || {}, tags = new Set(["first-timers"]), zones = new Set();
  for (const [k, v] of Object.entries(req.prefs || {})) if ((v === "must" || v === "important") && LOVE_STAY[k]) LOVE_STAY[k].forEach(x => tags.add(x));
  if (req.party?.children) tags.add("families");
  if (req.budget?.tier === "budget") tags.add("budget");
  if (req.party?.adults === 2 && !req.party?.children && !req.party?.seniors) tags.add("couples");
  for (const p of ctx.plan ? [ctx.plan] : (ctx.plans || []).slice(0, 3)) for (const d of p.days || []) if (d.zone) zones.add(d.zone);
  return { tags, zones };
}

// trim a JSON-able value to roughly n characters (arrays lose tail items, long strings are cut)
function clip(v, n) {
  const s = JSON.stringify(v);
  if (!s || s.length <= n) return v;
  if (Array.isArray(v)) { const out = []; let len = 2; for (const x of v) { const c = clip(x, Math.max(200, n / 3)); len += JSON.stringify(c).length + 1; if (len > n) break; out.push(c); } return out; }
  if (v && typeof v === "object") {
    const out = {}; let len = 2;
    for (const [k, x] of Object.entries(v)) { if (k === "sources" || k === "coord_source" || k === "lat" || k === "lon") continue; const c = clip(x, Math.max(160, n / 3)); len += k.length + JSON.stringify(c).length + 4; if (len > n) break; out[k] = c; }
    return out;
  }
  if (typeof v === "string") return v.slice(0, n);
  return v;
}
function fitFacts(facts, n) {
  let s = JSON.stringify(facts);
  while (s.length > n) {
    if (facts.places && facts.places.length > 3) facts.places.pop();
    else if (facts.restaurants && facts.restaurants.length > 2) facts.restaurants.pop();
    else if (facts.notes?.transport && Object.keys(facts.notes.transport).length > 1) delete facts.notes.transport[Object.keys(facts.notes.transport).pop()];
    else return clip(facts, n);
    s = JSON.stringify(facts);
  }
  return facts;
}

// ------------------------------------------------------------------ trip context
const addDays = (iso, n) => new Date(new Date(iso + "T12:00:00").getTime() + n * 86400000).toISOString().slice(0, 10);
const fmt = d => { const x = new Date(d + "T12:00:00"); return `${WEEKDAY[x.getDay()]}, ${MON[x.getMonth()]} ${x.getDate()}, ${x.getFullYear()}`; };
export function tripContext(req, data, { plan = null, plans = null, where = "" } = {}) {
  const tok = W.reviewTokens(req, data);
  const lvl = l => DIMENSIONS.filter(d => req.prefs?.[d.id] === l).map(d => d.label);
  const name = id => shortName(data.poisById?.get(id)?.name || data.pois.find(p => p.id === id)?.name || id);
  const ctx = {
    dates: tok.dates, first_day: req.start ? fmt(req.start) : null, last_day: req.start ? fmt(addDays(req.start, (req.days || 1) - 1)) : null,
    days: req.days, travellers: tok.party,
    loves: lvl("important"), must_have: lvl("must"), avoid: lvl("avoid"),
    pace: req.pace, budget: W.TIER_LABEL[req.budget?.tier] || req.budget?.tier, car: !!req.car, vegetarian: !!req.vegetarian,
    must_see: (req.mustSee || []).map(name), skip: (req.exclude || []).map(name),
    flights: `arrive ${req.arrive?.airport} (${req.arrive?.time}), leave ${req.depart?.airport} (${req.depart?.time})`,
    page: where,
  };
  if (plan) ctx.open_plan = { name: plan.name, days: plan.days.map(d => ({ day: d.i + 1, date: fmt(d.date),
    base: data.stays.find(s => s.zone === d.zone)?.name, stops: (d.visits || []).map(name) })) };
  else if (plans?.length) ctx.plans = plans.slice(0, 6).map(p => ({ plan: p.rank, name: p.name, match: p.scores?.overall,
    stops: p.days.reduce((s, d) => s + (d.visits || []).length, 0), per_person_aed: p.cost?.perPerson,
    driving_min: Math.round(p.days.reduce((s, d) => s + (d.items || []).filter(i => i.type === "travel").reduce((a, i) => a + (i.min || 0), 0), 0)),
    bases: [...new Set(p.days.map(d => data.stays.find(s => s.zone === d.zone)?.name).filter(Boolean))] }));
  return ctx;
}

// ------------------------------------------------------------------ grounding
const TIME_RE = /\b(\d{1,2})(?:[:.](\d{2}))\s*(a\.?m\.?|p\.?m\.?)?|\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/gi;
const MONEY_RE = /(?:\b(?:aed|dhs?|dirhams?)\s?(\d[\d,]*(?:\.\d+)?))|(?:(\d[\d,]*(?:\.\d+)?)\s?(?:aed|dhs?|dirhams?)\b)/gi;
function times(s) {
  const out = [];
  for (const m of String(s).matchAll(TIME_RE)) {
    let h = +(m[1] ?? m[4]), min = +(m[2] ?? 0);
    const ap = (m[3] ?? m[5] ?? "").toLowerCase().replace(/\./g, "");
    if (h > 24 || min > 59) continue;
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    out.push(h * 60 + min);
  }
  return out;
}
const moneyNums = s => [...String(s).matchAll(MONEY_RE)].map(m => +(m[1] ?? m[2]).replace(/,/g, ""));
const allNums = s => new Set([...String(s).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m => +m[0].replace(/,/g, "")));

// Keep only sentences whose clock times and AED amounts appear in the source text (facts + trip context).
// web addresses: "https://…", "www.…" or "name.tld" (any letter TLD, so "cheap-tix.example" counts too)
// Official UAE government addresses (u.ae, *.gov.ae) are always allowed: nobody outside government can register them.
export const DOMAIN = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,12}\b/gi;
export const domainsIn = s => (String(s).match(DOMAIN) || []).map(d => d.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, ""))
  .filter(d => d !== "u.ae" && !d.endsWith(".gov.ae"));

export function ground(reply, source) {
  const src = String(source), low = src.toLowerCase();
  const okTimes = new Set(times(src)), okNums = allNums(src);
  const dropped = [];
  const keepSentence = s => {
    const bad = times(s).some(x => !okTimes.has(x)) || moneyNums(s).some(x => !okNums.has(x)) || domainsIn(s).some(d => !low.includes(d));
    if (bad) dropped.push(s.trim());
    return !bad;
  };
  const lines = String(reply || "").split(/\n/).map(line => {
    const bullet = line.match(/^\s*([-*•]|\d+\.)\s+/);
    const body = bullet ? line.slice(bullet[0].length) : line;
    const kept = body.split(/(?<=[.!?؟])\s+(?=[\p{Lu}\p{Lo}"(])|(?<=[。！？])/u).filter(keepSentence).join(" ").replace(/(?<=[。！？]) /g, "");
    return kept ? (bullet ? "- " + kept : kept) : null;
  }).filter(x => x !== null);
  return { text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), dropped };
}

// Numbers are checked above. Two more things K2 has got wrong are checked here against the record of the place named:
// which emirate it is in (repaired in brackets, otherwise the sentence goes) and "free" (removed when the record does not say so).
const EMI = { dubai: [/\bdubai\b|迪拜|دبي/gi, "Dubai", "迪拜", "دبي", 25.2, 55.27], "abu-dhabi": [/\babu dhabi\b|阿布扎比|阿布达比|أبو ?ظبي|أبوظبي/gi, "Abu Dhabi", "阿布扎比", "أبوظبي", 24.45, 54.38],
  sharjah: [/\bsharjah\b|沙迦|الشارقة/gi, "Sharjah", "沙迦", "الشارقة", 25.35, 55.39], ajman: [/\bajman\b|阿治曼|عجمان/gi, "Ajman", "阿治曼", "عجمان", 25.41, 55.44],
  "umm-al-quwain": [/\bumm al[- ]quwain\b|乌姆盖万|أم القيوين/gi, "Umm Al Quwain", "乌姆盖万", "أم القيوين", 25.55, 55.55], "ras-al-khaimah": [/\bras al[- ]khaimah\b|哈伊马角|رأس الخيمة/gi, "Ras Al Khaimah", "哈伊马角", "رأس الخيمة", 25.79, 55.94],
  fujairah: [/\bfujairah\b|富查伊拉|الفجيرة/gi, "Fujairah", "富查伊拉", "الفجيرة", 25.13, 56.33] };
const FREE = /\bfree\b(?! (time|day|to )|-)|免费|مجان[يا]/i;
const kmTo = (p, e) => Math.hypot((p.lat - e[4]) * 111, (p.lon - e[5]) * 100);
function namesPlace(p, s) {          // K2 shortens names: the first two words are enough when they are distinctive
  const n = shortName(p.name).toLowerCase(), w = n.split(" ").slice(0, 3).join(" ");
  return [n, ...(w.length >= 9 ? [w] : []), ...(p.aliases || []).map(x => x.toLowerCase())].filter(x => x.length >= 5).find(x => s.toLowerCase().includes(x)) || null;
}
export function checkPlaces(text, places) {
  const dropped = [];
  const lines = String(text || "").split("\n").map(line => {
    const bullet = (line.match(/^\s*([-*•]|\d+\.)\s+/) || [""])[0];
    const kept = line.slice(bullet.length).split(/(?<=[.!?؟])\s+(?=[\p{Lu}\p{Lo}"(])|(?<=[。！？])/u).map(s => {
      const hit = places.map(p => [p, namesPlace(p, s)]).filter(x => x[1]);
      if (hit.length !== 1) return s;                     // two places in one sentence: which one is meant is not clear, leave it
      const [p, name] = hit[0], own = EMI[p.emirate];
      if (!own) return s;
      const wrong = Object.entries(EMI).filter(([k, e]) => k !== p.emirate && kmTo(p, e) > 45).map(x => x[1]);
      const i = s.toLowerCase().indexOf(name) + name.length;
      let rest = s.slice(i), lost = false;
      // "Name (near Dubai)" or "Name（迪拜附近）": the record's emirate goes in the brackets
      rest = rest.replace(/^([^()（）.。,，:：]{0,24})([(（])([^()（）]{2,40})([)）])/, (m, a, o, x, c) => wrong.some(e => x.search(e[0]) >= 0)
        ? `${a}${o}${/\p{Script=Han}/u.test(x) ? own[2] : /\p{Script=Arabic}/u.test(x) ? own[3] : own[1]}${c}` : m);
      if (wrong.some(e => new RegExp(`(\\b(in|near|outside|just outside) |位于|في |قرب )(${e[0].source})|(${e[0].source})(附近|市内|郊外)`, "i").test(rest))) lost = true;
      const rec = [p.price_aed?.note, p.hours_note, ...(p.tips || []), p.description].join(" ");
      if (FREE.test(rest) && p.price_aed?.min !== 0 && !FREE.test(rec)) {
        const t = rest.replace(/免费的?(?=\p{Script=Han})/gu, "").replace(/\bfree (?=(boat|ferry|shuttle|transfer|bus|tour|parking|guided)\b)/gi, "");
        if (FREE.test(t)) lost = true; else { rest = t; dropped.push("free"); }
      }
      if (lost) { dropped.push(s.trim()); return ""; }
      return s.slice(0, i) + rest;
    }).filter(Boolean).join(" ").replace(/(?<=[。！？]) /g, "");
    return kept || !line.trim() ? bullet + kept : null;
  }).filter(x => x !== null);
  return { text: lines.join("\n").trim(), dropped };
}
// what the record says about a place, in one short line under its name
export function factLine(p, L = LOCAL.en) {
  const a = p.price_aed, zh = L === LOCAL.zh;
  return [EMI[p.emirate]?.[zh ? 2 : 1] || "", hoursLine(p, L), a ? (a.max ? `AED ${a.min === a.max ? a.min : `${a.min}–${a.max}`}` : L.free) : ""].filter(Boolean).join(" · ");
}

// catalogue places a reply names, in order of appearance
export function placesNamed(text, data, max = 6) {
  const t = String(text || "").toLowerCase();
  const hits = [];
  for (const p of data.pois) {
    const n = shortName(p.name).toLowerCase();
    if (n.length < 5) continue;
    const i = t.indexOf(n);
    if (i >= 0) hits.push({ id: p.id, i, len: n.length });
  }
  // a longer name that contains a shorter one wins ("Sheikh Zayed Grand Mosque" over "Grand Mosque")
  hits.sort((a, b) => a.i - b.i || b.len - a.len);
  const out = [], spans = [];
  for (const h of hits) { if (spans.some(([a, b]) => h.i >= a && h.i < b)) continue; spans.push([h.i, h.i + h.len]); out.push(h.id); }
  return out.slice(0, max);
}

// ------------------------------------------------------------------ local answers (no K2)
// The records' notes are written for checking, not for travelers: only the description, the hours table and the price are shown.
const LOCAL = {
  en: { head: "From Rihla's checked data:", hours: "Hours", price: "Price", dress: "Dress", daily: "daily", closed: "closed", booked: "by booking", allday: "open all day", free: "free", foot: "Hours can change. Tap a place for details and sources.",
    limited: "Today's AI limit for your connection is used up, so this comes straight from Rihla's records.", down: "K2 isn't answering right now, so this comes straight from Rihla's records.", none: "The planner, maps and place pages all work without it.", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
  zh: { head: "以下来自 Rihla 核对过的资料（地点介绍暂时只有英文）：", hours: "开放时间", price: "价格", dress: "着装", daily: "每天", closed: "休息", booked: "需预约", allday: "全天开放", free: "免费", foot: "开放时间可能有变，点开地点可以看详情和来源。",
    limited: "你的网络今天的 AI 次数用完了，下面直接用 Rihla 的资料回答。", down: "K2 暂时没有回应，下面直接用 Rihla 的资料回答。", none: "行程规划、地图和地点页面都可以照常使用。", days: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] },
};
export const localWords = text => (/\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? LOCAL.zh : LOCAL.en);
export function hoursLine(p, L = LOCAL.en) {
  const day = d => { const h = p.hours?.[d]; return h === "24h" ? L.allday : !h ? "" : h.length ? h.map(x => x.join("–")).join(", ") : L.closed; };
  const all = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map(day);
  if (all.every(x => !x)) return p.booking === "required" ? L.booked : "";
  if (all.every(x => x === all[0])) return all[0] === L.allday ? all[0] : `${L.daily} ${all[0]}`;
  const runs = [];
  all.forEach((x, i) => { const r = runs[runs.length - 1]; if (r && r.x === x) r.b = i; else runs.push({ x, a: i, b: i }); });
  return runs.filter(r => r.x).map(r => `${L.days[r.a]}${r.b > r.a ? `–${L.days[r.b]}` : ""} ${r.x}`).join("; ");
}
export function localAnswer(text, facts, data = null, L = LOCAL.en) {
  const lines = [], found = facts.places || [];
  for (const f of found.slice(0, found.some(p => p.lesser_known) ? 5 : 3)) {
    const p = data?.pois.find(x => x.id === f.id);
    const about = (String(p?.description || f.about || "").match(/^.+?[.!?](?=\s+[A-Z]|$)/) || [f.about])[0];
    const a = p?.price_aed, h = p && hoursLine(p, L);
    const bits = [f.status ? `(${f.status})` : "", about, h ? `${L.hours}: ${h}.` : "", a ? `${L.price}: ${a.max ? `AED ${a.min === a.max ? a.min : `${a.min}–${a.max}`}` : L.free}.` : "",
      /\b(wear|dress|cover)/i.test(text) && f.dress_code ? `${L.dress}: ${f.dress_code}` : ""];
    lines.push(`- ${f.name} (${f.emirate}): ${bits.filter(Boolean).join(" ")}`);
  }
  const n = facts.notes || {}, places = lines.length;
  for (const c of (n.climate || []).slice(0, 2)) lines.push(`- ${c.month} in ${c.place}: highs around ${c.avg_high_c} °C, lows ${c.avg_low_c} °C, sea ${c.sea_c} °C, about ${c.rain_days} rainy days; sunset ${c.sunset}.`);
  if (n.ramadan?.length) lines.push(`- Ramadan ${n.ramadan[0].year}: ${n.ramadan[0].start} to ${n.ramadan[0].end}${n.ramadan[0].approx ? " (approximate, set by moon sighting)" : ""}.`);
  if (n.rules?.length && !found.some(p => p.dress_code)) lines.push(...n.rules.slice(0, 2).map(r => `- ${r}`));
  for (const r of (facts.restaurants || []).slice(0, 2)) lines.push(`- ${r.name} (${r.emirate}, ${r.cuisine}): ${r.why}`);
  return lines.length ? `${L.head}\n${lines.join("\n")}${places ? `\n${L.foot}` : ""}` : "";
}

// ------------------------------------------------------------------ nudges and quick questions
// ctx: { where: "top"|"wizard:<screen>"|"results"|"plan"|"explore"|"gallery"|"globe"|"transit"|"how", req, plan }
export function nudge(ctx) {
  const req = ctx.req || {};
  const month = req.start ? MONTHS[+req.start.slice(5, 7) - 1] : null;
  const Month = month ? month[0].toUpperCase() + month.slice(1) : "January";
  const hot = !!req.start && W.isHot(req);
  const where = ctx.where || "top";
  const ask = (label, text) => ({ label, text, mode: "ask" });
  const fill = (label, placeholder) => ({ label, mode: "fill", placeholder });
  const edit = (label, text) => ({ label, text, mode: "edit" });
  const mosque = ask("Mosque dress code", "What should I wear to visit the Sheikh Zayed Grand Mosque?");
  const weather = ask(`${Month} weather`, `What's the weather like in ${Month}, and is it a good time to visit?`);
  const oneLine = fill("Plan from one sentence", "e.g. 6 days in late January for two, beaches and good food, mid budget, no early mornings");
  let tease = "Questions about the UAE? Ask me about opening hours, dress codes or getting around, or describe your trip in one sentence.";
  let chips = [oneLine, weather, mosque];
  if (where === "plan" && ctx.plan) {
    const d = Math.min(2, ctx.plan.days.length);
    tease = `Want to change something? Just say it, for example "make day ${d} lighter".`;
    chips = [edit(`Make day ${d} lighter`, `Make day ${d} lighter`), ask("What to book ahead", "What should I book ahead for this plan, and how?"), ask("Is day 1 all open?", "Is everything on day 1 open on that day of the week?")];
  } else if (where === "results") {
    tease = "Not sure which plan to pick? Ask me to compare them.";
    chips = [ask("Least driving?", "Which plan has the least driving, and what do I give up for it?"), ask("Best for my wishes?", "Which plan fits my wishes best, and why?"), weather];
  } else if (where.startsWith("wizard:")) {
    const s = where.slice(7);
    tease = s === "intro" ? "Rather not answer questions? Tell me your trip in one sentence and I'll fill them in." : "Stuck on a question? Ask me, or describe your trip in a sentence.";
    if (s === "when") chips = [weather, ask("Ramadan on my dates?", "Does my trip overlap Ramadan, and what changes for visitors?"), oneLine];
    else if (s === "who") chips = [ask("Best for kids", "Which places are best for young kids?"), ask("Wheelchair access", "Which big sights are fully wheelchair accessible?"), oneLine];
    else if (s === "loves") chips = [ask("Best desert trip", "What's the best desert experience for a first visit?"), ask("Museums worth it", "Which museums are most worth the time?"), ask("Quiet beaches", "Which beaches are quieter and good for swimming?")];
    else if (s === "style") chips = [ask("What to book ahead", "Which popular sights need booking ahead?"), ask("Friday closures", "What changes on Fridays for sightseeing?"), mosque];
    else if (s === "budget") chips = [ask("Taxi costs", "How much do taxis cost, and how do they charge?"), ask("Metro or car?", "Is it easier to use the metro and taxis or to rent a car?"), ask("Cheap eats", "Where can I eat well for little money?")];
    else if (s === "must") chips = [ask("Abu Dhabi musts", "What are the must-sees in Abu Dhabi?"), ask("Hidden gems", "What are some less crowded places worth visiting?"), mosque];
    else if (s === "review") chips = [ask("Anything to know?", "Anything I should know for my dates?"), mosque, weather];
    else chips = [oneLine, weather, mosque];
  } else if (where === "transit") {
    chips = [ask("DXB to Abu Dhabi", "How do I get from Dubai airport to Abu Dhabi?"), ask("How nol works", "How does the nol card work?"), ask("Taxi costs", "How much do taxis cost, and how do they charge?")];
  } else if (where === "explore" || where === "gallery") {
    chips = [ask("Louvre hours", "When is the Louvre Abu Dhabi open, and how much is a ticket?"), ask("Sunset spots", "Where are the best places to watch the sunset?"), mosque];
  } else if (where === "globe") {
    chips = [ask("Which airport?", "Which airport should I fly into for Dubai and Abu Dhabi?"), ask("Airport to city", "How do I get from Dubai airport to the city?"), weather];
  }
  if (hot && where !== "plan") tease = `${Month} in the UAE is very hot. Want me to keep outdoor stops to mornings and evenings? Ask me anything.`;
  return { tease, chips };
}

// human words for edit ops (days are 0-based here)
export function opText(op, data, plan) {
  const nm = id => shortName(data.poisById?.get(id)?.name || id);
  const lvl = { must: "can't miss", important: "love it", neutral: "neutral", avoid: "avoid" };
  switch (op.op) {
    case "remove": return `Remove ${nm(op.id)}`;
    case "add": return `Add ${nm(op.id)} on day ${op.day + 1}`;
    case "move": return `Move ${nm(op.id)} to day ${op.day + 1}`;
    case "swap": return `Swap ${nm(op.out)} for ${nm(op.in)}`;
    case "pace": return `Day ${op.day + 1}: ${op.value} pace`;
    case "pref": return `${DIMENSIONS.find(d => d.id === op.dim)?.label || op.dim}: ${lvl[op.value] || op.value}`;
    default: return op.op;
  }
}
