// Rihla — distances, travel times and transport costs.
// Driving times come from a precomputed OSRM matrix (data.matrix). Points missing from the
// matrix fall back to a haversine model calibrated on the same matrix (see tools/build_matrix.py).

export function haversineKm(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(x));
}

function decodeU16(b64) {
  const bin = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
  const out = new Uint16Array(bin.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
  return out;
}

export class Geo {
  constructor(data) {
    this.pts = new Map();               // id -> {lat, lon, emirate, zone, metro}
    for (const p of data.pois) this.pts.set(p.id, p);
    for (const s of data.stays) this.pts.set("stay:" + s.zone, { ...s, id: "stay:" + s.zone });
    for (const f of data.food || []) this.pts.set(f.id, f);
    for (const a of data.transport?.airports || []) this.pts.set("apt:" + a.code, { ...a, id: "apt:" + a.code });
    for (const [k, s] of Object.entries(data.transport?.rail_stations || {})) this.pts.set("rail:" + k, { ...s, id: "rail:" + k });
    this.t = data.transport || {};
    const m = data.matrix;
    if (m) {
      this.idx = new Map(m.ids.map((id, i) => [id, i]));
      this.n = m.ids.length;
      this.dur = decodeU16(m.dur);      // minutes
      this.dist = decodeU16(m.dist);    // 0.1 km units
      this.fit = m.fit;                 // {a, b, c}: minutes ≈ a + b*km_crow (short) ...
    }
    this.cache = new Map();
  }

  point(id) { return this.pts.get(id); }

  // driving minutes and km between two point ids
  drive(aId, bId) {
    if (aId === bId) return { min: 0, km: 0 };
    const key = aId + "|" + bId;
    let v = this.cache.get(key);
    if (v) return v;
    const i = this.idx?.get(aId), j = this.idx?.get(bId);
    if (i !== undefined && j !== undefined && this.dur[i * this.n + j] !== 65535) {
      v = { min: this.dur[i * this.n + j], km: this.dist[i * this.n + j] / 10 };
    } else {
      const a = this.pts.get(aId), b = this.pts.get(bId);
      if (!a || !b) throw new Error("unknown point " + (a ? bId : aId));
      const crow = haversineKm(a, b);
      const f = this.fit || { a: 6, b: 0.95, c: 0.62 };  // min = a + b*km for city, c*km for highway
      const km = crow * 1.32;
      v = { min: Math.round(crow < 25 ? f.a + f.b * crow * 1.32 : f.a + f.c * km + 8), km: Math.round(km * 10) / 10 };
    }
    this.cache.set(key, v);
    return v;
  }

  // A leg between two points for a traveller profile.
  // mode: "car" (own/rental car), or "nocar" (metro/taxi/bus chosen automatically)
  leg(aId, bId, opt = {}) {
    const k = `${aId}|${bId}|${opt.mode}|${opt.tier}|${opt.party}|${opt.luggage ? 1 : 0}|${opt.easy ? 1 : 0}`;
    let v = (this.legCache ||= new Map()).get(k);
    if (!v) { v = this.legRaw(aId, bId, opt); this.legCache.set(k, v); }
    return v;
  }

  legRaw(aId, bId, { mode = "nocar", tier = "mid", party = 1, luggage = false, easy = false } = {}) {
    const d = this.drive(aId, bId);
    const onFoot = tier === "budget" && mode !== "car" && !luggage && !easy ? 1.3 : 0.6;     // km; a tight budget walks up to about 18 minutes
    if (d.km < onFoot) return { mode: "walk", min: Math.max(3, Math.round(d.km * 14)), aed: 0, km: d.km };
    const a = this.pts.get(aId), b = this.pts.get(bId);
    if (mode === "car") {
      const fuel = d.km * this.fuelPerKm();
      const toll = this.tollEstimate(a, b, d.km);
      return { mode: "car", min: d.min + 4, aed: Math.round(fuel + toll), km: d.km, perGroup: true };
    }
    // candidates, chosen by generalised cost = fare + value of time (AED per group-hour, by budget level)
    const cands = [{ mode: "taxi", min: d.min + 5, aed: Math.round(this.taxiFare(a?.emirate || "dubai", d.km)), km: d.km, perGroup: true }];
    // metro: both ends near a Dubai Metro station
    if (a?.metro && b?.metro && a.emirate === "dubai" && b.emirate === "dubai" && d.km > 2.5) {
      cands.push({ mode: "metro", min: Math.round(a.metro.walk + b.metro.walk + 6 + d.km * 1.9), aed: this.metroFare(d.km) * party, km: d.km, via_from: a.metro.name, via_to: b.metro.name });
    }
    // Etihad Rail between Dubai, Abu Dhabi and Fujairah (opened 2026)
    if (d.km > 70) { const tr = this.trainLeg(aId, bId, a, b, { tier, party }); if (tr) cands.push(tr); }
    // intercity buses
    if (d.km > 40) {
      const bus = this.busBetween(a, b);
      if (bus) {
        const x = this.drive(aId, bId);
        cands.push({ mode: "bus", min: Math.round((bus.duration_min || x.min * 1.35) + 35), aed: Math.round(bus.fare_aed * party + 2 * this.taxiFare(a.emirate, 6)), km: d.km, route: bus.route });
      }
    }
    // tight budget: city buses inside Dubai or Abu Dhabi. The time is an estimate; the line comes from the map link.
    if (tier === "budget" && !luggage && !easy && d.km > 1.5 && d.km < 25 && this.railRegion(a) && this.railRegion(a) === this.railRegion(b) && this.railRegion(a) !== "fuj") {
      const auh = this.railRegion(a) === "auh", fare = auh ? Math.min(5, 2 + 0.05 * d.km) : d.km < 5 ? 3 : d.km < 12 ? 5 : 7.5;
      cands.push({ mode: "bus", min: Math.round(d.min * 1.6 + 16), aed: Math.round(fare * party), km: d.km, city: true, note: "City bus: the time is an estimate. Open the route in Google Maps for the line and the stop." });
    }
    const vot = { budget: 35, mid: 120, upscale: 260, luxury: 700 }[tier] ?? 120;
    const walkPenalty = c => (c.mode === "metro" || c.mode === "bus" ? (tier === "luxury" ? 400 : tier === "upscale" ? 60 : tier === "budget" ? 2 : 8) : 0) +
      (easy ? ({ bus: 200, metro: 40 }[c.mode] || 0) : 0) +          // older travelers: no long bus rides and few station walks
      (luggage ? ({ bus: 200, metro: tier === "budget" ? 15 : 150, train: 60 }[c.mode] || 0) : 0);
    cands.sort((x, y) => (x.aed + vot * x.min / 60 + walkPenalty(x)) - (y.aed + vot * y.min / 60 + walkPenalty(y)));
    return cands[0];
  }

  railRegion(p) {
    if (!p) return null;
    const z = p.zone || "";
    if (p.emirate === "dubai" && z !== "dxb-hatta") return "dxb";
    if (p.emirate === "abu-dhabi" && !z.startsWith("ain") && z !== "auh-dhafra") return "auh";
    if (p.emirate === "fujairah" || z === "shj-east") return "fuj";
    if (p.code === "DXB" || p.code === "DWC") return "dxb";
    if (p.code === "AUH") return "auh";
    return null;
  }

  trainLeg(aId, bId, a, b, { tier, party }) {
    const st = this.t.rail_stations;
    if (!st) return null;
    const ra = this.railRegion(a), rb = this.railRegion(b);
    if (!ra || !rb || ra === rb) return null;
    const key = [ra, rb].sort().join("-");
    const R = { "auh-dxb": { min: 60, aed: 49 }, "auh-fuj": { min: 105, aed: 67 }, "dxb-fuj": { min: 70, aed: 39 } }[key];
    if (!R) return null;
    const sa = "rail:" + ra, sb = "rail:" + rb;
    const toSt = this.drive(aId, sa), fromSt = this.drive(sb, bId);
    const access = c => c.km < 0.6 ? { min: 5, aed: 0 } : { min: c.min + 5, aed: this.taxiFare(a.emirate, c.km) };
    const x = access(toSt), y = access(fromSt);
    return { mode: "train", min: Math.round(x.min + 15 + R.min + y.min), aed: Math.round(x.aed + y.aed + R.aed * party), km: this.drive(aId, bId).km,
      via_from: st[ra].name, via_to: st[rb].name, note: "Etihad Rail: few departures a day and trains can sell out; book ahead" };
  }

  taxiFare(emirate, km) {
    const t = (this.t.taxi || []).find(x => x.emirate === emirate) || (this.t.taxi || [])[0] ||
      { flagfall_aed: 5, per_km_aed: 2.2, minimum_fare_aed: 12 };
    return Math.max(t.minimum_fare_aed || 12, (t.flagfall_aed || 5) + (t.per_km_aed || 2.2) * km);
  }

  metroFare(km) {
    const z = this.t.dubai_metro?.zones_fares_aed;
    const pick = (o, fb) => (o && (o.silver ?? o.regular)) || fb;
    if (km < 6) return pick(z?.["1_zone"], 3);
    if (km < 15) return pick(z?.["2_zones"], 5);
    return pick(z?.multi_zone, 7.5);
  }

  fuelPerKm() {
    const p = this.t.car_rental?.fuel_aed_per_litre;
    const litre = (p && (p.special95 || p.super98)) || 2.7;
    return litre * 0.085; // ~8.5 L / 100 km for an economy rental
  }

  tollEstimate(a, b, km) {
    // Salik in Dubai, Darb in Abu Dhabi city; a rough per-leg estimate, flagged as estimate in the UI
    if (!a || !b) return 0;
    const salik = this.t.tolls?.salik_aed?.peak || 5;
    const darb = this.t.tolls?.darb_abu_dhabi_aed?.peak || 4;
    let toll = 0;
    if ((a.emirate === "dubai" || b.emirate === "dubai") && km > 8) toll += salik * (km > 30 ? 2 : 1);
    if ((a.zone?.startsWith("auh-city") || b.zone?.startsWith("auh-city")) && km > 5) toll += darb;
    return toll;
  }

  busBetween(a, b) {
    const name = e => ({ dubai: "Dubai", "abu-dhabi": "Abu Dhabi", sharjah: "Sharjah", ajman: "Ajman",
      "umm-al-quwain": "Umm Al Quwain", "ras-al-khaimah": "Ras Al Khaimah", fujairah: "Fujairah" })[e];
    const nm = p => p.zone === "ain-city" ? "Al Ain" : p.zone === "dxb-hatta" ? "Hatta" : name(p.emirate);
    const A = nm(a), B = nm(b);
    if (!A || !B || A === B) return null;
    const r = (this.t.intercity_buses || []).find(r =>
      (r.fare_aed || r.fare_aed_reported) &&
      ((r.from || "").includes(A) && (r.to || "").includes(B) || (r.from || "").includes(B) && (r.to || "").includes(A)));
    if (!r) return null;
    const rep = Array.isArray(r.fare_aed_reported) ? Math.max(...r.fare_aed_reported.map(Number).filter(Boolean)) : Number(r.fare_aed_reported);
    return { ...r, fare_aed: r.fare_aed || rep || 30 };
  }
}
