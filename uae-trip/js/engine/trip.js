// Rihla — using a plan: what to arrange before the trip, and a day's route in a maps app. Pure functions, no DOM.
const short = n => n.split(/\s[—–-]\s|\s\(/)[0].trim();
const addDay = (s, n) => new Date(Date.parse(s + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const nice = s => new Date(s + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// today's day of the plan by the clock in the UAE, or null
export function todayIn(plan, now = Date.now()) {
  const d = new Date(now + 4 * 36e5).toISOString().slice(0, 10);
  return plan.days.find(x => x.date === d) || null;
}

// check-in and check-out for one hotel area, as booking.com parameters
export function stayDates(plan, seg) {
  const i = plan.days.find(d => d.zone === seg.zone)?.date;
  return i ? `&checkin=${i}&checkout=${addDay(i, Math.max(1, seg.nights))}` : "";
}

// The day's stops in order, from wherever the traveler is. Google Maps links need no key. Up to 9 stops on the way.
export function dayRoute(d, data) {
  const ps = (d.visits || []).map(id => data.poisById.get(id)).filter(Boolean);
  if (!ps.length) return "";
  const at = p => `${p.lat},${p.lon}`, last = ps[ps.length - 1], way = ps.slice(0, -1).slice(0, 9);
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(at(last))}${way.length ? `&waypoints=${encodeURIComponent(way.map(at).join("|"))}` : ""}`;
}

// k: stable key for the tick; g: group; t: what to do; s: when and why; url + go: where to do it
export function todo(plan, data, req) {
  const out = [], seen = new Set(), dress = [];
  const add = x => { if (!seen.has(x.k)) { seen.add(x.k); out.push(x); } };
  if (!plan.hotel) for (const s of plan.segments) {
    const st = data.stays.find(x => x.zone === s.zone), first = plan.days.find(d => d.zone === s.zone);
    if (!st || !first || !s.nights) continue;
    add({ k: "hotel:" + s.zone, g: "hotel", t: `Hotel in ${st.name.split(/[&,(:]/)[0].trim()}`, s: `${nice(first.date)}, ${s.nights} night${s.nights > 1 ? "s" : ""}`, go: "Find one",
      url: `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(st.name.split(/[&,(]/)[0].trim() + ", United Arab Emirates")}${stayDates(plan, s)}&group_adults=${Math.max(1, req.party.adults + req.party.seniors)}&group_children=${req.party.children}` });
  }
  for (const d of plan.days) for (const it of d.items || []) {
    if (it.type !== "visit") continue;
    const p = data.poisById.get(it.id), when = `Day ${d.i + 1}, ${nice(d.date)}, planned for ${clock(it.at)}`;
    const link = p.url ? { url: p.url, go: "Website" } : {};
    if (p.booking === "required") add({ k: "book:" + p.id, g: "book", t: short(p.name), s: when, ...link });
    else if (p.booking === "recommended") add({ k: "book:" + p.id, g: "maybe", t: short(p.name), s: when, ...link });
    else if (it.hoursAssumed || p.confidence === "low") add({ k: "check:" + p.id, g: "check", t: short(p.name), s: `${when}. ${it.hoursAssumed ? "We found no published hours" : "Some details could not be verified"}`, ...link });
    if (p.dress_code) dress.push(short(p.name));
  }
  if (dress.length) add({ k: "pack:cover", g: "pack", t: "Clothes that cover shoulders and knees, and a light scarf", s: `For ${[...new Set(dress)].slice(0, 3).join(", ")}` });
  if (plan.days.some(d => d.hot)) add({ k: "pack:heat", g: "pack", t: "Sun cream, a hat and a water bottle", s: "It is very hot during your dates" });
  return out;
}
