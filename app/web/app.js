/* Gasolina PR: live map of Puerto Rico gas prices.
   Prices: DACO wholesale reports (pipeline/gas_pr.py -> gas_data.json) + a station margin estimate,
   or the price the user reported seeing. Stations: OpenStreetMap. */
(() => {
"use strict";
const CFG = window.GASPR_CONFIG;
const LPG = 3.785411784;
const FUELS = [["regular", "Regular", "--s-reg"], ["premium", "Premium", "--s-prem"], ["diesel", "Diesel", "--s-dsl"]];
const FUEL_LABEL = Object.fromEntries(FUELS.map(([k, l]) => [k, l]));
const PR_BOUNDS = [[17.85, -67.35], [18.55, -65.2]];
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ------------------------------------------------------------------ storage
const store = {
  get(k, d) { try { const v = localStorage.getItem("gaspr." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("gaspr." + k, JSON.stringify(v)); } catch {} }
};
const settings = Object.assign({ unit: "L", margin: CFG.DEFAULT_MARGIN_PER_LITER, nav: "ask", fuel: "regular", dist: "km" }, store.get("settings", {}));
const saveSettings = () => store.set("settings", settings);
// The first version guessed a 22 cent/L margin, far above what pumps really add. Move anyone
// still on that old default to the new one; a margin someone typed in themselves is kept.
if (!settings.marginV2) { if (Math.abs(settings.margin - 0.22) < 1e-9) settings.margin = CFG.DEFAULT_MARGIN_PER_LITER; settings.marginV2 = true; saveSettings(); }
let favs = store.get("favs", {});          // id -> station snapshot
let reports = store.get("reports", {});    // id -> {fuel: {perL, at}}

// ------------------------------------------------------------------ state
let DATA = null, dataSource = "", stations = [], me = store.get("me", null), selected = null;
let map, markerLayer, routeLayer, meMarker, markers = new Map(), charts = {};

// ------------------------------------------------------------------ brands
// Keyword found in both the DACO wholesaler name and the OSM station brand/name. Order matters:
// the more specific keyword first.
const BRANDS = [
  { key: "puma", label: "Puma", color: "#d6001c" },
  { key: "shell", label: "Shell", color: "#f2b705", ink: "#5a1a00" },
  { key: "texaco", label: "Texaco", color: "#e2231a" },
  { key: "mobil", label: "Mobil", color: "#1d4fa3" },
  { key: "total", label: "TotalEnergies", color: "#d0103a" },
  { key: "gulf", label: "Gulf", color: "#f47b20" },
  { key: "sunoco", label: "Sunoco", color: "#1b3f8b" },
  { key: "ecomaxx", label: "Ecomaxx", color: "#18864b" },
  { key: "phillips 66", label: "Phillips 66", color: "#c8102e" },
  { key: "76", label: "76", color: "#f37021", exact: true },
  { key: "ultra", label: "Ultra", color: "#6a2c91" },
  { key: "peerless", label: "Peerless", color: "#0b6e4f" },
  { key: "american petroleum", label: "American Petroleum", color: "#24477f" },
  { key: "t - express", alt: ["t-express", "t express", "texpress"], label: "T-Express", color: "#00739d" },
  { key: "bitas", label: "Bitas", color: "#5b6770" }
];
const norm = s => String(s || "").toLowerCase().replace(/[^\p{L}\p{N} \-]/gu, " ").replace(/\s+/g, " ").trim();
function brandOf(text) {
  const t = norm(text);
  if (!t) return null;
  for (const b of BRANDS) {
    const keys = [b.key, ...(b.alt || [])];
    for (const k of keys) {
      if (b.exact ? (t === k || t.split(" ").includes(k)) : t.includes(k)) return b;
    }
  }
  return null;
}
const initials = s => String(s || "").length <= 3 ? String(s) : (String(s || "?").replace(/[^\p{L}\p{N} ]/gu, "").split(" ").filter(Boolean).slice(0, 2).map(w => w[0]).join("") || "⛽").toUpperCase();

// ------------------------------------------------------------------ prices
const cToL = c => c / LPG / 100;                 // cents/gallon -> $/liter
const fmtL = (perL, digits) => {
  if (perL == null || isNaN(perL)) return "—";
  const v = settings.unit === "L" ? perL : perL * LPG;
  return "$" + v.toFixed(digits ?? (settings.unit === "L" ? 3 : 2));
};
const unitLabel = () => settings.unit === "L" ? "/L" : "/gal";
const niceDate = iso => new Date(iso + "T12:00").toLocaleDateString("es-PR", { month: "short", day: "numeric", year: "numeric" });
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;

let latestDate = null, wholesale = [], brandPrice = new Map(), islandAvg = {};
function computePrices() {
  const dates = Object.keys(DATA.reports).sort();
  latestDate = dates[dates.length - 1];
  wholesale = DATA.reports[latestDate].map(s => {
    const r = s.rows[s.rows.length - 1];
    return { name: s.name, brand: brandOf(s.name), date: r.date, diesel_date: r.diesel_date,
      regular: cToL(r.regular), premium: cToL(r.premium), diesel: cToL(r.diesel) };
  });
  brandPrice = new Map();
  for (const w of wholesale) {
    if (!w.brand) continue;
    const cur = brandPrice.get(w.brand.key);
    // A brand supplied by more than one wholesaler: keep the higher (more conservative) price.
    if (!cur) brandPrice.set(w.brand.key, { ...w, sources: [w.name] });
    else {
      for (const [k] of FUELS) cur[k] = Math.max(cur[k], w[k]);
      cur.sources.push(w.name);
    }
  }
  for (const [k] of FUELS) islandAvg[k] = avg(wholesale.map(w => w[k]));
}
/** Price shown for a station: {perL, kind: "reported"|"estimate"|"average", ...} */
function stationPrice(st, fuel) {
  const rep = reports[st.id] && reports[st.id][fuel];
  if (rep && (Date.now() - rep.at) < 7 * 864e5) return { perL: rep.perL, kind: "reported", at: rep.at };
  const bp = st.brand && brandPrice.get(st.brand.key);
  if (bp) return { perL: bp[fuel] + settings.margin, kind: "estimate", wholesale: bp[fuel], sources: bp.sources };
  return { perL: islandAvg[fuel] + settings.margin, kind: "average", wholesale: islandAvg[fuel] };
}

/** Island-wide average wholesale price per day, built from every price change in every report. */
function dailySeries() {
  const points = {}; // supplier -> fuel -> [[date, cents]]
  for (const rep of Object.values(DATA.reports)) for (const s of rep) {
    const p = points[s.name] ||= { regular: new Map(), premium: new Map(), diesel: new Map() };
    for (const r of s.rows) {
      p.regular.set(r.date, r.regular); p.premium.set(r.date, r.premium); p.diesel.set(r.diesel_date || r.date, r.diesel);
    }
  }
  const allDates = new Set();
  for (const p of Object.values(points)) for (const [k] of FUELS) for (const d of p[k].keys()) allDates.add(d);
  const first = Object.keys(DATA.reports).sort()[0];
  const minDate = new Date(new Date(first).getTime() - 30 * 864e5).toISOString().slice(0, 10);
  const dates = [...allDates].filter(d => d >= minDate && d <= latestDate).sort();
  const out = { dates, regular: [], premium: [], diesel: [] };
  for (const d of dates) for (const [k] of FUELS) {
    const vals = [];
    for (const p of Object.values(points)) {
      let best = null;
      for (const [dd, v] of p[k]) if (dd <= d && (!best || dd > best[0])) best = [dd, v];
      if (best) vals.push(cToL(best[1]));
    }
    out[k].push(vals.length ? avg(vals) : null);
  }
  return out;
}

// ------------------------------------------------------------------ data loading
async function fetchJSON(url, opts = {}, ms = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal, cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function loadPrices() {
  for (const url of CFG.DATA_URLS) {
    try {
      const d = await fetchJSON(url);
      if (d && d.reports && Object.keys(d.reports).length) {
        if (!DATA || Object.keys(d.reports).sort().pop() > Object.keys(DATA.reports).sort().pop()) { DATA = d; dataSource = url; }
        break;
      }
    } catch {}
  }
  const bundled = window.GASPR_BUNDLED_DATA;   // data/gas_data.js: works where fetch can't (file://)
  if (bundled && (!DATA || Object.keys(bundled.reports).sort().pop() > Object.keys(DATA.reports).sort().pop())) { DATA = bundled; dataSource = "data/gas_data.js"; }
  const last = store.get("lastData", null);
  if (last && (!DATA || Object.keys(last.reports).sort().pop() > Object.keys(DATA.reports).sort().pop())) { DATA = last; dataSource = "copia guardada"; }
  if (!DATA) DATA = null;
  else store.set("lastData", DATA);
  if (DATA) computePrices();
}

function osmToStation(e) {
  const t = e.tags || {};
  const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (lat == null) return null;
  const brandText = t.brand || t.operator || t.name || "";
  const brand = brandOf(t.brand) || brandOf(t.name) || brandOf(t.operator);
  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  const town = t["addr:city"] || t["is_in:municipality"] || t["is_in"] || "";
  return {
    id: e.type[0] + e.id, lat, lon,
    name: t.name || t.brand || (brand ? brand.label : "Gasolinera"),
    brandText, brand: brand ? { key: brand.key } : null,
    addr: [street, town].filter(Boolean).join(", "),
    hours: t.opening_hours || "", phone: t.phone || t["contact:phone"] || ""
  };
}
async function fetchOverpass() {
  const [s, w, n, e] = [PR_BOUNDS[0][0], PR_BOUNDS[0][1], PR_BOUNDS[1][0], PR_BOUNDS[1][1]];
  const q = `[out:json][timeout:90];(node["amenity"="fuel"](${s},${w},${n},${e});way["amenity"="fuel"](${s},${w},${n},${e}););out center tags;`;
  for (const url of CFG.OVERPASS_URLS) {
    try {
      const d = await fetchJSON(url, { method: "POST", body: "data=" + encodeURIComponent(q),
        headers: { "Content-Type": "application/x-www-form-urlencoded" } }, 100000);
      const list = (d.elements || []).map(osmToStation).filter(Boolean);
      if (list.length > 20) { store.set("stations", { at: Date.now(), list }); return list; }
    } catch {}
  }
  return null;
}
/** Shows stations right away (saved copy, or the list bundled with the app), then refreshes from
    OpenStreetMap in the background when the saved copy is over a week old (Overpass can take ~45 s). */
async function loadStations(force) {
  const cached = store.get("stations", null);
  if (force) { const list = await fetchOverpass(); if (list) { stations = list; return "live"; } return "failed"; }
  if (cached && cached.list.length) stations = cached.list;
  else {
    try {
      const d = window.GASPR_BUNDLED_STATIONS || await fetchJSON(CFG.STATIONS_FALLBACK);
      stations = (d.elements ? d.elements.map(osmToStation) : d).filter(Boolean);
    } catch { stations = Object.values(favs); }
  }
  if (!cached || Date.now() - cached.at > 7 * 864e5) {
    fetchOverpass().then(list => { if (list) { stations = list; drawMarkers(); banner(""); } });
  }
  return stations.length ? "ok" : "none";
}

// ------------------------------------------------------------------ geo
const R = 6371;
function distKm(a, b) {
  const toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = km => settings.dist === "mi" ? (km * 0.621371).toFixed(km < 16 ? 1 : 0) + " mi" : km.toFixed(km < 10 ? 1 : 0) + " km";
function locate(silent) {
  return new Promise(res => {
    if (!navigator.geolocation) { if (!silent) toast("La ubicación no está disponible en este dispositivo. Mantén presionado el mapa para marcar dónde estás."); return res(null); }
    navigator.geolocation.getCurrentPosition(p => {
      me = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() }; store.set("me", me); drawMe(); res(me);
    }, () => { if (!silent) toast("No se pudo obtener tu ubicación. Mantén presionado el mapa (o clic derecho) para marcarla."); res(null); },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 120000 });
  });
}
function drawMe() {
  if (!map || !me) return;
  const icon = L.divIcon({ className: "", html: '<div class="me-dot"></div>', iconSize: [0, 0] });
  if (meMarker) meMarker.setLatLng([me.lat, me.lon]); else meMarker = L.marker([me.lat, me.lon], { icon, zIndexOffset: 1000, interactive: false }).addTo(map);
}
const origin = () => me || (map ? { lat: map.getCenter().lat, lon: map.getCenter().lng } : { lat: 18.4, lon: -66.06 });

// ------------------------------------------------------------------ map
function initMap() {
  map = L.map("map", { zoomControl: false, attributionControl: true, maxBounds: [[17.4, -68.2], [19.0, -64.8]], minZoom: 8, worldCopyJump: false })
    .fitBounds(PR_BOUNDS);
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let tiles;
  const setTiles = () => {
    if (tiles) map.removeLayer(tiles);
    tiles = L.tileLayer(dark.matches ? CFG.TILES_DARK : CFG.TILES_LIGHT, { attribution: CFG.TILES_ATTRIBUTION, maxZoom: 19,
      className: dark.matches && CFG.TILES_DARK_FILTER ? "tiles-dark" : "" }).addTo(map);
  };
  setTiles(); dark.addEventListener?.("change", setTiles);
  markerLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  map.on("zoomend", drawMarkers);
  map.on("contextmenu", e => { me = { lat: e.latlng.lat, lon: e.latlng.lng, at: Date.now(), manual: true }; store.set("me", me); drawMe(); toast("Tu ubicación quedó marcada aquí."); });
  drawMe();
}
function priceClasses(fuel) {
  const vals = stations.map(s => stationPrice(s, fuel)).filter(p => p.kind !== "average").map(p => p.perL);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  if (!vals.length || hi - lo < 0.005) return p => p.kind === "average" ? "unk" : "mid";
  return p => {
    if (p.kind === "average") return "unk";
    const t = (p.perL - lo) / (hi - lo);
    return t < 0.34 ? "cheap" : t > 0.66 ? "dear" : "mid";
  };
}
/** Pin text: always dollars per liter, the way Puerto Rico pumps post prices. */
const pinPrice = p => `${p.kind === "average" ? "~" : ""}$${p.perL.toFixed(3)}<small>/L</small>${p.kind === "reported" ? "<small>✓</small>" : ""}`;
function drawMarkers() {
  if (!map || !DATA) return;
  markerLayer.clearLayers(); markers.clear();
  const fuel = settings.fuel, zoom = map.getZoom(), cls = priceClasses(fuel);
  const q = norm($("#search").value);
  const list = stations.filter(st => !q || norm(st.name + " " + st.brandText + " " + st.addr).includes(q))
    .map(st => ({ st, p: stationPrice(st, fuel) }));
  // Every pin shows its price when zoomed in. Zoomed out, labels would pile up, so the map is
  // labels go to saved stations first, then the cheapest, wherever they don't overlap;
  // the rest show as small dots until you zoom in.
  const labelled = new Set();
  if (zoom >= 15) list.forEach(x => labelled.add(x.st.id));
  else {
    const W = 86, H = 30, placed = [];
    const ranked = list.map(x => ({ x, pt: map.project([x.st.lat, x.st.lon], zoom),
      rank: (favs[x.st.id] ? -10 : 0) + (x.p.kind === "average" ? 5 : 0) + x.p.perL })).sort((a, b) => a.rank - b.rank);
    for (const r of ranked) {
      const box = [r.pt.x - W / 2, r.pt.y - H - 6, r.pt.x + W / 2, r.pt.y];   // label sits above its point
      if (placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box); labelled.add(r.x.st.id);
    }
  }
  for (const { st, p } of list) {
    const lab = labelled.has(st.id);
    const c = ["pin", cls(p), favs[st.id] ? "fav" : "", selected === st.id ? "sel" : "", lab ? "" : "dot-pin"].join(" ");
    const icon = L.divIcon({ className: "", html: `<div class="${c}"><b>${lab ? pinPrice(p) : ""}</b>${lab ? "<i></i>" : ""}</div>`, iconSize: [0, 0] });
    const z = (lab ? 1000 : 0) + (favs[st.id] ? 500 : 0) + (p.kind === "average" ? -100 : 0);
    const m = L.marker([st.lat, st.lon], { icon, zIndexOffset: z, title: st.name, keyboard: true })
      .on("click", () => openStation(st.id));
    m.addTo(markerLayer); markers.set(st.id, m);
  }
}

// ------------------------------------------------------------------ station sheet
const stationById = id => stations.find(s => s.id === id) || favs[id];
function brandBadge(st, big) {
  const b = st.brand && BRANDS.find(x => x.key === st.brand.key);
  const bg = b ? b.color : "#8e8e93", ink = b && b.ink ? b.ink : "#fff";
  return `<div class="logo" style="background:${bg};color:${ink}">${esc(initials(b ? b.label : st.name))}</div>`;
}
function openSheet(html) {
  $("#sheet-body").innerHTML = html;
  $("#sheet").hidden = false; $("#sheet-backdrop").hidden = false;
  $("#sheet").scrollTop = 0;
}
function closeSheet() { $("#sheet").hidden = true; $("#sheet-backdrop").hidden = true; if (selected) { selected = null; drawMarkers(); } }

function openStation(id) {
  const st = stationById(id); if (!st) return;
  selected = id; drawMarkers();
  const d = me ? distKm(me, st) : null;
  const fuelTiles = FUELS.map(([k, label, col]) => {
    const p = stationPrice(st, k);
    const note = p.kind === "reported" ? "Lo viste · " + new Date(p.at).toLocaleDateString("es-PR", { month: "short", day: "numeric" })
      : p.kind === "estimate" ? "Estimado" : "Prom. isla";
    return `<div class="tile"><div class="k"><i style="background:var(${col})"></i>${label}</div><div class="n">${fmtL(p.perL)}</div><div class="d">${note}</div></div>`;
  }).join("");
  const p0 = stationPrice(st, "regular");
  const how = p0.kind === "average"
    ? `No sabemos qué mayorista le vende a esta estación, así que usamos el promedio de los mayoristas de DACO en la isla más un margen de ${"$" + settings.margin.toFixed(2)}/L para la estación.`
    : `Basado en los precios al por mayor de ${esc((brandPrice.get(st.brand.key)?.sources || []).join(", "))} del informe de DACO del ${niceDate(latestDate)}, más un margen de ${"$" + settings.margin.toFixed(2)}/L para la estación.`;
  const isFav = !!favs[id];
  openSheet(`
    <div class="sheet-head">${brandBadge(st, true)}
      <div style="min-width:0"><h2>${esc(st.name)}</h2>
      <div class="sub">${esc(st.addr || st.brandText || "Puerto Rico")}${d != null ? " · " + fmtDist(d) : ""}</div></div>
      <button class="sheet-close" data-act="close" aria-label="Cerrar">✕</button></div>
    <div class="fuelrow">${fuelTiles}</div>
    <div class="btn-row">
      <button class="btn fill" data-act="route">Cómo llegar</button>
      <button class="btn ${isFav ? "gray" : "tinted"}" data-act="fav">${isFav ? "★ Guardada" : "☆ Guardar"}</button>
    </div>
    <div class="group-h">¿Viste otro precio?</div>
    <div class="group">
      <div class="cell"><div class="field" style="flex:1">
        <select id="rep-fuel" style="flex:0 0 108px">${FUELS.map(([k, l]) => `<option value="${k}" ${k === settings.fuel ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input id="rep-price" type="number" inputmode="decimal" step="0.001" min="0" placeholder="${settings.unit === "L" ? "1.059" : "4.01"} ${unitLabel()}">
        <button class="btn small fill" data-act="report">Guardar</button></div></div>
    </div>
    <div class="group-f">Los precios que entres se quedan en este dispositivo y salen en el mapa por 7 días.</div>
    <div class="group">
      ${st.hours ? `<div class="cell"><div class="main"><div class="s">Horario</div><div class="t">${esc(st.hours)}</div></div></div>` : ""}
      ${st.phone ? `<a class="cell tap" href="tel:${esc(st.phone)}" style="color:inherit;text-decoration:none"><div class="main"><div class="s">Teléfono</div><div class="t" style="color:var(--tint)">${esc(st.phone)}</div></div></a>` : ""}
      <div class="cell"><div class="main"><div class="s">Cómo se calcula este precio</div><div style="font-size:15px;line-height:1.4;margin-top:2px">${how}</div></div></div>
    </div>`);
  $("#sheet-body").onclick = async e => {
    const a = e.target.closest("[data-act]")?.dataset.act; if (!a) return;
    if (a === "close") closeSheet();
    if (a === "fav") { toggleFav(st); openStation(id); }
    if (a === "route") { closeSheet(); showTab("map"); routeTo(st); }
    if (a === "report") {
      const v = parseFloat($("#rep-price").value), f = $("#rep-fuel").value;
      if (!(v > 0)) return toast("Entra el precio del letrero.");
      const perL = settings.unit === "L" ? v : v / LPG;
      if (perL < 0.3 || perL > 3) return toast("Ese precio no parece correcto. Revisa la unidad en Ajustes.");
      (reports[id] ||= {})[f] = { perL, at: Date.now() }; store.set("reports", reports);
      if (!favs[id]) { /* keep a snapshot so the report survives a station refresh */ }
      toast(`${FUEL_LABEL[f]} guardado a ${fmtL(perL)}`); drawMarkers(); openStation(id);
    }
  };
}
function toggleFav(st) {
  if (favs[st.id]) delete favs[st.id];
  else favs[st.id] = { id: st.id, lat: st.lat, lon: st.lon, name: st.name, brandText: st.brandText, brand: st.brand, addr: st.addr, hours: st.hours, phone: st.phone, savedAt: Date.now() };
  store.set("favs", favs); drawMarkers(); renderSaved();
  toast(favs[st.id] ? "Añadida a Guardadas" : "Quitada de Guardadas");
}

// ------------------------------------------------------------------ routing
const navLinks = st => ({
  apple: `https://maps.apple.com/?daddr=${st.lat},${st.lon}&dirflg=d`,
  google: `https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lon}&travelmode=driving`,
  waze: `https://waze.com/ul?ll=${st.lat},${st.lon}&navigate=yes`
});
function openExternal(url) { window.open(url, "_blank", "noopener"); }
async function routeTo(st) {
  if (!me) await locate(false);
  routeLayer.clearLayers();
  const card = $("#route-card");
  const links = navLinks(st);
  const from = me;
  const buttons = `<div class="btn-row" style="margin-top:10px">
      <button class="btn small fill" data-nav="apple">Apple Maps</button>
      <button class="btn small tinted" data-nav="google">Google Maps</button>
      <button class="btn small tinted" data-nav="waze">Waze</button></div>`;
  const head = (big, sub) => `<div class="row"><div style="flex:1;min-width:0"><div class="big">${big}</div><div class="sub">${sub}</div></div>
      <button class="sheet-close" data-nav="close" aria-label="Cerrar ruta">✕</button></div>${buttons}`;
  card.hidden = false;
  card.innerHTML = head("Ruta", `A ${esc(st.name)}…`);
  card.onclick = e => {
    const n = e.target.closest("[data-nav]")?.dataset.nav; if (!n) return;
    if (n === "close") { card.hidden = true; routeLayer.clearLayers(); return; }
    openExternal(links[n]);
  };
  if (settings.nav !== "ask") openExternal(links[settings.nav]);
  if (!from) { card.innerHTML = head(esc(st.name), "Marca tu ubicación para ver la ruta, o ábrela en una app de mapas."); map.setView([st.lat, st.lon], 15); return; }
  const tint = getComputedStyle(document.documentElement).getPropertyValue("--tint").trim();
  try {
    const d = await fetchJSON(`${CFG.ROUTE_URL}${from.lon},${from.lat};${st.lon},${st.lat}?overview=full&geometries=geojson`, {}, 12000);
    const r = d.routes[0];
    const line = L.geoJSON(r.geometry, { style: { color: tint, weight: 6, opacity: .9, lineCap: "round" } }).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [60, 60] });
    const mins = Math.round(r.duration / 60);
    card.innerHTML = head(`${mins < 60 ? mins + " min" : Math.floor(mins / 60) + " h " + (mins % 60) + " min"}`, `${fmtDist(r.distance / 1000)} to ${esc(st.name)}`);
  } catch {
    const line = L.polyline([[from.lat, from.lon], [st.lat, st.lon]], { color: tint, weight: 4, dashArray: "6 8" }).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [60, 60] });
    card.innerHTML = head(fmtDist(distKm(from, st)), `Distancia en línea recta a ${esc(st.name)}. Abre una app de mapas para la navegación paso a paso.`);
  }
}

