// Rihla — what a tap opens: one place (hours of the week, price, tips, source, 3D) or one ride. Shown in the sheet, over the answer.
import { $, $$, esc, money, moneyRange, fmtMin, fmtDate, toast, store, EMIRATE, CAT_ICON, MODE_ICON, MODE_LABEL } from "../util.js";
import { openIntervals, hhmm } from "../engine/check.js";
import { galleryFor } from "./gallery.js";
import { openSheet, closeSheet, go } from "./stage.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = n => n.split(/\s[—–-]\s|\s\(/)[0].trim();
const mapsLink = p => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
const isoAdd = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// seven rows, one per weekday; the day of the visit is marked, with the visit itself drawn on it
function week(p, visit) {
  const ref = visit?.date || new Date().toISOString().slice(0, 10);
  const dow = (new Date(ref + "T12:00:00Z").getUTCDay() + 6) % 7, monday = isoAdd(ref, -dow);
  const rows = DAYS.map((d, i) => ({ d, iv: openIntervals(p, isoAdd(monday, i)), on: i === dow }));
  if (rows.every(r => !r.iv)) return `<p class="pl-hours-none"><i data-lucide="clock-alert"></i> Opening hours are not published. Check before you go.</p>`;
  const lo = 6 * 60, hi = 24 * 60, pc = m => 100 * (Math.max(lo, Math.min(hi, m)) - lo) / (hi - lo);
  const box = (a, b) => `left:${pc(a).toFixed(1)}%;width:${Math.max(0, pc(b) - pc(a)).toFixed(1)}%`;
  const txt = iv => !iv ? "Unknown" : !iv.length ? "Closed" : iv.some(([a, b]) => b - a >= 1440) ? "24 hours" : iv.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(", ");
  return `<ul class="wk">${rows.map((r, i) => `<li class="${r.on ? "on" : ""} ${r.iv && !r.iv.length ? "shut" : ""}" style="--i:${i}"><b>${r.d}</b><span class="wk-t">${(r.iv || []).map(([a, b]) => `<i style="${box(a, b)}"></i>`).join("")}${r.on && visit ? `<u style="${box(visit.at, visit.at + visit.dur)}"></u>` : ""}</span><em>${txt(r.iv)}</em></li>`).join("")}</ul>
    ${visit ? `<p class="small muted wk-n"><u></u> Your visit, ${esc(fmtDate(visit.date))} ${hhmm(visit.at)}–${hhmm(visit.at + visit.dur)}</p>` : ""}`;
}

