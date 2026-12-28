// Rihla — itinerary check, run from the one Rihla conversation when someone pastes a plan (chatbot, blog, friend).
// Steps: K2 reads the text into stops (/extract) -> the checker runs here on Rihla's data -> K2 drives the tools
// (alternatives, travel times, re-checks) through /agent-step -> its fix is re-checked before it is shown.
import { $, esc, toast } from "../util.js";
import { openPlace } from "./place.js";
import { extractItinerary, agentStep } from "../k2.js";
import { runAgent, parseExtract } from "../engine/agent.js";
import { checkItinerary, toMin, WHEELCHAIR_RE } from "../engine/check.js";
import { checkBoard, diffStops } from "./timeline.js";

const EXAMPLES = [
  { label: "Dubai in July", text: `Day 1 — Monday 12 July 2027
09:00–11:00 Dubai Miracle Garden: walk the flower displays
11:30–13:00 Dubai Butterfly Garden
14:00–16:00 Al Qudra Lakes and Love Lake
19:30–20:30 Dubai Fountain show
Day 2 — Tuesday 13 July 2027
10:00–13:00 Hatta Wadi Hub: zipline and mountain biking
13:30–15:00 Hatta Dam kayaking
18:00–21:00 Evening desert safari` },
  { label: "Ras Al Khaimah at New Year", text: `Sunday, December 27, 2026
10:00–12:00 Jebel Jais Viewing Deck Park
12:30–15:00 Jebel Jais zipline (Jais Flight)
Monday, December 28, 2026
10:00–12:00 Al Jazirah Al Hamra Heritage Village
13:00–14:00 Dhayah Fort
Tuesday, December 29, 2026
10:00–12:00 Museum of the Future
13:00–14:30 Burj Al Arab inside tour` },
];
const ICON = { extract: "scan-text", check_itinerary: "list-checks", search_places: "search", get_place: "file-search", travel_time: "car", find_alternatives: "shuffle", plan_trip: "map", recheck: "shield-check", retry: "rotate-ccw", finish: "sparkles" };
const LABEL = { extract: "Read the itinerary", check_itinerary: "Check against Rihla's data", search_places: "Search places", get_place: "Look up facts", travel_time: "Travel time", find_alternatives: "Find alternatives", plan_trip: "Build plans", recheck: "Re-check the fix", retry: "Retry", finish: "Write the answer" };
const KIND = { closed_temporarily: "Closed", closed_permanently: "Closed for good", not_open_yet: "Not open yet", out_of_season: "Out of season", closed_day: "Closed that day", outside_hours: "Outside opening hours", transfer: "Not enough time to get there", midday_heat: "Midday heat outdoors", long_day: "Very long day", closed_risk: "May still be closed", step_free: "Not step-free", tight_transfer: "Tight transfer", overlap: "Overlaps another stop", date_past: "Dates in the past", partly_outside: "Partly outside opening hours", no_show: "No show at that time" };

export const CHECK_EXAMPLES = EXAMPLES;
export const traceHTML = (trace, live) => `<ol class="ck-steps">${trace.map(t => `<li class="${t.err ? "err" : ""}"><i data-lucide="${ICON[t.tool] || "dot"}"></i><b>${esc(LABEL[t.tool] || t.tool)}</b><span>${esc(t.view)}</span><em>${t.s.toFixed(1)} s</em></li>`).join("")}${live ? `<li class="live"><i data-lucide="loader"></i><b>Working</b><span>${esc(live)}</span><em></em></li>` : ""}</ol>`;

// Runs the whole check. onStep(trace, live, itin) is called after every step so the caller can redraw; itin is there as soon
// as the text is read, so the timeline shows seconds in, while the agent still works on the fix.
export async function runCheck(state, text, onStep = () => {}) {
  const t0 = performance.now(), trace = [];
  const add = (tool, view, err = false) => { trace.push({ tool, view, s: (performance.now() - t0) / 1000, err }); onStep(trace, null); };
  onStep(trace, "Reading your itinerary with K2…");
  let itin = null, res = null;
  try {
    itin = parseExtract((await extractItinerary(text)).lines);
    const n = itin.days.reduce((s, d) => s + d.stops.length, 0);
    if (!n) throw new Error("no places found in the text");
    if (WHEELCHAIR_RE.test(text)) itin.wheelchair = true;
    add("extract", `Found ${n} place${n > 1 ? "s" : ""} over ${itin.days.length} day${itin.days.length > 1 ? "s" : ""}`);
    onStep(trace, "Working out a fix…", itin);
    const taskId = "ck" + Date.now().toString(36);
    res = await runAgent({ task: "Check this itinerary:\n\n" + text, data: state.data, itinerary: itin, today: new Date().toISOString().slice(0, 10),
      onStep: s => { trace.push({ tool: s.tool, view: s.view, s: (performance.now() - t0) / 1000 }); onStep(trace, s.tool === "finish" ? null : "Thinking about the fix…"); },
      callModel: async (messages, tools, choice) => { const j = await agentStep(taskId, messages, tools, choice); return { message: j.message, usage: j.usage }; } });
  } catch (e) {
    add("retry", e.limited ? "Daily AI limit reached for this connection" : `Stopped: ${e.message}`, true);
  }
  onStep(trace, null);
  return { itin, final: res?.ok ? res.final : null, ok: !!res?.ok, trace };
}

