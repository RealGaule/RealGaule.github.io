// Rihla — day timelines. checkBoard: one row per stop, the visit drawn against the place's opening hours and the drive there
// (used by the itinerary check). dayStrip: one lane per day of a plan (used by the plan page). HTML and CSS only.
import { esc, fmtDate, fmtMin, CAT_ICON } from "../util.js";
import { hhmm, toMin, openIntervals } from "../engine/check.js";

const H = 60;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const label = m => `${String(Math.floor(m / H) % 24).padStart(2, "0")}`;

function scale(lo, hi) {
  const pct = m => 100 * (clamp(m, lo, hi) - lo) / (hi - lo);
  const box = (a, b) => `left:${pct(a).toFixed(2)}%;width:${Math.max(0, pct(b) - pct(a)).toFixed(2)}%`;
  const ticks = []; for (let t = Math.ceil(lo / 180) * 180; t <= hi; t += 180) ticks.push(t);
  return { pct, box, ticks, lo, hi };
}
const axis = sc => `<div class="tb-axis" aria-hidden="true">${sc.ticks.map(t => `<i style="left:${sc.pct(t).toFixed(2)}%">${label(t)}</i>`).join("")}</div>`;
const grid = sc => sc.ticks.map(t => `<i class="tb-tick" style="left:${sc.pct(t).toFixed(2)}%"></i>`).join("");

// ------------------------------------------------------------------ the itinerary check
const endOf = s => { const a = toMin(s.start), b = toMin(s.end); return a === null ? null : b === null ? a + 60 : b <= a ? b + 1440 : b; };
const SHUT = new Set(["closed_temporarily", "closed_permanently", "not_open_yet", "out_of_season", "closed_day"]);

