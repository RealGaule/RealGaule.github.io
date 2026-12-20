// Rihla — itinerary check, run from the one Rihla conversation when someone pastes a plan (chatbot, blog, friend).
// Steps: K2 reads the text into stops (/extract) -> the checker runs here on Rihla's data -> K2 drives the tools
// (alternatives, travel times, re-checks) through /agent-step -> its fix is re-checked before it is shown.
import { esc, toast } from "../util.js";
import { extractItinerary, agentStep } from "../k2.js";
import { runAgent, parseExtract } from "../engine/agent.js";
import { checkItinerary, toMin, WHEELCHAIR_RE } from "../engine/check.js";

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
  { label: "Ras Al Khaimah at New Year", text: `Sunday 27 December 2026
10:00–12:00 Jebel Jais Viewing Deck Park
12:30–15:00 Jebel Jais zipline (Jais Flight)
Monday 28 December 2026
10:00–12:00 Al Jazirah Al Hamra Heritage Village
13:00–14:00 Dhayah Fort
Tuesday 29 December 2026
10:00–12:00 Museum of the Future
13:00–14:30 Burj Al Arab inside tour` },
];
const ICON = { extract: "scan-text", check_itinerary: "list-checks", search_places: "search", get_place: "file-search", travel_time: "car", find_alternatives: "shuffle", plan_trip: "map", recheck: "shield-check", retry: "rotate-ccw", finish: "sparkles" };
const LABEL = { extract: "Read the itinerary", check_itinerary: "Check against Rihla's data", search_places: "Search places", get_place: "Look up facts", travel_time: "Travel time", find_alternatives: "Find alternatives", plan_trip: "Build plans", recheck: "Re-check the fix", retry: "Retry", finish: "Write the answer" };
const KIND = { closed_temporarily: "Closed", closed_permanently: "Closed for good", not_open_yet: "Not open yet", out_of_season: "Out of season", closed_day: "Closed that day", outside_hours: "Outside opening hours", transfer: "Not enough time to get there", midday_heat: "Midday heat outdoors", long_day: "Very long day", closed_risk: "May still be closed", step_free: "Not step-free", tight_transfer: "Tight transfer", date_past: "Dates in the past", partly_outside: "Partly outside opening hours", no_show: "No show at that time" };

export const CHECK_EXAMPLES = EXAMPLES;
export const traceHTML = (trace, live) => `<ol class="ck-steps">${trace.map(t => `<li class="${t.err ? "err" : ""}"><i data-lucide="${ICON[t.tool] || "dot"}"></i><b>${esc(LABEL[t.tool] || t.tool)}</b><span>${esc(t.view)}</span><em>${t.s.toFixed(1)} s</em></li>`).join("")}${live ? `<li class="live"><i data-lucide="loader"></i><b>Working</b><span>${esc(live)}</span><em></em></li>` : ""}</ol>`;

// Runs the whole check. onStep(trace) is called after every step so the caller can redraw.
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
    onStep(trace, "Checking every stop…");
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
  const hard = chk.issues.filter(i => i.severity === "hard"), soft = chk.issues.filter(i => i.severity === "soft");
  const unmatched = chk.stops.filter(s => !s.id).map(s => s.name);
  const fixFor = (i) => (fin?.problems || []).find(p => p.day === i.day && (p.place || "").toLowerCase().includes(String(i.stop || "").toLowerCase().slice(0, 12)))?.fix;
  const issueCard = (i, sev) => `<li class="ck-issue ${sev}"><div class="ck-issue-h"><span class="tag ${sev === "hard" ? "warn" : ""}">${esc(KIND[i.kind] || i.kind)}</span> <b>Day ${i.day}</b> · ${esc(i.stop || "")}</div>
      <p>${esc(i.text)}</p>${fixFor(i) ? `<p class="ck-fix"><i data-lucide="wand-2"></i> ${esc(fixFor(i))}</p>` : ""}
      ${i.evidence ? `<p class="small muted">Rihla data checked ${esc(i.evidence.last_checked)}${i.evidence.source ? ` · <a href="${esc(i.evidence.source)}" target="_blank" rel="noopener">source</a>` : ""}${i.evidence.confidence === "low" ? " · low confidence" : ""}${i.match === "weak" ? " · place guessed from the description" : ""}</p>` : ""}</li>`;
  const fixed = fin?.fixed_itinerary?.days?.length ? fin.fixed_itinerary : null;
  const fixChk = fixed ? checkItinerary(fixed, state.data, { wheelchair: !!itin.wheelchair }) : null;
  return `
    <div class="ck-stats"><div><b>${chk.summary.checked}</b><span>of ${chk.summary.visits} stops checked</span></div><div class="${hard.length ? "bad" : "good"}"><b>${hard.length}</b><span>problem${hard.length === 1 ? "" : "s"}</span></div><div><b>${soft.length}</b><span>warning${soft.length === 1 ? "" : "s"}</span></div></div>
    ${fin?.summary ? `<p>${esc(clip(fin.summary))}</p>` : !ok ? `<p class="muted small">The agent did not finish a fix; the check below comes straight from Rihla's data.</p>` : ""}
    ${hard.length ? `<ul class="ck-issues">${hard.map(i => issueCard(i, "hard")).join("")}</ul>` : `<p class="ck-ok"><i data-lucide="check-circle-2"></i> No problems in the stops Rihla could check.</p>`}
    ${soft.length ? `<details class="ck-soft"><summary>${soft.length} warning${soft.length === 1 ? "" : "s"}</summary><ul class="ck-issues">${soft.map(i => issueCard(i, "soft")).join("")}</ul></details>` : ""}
    ${unmatched.length ? `<p class="small muted">Not in Rihla's data, so not checked: ${unmatched.map(esc).join(" · ")}</p>` : ""}
    ${fixed ? `<div class="ck-fixed"><h4><i data-lucide="shield-check"></i> Corrected itinerary <span class="tag ${fixChk.summary.hard ? "warn" : "ok"}">re-checked: ${fixChk.summary.hard ? fixChk.summary.hard + " problem" + (fixChk.summary.hard > 1 ? "s" : "") : "no problems"}</span></h4>
      ${fixed.days.map(d => `<div class="ck-day"><b>${esc(d.date)}</b><ul>${d.stops.map(s => `<li><span>${esc([s.start, s.end].filter(Boolean).join("–"))}</span> ${esc(s.place)}</li>`).join("")}</ul></div>`).join("")}
      <div class="ck-act"><button type="button" class="btn btn-ghost btn-sm" data-ck="ics"><i data-lucide="calendar-plus"></i> Add to calendar</button><button type="button" class="btn btn-ghost btn-sm" data-ck="copy"><i data-lucide="copy"></i> Copy</button></div>
      <p class="small muted">Nothing is booked. Rihla's data was checked on the dates shown.</p></div>` : ""}`;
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