// visit: { date, at, dur } when the place is on the plan; edit: { swap(box), move(box), remove() }
export function openPlace(state, id, { visit = null, edit = null } = {}) {
  const p = state.data.poisById.get(id);
  if (!p) return;
  const usable = p.status === "open" || p.status === "seasonal";
  const price = p.price_aed ? (p.price_aed.max === 0 ? "Free" : moneyRange(p.price_aed.min, p.price_aed.max)) : "Not published";
  const facts = [["ticket", "Price", price, p.price_aed?.note], ["hourglass", "Time needed", fmtMin(p.duration_min)],
    p.booking === "required" ? ["calendar-check", "Booking", "Required"] : p.booking === "recommended" ? ["calendar-check", "Booking", "Recommended"] : null,
    p.dress_code ? ["shirt", "Dress code", p.dress_code] : null,
    p.wheelchair ? ["accessibility", "Step-free", { yes: "Yes", partial: "Partly", no: "No" }[p.wheelchair] || "Unknown"] : null,
    p.crowd?.quiet_times ? ["users", "Quieter", p.crowd.quiet_times] : null].filter(Boolean);
  const src = p.sources?.[0], g3 = galleryFor(p.id), listed = state.req.mustSee.includes(id);
  openSheet({
    title: short(p.name), cls: "sh-place",
    html: `<div class="pl-photo ${p.photo ? "" : "none"}">${p.photo ? `<img src="${esc(p.photo.thumb)}" alt="${esc(p.name)}" referrerpolicy="no-referrer">` : `<i data-lucide="${CAT_ICON[p.category] || "map-pin"}"></i>`}</div>
      <p class="pl-where">${esc(EMIRATE[p.emirate])}${usable ? "" : ` · <span class="tag warn">${esc(p.status.replace(/_/g, " "))}</span>`}</p>
      <p class="pl-desc">${esc(p.description)}</p>
      <h3>Opening hours</h3>${week(p, visit)}
      ${p.hours_note ? `<details class="pl-more"><summary>Notes on the hours</summary><p class="small">${esc(p.hours_note)}</p></details>` : ""}
      <dl class="pl-facts2">${facts.map(([ic, k, v, n]) => `<div><dt><i data-lucide="${ic}"></i>${k}</dt><dd>${esc(v)}${n ? `<small>${esc(n)}</small>` : ""}</dd></div>`).join("")}</dl>
      ${p.tips?.length ? `<h3>Good to know</h3><ul class="pl-tips">${p.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      <div class="pl-go">${g3 ? `<button type="button" class="btn btn-gold btn-sm" data-p3d><i data-lucide="box"></i> See it in 3D</button>` : ""}
        <a class="btn btn-ghost btn-sm" href="${mapsLink(p)}" target="_blank" rel="noopener"><i data-lucide="navigation"></i> Directions</a>
        ${p.url ? `<a class="btn btn-ghost btn-sm" href="${esc(p.url)}" target="_blank" rel="noopener"><i data-lucide="external-link"></i> Website</a>` : ""}
        ${!edit && usable ? `<button type="button" class="btn btn-gold btn-sm" data-pmust ${listed ? "disabled" : ""}><i data-lucide="${listed ? "check" : "star"}"></i> ${listed ? "In your must-sees" : "Add to my trip"}</button>` : ""}</div>
      ${edit ? `<div class="pl-edit"><h3>Not quite right?</h3><div class="pl-go"><button type="button" class="btn btn-ghost btn-sm" data-pswap><i data-lucide="replace"></i> Swap it</button><button type="button" class="btn btn-ghost btn-sm" data-pmove><i data-lucide="calendar-days"></i> Another day</button><button type="button" class="btn btn-ghost btn-sm" data-pdel><i data-lucide="trash-2"></i> Remove</button></div><div id="pl-box"></div></div>` : ""}
      <p class="small muted pl-src">Checked ${esc(p.last_checked)}${src ? ` against <a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.title || "this source")}</a>` : ""}.${p.confidence === "low" ? " Some details could not be verified." : ""}${p.photo ? ` Photo: <a href="${esc(p.photo.page)}" target="_blank" rel="noopener">${esc(p.photo.author)}</a>, ${esc(p.photo.license)}.` : ""}</p>`,
    onOpen: d => {
      $("[data-p3d]", d)?.addEventListener("click", () => window.dispatchEvent(new CustomEvent("rihla-open-gallery", { detail: id })));
      $("[data-pmust]", d)?.addEventListener("click", e => {
        if (!state.req.mustSee.includes(id)) state.req.mustSee.push(id);
        store.set("req", state.req); window.dispatchEvent(new Event("rihla-req"));
        e.currentTarget.disabled = true; toast(`${short(p.name)} will be in your next plan.`);
      });
      $("[data-pswap]", d)?.addEventListener("click", () => edit.swap($("#pl-box")));
      $("[data-pmove]", d)?.addEventListener("click", () => edit.move($("#pl-box")));
      $("[data-pdel]", d)?.addEventListener("click", () => { closeSheet(true); edit.remove(); });
    },
  });
}

// one ride between two stops; airport rides lead on to the flights, city rides to the transport map
export function openRide(state, it, { airport = false } = {}) {
  const { data } = state, a = data.geo.point(it.from), b = data.geo.point(it.to);
  const nm = x => short(x?.name || x?.code || "Your hotel");
  const rows = [["Time", fmtMin(it.min)], it.km ? ["Distance", `${it.km} km`] : null, it.aed ? ["Cost", `≈ ${money(it.aed)}${it.perGroup ? "" : " in total"}`] : null,
    it.via_from ? ["Board at", it.via_from] : null, it.via_to ? ["Get off at", it.via_to] : null, it.route ? ["Line", it.route] : null].filter(Boolean);
  const mode = { metro: "transit", train: "transit", bus: "transit", walk: "walking" }[it.mode] || "driving";
  openSheet({
    title: MODE_LABEL[it.mode] || "Getting there", cls: "sh-ride",
    html: `<div class="ride"><span class="ride-e">${esc(nm(a))}</span><span class="ride-l"><i data-lucide="${MODE_ICON[it.mode] || "navigation"}"></i></span><span class="ride-e">${esc(nm(b))}</span></div>
      <dl class="pl-facts2">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      ${it.note ? `<p>${esc(it.note)}</p>` : ""}${it.mode === "train" ? `<p class="small muted">The time includes taxis to and from the stations. Book the train ahead.</p>` : ""}
      <div class="pl-go">${a && b ? `<a class="btn btn-gold btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lon}&destination=${b.lat},${b.lon}&travelmode=${mode}"><i data-lucide="navigation"></i> Directions</a>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-goview="explore/${airport ? "flights" : "transport"}"><i data-lucide="${airport ? "plane" : "train-front"}"></i> ${airport ? "Who flies here" : "Metro, bus and rail map"}</button></div>
      <p class="small muted">Times are without traffic plus a small buffer. Fares are estimates.</p>`,
  });
}