// ------------------------------------------------------------------ lists
function stationCell(st, fuel, extra = "") {
  const p = stationPrice(st, fuel);
  const d = me ? fmtDist(distKm(me, st)) : "";
  const tag = p.kind === "reported" ? '<span class="badge g">Lo viste</span>' : p.kind === "average" ? '<span class="badge">Prom.</span>' : "";
  return `<button class="cell tap" data-station="${esc(st.id)}">${brandBadge(st)}
    <div class="main"><div class="t">${esc(st.name)}${favs[st.id] ? " ★" : ""}</div><div class="s">${esc([d, st.addr].filter(Boolean).join(" · ") || st.brandText)}</div></div>
    <div class="v">${fmtL(p.perL)}${tag}<small>${FUEL_LABEL[fuel]}${extra}</small></div><span class="chev">›</span></button>`;
}
function openList(title, sub, list, fuel) {
  openSheet(`<div class="sheet-head"><div style="min-width:0"><h2>${esc(title)}</h2><div class="sub">${esc(sub)}</div></div>
    <button class="sheet-close" data-act="close" aria-label="Cerrar">✕</button></div>
    <div class="group" style="margin-top:14px">${list.length ? list.map(s => stationCell(s, fuel)).join("") : '<div class="empty">No se encontraron estaciones.</div>'}</div>`);
  $("#sheet-body").onclick = e => {
    if (e.target.closest("[data-act=close]")) return closeSheet();
    const id = e.target.closest("[data-station]")?.dataset.station;
    if (id) { const st = stationById(id); map.setView([st.lat, st.lon], 15); openStation(id); }
  };
}
async function cheapestNearby() {
  if (!me) await locate(true);
  const o = origin(), fuel = settings.fuel;
  let radius = 8, near = [];
  while (radius <= 40) {
    near = stations.filter(s => distKm(o, s) <= radius && stationPrice(s, fuel).kind !== "average");
    if (near.length >= 5) break;
    radius *= 2;
  }
  near.sort((a, b) => stationPrice(a, fuel).perL - stationPrice(b, fuel).perL || distKm(o, a) - distKm(o, b));
  openList(`${FUEL_LABEL[fuel]} más barata cerca`, `A menos de ${fmtDist(radius)} de ${me ? "ti" : "el centro del mapa"}`, near.slice(0, 15), fuel);
}

