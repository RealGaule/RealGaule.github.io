// Rihla — plan cards, radar charts and the comparison table.
import { $, $$, esc, icons, money, EMIRATE, fmtMin } from "../util.js";
import { DIMENSIONS, GROUPS, defaultPrefs } from "../engine/dims.js";
import { openDetail } from "./detail.js";
import { drawRoutes } from "./routemap.js";
import { openSheet, closeSheet } from "./stage.js";

const SHORT = { budget_fit: "Budget", value: "Value", luxury: "Luxury", relaxed: "Relaxed", late_starts: "Late starts",
  few_moves: "Few moves", low_transit: "Less transit", landmark: "Landmarks", culture: "Culture", museum: "Museums", desert: "Desert",
  mountain: "Mountains", beach: "Beaches", shopping: "Shopping", food: "Food", themepark: "Theme parks", nightlife: "Nightlife",
  nature: "Nature", photo: "Photo", adventure: "Adventure", coverage: "Emirates", offbeat: "Offbeat", avoid_crowds: "No crowds",
  kids: "Kids", seniors: "Seniors", wheelchair: "Step-free", heat_safe: "Heat-safe", alcohol: "Drinks", local_life: "Local life" };
const DEFAULT_RADAR = ["landmark", "culture", "beach", "desert", "food", "relaxed", "low_transit", "value"];
let view = "cards";

export function radarDims(prefs) {
  const pr = { ...defaultPrefs(), ...prefs };
  const chosen = DIMENSIONS.filter(d => pr[d.id] === "must" || pr[d.id] === "important").map(d => d.id);
  for (const d of DEFAULT_RADAR) if (chosen.length < 8 && !chosen.includes(d)) chosen.push(d);
  return chosen.slice(0, 8);
}

