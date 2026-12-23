// Rihla — small UI helpers.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// approximate rates per 1 AED (AED is pegged to USD at 3.6725); others are rounded mid-2026 levels
export const RATES = { AED: 1, USD: 1 / 3.6725, EUR: 0.234, GBP: 0.203, CNY: 1.94, INR: 23.6 };
const SYM = { AED: "AED ", USD: "$", EUR: "€", GBP: "£", CNY: "¥", INR: "₹" };
export const store = {
  get(k, d) { try { const v = localStorage.getItem("rihla." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("rihla." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
let currency = store.get("currency", "AED");
export const setCurrency = c => { currency = c; store.set("currency", c); };
export const getCurrency = () => currency;
export function money(aed, { round = true } = {}) {
  if (aed === null || aed === undefined || Number.isNaN(aed)) return "—";
  let v = aed * RATES[currency];
  v = round ? (v >= 1000 ? Math.round(v / 10) * 10 : Math.round(v)) : Math.round(v * 100) / 100;
  return SYM[currency] + v.toLocaleString("en-US");
}
export const moneyRange = (a, b) => (a === b ? money(a) : `${money(a)}–${money(b).replace(/^[^\d]+/, "")}`);

export const DIM_ICON = { wallet: "wallet", coins: "coins", gem: "gem", hourglass: "hourglass", sunrise: "sunrise", bed: "bed-double",
  route: "route", tower: "building-2", lantern: "lamp", frame: "frame", dune: "tent", mountain: "mountain-snow", wave: "waves",
  bag: "shopping-bag", dish: "utensils", ferris: "ferris-wheel", moon: "moon", leaf: "leaf", camera: "camera", bolt: "zap",
  map: "map", compass: "compass", people: "users", kid: "baby", cane: "armchair", wheel: "accessibility", sun: "sun",
  glass: "wine", tea: "coffee" };
export const CAT_ICON = { landmark: "landmark", culture: "lamp", museum: "frame", desert: "tent", mountain: "mountain",
  beach: "waves", shopping: "shopping-bag", food: "utensils", themepark: "ferris-wheel", nightlife: "moon-star",
  nature: "leaf", adventure: "zap", park: "trees", viewpoint: "binoculars" };
export const MODE_ICON = { walk: "footprints", metro: "train-front", taxi: "car-taxi-front", car: "car", bus: "bus", train: "train-front", pickup: "bus-front" };
export const MODE_LABEL = { walk: "Walk", metro: "Metro", taxi: "Taxi", car: "Drive", bus: "Bus", train: "Etihad Rail", pickup: "Hotel pickup (included)" };
export const EMIRATE = { dubai: "Dubai", "abu-dhabi": "Abu Dhabi", sharjah: "Sharjah", ajman: "Ajman", "umm-al-quwain": "Umm Al Quwain",
  "ras-al-khaimah": "Ras Al Khaimah", fujairah: "Fujairah" };
export const DAY_COLORS = ["#b0802a", "#2b7a78", "#b1563a", "#4f5fb0", "#8a5a9e", "#3d7a4a", "#c2716a", "#6b6255", "#1f8fb0", "#a36a1f", "#5c7f2b", "#9e3b5a", "#2f3b78", "#c99a3f"];

export function icons() { try { window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } }); } catch { /* icons are decorative */ } }

let toastTimer;
export function toast(msg, ms = 2600) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); }
  (document.querySelector("dialog[open]") || document.body).appendChild(t);   // a modal sheet covers the page, toasts included
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

export const fmtDate = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
export const fmtMin = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h ? `${h} h${r ? " " + r + " min" : ""}` : `${r} min`; };

// base64url of a JSON object (share links)
export const enc = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const dec = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/")))));