// what changed between the pasted plan and the corrected one
export function diffStops(before, after) {
  // the agent often adds the area to a name ("The Green Planet (City Walk)"): that is the same stop
  const base = s => String(s.name).toLowerCase().normalize("NFKD").replace(/\(.*?\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const eq = (a, b) => (a.id && a.id === b.id) || base(a) === base(b);
  const left = before.map(s => ({ ...s }));
  const take = f => { const i = left.findIndex(f); return i < 0 ? null : left.splice(i, 1)[0]; };
  const same = after.map(s => take(o => eq(o, s) && o.day === s.day && o.start === s.start && o.end === s.end));
  const change = after.map((s, i) => {
    if (same[i]) return null;
    const o = take(x => eq(x, s));
    if (!o) return { kind: "new", text: "New" };
    return { kind: "moved", text: o.day !== s.day ? `Moved from day ${o.day}` : o.start !== s.start ? `Was ${o.start || "untimed"}` : "New end time" };
  });
  return { change, removed: left };
}

// chk: result of checkItinerary; o.kind: labels per issue kind; o.fix(issue): text or ""; o.change: from diffStops
export function checkBoard(chk, data, { kind, fix = () => "", change = null } = {}) {
  const times = chk.stops.flatMap(s => (toMin(s.start) === null ? [] : [toMin(s.start), endOf(s)]));
  const sc = scale(Math.min(8 * H, Math.floor(Math.min(...times, 8 * H) / H) * H), clamp(Math.ceil(Math.max(...times, 22 * H) / H) * H, 22 * H, 27 * H));
  const pool = chk.issues.filter(i => i.severity !== "info").slice();
  const rows = chk.stops.map((s, i) => {
    const mine = [];
    // issues are listed in stop order, so two visits to one place on one day each get their own
    for (let k = 0; k < pool.length; k++) if (pool[k].day === s.day && pool[k].stop === s.name && !mine.some(m => m.kind === pool[k].kind)) { mine.push(pool[k]); pool.splice(k--, 1); }
    return { s, mine, ch: change?.[i] || null };
  });
  const days = [...new Set(chk.stops.map(s => s.day))];
  return `<div class="tb">${days.map(n => {
    const rs = rows.filter(r => r.s.day === n), date = rs[0].s.date;
    const bad = rs.reduce((a, r) => a + r.mine.filter(i => i.severity === "hard").length, 0);
    return `<section class="tb-day"><header><b>Day ${n}</b>${date ? `<span>${esc(fmtDate(date))}</span>` : ""}<em class="${bad ? "bad" : ""}">${bad ? `${bad} problem${bad > 1 ? "s" : ""}` : ""}</em></header>
      ${axis(sc)}${rs.map(r => row(r, sc, data, kind, fix)).join("")}
      ${pool.filter(i => i.day === n && !i.stop).map(i => `<p class="tb-note">${esc(i.text)}</p>`).join("")}</section>`;
  }).join("")}
    <p class="tb-key" aria-hidden="true"><span><i class="kx open"></i>Open</span><span><i class="kx go"></i>Travel</span><span><i class="kx ok"></i>Your visit</span><span><i class="kx bad"></i>Problem</span>${chk.summary.unmatched ? `<span><i class="kx na"></i>Not checked</span>` : ""}</p></div>`;
}

function row({ s, mine, ch }, sc, data, KIND, fix) {
  const hard = mine.filter(i => i.severity === "hard"), top = hard[0] || mine[0];
  const cls = hard.length ? "hard" : mine.length ? "soft" : s.id ? "ok" : "na";
  const p = s.id ? data.poisById.get(s.id) : null;
  const shut = mine.some(i => SHUT.has(i.kind));
  const iv = p && s.date && !shut ? openIntervals(p, s.date) : null;
  const noHours = p && !shut && !iv;
  const a = toMin(s.start), b = endOf(s), t = s.travel;
  // the drive starts when the last visit ends; whatever runs past this visit's start is late
  const arrive = t ? t.leave + t.min : null, late = t && mine.some(i => i.kind === "transfer" || i.kind === "tight_transfer");
  const track = `<div class="tb-track${shut ? " shut" : ""}" aria-hidden="true">${grid(sc)}
      ${(iv || []).filter(([x, y]) => y > sc.lo && x < sc.hi).map(([x, y]) => `<i class="tb-open" style="${sc.box(x, y)}"></i>`).join("")}
      ${a !== null ? `<i class="tb-bar" style="${sc.box(a, b)}"></i>` : ""}
      ${t ? `<i class="tb-go${late ? " late" : ""}" style="${sc.box(t.leave, arrive)}"></i>` : ""}</div>`;
  const tag = top ? `<span class="tb-tag ${cls}">${esc(KIND[top.kind] || top.kind)}${mine.length > 1 ? ` +${mine.length - 1}` : ""}</span>`
    : ch ? `<span class="tb-tag ${ch.kind}">${esc(ch.text)}</span>` : cls === "na" ? `<span class="tb-tag na">Not in our data</span>` : noHours ? `<span class="tb-tag na">Hours unknown</span>` : `<span class="tb-tag ok"><i data-lucide="check"></i><span class="sr-only">No problem found</span></span>`;
  const head = `<span class="tb-time">${a === null ? "No time" : esc([s.start, s.end].filter(Boolean).join("–"))}</span><b>${esc(s.name)}</b>${tag}`;
  if (!mine.length) return `<div class="tb-row ${cls}${ch ? " changed" : ""}"><div class="tb-h">${head}</div>${track}</div>`;
  return `<details class="tb-row ${cls}" ${hard.length ? "open" : ""}><summary><div class="tb-h">${head}<i data-lucide="chevron-down" class="tb-chev"></i></div>${track}</summary>
    <div class="tb-d">${mine.map(i => `<p>${esc(i.text)}</p>`).join("")}
      ${fix(top) ? `<p class="ck-fix"><i data-lucide="wand-2"></i><span>${esc(fix(top))}</span></p>` : ""}
      ${top.evidence ? `<p class="small muted">Checked ${esc(top.evidence.last_checked)}${top.evidence.source ? ` · <a href="${esc(top.evidence.source)}" target="_blank" rel="noopener">source</a>` : ""}${top.evidence.confidence === "low" ? " · low confidence" : ""}${top.match === "weak" ? " · place guessed from the description" : ""}</p>` : ""}</div></details>`;
}

// ------------------------------------------------------------------ one day of a plan
export function dayStrip(d, data, color, hot) {
  const its = (d.items || []).filter(i => Number.isFinite(i.at));
  if (!its.some(i => i.type === "visit")) return "";
  const len = i => i.dur ?? i.min ?? 45;
  const sc = scale(Math.min(8 * H, Math.floor(Math.min(...its.map(i => i.at)) / H) * H), clamp(Math.ceil(Math.max(...its.map(i => i.at + len(i))) / H) * H, 22 * H, 27 * H));
  let n = 0;
  return `<div class="ds no-print" style="--c:${color}">
    <div class="ds-lane">${hot ? `<i class="ds-heat" style="${sc.box(11 * H, 16 * H)}" title="Midday heat, 11:00–16:00"></i>` : ""}<i class="ds-night" style="${sc.box(d.sunset, sc.hi)}"></i>${grid(sc)}
      ${its.map(i => {
        const st = sc.box(i.at, i.at + len(i));
        if (i.type === "travel") return `<i class="ds-go" style="${st}" title="Travel, ${fmtMin(i.min)}"></i>`;
        if (i.type === "meal") return `<i class="ds-meal" style="${st}" title="${i.meal === "lunch" ? "Lunch" : "Dinner"}, ${hhmm(i.at)}"><i data-lucide="utensils"></i></i>`;
        const p = data.poisById.get(i.id);
        return `<button type="button" class="ds-stop${i.dur < 60 ? " short" : ""}" style="${st}" data-goto="${i.id}" title="${esc(p.name)}, ${hhmm(i.at)}–${hhmm(i.at + i.dur)}" aria-label="Stop ${++n}: ${esc(p.name)}, ${hhmm(i.at)} to ${hhmm(i.at + i.dur)}"><b>${n}</b><i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i></button>`;
      }).join("")}</div>${axis(sc)}</div>`;
}
