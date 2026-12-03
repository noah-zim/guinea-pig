"use strict";
// Guinea Pig dashboard. Talks only to the local gp server (/api/nights, /api/night).

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = { Sun: "Sunday", Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };
const V2_START = "2025-01-01"; // Oura's v2 sleep algorithm: stages before this are not comparable

// dir: +1 higher is better, -1 lower is better, 0 neither. dec: decimals shown.
const METRICS = {
  sleep_score: { label: "Sleep score", src: "Oura", unit: "", dir: 1, color: "#1F7A55", dec: 0 },
  readiness_score: { label: "Readiness score", src: "Oura", unit: "", dir: 1, color: "#1F7A55", dec: 0 },
  deep_min: { label: "Deep sleep", src: "Oura", unit: "min", dir: 1, color: "#2F6FD6", dec: 0 },
  hr_first4h: { label: "Heart rate, first 4 h", src: "Oura", unit: "bpm", dir: -1, color: "#17333A", dec: 1 },
  hrv: { label: "HRV", src: "Oura", unit: "ms", dir: 1, color: "#2F6FD6", dec: 0 },
  es_heavy_snore_min: { label: "Heavy snoring", src: "Eight Sleep", unit: "min", dir: -1, color: "#E5873A", dec: 0 },
  wakes_ge5: { label: "Wake-ups, 5 min or longer", src: "Oura", unit: "", dir: -1, color: "#7C6BC4", dec: 1 },
  sleep_h: { label: "Sleep", src: "Oura", unit: "h", dir: 1, color: "#17333A", dec: 1 },
  hrv_first2h: { label: "HRV, first 2 h", src: "Oura", unit: "ms", dir: 1, color: "#2F6FD6", dec: 1 },
  avg_hr: { label: "Average heart rate", src: "Oura", unit: "bpm", dir: -1, color: "#17333A", dec: 1 },
  lowest_hr: { label: "Lowest heart rate", src: "Oura", unit: "bpm", dir: -1, color: "#17333A", dec: 0 },
  awake_min: { label: "Time awake", src: "Oura", unit: "min", dir: -1, color: "#7C6BC4", dec: 0 },
  waso_min: { label: "Awake after falling asleep", src: "Oura", unit: "min", dir: -1, color: "#7C6BC4", dec: 0 },
  efficiency: { label: "Efficiency", src: "Oura", unit: "%", dir: 1, color: "#17333A", dec: 0 },
  latency_min: { label: "Time to fall asleep", src: "Oura", unit: "min", dir: -1, color: "#17333A", dec: 0 },
  es_snore_min: { label: "Snoring, any", src: "Eight Sleep", unit: "min", dir: -1, color: "#E5873A", dec: 0 },
  es_deep_min: { label: "Deep sleep", src: "Eight Sleep", unit: "min", dir: 1, color: "#2F6FD6", dec: 0 },
  es_bed_temp_3h: { label: "Bed temperature, first 3 h", src: "Eight Sleep", unit: "°F", dir: 0, color: "#E5873A", dec: 1 },
  es_bed_temp: { label: "Bed temperature, whole night", src: "Eight Sleep", unit: "°F", dir: 0, color: "#E5873A", dec: 1 },
  es_room_temp: { label: "Room temperature", src: "Eight Sleep", unit: "°F", dir: 0, color: "#46606A", dec: 1 },
};
const TREND_KEYS = ["sleep_score", "deep_min", "hr_first4h", "hrv", "es_heavy_snore_min", "wakes_ge5", "sleep_h", "readiness_score", "es_bed_temp_3h"];
const COMPARE_KEYS = ["sleep_score", "readiness_score", "hr_first4h", "hrv_first2h", "avg_hr", "hrv", "lowest_hr", "deep_min", "awake_min", "waso_min",
  "wakes_ge5", "efficiency", "sleep_h", "latency_min", "es_heavy_snore_min", "es_snore_min", "es_deep_min",
  "es_bed_temp_3h", "es_bed_temp", "es_room_temp"];

