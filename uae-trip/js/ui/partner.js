// White-label demo links: ?for=<partner> shows Rihla as a hotel's (or a stopover program's) own trip planner.
// Every plan then starts and ends at the partner's area. Names are text only (no logos), clearly marked as a demo.
const PARTNERS = {
  "jumeirah-beach-hotel": { name: "Jumeirah Beach Hotel", zone: "dxb-jumeirah", airport: "DXB" },
  "emirates-palace": { name: "Emirates Palace Mandarin Oriental", zone: "auh-city", airport: "AUH" },
  "waldorf-astoria-rak": { name: "Waldorf Astoria Ras Al Khaimah", zone: "rak-city", airport: "DXB" },
  "abu-dhabi-stopover": { name: "an Abu Dhabi stopover", stopover: true, zone: "auh-city", airport: "AUH", days: 2 },
};
export const PARTNER_LINKS = Object.entries(PARTNERS).map(([slug, p]) => ({ slug, name: p.stopover ? "Airline stopover program (Abu Dhabi, 2 days)" : p.name }));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Returns the partner (or null). Applies it to the trip settings, or clears a partner left over from an earlier visit.
export function setupPartner(state, save) {
  const slug = new URLSearchParams(location.search).get("for");
  const p = slug && PARTNERS[slug];
  const r = state.req;
  if (!p) {
    if (r.stayZone) { delete r.stayZone; delete r.stayName; save(); }
    return null;
  }
  const stayName = p.stopover ? null : p.name;
  if (r.stayZone !== p.zone || r.stayName !== stayName) {
    r.stayZone = p.zone; r.stayName = stayName;
    r.arrive = { ...r.arrive, airport: p.airport }; r.depart = { ...r.depart, airport: p.airport };
    if (p.days) r.days = p.days;
    save();
  }
  document.documentElement.classList.add("partner");
  const who = p.stopover ? "travelers on an Abu Dhabi stopover" : `guests of ${esc(p.name)}`;
  const note = p.stopover ? "Demo of a stopover program. Not affiliated with any airline." : `Demo. Not affiliated with or endorsed by ${esc(p.name)}.`;
  document.querySelector(".topbar")?.insertAdjacentHTML("afterend", `<div class="partner-bar" role="note"><div class="wrap">
    <b><i data-lucide="building-2"></i> Rihla for ${who}</b>
    <span>${p.stopover ? "Two days in Abu Dhabi, planned from the city." : "Every plan starts and ends at the hotel."}</span>
    <span class="muted">${note}</span>
    <a href="${location.pathname}">Exit demo</a></div></div>`);
  const lead = document.querySelector(".hero .lead");
  if (lead) lead.textContent = p.stopover
    ? "Make the most of your stopover. Tell Rihla what you like, paste a plan, or just ask. Every stop is checked against data verified this month: opening days and hours, closures, seasons and travel times."
    : `Plan your days out from ${p.name}. Tell Rihla what you like, paste a plan, or just ask. Every stop is checked against data verified this month: opening days and hours, closures, seasons and travel times.`;
  return { slug, ...p };
}
