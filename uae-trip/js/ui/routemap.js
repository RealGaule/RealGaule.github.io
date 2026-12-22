// Rihla — a small outline map of a plan's route (plan cards): one colour per day, a star per hotel base.
import { esc, DAY_COLORS } from "../util.js";

const STAR = "M32 4l7.4 10.6L52 12l-2.6 12.6L60 32l-10.6 7.4L52 52l-12.6-2.6L32 60l-7.4-10.6L12 52l2.6-12.6L4 32l10.6-7.4L12 12l12.6 2.6z";
const K = Math.cos(24.8 * Math.PI / 180);
let outlines = null;
const load = () => (outlines ||= fetch("data/terrain.json").then(r => r.json()).then(j => j.outlines).catch(() => { outlines = null; return []; }));

function pointsOf(plan, data) {
  return plan.days.map(d => {
    const base = data.geo.point("stay:" + d.zone);
    return { i: d.i, base, stops: (d.visits || []).map(id => data.poisById.get(id)) };
  });
}

// draws every plan at the same scale, so the shapes can be compared; els: Map(plan -> element)
export async function drawRoutes(els, data) {
  const land = await load();
  const all = [...els.keys()].map(p => [p, pointsOf(p, data)]);
  const pts = all.flatMap(([, ds]) => ds.flatMap(d => [d.base, ...d.stops]));
  const lo0 = Math.min(54.2, ...pts.map(p => p.lon - .15)), lo1 = Math.max(56.5, ...pts.map(p => p.lon + .15));
  const la0 = Math.min(23.95, ...pts.map(p => p.lat - .12)), la1 = Math.max(26.15, ...pts.map(p => p.lat + .12));
  const W = 270, s = W / ((lo1 - lo0) * K), H = (la1 - la0) * s;
  const xy = p => [(p.lon - lo0) * K * s, (la1 - p.lat) * s];
  const f = p => xy(p).map(v => v.toFixed(1)).join(" ");
  const shape = land.map(o => `<path class="rm-land" d="M${o.pts.map(([lon, lat]) => f({ lon, lat })).join("L")}Z"/>`).join("");
  const city = [["Abu Dhabi", 54.37, 24.47, 1], ["Dubai", 55.27, 25.2, -1], ["Al Ain", 55.76, 24.2, 1], ["Fujairah", 56.33, 25.12, -1]]
    .map(([n, lon, lat, side]) => { const [x, y] = xy({ lon, lat }); return `<text class="rm-city" x="${(x + side * 9).toFixed(1)}" y="${(y + (side > 0 ? 12 : -7)).toFixed(1)}" text-anchor="${side > 0 ? "start" : "end"}">${n}</text>`; }).join("");
  for (const [plan, ds] of all) {
    const el = els.get(plan);
    if (!el?.isConnected) continue;
    const col = d => DAY_COLORS[d.i % DAY_COLORS.length];
    const lines = ds.filter(d => d.stops.length).map(d => `<path class="rm-line" stroke="${col(d)}" d="M${[d.base, ...d.stops, d.base].map(f).join("L")}"/>`).join("");
    const moves = plan.segments.slice(1).map((x, i) => [data.geo.point("stay:" + plan.segments[i].zone), data.geo.point("stay:" + x.zone)])
      .map(([a, b]) => `<path class="rm-move" d="M${f(a)}L${f(b)}"/>`).join("");
    const dots = ds.flatMap(d => d.stops.map(p => { const [x, y] = xy(p); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" fill="${col(d)}"><title>Day ${d.i + 1}: ${esc(p.name)}</title></circle>`; })).join("");
    const stars = [...new Set(plan.segments.map(x => x.zone))].map(z => { const [x, y] = xy(data.geo.point("stay:" + z)); return `<path class="rm-star" transform="translate(${(x - 8).toFixed(1)} ${(y - 8).toFixed(1)}) scale(.25)" d="${STAR}"/>`; }).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H.toFixed(0)}" role="img" aria-label="Route map of ${esc(plan.name)}">${shape}${city}${moves}${lines}${dots}${stars}</svg>`;
  }
}