let NIGHTS = [];
const view = document.getElementById("view");

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fin = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const vals = (rows, key) => rows.map((r) => r[key]).filter(fin).map(Number);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const variance = (a) => { const m = mean(a); return a.length > 1 ? a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) : NaN; };
function quantile(a, q) {
  const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN;
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const fmtv = (v, key) => (fin(v) ? Number(v).toFixed(Number.isInteger(Number(v)) ? 0 : METRICS[key].dec) : "–");
const withUnit = (v, key) => (fin(v) ? fmtv(v, key) + (METRICS[key].unit ? " " + METRICS[key].unit : "") : "–");
const dayNum = (iso) => Date.parse(iso + "T12:00:00Z") / 864e5;
function addDays(iso, k) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); }
function shortDate(iso, year) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", year: year ? "numeric" : undefined, timeZone: "UTC" });
}
function clock(localIso) { // "2026-11-28T22:41:00.000" -> "10:41 pm"
  if (!localIso) return "–";
  const [h, m] = localIso.slice(11, 16).split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
function bedHour(r) { // 22.5 = 10:30 pm, 24.5 = 12:30 am
  if (!r.bedtime) return null;
  const h = Number(r.bedtime.slice(11, 13)) + Number(r.bedtime.slice(14, 16)) / 60;
  return h < 12 ? h + 24 : h;
}
function delta(now, base, key, spread) {
  if (!fin(now) || !fin(base)) return `<span class="flat">no baseline yet</span>`;
  const d = now - base, m = METRICS[key];
  if (Math.abs(d) < 0.1 * (spread || 1)) return `<span class="flat">about your usual</span>`;
  const good = Math.sign(d) * m.dir > 0;
  return `<span class="${m.dir === 0 ? "flat" : good ? "down" : "up"}">${d > 0 ? "▲" : "▼"} ${fmtv(Math.abs(d), key)} ${d > 0 ? "above" : "below"} your median</span>`;
}

// ---------- tooltips ----------
const tip = document.createElement("div");
tip.className = "tip"; tip.setAttribute("role", "tooltip");
document.body.appendChild(tip);
function showTip(html, ev, owner = "chart") {
  tip.innerHTML = html; tip.dataset.owner = owner; tip.classList.add("on");
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY - h - 12;
  if (x + w > window.innerWidth - 8) x = ev.clientX - w - 14;
  if (y < 8) y = ev.clientY + 16;
  tip.style.transform = `translate(${Math.max(8, x)}px, ${y}px)`;
}
function hideTip() { tip.classList.remove("on"); }
// Any element with data-tip gets a tooltip on hover.
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (t) showTip(t.dataset.tip, e, "attr"); else if (tip.dataset.owner === "attr") hideTip();
});
window.addEventListener("scroll", hideTip, { passive: true });
function nightName(day, year) { // the night that ended on the morning of `day`
  const d = addDays(day, -1);
  return `${DOW[new Date(d + "T12:00:00Z").getUTCDay()]} night, ${shortDate(d, year)}`;
}
// Hairline plus dot that follows the pointer inside a chart container.
function hoverMarker(el, dot = true) {
  const mk = document.createElement("span");
  mk.className = "hover"; mk.innerHTML = `<i class="hl"></i>${dot ? '<i class="hd"></i>' : ""}`;
  el.appendChild(mk);
  return mk;
}