// The report, rebuilt from what was stored (the checker re-runs here, so problems always come from Rihla's data).
export function checkReport(state, chk0) {
  const { itin, final: fin, ok } = chk0;
  if (!itin?.days?.length) return `<p class="muted">Rihla could not read places from that text. Try a list with one place per line, with dates and times.</p>`;
  const chk = checkItinerary(itin, state.data);
  const hard = chk.issues.filter(i => i.severity === "hard");
  const fixFor = (i) => (fin?.problems || []).find(p => p.day === i.day && (p.place || "").toLowerCase().includes(String(i.stop || "").toLowerCase().slice(0, 12)))?.fix;
  const fixed = fin?.fixed_itinerary?.days?.length ? fin.fixed_itinerary : null;
  const fixChk = fixed ? checkItinerary(fixed, state.data, { wheelchair: !!itin.wheelchair }) : null;
  const diff = fixed ? diffStops(chk.stops, fixChk.stops) : null;
  const left = fixChk?.summary.hard || 0;
  return `${stats(chk)}
    ${fin?.summary ? `<p>${esc(clip(fin.summary))}</p>` : !ok ? `<p class="muted small">The agent did not finish a fix; the check below comes straight from Rihla's data.</p>` : ""}
    ${hard.length ? "" : `<p class="ck-ok"><i data-lucide="check-circle-2"></i> No problems in the stops Rihla could check.</p>`}
    ${fixed ? `<div class="ck-toggle" role="group" aria-label="Which itinerary to show">
      <button type="button" data-ckv="before" aria-pressed="true">Your plan<span class="${hard.length ? "bad" : "ok"}">${count(hard.length)}</span></button>
      <button type="button" data-ckv="after" aria-pressed="false">Corrected plan<span class="${left ? "bad" : "ok"}">${count(left)}</span></button></div>` : ""}
    <div data-ckp="before">${checkBoard(chk, state.data, { kind: KIND, fix: i => fixFor(i) || "" })}</div>
    ${fixed ? `<div data-ckp="after" hidden>${checkBoard(fixChk, state.data, { kind: KIND, change: diff.change })}
      ${diff.removed.length ? `<p class="small muted">Taken out: ${diff.removed.map(s => esc(s.name)).join(" · ")}</p>` : ""}
      <div class="ck-act"><button type="button" class="btn btn-gold btn-sm" data-ck="ics"><i data-lucide="calendar-plus"></i> Add to calendar</button><button type="button" class="btn btn-ghost btn-sm" data-ck="copy"><i data-lucide="copy"></i> Copy</button></div>
      <p class="small muted">Re-checked against the same data. Nothing is booked.</p></div>
      <button type="button" class="btn btn-gold btn-sm ck-see" data-ckv="after"><i data-lucide="shield-check"></i> See the corrected plan</button>` : ""}`;
}
const count = n => (n ? `${n} problem${n > 1 ? "s" : ""}` : "no problems");
const stats = chk => { const { checked, visits, hard, soft } = chk.summary; return `<div class="ck-stats"><div><b>${checked}</b><span>of ${visits} stops checked</span></div><div class="${hard ? "bad" : "good"}"><b>${hard}</b><span>problem${hard === 1 ? "" : "s"}</span></div><div><b>${soft}</b><span>warning${soft === 1 ? "" : "s"}</span></div></div>`; };

// what the checker alone finds, shown while the agent is still working
export function previewReport(state, itin) {
  const chk = checkItinerary(itin, state.data);
  return stats(chk) + checkBoard(chk, state.data, { kind: KIND });
}
// switch a report between the pasted and the corrected plan
export function reportView(msg, v) {
  msg.querySelectorAll("[data-ckp]").forEach(p => (p.hidden = p.dataset.ckp !== v));
  msg.querySelectorAll(".ck-toggle [data-ckv]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.ckv === v)));
  const see = msg.querySelector(".ck-see"); if (see) see.hidden = v === "after";
}
export function reportAction(kind, chk0, state) {
  const fixed = chk0?.final?.fixed_itinerary;
  if (!fixed?.days?.length) return;
  if (kind === "ics") downloadIcs(fixed, state.data);
  if (kind === "copy") navigator.clipboard?.writeText(fixed.days.map(d => d.date + "\n" + d.stops.map(s => `${[s.start, s.end].filter(Boolean).join("-")} ${s.place}`).join("\n")).join("\n\n")).then(() => toast("Copied."));
}

// keep the model's summary short: first three sentences, no bullet lists
const clip = s => String(s).replace(/\s*-\s+(Sun|Mon|Tue|Wed|Thu|Fri|Sat|Day)\b[\s\S]*$/, "").split(/(?<=[.!?])\s+/).slice(0, 3).join(" ");

function downloadIcs(itin, data) {
  const pad = n => String(n).padStart(2, "0");
  const stamp = (date, min) => { const d = new Date(new Date(`${date}T00:00:00Z`).getTime() + (min - 240) * 60000); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`; };
  const escI = s => String(s).replace(/[,;\\]/g, m => "\\" + m).replace(/\n/g, "\\n");
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rihla//Itinerary check//EN", "CALSCALE:GREGORIAN"];
  itin.days.forEach((d, di) => d.stops.forEach((s, si) => {
    const a = toMin(s.start), b = toMin(s.end);
    if (a === null) return;
    L.push("BEGIN:VEVENT", `UID:ck-${d.date}-${di}-${si}@rihla`, `DTSTAMP:${stamp(d.date, 0)}`, `DTSTART:${stamp(d.date, a)}`, `DTEND:${stamp(d.date, b ?? a + 60)}`, `SUMMARY:${escI(s.place)}`, "END:VEVENT");
  }));
  L.push("END:VCALENDAR");
  const url = URL.createObjectURL(new Blob([L.join("\r\n")], { type: "text/calendar" }));
  const a = document.createElement("a"); a.href = url; a.download = "rihla-checked-itinerary.ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// the checked stops on a map, beside the timeline: green fits, red does not
