// Rihla — a layover in the chat: read the hours from the traveler's sentence, build one timed loop from the airport, say it in
// plain words. No AI: every time comes from the planner. Pure functions, no DOM.
import { layoverDay, hhmm } from "./plan.js";

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NAME = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const OUT = 60, BACK = 180;           // minutes from landing to the airport door; minutes at the airport before take-off
const nice = s => `${NAME[+s.slice(5, 7) - 1].slice(0, 3)} ${+s.slice(8)}`;
const LAY = /\b(lay-?over|stop-?over|in transit|transit (time|stop)|between (my |two |the )?flights|connecting flight|connection)\b/i;
const LIKES = { culture: /\b(old|souks?|souqs?|culture|history|heritage|mosques?)\b/i, food: /\b(food|eat|street food)\b/i, beach: /\bbeach/i, museum: /\b(museums?|art)\b/i, shopping: /\b(shop|shopping|malls?)\b/i, landmark: /\b(burj|landmarks?|sights?|icons?|skyline)\b/i };

// a date in the sentence ("Feb 10", "10 February", "2027-02-10"), as the next such day; null when there is none
export function dateIn(text, today) {
  const t = String(text), i = t.match(/\b(20\d\d-\d\d-\d\d)\b/);
  if (i) return i[1];
  const m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i), n = m ? null : t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i);
  if (!m && !n) return null;
  const mo = MON.indexOf((m ? m[1] : n[2]).toLowerCase()) + 1, d = +(m ? m[2] : n[1]);
  if (d < 1 || d > 31) return null;
  const at = y => `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`, y = +today.slice(0, 4);
  const out = at(y) >= today ? at(y) : at(y + 1);
  return Number.isNaN(Date.parse(out)) || new Date(out + "T12:00:00Z").getUTCDate() !== d ? null : out;
}

export function parseLayover(text, today) {
  const t = String(text || "");
  if (!LAY.test(t)) return null;
  const clock = m => { let h = +m[1]; const ap = (m[3] || "").toLowerCase(); if (ap[0] === "p" && h < 12) h += 12; if (ap[0] === "a" && h === 12) h = 0; return h > 23 ? null : h * 60 + +(m[2] || 0); };
  const T = "(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?", has = m => m && (m[2] || m[3]) ? clock(m) : null;
  const land = has(t.match(new RegExp(`\\b(?:land(?:ing)?|arriv(?:e|ing)|from)\\s+(?:at\\s+|around\\s+|about\\s+)?${T}`, "i")));
  const off = has(t.match(new RegExp(`\\b(?:leav(?:e|ing)|depart(?:s|ing)?|take off|fly out|next flight(?: is)?|until|to)\\s+(?:at\\s+|around\\s+|about\\s+)?${T}`, "i")));
  const h = t.match(/\b(\d{1,2}(?:\.5)?)[\s-]*(?:hours?|hrs?|h)\b/i);
  const len = h ? +h[1] * 60 : land !== null && off !== null ? (off - land + 1440) % 1440 : null;
  if (!len || len > 36 * 60) return null;
  const apt = /\bAUH\b|abu dhabi|zayed international/i.test(t) ? "AUH" : /\bSHJ\b|sharjah airport/i.test(t) ? "SHJ" : "DXB";
  const prefs = Object.fromEntries(Object.entries(LIKES).filter(([, re]) => re.test(t)).map(([k]) => [k, "important"]));
  return { len, land: land ?? (off !== null ? (off - len + 2880) % 1440 : null), date: dateIn(t, today), airport: apt, prefs };
}

const HOW = { taxi: "taxi", metro: "metro", walk: "walk", bus: "bus", train: "train", pickup: "hotel pickup", car: "drive" };
// -> { text, places } or null
export function layoverAnswer(text, data, today) {
  const q = parseLayover(text, today);
  if (!q) return null;
  const land = q.land ?? 8 * 60, date = q.date || new Date(Date.parse(today + "T12:00:00Z") + 30 * 864e5).toISOString().slice(0, 10);
  const short = n => String(n).split(/\s[—–-]\s|\s\(/)[0].trim();
  const from = Math.max(land + OUT, 8 * 60), to = Math.min(land + q.len - BACK, 23 * 60 + 30);
  const hrs = q.len / 60, head = `${hrs}-hour layover at ${q.airport}`;
  const ram = (data.calendar?.ramadan || []).find(r => date >= r.start && date <= r.end);
  const ramadan = ram && q.date ? `\n\n**Ramadan:** ${nice(date)} falls in Ramadan (about ${nice(ram.start)} to ${nice(ram.end)}, set by moon sighting). The hours used here are the normal ones and may be shorter, so check before you go. Do not eat, drink or smoke in public in daytime; evenings after sunset are lively.` : "";
  const rules = "This allows 60 minutes to get out of the airport and 3 hours there before your next flight. Check that you may enter the UAE (visa), and ask your airline about your bags.";
  if (to - from < 150) return { text: `**${head}${q.land === null ? "" : `, landing ${hhmm(land)}`}:** there is not enough daytime left to leave the airport safely. ${rules}${ramadan}`, places: [] };
  const d = layoverDay(data, { airport: q.airport, date, from, to, prefs: q.prefs });
  const stops = (d.items || []).filter(i => i.type === "visit");
  if (!stops.length) return { text: `**${head}:** nothing in Rihla's data fits those hours. ${rules}${ramadan}`, places: [] };
  const lines = [];
  for (const it of d.items) {
    if (it.type === "visit") lines.push(`- ${hhmm(it.at)}–${hhmm(it.at + it.dur)} **${short(data.poisById.get(it.id).name)}**${it.hoursAssumed ? " (hours not published: check)" : ""}`);
    else if (it.type === "meal") lines.push(`- ${hhmm(it.at)} ${it.meal === "lunch" ? "Lunch" : "Dinner"}${it.food ? `: ${short(data.foodById.get(it.food).name)}` : ""}`);
    else lines.push(`- ${hhmm(it.at)} ${it.home ? "Back to the airport" : "Go"}: ${HOW[it.mode] || it.mode}, ${it.min} min${it.aed ? `, about AED ${it.aed}` : ""}`);
  }
  const guess = [q.land === null ? "you land at 08:00" : "", q.date ? "" : `the day is ${nice(date)}`].filter(Boolean).join(" and ");
  return { text: `**${head}${q.date ? `, ${nice(date)}` : ""}.** ${guess ? `I assumed ${guess}; tell me the real ${q.land === null && !q.date ? "time and date" : q.land === null ? "landing time" : "date"} for exact times. ` : ""}Your loop:\n${lines.join("\n")}${ramadan}\n\n${rules}`, places: stops.map(s => s.id) };
}