export function radarSVG(metrics, dims, color = "var(--gold)", size = 240) {
  const W = size + 90, c = size / 2, cx = W / 2, R = size / 2 - 26, n = dims.length;
  const pt = (i, r) => { const a = -Math.PI / 2 + 2 * Math.PI * i / n; return [cx + r * Math.cos(a), c + r * Math.sin(a)]; };
  const ring = f => dims.map((_, i) => pt(i, R * f).join(",")).join(" ");
  const poly = dims.map((d, i) => pt(i, R * Math.max(0.04, (metrics[d] ?? 0) / 100)).join(",")).join(" ");
  const lab = id => SHORT[id] || DIMENSIONS.find(d => d.id === id)?.label || id;
  return `<svg class="radar" viewBox="0 0 ${W} ${size}" role="img" aria-label="Scores: ${dims.map(d => `${lab(d)} ${metrics[d]}`).join(", ")}">
    ${[0.25, 0.5, 0.75, 1].map(f => `<polygon points="${ring(f)}" fill="none" stroke="var(--line)" stroke-width="1"/>`).join("")}
    ${dims.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${cx}" y1="${c}" x2="${x}" y2="${y}" stroke="var(--line)"/>`; }).join("")}
    <polygon points="${poly}" fill="${color}" fill-opacity=".22" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
    ${dims.map((d, i) => { const [x, y] = pt(i, R * Math.max(0.04, (metrics[d] ?? 0) / 100)); return `<circle cx="${x}" cy="${y}" r="2.6" fill="${color}"/>`; }).join("")}
    ${dims.map((d, i) => { const [x, y] = pt(i, R + 17); const anchor = Math.abs(x - cx) < 8 ? "middle" : x > cx ? "start" : "end"; return `<text x="${x}" y="${y + 3}" text-anchor="${anchor}">${esc(lab(d))}</text>`; }).join("")}
  </svg>`;
}

// one bar per dimension the traveler cares about (or the usual ones), same order on every card
export function scoreBars(m, dims) {
  return `<ul class="sb">${dims.map(id => `<li class="${m[id] < 45 ? "low" : ""}"><span>${esc(SHORT[id] || id)}</span><i><b style="width:${Math.max(2, m[id])}%"></b></i><em>${m[id]}</em></li>`).join("")}</ul>`;
}

function ring(score) {
  const r = 26, C = 2 * Math.PI * r;
  const col = score >= 75 ? "var(--ok)" : score >= 55 ? "var(--gold)" : "var(--warn)";
  return `<div class="score-ring" title="Match score: how well this plan fits your settings"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="${r}" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="30" cy="30" r="${r}" fill="none" stroke="${col}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${C * score / 100} ${C}"/></svg><div><b>${score}</b><small>match</small></div></div>`;
}

export function planFacts(p, data, usedHeroes) {
  const visits = p.days.flatMap(d => d.visits || []);
  const emirates = new Set(visits.map(id => data.poisById.get(id).emirate));
  let travel = 0;
  for (const d of p.days) { for (const it of d.items || []) if (it.type === "travel") travel += it.min; if (d.transfer) travel += d.transfer.min; if (d.depTransfer) travel += d.depTransfer.min; }
  const withPhoto = visits.map(id => data.poisById.get(id)).filter(x => x.photo).sort((a, b) => b.signature - a.signature);
  const hero = (usedHeroes && withPhoto.find(x => !usedHeroes.has(x.id))) || withPhoto[0];
  if (usedHeroes && hero) usedHeroes.add(hero.id);
  return { visits, emirates, travel, hero, moves: p.segments.length - 1 };
}

export function whyText(p, data, prefs) {
  const pr = { ...defaultPrefs(), ...prefs };
  const m = p.scores.metrics;
  const cand = DIMENSIONS.filter(d => pr[d.id] !== "avoid").map(d => ({ d, v: m[d.id], w: pr[d.id] === "must" ? 3 : pr[d.id] === "important" ? 2 : 1 }))
    .filter(x => x.v >= 60).sort((a, b) => b.w * b.v - a.w * a.v).slice(0, 3);
  const f = planFacts(p, data);
  const parts = [];
  if (cand.length) parts.push(`Strong on ${cand.map(x => x.d.label.toLowerCase()).join(", ")}.`);
  const zname = z => (data.stays.find(s => s.zone === z)?.name || z).split(/[&,(:]/)[0].trim();
  parts.push(p.hotel ? `Every day starts and ends at ${p.hotel}.` : f.moves === 0 ? `One hotel the whole trip, in ${zname(p.segments[0].zone)}.` : `${f.moves + 1} bases: ${p.segments.map(s => zname(s.zone)).join(" → ")}.`);
  return parts.join(" ");
}

// "Show me another way": the other plans, on request
export function openOptions(state) {
  openSheet({ title: "Other ways to do this trip", wide: true, cls: "sh-options",
    html: `<div class="results-head"><div class="muted small" id="results-sub"></div><div class="view-toggle" role="group" aria-label="View"><button data-view="cards" aria-pressed="true">Cards</button><button data-view="compare" aria-pressed="false">Compare</button></div></div>
      <div id="plans"></div><div id="rejected" class="muted small" style="margin-top:12px"></div>`,
    onOpen: () => renderResults(state) });
}

function renderResults(state) {
  const { result, data, req } = state;
  const plans = result.plans;
  const pr = { ...defaultPrefs(), ...req.prefs };
  $("#results-sub").textContent = plans.length ? `Rihla compared ${result.candidates} itineraries. Scores are computed from each plan; higher is better.` : "";
  $("#rejected").innerHTML = result.rejected.length ? `<details><summary>${result.rejected.length} candidate${result.rejected.length > 1 ? "s" : ""} dropped because a <b>Must</b> was not met</summary><ul>${result.rejected.slice(0, 12).map(r => `<li>${esc(r.name)}: ${esc(r.why)}</li>`).join("")}</ul></details>` : "";
  $$(".view-toggle button").forEach(b => {
    b.setAttribute("aria-pressed", String(b.dataset.view === view));
    b.onclick = () => { view = b.dataset.view; renderResults(state); };
  });
  const dims = radarDims(req.prefs);
  if (view === "compare") { $("#plans").innerHTML = compareTable(plans, data, pr); icons(); bindOpen(state); return; }
  const usedHeroes = new Set();
  $("#plans").innerHTML = `<div class="plan-grid">${plans.map(p => {
    const f = planFacts(p, data, usedHeroes);
    const m = p.scores.metrics;
    const weak = DIMENSIONS.filter(d => (pr[d.id] === "must" || pr[d.id] === "important") && m[d.id] < 45).slice(0, 2);
    return `<article class="card plan-card ${p.key === state.openPlan?.key ? "now" : ""}">
      <div class="art">${f.hero ? `<img src="${esc(f.hero.photo.thumb)}" alt="${esc(f.hero.name)}" loading="lazy">` : ""}
        <span class="rank">Plan ${p.rank}</span>
        <div class="zones">${[...new Set(p.segments.map(s => EMIRATE[data.stays.find(x => x.zone === s.zone)?.emirate] || s.zone))].join(" · ")}</div></div>
      ${ring(p.scores.overall)}
      <div class="body">
        <h3>${esc(p.name)}</h3>
        <p class="why">${esc(whyText(p, data, req.prefs))}</p>
        <div class="rm" data-route="${esc(p.key)}"></div>
        <div class="kpis">
          <div class="kpi"><div class="k">Per person</div><div class="v">${money(p.cost.perPerson)}</div></div>
          <div class="kpi"><div class="k">Stops</div><div class="v">${f.visits.length} in ${f.emirates.size} emirate${f.emirates.size > 1 ? "s" : ""}</div></div>
          <div class="kpi"><div class="k">On the road</div><div class="v">${fmtMin(f.travel)}</div></div>
          <div class="kpi"><div class="k">Hotels</div><div class="v">${f.moves + 1}</div></div>
        </div>
        ${scoreBars(m, dims.slice(0, 6))}
        ${weak.length ? `<div class="strengths">${weak.map(d => `<span class="weak">Weak: ${esc(d.label)}</span>`).join("")}</div>` : ""}
        <div class="foot"><button class="btn btn-gold btn-sm" data-open="${esc(p.key)}" style="flex:1;justify-content:center">${p.key === state.openPlan?.key ? "You are here" : "Take this one"}</button></div>
      </div></article>`;
  }).join("")}</div>`;
  icons();
  bindOpen(state);
  drawRoutes(new Map(plans.map(p => [p, $(`[data-route="${CSS.escape(p.key)}"]`)])), data);
}

function bindOpen(state) {
  $$("[data-open]").forEach(b => b.addEventListener("click", () => { closeSheet(true); openDetail(state, state.result.plans.find(p => p.key === b.dataset.open)); }));
}

function heat(v) {
  const t = Math.max(0, Math.min(100, v)) / 100;
  return `background: color-mix(in srgb, var(--teal) ${Math.round(t * 70)}%, var(--surface-2)); color: ${t > 0.6 ? "#fff" : "var(--ink)"}`;
}

function compareTable(plans, data, pr) {
  const facts = plans.map(p => planFacts(p, data));
  const head = `<tr><th>Dimension</th>${plans.map(p => `<th>Plan ${p.rank}<br><span class="small muted">${esc(p.name)}</span></th>`).join("")}</tr>`;
  const rowsTop = [
    ["Match score", plans.map(p => `<span class="cell" style="${heat(p.scores.overall)}">${p.scores.overall}</span>`)],
    ["Cost per person", plans.map(p => money(p.cost.perPerson))],
    ["Stops", facts.map(f => f.visits.length)],
    ["Time on the road", facts.map(f => fmtMin(f.travel))],
    ["Hotels", facts.map(f => f.moves + 1)],
    ["Emirates", facts.map(f => [...f.emirates].map(e => EMIRATE[e]).join(", "))],
  ].map(([k, vs]) => `<tr><td>${k}</td>${vs.map(v => `<td>${v}</td>`).join("")}</tr>`).join("");
  const order = d => ({ must: 0, important: 1, avoid: 2, neutral: 3 })[pr[d.id]];
  const body = GROUPS.map(g => {
    const ds = DIMENSIONS.filter(d => d.group === g.id).sort((a, b) => order(a) - order(b));
    return `<tr class="grp"><td colspan="${plans.length + 1}">${esc(g.label)}</td></tr>` + ds.map(d => `<tr><td>${esc(d.label)}${pr[d.id] !== "neutral" ? `<span class="lvl-tag ${pr[d.id]}">${pr[d.id]}</span>` : ""}</td>${plans.map(p => {
      const v = p.scores.metrics[d.id]; const eff = pr[d.id] === "avoid" ? 100 - v : v;
      return `<td><span class="cell" style="${heat(eff)}" title="${d.label}: ${v}/100${pr[d.id] === "avoid" ? " (you want less of this)" : ""}">${v}</span></td>`;
    }).join("")}</tr>`).join("");
  }).join("");
  return `<div class="card compare"><table><thead>${head}</thead><tbody>${rowsTop}${body}
    <tr><td></td>${plans.map(p => `<td><button class="btn btn-gold btn-sm" data-open="${esc(p.key)}">Open</button></td>`).join("")}</tr></tbody></table>
    <p class="small muted" style="padding:10px 14px;margin:0">Cell color shows how well the plan does on what you want: for dimensions set to Avoid, a lower number is better.</p></div>`;
}