let cmap = null, ckey = "";
export function checkMap(state, chk0, v) {
  const box = $("#talk-map"), it = v === "after" ? chk0.final?.fixed_itinerary : chk0.itin;
  if (!box || !window.L || !it?.days?.length) return;
  const key = v + JSON.stringify(it.days);
  if (cmap && key === ckey && box.contains(cmap.getContainer())) return;
  ckey = key;
  const chk = checkItinerary(it, state.data, { wheelchair: !!chk0.itin.wheelchair });
  const at = chk.stops.map(s => ({ s, p: s.id && state.data.poisById.get(s.id), bad: chk.issues.some(i => i.severity === "hard" && i.day === s.day && i.stop === s.name) })).filter(x => x.p);
  box.hidden = false;
  $("#talk").classList.add("has-map");       // shown before Leaflet measures it
  if (cmap) cmap.remove();
  box.innerHTML = `<div class="map-card illum"><div class="map-top"><b>${v === "after" ? "Corrected plan" : "Your plan"}</b></div><div id="ck-map"></div></div>`;
  cmap = L.map("ck-map", { scrollWheelZoom: false, zoomSnap: .25 }).setView([25, 55.2], 8);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19 }).addTo(cmap);
  at.forEach((x, i) => L.marker([x.p.lat, x.p.lon], { title: x.s.name, alt: `Day ${x.s.day}: ${x.s.name}${x.bad ? ", problem" : ""}`, zIndexOffset: x.bad ? 500 : 0,
    icon: L.divIcon({ className: `pin-box drop${x.bad ? " bad" : ""}`, iconSize: [28, 34], iconAnchor: [14, 32], html: `<svg class="pin" style="--i:${i}" viewBox="0 0 28 34"><path d="M14 33C14 33 2 20 2 12a12 12 0 0 1 24 0c0 8-12 21-12 21z" fill="${x.bad ? "#a83f32" : "#3d7a4a"}" stroke="#fff" stroke-width="2"/><text x="14" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" font-family="Inter,sans-serif">${x.s.day}</text></svg>` }) })
    .on("click", () => openPlace(state, x.p.id)).addTo(cmap));
  const pts = at.map(x => [x.p.lat, x.p.lon]);
  const m = cmap, fit = () => { if (m !== cmap || !m.getContainer().offsetWidth) return; m.invalidateSize(); if (pts.length) m.fitBounds(pts, { padding: [40, 40], maxZoom: 13, animate: false }); };
  new ResizeObserver(fit).observe(m.getContainer());   // also fires when the screen with the map appears
}