// ---------- routing ----------
const TABS = ["home", "trends", "night", "compare"];
let loadState = "loading", loadError = "";
const currentTab = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home");
function route() {
  const tab = currentTab();
  document.querySelectorAll("[data-tab]").forEach((a) => (a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  window.scrollTo(0, 0);
  window.stopHome();
  if (tab === "home") return window.renderHome(view, NIGHTS);
  if (loadState === "loading") { view.innerHTML = `<p class="muted">Loading your nights…</p>`; return; }
  if (loadState === "error") { view.innerHTML = `<p>${esc(loadError)}</p>`; return; }
  if (!NIGHTS.length) { view.innerHTML = `<p class="muted">No nights yet. Run <code>gp pull</code>.</p>`; return; }
  ({ trends: renderTrends, night: renderNight, compare: renderCompare })[tab]();
}
window.addEventListener("hashchange", route);

async function getJSON(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
getJSON("/api/nights")
  .then((j) => { NIGHTS = j.nights; loadState = "ok"; currentTab() === "home" ? window.homeStats(NIGHTS) : route(); })
  .catch((e) => { loadState = "error"; loadError = e.message; if (currentTab() !== "home") route(); });

function inRange(range) {
  const last = NIGHTS[NIGHTS.length - 1].day;
  if (range === "since2025") return NIGHTS.filter((r) => r.day >= V2_START);
  if (range === "all") return NIGHTS;
  return NIGHTS.filter((r) => r.day > addDays(last, -Number(range)));
}

// ---------- Trends ----------
const trendState = { range: "90" };
const RANGES = [["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["since2025", "Since 2025"], ["all", "All"]];

function renderTrends() {
  const rows = inRange(trendState.range);
  const title = { "30": "Last 30 days", "90": "Last 90 days", "365": "Last year", since2025: "Since January 2025", all: "All nights" }[trendState.range];
  view.innerHTML = `
    <div class="head">
      <div><h1>${title}</h1>
        <p class="muted">Dots are single nights. The line is a 7-night average. The shaded band is your usual range, from the 10th to the 90th percentile of nights (numbers mark its edges).
        ${trendState.range === "all" ? "Oura changed its sleep algorithm between 2022 and 2025, so sleep stages before 2025 are not comparable with later ones." : ""}</p></div>
      <div class="seg" role="group" aria-label="Range">${RANGES.map(([k, l]) => `<button type="button" data-range="${k}" aria-pressed="${k === trendState.range}">${l}</button>`).join("")}</div>
    </div>
    <section class="grid-cards" aria-label="Metrics">${TREND_KEYS.map((k) => trendCard(rows, k)).join("")}</section>
    <section class="panel" aria-label="By night of week">
      <div class="head"><h2>By night of the week</h2><span class="muted">${rows.length} nights · Friday and Saturday highlighted</span></div>
      <div class="weeks">${["deep_min", "hr_first4h", "es_heavy_snore_min"].map((k) => weekBars(rows, k)).join("")}</div>
    </section>`;
  view.querySelectorAll("[data-range]").forEach((b) => (b.onclick = () => { trendState.range = b.dataset.range; renderTrends(); }));
  view.querySelectorAll(".plot[data-key]").forEach(bindTrendHover);
}

function bindTrendHover(el) {
  const key = el.dataset.key, h = TREND_HOVER[key];
  if (!h) return;
  const mk = hoverMarker(el), hd = mk.querySelector(".hd");
  el.addEventListener("pointermove", (ev) => {
    const r = el.getBoundingClientRect();
    const xv = h.x0 + Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * (h.x1 - h.x0);
    let best = h.pts[0];
    for (const p of h.pts) if (Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p;
    mk.style.left = `${((best.x - h.x0) / (h.x1 - h.x0)) * 100}%`;
    hd.style.top = `${(Number(h.Y(best.y)) / 96) * 100}%`;
    mk.classList.add("on");
    showTip(`<b>${nightName(best.day, h.long)}</b><br>${withUnit(best.y, key)}<span class="sub"> · 7-night average ${withUnit(best.avg, key)}</span>`, ev);
  });
  el.addEventListener("pointerleave", () => { mk.classList.remove("on"); hideTip(); });
}

const TREND_HOVER = {};
function trendCard(rows, key) {
  const m = METRICS[key];
  const pts = rows.filter((r) => fin(r[key])).map((r) => ({ x: dayNum(r.day), y: Number(r[key]), day: r.day }));
  const top = `<div class="card-top"><h2 class="label">${m.label}</h2><span class="muted">${m.src}</span></div>`;
  if (pts.length < 3) return `<article class="card">${top}<p class="muted">Not enough nights in this range.</p></article>`;
  const ys = pts.map((p) => p.y);
  const p10 = quantile(ys, 0.1), p90 = quantile(ys, 0.9), med = quantile(ys, 0.5);
  const lo = quantile(ys, 0.005), hi = quantile(ys, 0.995), pad = (hi - lo) * 0.08 || 1;
  const x0 = dayNum(rows[0].day), x1 = Math.max(x0 + 1, dayNum(rows[rows.length - 1].day));
  const X = (x) => ((x - x0) / (x1 - x0) * 400).toFixed(1);
  const Y = (y) => (92 - (Math.min(Math.max(y, lo - pad), hi + pad) - (lo - pad)) / (hi - lo + 2 * pad) * 88).toFixed(1);
  let dots = "", line = "";
  pts.forEach((p) => { dots += `M${X(p.x)} ${Y(p.y)}l0 .01`; });
  pts.forEach((p, i) => {
    const w = pts.slice(Math.max(0, i - 6), i + 1).filter((q) => p.x - q.x < 14);
    const gap = i > 0 && p.x - pts[i - 1].x > 10;
    p.avg = mean(w.map((q) => q.y));
    line += `${i === 0 || gap ? "M" : "L"}${X(p.x)} ${Y(p.avg)}`;
  });
  const now = mean(ys.slice(-7));
  const sd = Math.sqrt(variance(ys));
  const long = x1 - x0 > 366;
  TREND_HOVER[key] = { pts, x0, x1, Y, long };
  return `<article class="card">${top}
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap"><span class="big num">${withUnit(now, key)}</span>${delta(now, med, key, sd)}</div>
    <span class="muted" style="font-size:12px">Last 7 nights vs median ${withUnit(med, key)}</span>
    <div class="plot" data-key="${key}">
    <svg viewBox="0 0 400 96" preserveAspectRatio="none" role="img" aria-label="${esc(m.label)}: ${pts.length} nights, 7-night average ${esc(withUnit(now, key))}, usual range ${esc(withUnit(p10, key))} to ${esc(withUnit(p90, key))}">
      <rect x="0" y="${Y(p90)}" width="400" height="${(Y(p10) - Y(p90)).toFixed(1)}" fill="#DDF1EA"></rect>
      <path d="${dots}" fill="none" stroke="#A9CDF2" stroke-width="4" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>
      <path d="${line}" fill="none" stroke="${m.color}" stroke-width="2.5" vector-effect="non-scaling-stroke"></path>
    </svg>
    <span class="bound hi num" style="top:${(Y(p90) / 96 * 100).toFixed(1)}%" aria-hidden="true">${withUnit(p90, key)}</span>
    <span class="bound lo num" style="top:${(Y(p10) / 96 * 100).toFixed(1)}%" aria-hidden="true">${withUnit(p10, key)}</span>
    </div>
    <div class="axis"><span>${shortDate(rows[0].day, long)}</span><span>${shortDate(rows[rows.length - 1].day, long)}</span></div>
  </article>`;
}

function weekBars(rows, key) {
  const m = METRICS[key];
  const by = DOW.map((d) => { const v = vals(rows.filter((r) => r.night_of === d), key); return { d, v: mean(v), n: v.length }; });
  const ok = by.filter((b) => fin(b.v));
  if (ok.length < 7) return `<div><b style="font-size:13px">${m.label}</b><p class="muted">Not enough nights.</p></div>`;
  const max = Math.max(...ok.map((b) => b.v)), min = Math.min(...ok.map((b) => b.v));
  const floor = min - (max - min) * 0.6 - 1e-9;
  return `<div style="display:flex;flex-direction:column;gap:6px">
    <b style="font-size:13px">${m.label}${m.unit ? ", " + m.unit : ""} <span class="muted" style="font-weight:400">· ${m.src}</span></b>
    <div class="bars">${by.map((b) => `<div class="bar" data-tip="${esc(`<b>${DOW_LONG[b.d]} nights</b><br>${withUnit(b.v, key)} on average<span class="sub"> · ${b.n} nights</span>`)}"><span class="num">${fmtv(b.v, key)}</span>
      <i style="height:${Math.round(((b.v - floor) / (max - floor)) * 110)}px;background:${b.d === "Fri" || b.d === "Sat" ? "#E5873A" : m.color}"></i>
      <span class="muted">${b.d}</span></div>`).join("")}</div></div>`;
}

// ---------- Last night ----------
const nightState = { day: null, cache: {} };

function renderNight() {
  const days = NIGHTS.filter((r) => fin(r.deep_min) || fin(r.es_heavy_snore_min)).map((r) => r.day);
  if (!nightState.day || !days.includes(nightState.day)) nightState.day = days[days.length - 1];
  const i = days.indexOf(nightState.day);
  const row = NIGHTS.find((r) => r.day === nightState.day);
  const base = NIGHTS.filter((r) => r.day < row.day && r.day >= addDays(row.day, -30));
  const chip = (key) => {
    const v = row[key], b = vals(base, key);
    return `<div class="chip"><span class="label">${METRICS[key].label} · ${METRICS[key].src}</span>
      <span class="big num">${withUnit(v, key)}</span>${fin(v) && b.length >= 5 ? delta(Number(v), quantile(b, 0.5), key, Math.sqrt(variance(b))) : `<span class="flat">${fin(v) ? "not enough earlier nights" : "no data this night"}</span>`}</div>`;
  };
  view.innerHTML = `
    <div class="head">
      <h1>${DOW_LONG[row.night_of]} night, ${shortDate(addDays(row.day, -1))}</h1>
      <div class="nightnav">
        <button type="button" class="iconbtn" id="prev" aria-label="Previous night" ${i <= 0 ? "disabled" : ""}>‹</button>
        <div class="when"><b>${shortDate(addDays(row.day, -1), true)}</b><span class="muted">In bed ${clock(row.bedtime)} to ${clock(row.waketime)}</span></div>
        <button type="button" class="iconbtn" id="next" aria-label="Next night" ${i >= days.length - 1 ? "disabled" : ""}>›</button>
      </div>
    </div>
    <section class="chips" aria-label="Summary">${["deep_min", "hr_first4h", "es_heavy_snore_min", "wakes_ge5", "es_bed_temp_3h"].map(chip).join("")}</section>
    <section class="panel" aria-label="Night timeline">
      <div class="head"><h2>The night, minute by minute</h2>
        <div class="legend"><span><i style="background:#2F6FD6"></i>Deep</span><span><i style="background:#A9CDF2"></i>Light</span>
        <span><i style="background:#7C6BC4"></i>REM</span><span><i style="background:#F4A3A8"></i>Awake</span>
        <span><i style="background:#E5873A"></i>Heavy snoring</span><span><i style="background:#F3C49A"></i>Light snoring</span>
        <span><i style="background:#C2410C;height:3px"></i>Bed temperature</span></div></div>
      <div id="timeline"><p class="muted">Loading the night…</p></div>
    </section>
    <section class="notes" id="notes"></section>`;
  document.getElementById("prev").onclick = () => { nightState.day = days[i - 1]; renderNight(); };
  document.getElementById("next").onclick = () => { nightState.day = days[i + 1]; renderNight(); };
  const day = row.day;
  const p = nightState.cache[day] ? Promise.resolve(nightState.cache[day]) : getJSON(`/api/night?day=${day}`);
  p.then((d) => { nightState.cache[day] = d; if (nightState.day === day) drawNight(d, row); })
    .catch((e) => { document.getElementById("timeline").innerHTML = `<p>${esc(e.message)}</p>`; });
}

function runs(start, list, key) { // sequential (value, duration) runs -> [{a, b, v}]
  const out = []; let t = start;
  for (const r of list || []) { const dur = Number(r.duration) || 0; out.push({ a: t, b: t + dur, v: r[key] }); t += dur; }
  return out;
}

function drawNight(d, row) {
  const o = d.oura, e = d.eightsleep;
  const STAGE = { 1: "deep", 2: "light", 3: "rem", 4: "awake" };
  const ouraRuns = o && o.phases ? [...o.phases].map((ch, k) => ({ a: o.start + k * 300, b: o.start + (k + 1) * 300, v: STAGE[ch] })) : [];
  const esStages = e ? runs(e.start, e.stages, "stage").filter((r) => r.v !== "out") : [];
  const snore = e ? runs(e.start, e.snoring, "intensity").filter((r) => r.v && r.v !== "none") : [];
  const all = [...ouraRuns, ...esStages, ...snore];
  if (!all.length) { document.getElementById("timeline").innerHTML = `<p class="muted">No minute-level data for this night.</p>`; return; }
  const t0 = Math.min(...all.map((r) => r.a)), t1 = Math.max(...all.map((r) => r.b));
  const X = (t) => (((t - t0) / (t1 - t0)) * 1000).toFixed(1);
  const lane = (rs, top) => {
    const rowOf = { awake: 0, rem: 1, light: 2, deep: 3 }, paths = { awake: "", rem: "", light: "", deep: "" };
    rs.forEach((r) => { if (r.v in rowOf) paths[r.v] += `M${X(r.a)} ${top + rowOf[r.v] * 16}H${X(r.b)}v14H${X(r.a)}Z`; });
    return paths;
  };
  const ol = lane(ouraRuns, 0), el = lane(esStages, 74);
  const stageSvg = (p) => `<path d="${p.awake}" fill="#F4A3A8"></path><path d="${p.rem}" fill="#7C6BC4"></path><path d="${p.light}" fill="#A9CDF2"></path><path d="${p.deep}" fill="#2F6FD6"></path>`;
  let heavy = "", lightS = "";
  snore.forEach((r) => { const seg = `M${X(r.a)} 160H${X(r.b)}v30H${X(r.a)}Z`; if (r.v === "heavy") heavy += seg; else lightS += seg; });
  let hr = "", hrRef = "", shade = "";
  if (o && o.hr && o.hr.items && o.hr.items.length) {
    const it = o.hr.items, ok = it.filter(fin).map(Number);
    const lo = Math.min(...ok) - 2, hi = Math.max(...ok) + 2, top = 200, h = 108;
    const Y = (v) => (top + h - ((v - lo) / (hi - lo)) * h).toFixed(1);
    let pen = false;
    it.forEach((v, k) => { if (!fin(v)) { pen = false; return; } hr += `${pen ? "L" : "M"}${X(o.hr.start + k * o.hr.interval)} ${Y(Number(v))}`; pen = true; });
    const ref = quantile(vals(NIGHTS.filter((r) => r.day < row.day && r.day >= addDays(row.day, -30)), "hr_first4h"), 0.5);
    if (fin(ref) && ref > lo && ref < hi) hrRef = `<line x1="0" x2="1000" y1="${Y(ref)}" y2="${Y(ref)}" stroke="#46606A" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"></line>`;
    shade = `<rect x="${X(o.hr.start)}" y="0" width="${(X(o.hr.start + 4 * 3600) - X(o.hr.start)).toFixed(1)}" height="402" fill="#E5873A" fill-opacity=".07"></rect>`;
  }
  let temp = "", tempNote = "no data";
  const bedT = (e && e.bed_temp) || [], roomT = (e && e.room_temp) || [];
  if (bedT.length) {
    const tv = [...bedT, ...roomT].map((p) => p[1]).filter(fin);
    const lo = Math.min(...tv) - 1, hi = Math.max(...tv) + 1, top = 328, h = 68;
    const Y = (v) => (top + h - ((v - lo) / (hi - lo)) * h).toFixed(1);
    const line = (pts) => pts.filter((p) => fin(p[1])).map((p, k) => `${k ? "L" : "M"}${X(p[0])} ${Y(p[1])}`).join("");
    const dots = bedT.filter((p) => fin(p[1])).map((p) => `M${X(p[0])} ${Y(p[1])}l0 .01`).join("");
    temp = `<rect x="0" y="322" width="1000" height="80" fill="#FFF8F1"></rect>
      <path d="${line(roomT)}" fill="none" stroke="#46606A" stroke-width="1.5" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"></path>
      <path d="${line(bedT)}" fill="none" stroke="#C2410C" stroke-width="2.5" vector-effect="non-scaling-stroke"></path>
      <path d="${dots}" fill="none" stroke="#C2410C" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>`;
    const bv = bedT.map((p) => p[1]).filter(fin);
    tempNote = `Bed ${fmtv(Math.min(...bv), "es_bed_temp")} to ${withUnit(Math.max(...bv), "es_bed_temp")}`;
    if (roomT.length) tempNote += ` · dashed: room, about ${withUnit(mean(roomT.map((p) => p[1]).filter(fin)), "es_room_temp")}`;
  }
  // hour ticks in the local time of the night
  const off = o && o.utc_offset ? (o.utc_offset[0] === "-" ? -1 : 1) * (Number(o.utc_offset.slice(1, 3)) * 60 + Number(o.utc_offset.slice(4, 6))) * 60 : -new Date(t0 * 1000).getTimezoneOffset() * 60;
  let ticks = "";
  for (let t = Math.ceil((t0 + off) / 3600) * 3600 - off; t < t1; t += 3600) {
    const h = new Date((t + off) * 1000).getUTCHours();
    const pct = ((t - t0) / (t1 - t0)) * 100;
    if (pct > 2 && pct < 98) ticks += `<span style="left:${pct.toFixed(2)}%">${h === 0 ? "12 am" : h === 12 ? "12 pm" : (h % 12) + (h < 12 ? " am" : " pm")}</span>`;
  }
  document.getElementById("timeline").innerHTML = `
    <div class="timeline">
      <div class="lanes">
        <div>Oura stages<small>Deep ${withUnit(row.deep_min, "deep_min")}</small></div>
        <div>Eight Sleep stages<small>${e ? "Deep " + withUnit(row.es_deep_min, "es_deep_min") : "no data"}</small></div>
        <div>Snoring<small>${e ? withUnit(row.es_heavy_snore_min, "es_heavy_snore_min") + " heavy" : "no data"}</small></div>
        <div>Heart rate<small>Oura, 5-min · dashed: your median</small></div>
        <div>Bed temperature<small>Eight Sleep, hourly</small><small>${tempNote}</small></div>
      </div>
      <div style="min-width:0" class="nightplot">
        <svg viewBox="0 0 1000 402" preserveAspectRatio="none" role="img" aria-label="Sleep stages from both devices, snoring, heart rate and bed temperature across the night">
          ${shade}${stageSvg(ol)}${stageSvg(el)}
          <rect x="0" y="158" width="1000" height="34" fill="#F6F8F7"></rect>
          <path d="${lightS}" fill="#F3C49A"></path><path d="${heavy}" fill="#E5873A"></path>
          ${hrRef}<path d="${hr}" fill="none" stroke="#17333A" stroke-width="2" vector-effect="non-scaling-stroke"></path>
          ${temp}
        </svg>
        <div class="ticks num">${ticks}</div>
      </div>
    </div>`;

  bindNightHover({ t0, t1, off, ouraRuns, esStages, snore, o, bedT, roomT });

  // notes
  const notes = [];
  if (fin(row.deep_min) && fin(row.es_deep_min)) {
    notes.push(["Deep sleep, two opinions", `Oura says ${withUnit(row.deep_min, "deep_min")}, Eight Sleep says ${withUnit(row.es_deep_min, "es_deep_min")}. The two devices barely agree on deep sleep from night to night, so Oura's number is the one used elsewhere.`]);
  }
  if (ouraRuns.length && snore.length) {
    let deepMin = 0, overlap = 0;
    for (let t = t0; t < t1; t += 60) {
      const st = ouraRuns.find((r) => t >= r.a && t < r.b);
      if (st && st.v === "deep") { deepMin++; if (snore.some((r) => r.v === "heavy" && t >= r.a && t < r.b)) overlap++; }
    }
    if (deepMin) notes.push(["Heavy snoring during deep sleep", `${Math.round((overlap / deepMin) * 100)}% of Oura's deep-sleep minutes overlapped heavy snoring.`]);
  }
  notes.push(["Tags", row.tags && row.tags.length ? row.tags.map(esc).join(" · ") : "None this night."]);
  document.getElementById("notes").innerHTML = notes.map(([h, p]) => `<div class="panel"><h2 style="font-size:17px">${h}</h2><p>${p}</p></div>`).join("");
}

function bindNightHover(d) {
  const el = document.querySelector("#timeline .nightplot");
  if (!el) return;
  const mk = hoverMarker(el, false);
  const at = (rs, t) => { const r = rs.find((q) => t >= q.a && t < q.b); return r ? r.v : null; };
  const cap = (v) => v[0].toUpperCase() + v.slice(1);
  const near = (ps, t) => { let b = null; for (const p of ps) if (fin(p[1]) && Math.abs(p[0] - t) <= 1800 && (!b || Math.abs(p[0] - t) < Math.abs(b[0] - t))) b = p; return b; };
  el.addEventListener("pointermove", (ev) => {
    const svg = el.querySelector("svg").getBoundingClientRect();
    if (ev.clientY > svg.bottom) { mk.classList.remove("on"); hideTip(); return; }
    const fx = Math.min(1, Math.max(0, (ev.clientX - svg.left) / svg.width)), t = d.t0 + fx * (d.t1 - d.t0);
    mk.style.left = `${fx * 100}%`; mk.classList.add("on");
    const lt = new Date((t + d.off) * 1000), hh = lt.getUTCHours(), mm = lt.getUTCMinutes();
    const lines = [`<b>${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "am" : "pm"}</b>`];
    const os = at(d.ouraRuns, t), es = at(d.esStages, t), sn = at(d.snore, t);
    lines.push(`Oura: ${os ? cap(os) : "–"}<span class="sub"> · Eight Sleep: ${es ? cap(es) : "–"}</span>`);
    if (sn) lines.push(`${cap(sn)} snoring`);
    const hr = d.o && d.o.hr && d.o.hr.items;
    if (hr) { const v = hr[Math.round((t - d.o.hr.start) / d.o.hr.interval)]; if (fin(v)) lines.push(`Heart rate ${Number(v).toFixed(0)} bpm`); }
    const b = near(d.bedT, t), rm = near(d.roomT, t);
    if (b) lines.push(`Bed ${withUnit(b[1], "es_bed_temp")}${rm ? `<span class="sub"> · room ${withUnit(rm[1], "es_room_temp")}</span>` : ""}`);
    showTip(lines.join("<br>"), ev);
  });
  el.addEventListener("pointerleave", () => { mk.classList.remove("on"); hideTip(); });
}

// ---------- Compare ----------
const cmpState = { outcome: "hr_first4h", group: "weekend", range: "since2025" };

function groupDefs() {
  const defs = [
    { id: "weekend", a: "Friday and Saturday nights", b: "Sunday to Thursday nights", test: (r) => r.night_of === "Fri" || r.night_of === "Sat" },
    { id: "late", a: "Bedtime after 11 pm", b: "Bedtime before 11 pm", test: (r) => (bedHour(r) === null ? null : bedHour(r) >= 23) },
    { id: "early", a: "Bedtime before 10 pm", b: "Bedtime 10 pm or later", test: (r) => (bedHour(r) === null ? null : bedHour(r) < 22) },
  ];
  // Pool every drinking tag (any tag mentioning alcohol, drinks, wine or beer, including Oura's built-in one), but not "no alcohol".
  const isDrink = (t) => /alcohol|drink|wine|beer/.test(t) && !/^no\b|^none\b|no alcohol/.test(t);
  if (NIGHTS.filter((r) => (r.tags || []).some(isDrink)).length >= 5) {
    defs.push({ id: "anyalcohol", a: "Nights with any alcohol tag", b: "Nights without one", test: (r) => (r.tags || []).some(isDrink) });
  }
  const counts = {};
  NIGHTS.forEach((r) => (r.tags || []).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  Object.entries(counts).filter(([, n]) => n >= 5).sort((x, y) => y[1] - x[1]).forEach(([t]) =>
    defs.push({ id: "tag:" + t, a: `Nights tagged “${t}”`, b: "Nights without it", test: (r) => (r.tags || []).includes(t) }));
  return defs;
}

function stats(rows, key, test) {
  const A = [], B = [];
  rows.forEach((r) => { if (!fin(r[key])) return; const t = test(r); if (t === null) return; (t ? A : B).push(Number(r[key])); });
  if (A.length < 3 || B.length < 3) return { A, B, ok: false };
  const ma = mean(A), mb = mean(B), va = variance(A), vb = variance(B);
  const diff = ma - mb, se = Math.sqrt(va / A.length + vb / B.length);
  const sp = Math.sqrt(((A.length - 1) * va + (B.length - 1) * vb) / (A.length + B.length - 2));
  const d = diff / sp;
  const need = (za) => Math.ceil((4 * (za + 0.8416) ** 2) / (d * d));
  return { A, B, ok: true, ma, mb, diff, lo: diff - 1.96 * se, hi: diff + 1.96 * se, d, needStd: need(1.96), needDec: need(1.2816) };
}

function sizeWord(d) {
  const a = Math.abs(d);
  return a < 0.2 ? "Small or none" : a < 0.5 ? "Moderate" : a < 0.8 ? "Large" : "Very large";
}

function renderCompare() {
  const defs = groupDefs();
  if (!defs.find((g) => g.id === cmpState.group)) cmpState.group = "weekend";
  const g = defs.find((x) => x.id === cmpState.group);
  const rows = inRange(cmpState.range);
  const s = stats(rows, cmpState.outcome, g.test);
  const m = METRICS[cmpState.outcome];
  const sign = (x) => (x > 0 ? "+" : "") + fmtv(x, cmpState.outcome);

  let result;
  if (!s.ok) {
    result = `<section class="panel"><p class="muted">Not enough nights with ${esc(m.label.toLowerCase())} in both groups for this range (${s.A.length} and ${s.B.length}).</p></section>`;
  } else {
    const all = [...s.A, ...s.B], lo = quantile(all, 0.01), hi = quantile(all, 0.99), span = hi - lo || 1;
    const X = (v) => (((Math.min(Math.max(v, lo), hi) - lo) / span) * 1000).toFixed(1);
    const strip = (arr, color, seed) => arr.map((v, k) => `M${X(v)} ${(8 + ((Math.sin((k + 1) * 12.9898 + seed) * 43758.5453) % 1 + 1) % 1 * 56).toFixed(1)}l0 .01`).join("");
    const need = Math.abs(s.d) < 0.1 ? "Hundreds +" : `${s.needDec}–${s.needStd}`;
    const rank = COMPARE_KEYS.map((k) => ({ k, s: stats(rows, k, g.test) })).filter((x) => x.s.ok && x.s.A.length >= 5 && x.s.B.length >= 5)
      .sort((x, y) => Math.abs(y.s.d) - Math.abs(x.s.d));
    const maxd = Math.max(...rank.map((x) => Math.abs(x.s.d)), 0.01);
    result = `
      <section class="panel stats" aria-label="Result">
        <div><span class="label">Difference, group A minus B</span><div class="big num">${sign(s.diff)} ${m.unit}</div>
          <span class="muted num">95% interval ${sign(s.lo)} to ${sign(s.hi)}</span></div>
        <div><span class="label">Size</span><div class="big num">${Math.abs(s.d).toFixed(2)} SD</div><span class="muted">${sizeWord(s.d)} for one person's nights</span></div>
        <div><span class="label">Nights to test it fairly</span><div class="big num">${need}</div><span class="muted">Randomized, decision-grade to standard evidence</span></div>
      </section>
      <section class="panel" aria-label="Every night">
        <h2>Every night, one dot</h2>
        <div class="strips">
          <span style="font-size:13px;font-weight:700;color:#B4561C">A · ${esc(g.a)}<br><span class="muted" style="font-weight:400">${s.A.length} nights · mean ${withUnit(s.ma, cmpState.outcome)}</span></span>
          <svg viewBox="0 0 1000 72" preserveAspectRatio="none" role="img" aria-label="Group A, ${s.A.length} nights"><path d="${strip(s.A, "", 1)}" fill="none" stroke="#E5873A" stroke-opacity=".5" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"></path><line x1="${X(s.ma)}" x2="${X(s.ma)}" y1="2" y2="70" stroke="#17333A" stroke-width="3" vector-effect="non-scaling-stroke"></line></svg>
          <span style="font-size:13px;font-weight:700;color:#2F6FD6">B · ${esc(g.b)}<br><span class="muted" style="font-weight:400">${s.B.length} nights · mean ${withUnit(s.mb, cmpState.outcome)}</span></span>
          <svg viewBox="0 0 1000 72" preserveAspectRatio="none" role="img" aria-label="Group B, ${s.B.length} nights"><path d="${strip(s.B, "", 7)}" fill="none" stroke="#2F6FD6" stroke-opacity=".4" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"></path><line x1="${X(s.mb)}" x2="${X(s.mb)}" y1="2" y2="70" stroke="#17333A" stroke-width="3" vector-effect="non-scaling-stroke"></line></svg>
          <span></span><div class="axis num"><span>${withUnit(lo, cmpState.outcome)}</span><span>${withUnit((lo + hi) / 2, cmpState.outcome)}</span><span>${withUnit(hi, cmpState.outcome)}</span></div>
        </div>
      </section>
      <section class="panel" aria-label="Other outcomes">
        <div class="head"><h2>Same groups, every outcome</h2><span class="muted">Longer bar = the difference stands out more from night-to-night noise</span></div>
        <div class="rank">${rank.map((x) => `<span>${METRICS[x.k].label} <span class="muted">· ${METRICS[x.k].src}</span></span>
          <div class="track"><i style="width:${((Math.abs(x.s.d) / maxd) * 100).toFixed(1)}%;background:${x.k === cmpState.outcome ? "#E5873A" : "#A9CDF2"}"></i></div>
          <span class="v num">${Math.abs(x.s.d).toFixed(2)} SD</span>`).join("")}</div>
      </section>`;
  }

  view.innerHTML = `
    <div class="compare">
      <aside class="panel" aria-label="Comparison setup">
        <h1>Compare nights</h1>
        <div class="field"><label for="c-outcome">Outcome</label>
          <select id="c-outcome">${COMPARE_KEYS.map((k) => `<option value="${k}" ${k === cmpState.outcome ? "selected" : ""}>${METRICS[k].label} (${METRICS[k].src})</option>`).join("")}</select></div>
        <div class="field group-a"><label for="c-group">Group A</label>
          <select id="c-group">${defs.map((d) => `<option value="${esc(d.id)}" ${d.id === cmpState.group ? "selected" : ""}>${esc(d.a)}</option>`).join("")}</select>
          <span class="muted" style="font-size:13px">Group B: ${esc(g.b)}</span></div>
        <div class="field"><label for="c-range">Nights from</label>
          <select id="c-range">${[["since2025", "January 2025 to now"], ["365", "Last year"], ["90", "Last 90 days"], ["all", "All nights"]].map(([k, l]) => `<option value="${k}" ${k === cmpState.range ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <p class="muted" style="margin:0;font-size:13px">These groups were not randomized. A difference here says what might be worth testing. It does not show cause.</p>
      </aside>
      <div class="out">${result}</div>
    </div>`;
  document.getElementById("c-outcome").onchange = (ev) => { cmpState.outcome = ev.target.value; renderCompare(); };
  document.getElementById("c-group").onchange = (ev) => { cmpState.group = ev.target.value; renderCompare(); };
  document.getElementById("c-range").onchange = (ev) => { cmpState.range = ev.target.value; renderCompare(); };
}

route();
