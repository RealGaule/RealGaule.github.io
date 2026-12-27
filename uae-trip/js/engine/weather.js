// Rihla — the forecast for each day of a plan, from Open-Meteo (open-meteo.com, CC BY 4.0; free for non-commercial use, no key).
// Only fixed area points are sent, never the trip dates or places. Days beyond the forecast keep the typical temperature for the month.
export const POINTS = { auh: [24.45, 54.38], ain: [24.21, 55.74], dhafra: [23.13, 53.77], dxb: [25.2, 55.27], desert: [24.9, 55.55], hatta: [24.8, 56.12],
  north: [25.36, 55.42], rak: [25.78, 55.95], jais: [25.94, 56.17], fuj: [25.13, 56.33] };
const AREA = { "ain-city": "ain", "auh-dhafra": "dhafra", "dxb-desert": "desert", "dxb-hatta": "hatta", "rak-city": "rak", "rak-mountains": "jais", "fuj-coast": "fuj", "fuj-mountains": "fuj", "shj-east": "fuj", "uaq-city": "north", "ajm-city": "north" };
const NAME = { auh: "Abu Dhabi", ain: "Al Ain", dhafra: "Al Dhafra desert", dxb: "Dubai", desert: "the Dubai desert", hatta: "Hatta", north: "Sharjah", rak: "Ras Al Khaimah", jais: "Jebel Jais", fuj: "Fujairah" };
export const areaOf = zone => AREA[zone] || { auh: "auh", dxb: "dxb", shj: "north" }[String(zone).slice(0, 3)] || "dxb";
export const areaName = a => NAME[a];

// where the traveler spends the day: the area with most time at stops, else the hotel's
export function dayArea(d, data) {
  const t = {};
  for (const it of d.items || []) if (it.type === "visit") { const a = areaOf(data.poisById.get(it.id).zone); t[a] = (t[a] || 0) + it.dur; }
  return Object.keys(t).sort((a, b) => t[b] - t[a])[0] || areaOf(d.zone);
}

// WMO weather codes -> words and an icon
export function sky(code) {
  return code === 0 ? ["Clear", "sun"] : code <= 2 ? ["Partly cloudy", "cloud-sun"] : code === 3 ? ["Cloudy", "cloud"] : code <= 48 ? ["Fog", "cloud-fog"]
    : code <= 57 ? ["Drizzle", "cloud-drizzle"] : code <= 67 ? ["Rain", "cloud-rain"] : code <= 77 ? ["Snow", "cloud-snow"] : code <= 82 ? ["Showers", "cloud-rain"] : code <= 86 ? ["Snow", "cloud-snow"] : ["Thunderstorm", "cloud-lightning"];
}

export const dubaiToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const RANGE = 16;
export const inRange = (iso, today = dubaiToday()) => iso >= today && iso <= addDays(today, RANGE - 1);
export const firstForecast = iso => addDays(iso, 1 - RANGE);      // the day this date first gets a forecast

// Open-Meteo reply -> { area: { date: {code, hi, lo, rain, gust} } }; a day with a missing temperature is left out
export function parse(areas, json) {
  const out = {}, num = x => typeof x === "number" && Number.isFinite(x);
  (Array.isArray(json) ? json : [json]).forEach((r, i) => {
    const q = r?.daily; if (!q?.time || !areas[i]) return;
    out[areas[i]] = Object.fromEntries(q.time.map((t, k) => [t, { code: q.weather_code?.[k], hi: q.temperature_2m_max?.[k], lo: q.temperature_2m_min?.[k], rain: q.precipitation_probability_max?.[k] ?? null, gust: q.wind_gusts_10m_max?.[k] ?? null }])
      .filter(([, w]) => num(w.hi) && num(w.lo) && num(w.code)));
  });
  return out;
}

// a caution only where it changes the day: rain or strong gusts with stops outdoors
export function caution(w, stops) {
  const out = stops.filter(p => p.setting === "outdoor");
  if (!out.length) return "";
  const why = w.code >= 95 ? "Thunderstorms possible" : (w.rain ?? 0) >= 50 ? "Rain is likely" : (w.gust ?? 0) >= 50 ? "Strong gusts" : "";
  return why ? `${why}: have an indoor backup for ${out.slice(0, 2).map(p => p.name.split(/\s[—–-]\s|\s\(/)[0].trim()).join(" and ")}.` : "";
}

let kept = { at: 0, by: {} };
export async function forecast(areas, get = fetch, now = Date.now()) {
  if (now - kept.at > 3600e3) kept = { at: now, by: {} };
  const need = [...new Set(areas)].filter(a => !kept.by[a]);
  if (need.length) {
    const q = i => need.map(a => POINTS[a][i]).join(",");
    const r = await get(`https://api.open-meteo.com/v1/forecast?latitude=${q(0)}&longitude=${q(1)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_gusts_10m_max&timezone=Asia%2FDubai&forecast_days=${RANGE}`,
      { signal: AbortSignal.timeout(8000), referrerPolicy: "no-referrer", credentials: "omit" });
    if (!r.ok) throw new Error("forecast " + r.status);
    Object.assign(kept.by, parse(need, await r.json()));
  }
  return kept.by;
}