// ------------------------------------------------------------------ tabs
function showTab(t) {
  $(".tabbar").classList.remove("mini");
  $$(".tabbar button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $$(".view").forEach(v => v.hidden = v.dataset.view !== t);
  if (t === "map" && map) setTimeout(() => map.invalidateSize(), 0);
  if (t === "prices") renderPrices();
  if (t === "trends") renderTrends();
  if (t === "saved") renderSaved();
  if (t === "settings") renderSettings();
}
const fuelSeg = (id) => `<div class="seg plain" id="${id}">${FUELS.map(([k, l]) => `<button data-fuel="${k}" class="${k === settings.fuel ? "on" : ""}">${l}</button>`).join("")}</div>`;
function bindFuelSeg(id, rerender) {
  $$("#" + id + " button").forEach(b => b.onclick = () => { setFuel(b.dataset.fuel); rerender(); });
}
function setFuel(f) {
  settings.fuel = f; saveSettings();
  $$(".fuel-seg button").forEach(b => b.classList.toggle("on", b.dataset.fuel === f));
  drawMarkers();
}
function staleDays() { return DATA ? Math.floor((Date.now() - new Date(latestDate + "T12:00").getTime()) / 864e5) : 0; }

function renderPrices() {
  const body = $("#prices-body");
  if (!DATA) { body.innerHTML = '<div class="empty"><div class="big">⛽</div>Todavía no hay precios.</div>'; return; }
  $("#prices-eyebrow").textContent = `Informe de DACO · ${niceDate(latestDate)}`;
  const fuel = settings.fuel;
  const brands = [...brandPrice.values()].sort((a, b) => a[fuel] - b[fuel]);
  const all = [...wholesale].sort((a, b) => a[fuel] - b[fuel]);
  const min = all[0][fuel];
  const brandCell = w => {
    const b = w.brand;
    const n = stations.filter(s => s.brand && s.brand.key === b.key).length;
    return `<button class="cell tap" data-brand="${b.key}"><div class="logo" style="background:${b.color};color:${b.ink || "#fff"}">${esc(initials(b.label))}</div>
      <div class="main"><div class="t">${esc(b.label)}</div><div class="s">${n ? n + " en el mapa" : "Ninguna en el mapa"}</div></div>
      <div class="v">${fmtL(w[fuel] + settings.margin)}<small>est. en bomba</small></div><span class="chev">›</span></button>`;
  };
  body.innerHTML = `
    ${staleDays() > CFG.STALE_DAYS ? `<div class="group" style="padding:12px 16px;font-size:15px">⚠️ El informe más reciente de DACO tiene ${staleDays()} días.</div>` : ""}
    ${fuelSeg("seg-prices")}
    <div class="group-h">Precio estimado en bomba por marca</div>
    <div class="group">${brands.map(brandCell).join("")}</div>
    <div class="group-f">Precio al por mayor más un margen de $${settings.margin.toFixed(2)}/L para la estación (cámbialo en Ajustes). Cada estación pone su propio precio, así que úsalo como guía.</div>
    <div class="group-h">Precios al por mayor de DACO</div>
    <div class="group">${all.map(w => `<div class="cell"><div class="main"><div class="t" style="font-size:16px">${esc(w.name)}</div>
      <div class="s">Cambió el ${niceDate(fuel === "diesel" ? w.diesel_date : w.date)}</div></div>
      <div class="v">${fmtL(w[fuel])}${w[fuel] === min ? '<span class="badge g">Más bajo</span>' : ""}<small>por mayor ${unitLabel()}</small></div></div>`).join("")}</div>
    <p class="note">Fuente: DACO, <em>Precios Prevalecientes de Mayoristas de Gasolina</em>${dataSource ? ` (${esc(dataSource)})` : ""}. Datos generados el ${esc((DATA.generated || "").replace("T", " "))}.</p>`;
  bindFuelSeg("seg-prices", renderPrices);
  body.onclick = e => {
    const k = e.target.closest("[data-brand]")?.dataset.brand; if (!k) return;
    const o = origin();
    const list = stations.filter(s => s.brand && s.brand.key === k).sort((a, b) => distKm(o, a) - distKm(o, b)).slice(0, 30);
    showTab("map");
    openList(BRANDS.find(b => b.key === k).label, `Las ${list.length} más cerca de ${me ? "ti" : "el centro del mapa"}`, list, settings.fuel);
  };
}

function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
function renderTrends() {
  const body = $("#trends-body");
  if (!DATA) { body.innerHTML = '<div class="empty">Todavía no hay precios.</div>'; return; }
  const ser = dailySeries();
  const n = ser.dates.length;
  const tiles = FUELS.map(([k, label, col]) => {
    const now = ser[k][n - 1], ref = ser[k].slice(0, n - 1).reverse().find(v => v != null && Math.abs(v - now) > 1e-6);
    const diff = ref != null ? now - ref : 0;
    const cls = diff > 0.0005 ? "up" : diff < -0.0005 ? "down" : "";
    const conv = x => settings.unit === "L" ? x : x * LPG;
    return `<div class="tile"><div class="k"><i style="background:var(${col})"></i>${label}</div>
      <div class="n">${fmtL(now + settings.margin, settings.unit === "L" ? 2 : 2)}</div>
      <div class="d ${cls}">${cls ? (diff > 0 ? "▲ " : "▼ ") + "$" + Math.abs(conv(diff)).toFixed(3) : "Sin cambio"}</div></div>`;
  }).join("");
  const fuel = settings.fuel;
  const ws = [...wholesale].sort((a, b) => a[fuel] - b[fuel]);
  body.innerHTML = `
    <div class="note" style="padding-top:6px">Promedio de la isla, precio estimado en bomba ${unitLabel()} · cambio desde el último movimiento</div>
    <div class="tiles">${tiles}</div>
    <div class="chart-card"><h3>Precio promedio al por mayor</h3><div class="cap">Todos los mayoristas de DACO, ${unitLabel().slice(1) === "L" ? "dólares por litro" : "dólares por galón"}</div>
      <div class="legend">${FUELS.map(([k, l, c]) => `<span><i style="background:var(${c})"></i>${l}</span>`).join("")}</div>
      <div class="chart-box"><canvas id="ch-trend" aria-label="Precio promedio al por mayor en el tiempo"></canvas></div>
      <details class="table-view"><summary>Ver como tabla</summary><table><tr><th>Fecha</th>${FUELS.map(([, l]) => `<th>${l}</th>`).join("")}</tr>
      ${ser.dates.map((d, i) => `<tr><td>${niceDate(d)}</td>${FUELS.map(([k]) => `<td>${fmtL(ser[k][i])}</td>`).join("")}</tr>`).reverse().join("")}</table></details>
    </div>
    ${fuelSeg("seg-trends")}
    <div class="chart-card" style="margin-top:12px"><h3>${FUEL_LABEL[fuel]} por mayorista</h3><div class="cap">Informe del ${niceDate(latestDate)}, al por mayor ${unitLabel()}</div>
      <div class="chart-box" style="height:${Math.max(220, ws.length * 26 + 40)}px"><canvas id="ch-bars" aria-label="Precio al por mayor por mayorista"></canvas></div>
      <details class="table-view"><summary>Ver como tabla</summary><table><tr><th>Mayorista</th><th>${FUEL_LABEL[fuel]}</th></tr>
      ${ws.map(w => `<tr><td>${esc(w.name)}</td><td>${fmtL(w[fuel])}</td></tr>`).join("")}</table></details>
    </div>
    <div class="chart-card"><h3>Diferencia</h3><div class="cap">Mayorista más barato vs. más caro hoy</div>
      ${FUELS.map(([k, l]) => { const v = wholesale.map(w => w[k]); const lo = Math.min(...v), hi = Math.max(...v);
        return `<div class="cell" style="padding:8px 2px"><div class="main"><div class="t" style="font-size:16px">${l}</div><div class="s">${fmtL(lo)} – ${fmtL(hi)}</div></div><div class="v">${fmtL(hi - lo)}<small>diferencia</small></div></div>`; }).join("")}
    </div>`;
  bindFuelSeg("seg-trends", renderTrends);
  drawTrendCharts(ser, ws, fuel);
}
function drawTrendCharts(ser, ws, fuel) {
  Object.values(charts).forEach(c => c.destroy()); charts = {};
  const conv = v => v == null ? null : +(settings.unit === "L" ? v : v * LPG).toFixed(3);
  const ink2 = css("--label2"), grid = css("--sep"), dp = settings.unit === "L" ? 3 : 2;
  const baseScales = {
    x: { ticks: { color: ink2, maxRotation: 0, autoSkipPadding: 18 }, grid: { display: false }, border: { color: grid } },
    y: { ticks: { color: ink2, callback: v => "$" + (+v).toFixed(2) }, grid: { color: grid }, border: { display: false } }
  };
  charts.trend = new Chart($("#ch-trend"), {
    type: "line",
    data: { labels: ser.dates.map(d => new Date(d + "T12:00").toLocaleDateString("es-PR", { month: "short", day: "numeric" })),
      datasets: FUELS.map(([k, l, c]) => ({ label: l, data: ser[k].map(conv), borderColor: css(c), backgroundColor: css(c),
        borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 12, stepped: "before", spanGaps: true })) },
    options: { maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.dataset.label}: $${c.parsed.y.toFixed(dp)}` } } },
      scales: baseScales }
  });
  charts.bars = new Chart($("#ch-bars"), {
    type: "bar",
    data: { labels: ws.map(w => w.name.length > 28 ? w.name.slice(0, 27) + "…" : w.name),
      datasets: [{ label: FUEL_LABEL[fuel], data: ws.map(w => conv(w[fuel])), backgroundColor: css(FUELS.find(f => f[0] === fuel)[2]),
        borderRadius: 4, borderSkipped: "start", barThickness: 16 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` $${c.parsed.x.toFixed(dp)} ${unitLabel()}` } } },
      scales: { x: { ...baseScales.y, beginAtZero: true, grid: { color: grid } }, y: { ticks: { color: ink2, font: { size: 11 } }, grid: { display: false }, border: { color: grid } } } }
  });
}

function renderSaved() {
  const body = $("#saved-body"); if (!body) return;
  const list = Object.values(favs).map(f => stations.find(s => s.id === f.id) || f);
  const o = me;
  if (o) list.sort((a, b) => distKm(o, a) - distKm(o, b));
  const repIds = Object.keys(reports).filter(id => Object.values(reports[id]).some(r => Date.now() - r.at < 7 * 864e5));
  body.innerHTML = `${fuelSeg("seg-saved")}
    ${list.length ? `<div class="group-h">Estaciones guardadas</div><div class="group">${list.map(s => stationCell(s, settings.fuel)).join("")}</div>`
      : `<div class="empty"><div class="big">📍</div>Todavía no tienes estaciones guardadas.<br>Toca una estación en el mapa y presiona <b>Guardar</b>.</div>`}
    ${repIds.length ? `<div class="group-h">Precios que reportaste (últimos 7 días)</div><div class="group">${repIds.map(id => {
      const st = stationById(id); if (!st) return "";
      return Object.entries(reports[id]).map(([f, r]) => `<button class="cell tap" data-station="${esc(id)}"><div class="main"><div class="t">${esc(st.name)}</div>
        <div class="s">${FUEL_LABEL[f]} · ${new Date(r.at).toLocaleString("es-PR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div></div>
        <div class="v">${fmtL(r.perL)}</div></button>`).join("");
    }).join("")}</div>` : ""}`;
  bindFuelSeg("seg-saved", renderSaved);
  body.onclick = e => {
    const id = e.target.closest("[data-station]")?.dataset.station; if (!id) return;
    const st = stationById(id); showTab("map"); map.setView([st.lat, st.lon], 15); openStation(id);
  };
}

function renderSettings() {
  const body = $("#settings-body");
  const seg = (name, opts) => `<div class="seg plain" data-set="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(settings[name]) === String(v) ? "on" : ""}">${l}</button>`).join("")}</div>`;
  body.innerHTML = `
    <div class="group-h">Pantalla</div>
    <div class="group">
      <div class="cell"><div class="main">Unidad de precio</div><div style="width:190px">${seg("unit", [["L", "$ / litro"], ["gal", "$ / galón"]])}</div></div>
      <div class="cell"><div class="main">Distancia</div><div style="width:190px">${seg("dist", [["km", "km"], ["mi", "millas"]])}</div></div>
    </div>
    <div class="group-h">Cómo llegar</div>
    <div class="group"><div class="cell" style="flex-wrap:wrap"><div class="main">Abrir rutas en</div>
      <div style="width:100%">${seg("nav", [["ask", "Preguntar"], ["apple", "Apple"], ["google", "Google"], ["waze", "Waze"]])}</div></div></div>
    <div class="group-h">Estimado del precio en bomba</div>
    <div class="group"><div class="cell"><div class="main"><div class="t">Margen</div><div class="s">Se suma al precio de DACO</div></div>
      <div class="field" style="width:130px"><input id="set-margin" type="number" step="0.01" min="0" max="1" value="${settings.margin.toFixed(2)}"></div><span class="s">$/L</span></div></div>
    <div class="group-f">Es un estimado, no una cifra de DACO. Si los precios en las bombas que usas son distintos, ajústalo aquí o reporta el precio que viste en una estación.</div>
    <div class="group-h">Datos</div>
    <div class="group">
      <div class="cell"><div class="main"><div class="t">Precios</div><div class="s">${DATA ? "Informe de DACO del " + niceDate(latestDate) + (dataSource.startsWith("data/") || dataSource === "copia guardada" ? " (copia incluida en la app)" : "") : "Sin cargar"}</div></div></div>
      <div class="cell"><div class="main"><div class="t">Estaciones</div><div class="s">${stations.length} de OpenStreetMap</div></div><button class="btn small tinted" data-act="reload">Actualizar</button></div>
      <div class="cell"><div class="main"><div class="t">Tus datos</div><div class="s">${Object.keys(favs).length} guardadas · ${Object.keys(reports).length} con reportes</div></div><button class="btn small gray" data-act="clear">Borrar</button></div>
    </div>
    <p class="note">Precios: informes de precios al por mayor de DACO (Departamento de Asuntos del Consumidor). Estaciones: © colaboradores de OpenStreetMap. Rutas: OSRM. Mapas: © OpenStreetMap.
      Los estimados no son el precio en la bomba; verifica siempre el letrero.</p>`;
  $$("[data-set]", body).forEach(s => s.onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    settings[s.dataset.set] = b.dataset.v; saveSettings(); renderSettings(); drawMarkers();
  });
  $("#set-margin").onchange = e => {
    const v = parseFloat(e.target.value);
    if (v >= 0 && v <= 1) { settings.margin = v; saveSettings(); drawMarkers(); toast("Margen actualizado"); }
  };
  body.onclick = async e => {
    const a = e.target.closest("[data-act]")?.dataset.act;
    if (a === "reload") { toast("Actualizando estaciones…"); const src = await loadStations(true); drawMarkers(); renderSettings(); toast(src === "live" ? `${stations.length} estaciones cargadas` : "No se pudo conectar con OpenStreetMap. Intenta más tarde."); }
    if (a === "clear") { if (confirm("¿Borrar de este dispositivo tus estaciones guardadas y los precios que reportaste?")) { favs = {}; reports = {}; store.set("favs", favs); store.set("reports", reports); drawMarkers(); renderSettings(); } }
  };
}

// ------------------------------------------------------------------ misc UI
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2600); }
function banner(msg) { const b = $("#map-banner"); b.hidden = !msg; b.innerHTML = msg || ""; }

async function refreshAll() {
  await loadPrices();
  if (!DATA) { banner("No se pudieron cargar los precios. Revisa tu conexión."); return; }
  drawMarkers();
  if (!$("#view-prices").hidden) renderPrices();
  if (!$("#view-trends").hidden) renderTrends();
}

async function init() {
  $$(".tabbar button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
  // Like iOS: the floating tab bar shrinks while scrolling down and comes back when scrolling up.
  $$(".view.scroll").forEach(v => { let y = 0; v.addEventListener("scroll", () => {
    const ny = v.scrollTop; if (Math.abs(ny - y) > 6) { $(".tabbar").classList.toggle("mini", ny > y && ny > 40); y = ny; } }, { passive: true }); });
  $$(".fuel-seg button").forEach(b => b.onclick = () => setFuel(b.dataset.fuel));
  $$(".fuel-seg button").forEach(b => b.classList.toggle("on", b.dataset.fuel === settings.fuel));
  $("#sheet-backdrop").onclick = closeSheet;
  $("#btn-locate").onclick = async () => { const p = await locate(false); if (p) map.setView([p.lat, p.lon], 14); };
  $("#btn-cheapest").onclick = cheapestNearby;
  let st;
  $("#search").oninput = () => { clearTimeout(st); st = setTimeout(drawMarkers, 200); };
  $("#search").onkeydown = e => {
    if (e.key !== "Enter") return;
    const q = norm(e.target.value); if (!q) return;
    const o = origin();
    const hits = stations.filter(s => norm(s.name + " " + s.brandText + " " + s.addr).includes(q)).sort((a, b) => distKm(o, a) - distKm(o, b));
    openList(`“${e.target.value}”`, `${hits.length} station${hits.length === 1 ? "" : "s"}`, hits.slice(0, 40), settings.fuel);
  };
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });

  initMap();
  banner("Cargando precios y estaciones…");
  const [, src] = await Promise.all([loadPrices(), loadStations(false)]);
  if (!DATA) { banner("No se pudieron cargar los precios. Revisa tu conexión."); return; }
  const msgs = [];
  if (staleDays() > CFG.STALE_DAYS) msgs.push(`⚠️ El informe más reciente de DACO tiene ${staleDays()} días (${niceDate(latestDate)}).`);
  if (src === "none") msgs.push("Cargando las gasolineras de OpenStreetMap… la primera vez puede tardar hasta un minuto.");
  banner(msgs.join("<br>"));
  drawMarkers();
  if (!me) locate(true);
  // Refresh prices every 30 minutes while open, and when the app comes back to the foreground.
  setInterval(refreshAll, 30 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshAll(); });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
init();
})();
