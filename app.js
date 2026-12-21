/* STG Time Log app. Local-first; Sync (sync.js) uploads to Supabase when signed in. */
(function () {
const APP_VERSION = "1.4.0";
const LS = "stg-time-data";
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();
const PALETTE = ["#e4002b", "#f76707", "#f59f00", "#2b8a3e", "#0ca678", "#1098ad", "#1c7ed6", "#4263eb", "#7048e8", "#ae3ec9", "#c2255c", "#495057"];
const okColor = c => /^#[0-9a-f]{6}$/i.test(c || "") ? c : "#495057";

function blank() { return { v: 2, settings: { round: "nearest", employee: "", labor: "", u: 0 }, projects: [], entries: [], gone: {} }; }

/* Accept this app's data, or a backup from the first (in-chat) version of the tool. */
function normalize(d) {
  const o = blank();
  if (!d || typeof d !== "object") return o;
  if (d.settings) o.settings = Object.assign(o.settings, d.settings);
  else if (d.round) o.settings.round = d.round;
  o.gone = d.gone || {};
  o.projects = (d.projects || []).map((p, i) => ({
    id: String(p.id || uid()),
    wbs1: String(p.wbs1 ?? p.num ?? "").trim(),
    wbs2: String(p.wbs2 ?? p.phase ?? "").trim(),
    wbs3: String(p.wbs3 ?? "").trim(),
    name: String(p.name || "").trim(),
    labor: String(p.labor || "").trim(),
    color: okColor(p.color || PALETTE[i % PALETTE.length]),
    archived: !!p.archived,
    u: p.u || 0
  }));
  o.entries = (d.entries || []).filter(e => e && e.start).map(e => ({
    id: String(e.id || uid()), pid: String(e.pid), start: +e.start, end: e.end == null ? null : +e.end, note: String(e.note || ""), u: e.u || 0
  }));
  // Only one clock may run: if two devices each started one, end the older at the newer's start.
  const live = o.entries.filter(e => e.end == null).sort((a, b) => a.start - b.start);
  for (let i = 0; i < live.length - 1; i++) { live[i].end = Math.max(live[i].start, live[i + 1].start); live[i].u = now(); }
  return o;
}

let S = blank();
try { S = normalize(JSON.parse(localStorage.getItem(LS))); } catch (e) {}
let saveOk = true;
function persist() { try { localStorage.setItem(LS, JSON.stringify(S)); saveOk = true; } catch (e) { saveOk = false; } }
function save() { persist(); Sync.changed(); }
const touch = o => { o.u = now(); return o; };

/* ---------- dates & hours ---------- */
const pad = n => String(n).padStart(2, "0");
const dk = d => { d = new Date(d); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const today = () => dk(now());
const parseDk = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseDk(k); d.setDate(d.getDate() + n); return dk(d); };
const mondayOf = k => { const d = parseDk(k); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dk(d); };
const tm = ms => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const hrs = e => Math.max(0, ((e.end ?? now()) - e.start) / 36e5);
const rnd = h => S.settings.round === "up" ? Math.ceil(h * 4 - 1e-9) / 4 : Math.round(h * 4) / 4;
const f2 = h => h.toFixed(2);
const longDate = k => parseDk(k).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
const usDate = k => { const [y, m, d] = k.split("-"); return m + "/" + d + "/" + y; };

let view = "track", day = today(), wk = mondayOf(today()), undoFn = null;

const P = id => S.projects.find(p => p.id === id) || { id, wbs1: "?", wbs2: "", wbs3: "", name: "Deleted project", color: "#868e96", labor: "" };
const wbs = p => [p.wbs1, p.wbs2, p.wbs3].filter(Boolean).join(" · ");
const running = () => S.entries.find(e => e.end == null);
const dayEntries = k => S.entries.filter(e => dk(e.start) === k).sort((a, b) => a.start - b.start);
const active = () => S.projects.filter(p => !p.archived).sort((a, b) => a.wbs1.localeCompare(b.wbs1) || a.wbs2.localeCompare(b.wbs2) || a.wbs3.localeCompare(b.wbs3));

function summary(k) {
  const m = new Map();
  for (const e of dayEntries(k)) {
    if (!m.has(e.pid)) m.set(e.pid, { p: P(e.pid), raw: 0, notes: [] });
    const g = m.get(e.pid); g.raw += hrs(e);
    const n = e.note.trim(); if (n && !g.notes.includes(n)) g.notes.push(n);
  }
  return [...m.values()].map(g => ({ ...g, bill: rnd(g.raw) })).sort((a, b) => wbs(a.p).localeCompare(wbs(b.p)));
}

/* ---------- toast ---------- */
function toast(msg, fn) {
  $("#tmsg").textContent = msg; undoFn = fn || null;
  $("#tundo").style.display = fn ? "" : "none";
  $("#toast").classList.add("open");
  clearTimeout(toast.t); toast.t = setTimeout(() => $("#toast").classList.remove("open"), 5000);
}
$("#tundo").onclick = () => { if (undoFn) { undoFn(); undoFn = null; save(); render(); } $("#toast").classList.remove("open"); };

/* ---------- clock ---------- */
function startJob(pid) {
  const r = running(), t = now();
  if (r && r.pid === pid) { $("#note") && $("#note").focus(); return; }
  if (r) touch(r).end = t;
  S.entries.push(touch({ id: uid(), pid, start: t, end: null, note: "" }));
  day = today(); save(); render();
}
function stopJob() { const r = running(); if (r) { touch(r).end = now(); save(); render(); } }
const clockTxt = r => { if (!r) return "0:00:00"; const s = Math.floor((now() - r.start) / 1000); return Math.floor(s / 3600) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60); };

/* ---------- views ---------- */
function dayBar(k) {
  const ents = dayEntries(k);
  const d0 = +parseDk(k);
  let a = d0 + 8 * 36e5, b = d0 + 18 * 36e5;
  for (const e of ents) { a = Math.min(a, e.start); b = Math.max(b, e.end ?? now()); }
  a = Math.floor((a - d0) / 36e5) * 36e5 + d0; b = Math.ceil((b - d0) / 36e5) * 36e5 + d0;
  const span = b - a, pct = t => ((t - a) / span * 100).toFixed(2);
  const hours = (b - a) / 36e5, step = hours > 12 ? 3 : 2, ticks = [];
  for (let t = a; t <= b; t += step * 36e5) ticks.push(t);
  return `<div class="daybar" aria-label="Day timeline">${ents.map(e => `<i style="left:${pct(e.start)}%;width:${(((e.end ?? now()) - e.start) / span * 100).toFixed(2)}%;background:${okColor(P(e.pid).color)}" title="${esc(P(e.pid).wbs1)}"></i>`).join("")}</div>
  <div class="dayticks">${ticks.map((t, i) => `<span style="left:${pct(t)}%;${i === 0 ? "transform:none" : i === ticks.length - 1 ? "transform:translateX(-100%)" : ""}">${new Date(t).toLocaleTimeString([], { hour: "numeric" })}</span>`).join("")}</div>`;
}

function trackView() {
  const r = running(), rp = r && P(r.pid), act = active();
  const sum = summary(day), tot = sum.reduce((a, g) => a + g.bill, 0), raw = sum.reduce((a, g) => a + g.raw, 0);
  const ents = dayEntries(day), isToday = day === today();
  return `
  <section class="now ${r ? "run" : ""}" ${r ? `style="--pc:${okColor(rp.color)}"` : ""}>
    <div><div class="clock" id="clock">${clockTxt(r)}</div>
      <div class="job">${r ? `<span class="dot" style="background:${okColor(rp.color)}"></span>${esc(rp.wbs1)} · ${esc(rp.name)}<small>${esc([rp.wbs2, rp.wbs3].filter(Boolean).join(" · "))}${rp.wbs2 || rp.wbs3 ? " · " : ""}started ${tm(r.start)}</small>` : `Not tracking<small>${act.length ? "Tap a project below to start the clock" : "Add your projects to get started"}</small>`}</div></div>
    <div class="nowside">${r ? `<button type="button" class="btn red" data-a="stop">Stop</button>` : ""}${canPip && !pipWin ? `<button type="button" class="btn sm" data-a="pip" title="Float a mini timer above your other windows">Pop out</button>` : ""}</div>
    ${r ? `<div class="notebox"><input id="note" placeholder="What are you doing? e.g. RFI 14 response" value="${esc(r.note)}" aria-label="Note for current task" autocomplete="off"></div>` : ""}
  </section>
  <div class="sec"><h2>Switch to</h2><span class="mut">One tap stops the current job and starts the next</span></div>
  ${act.length ? `<div class="grid">${act.map(p => `<button type="button" class="pj ${r && r.pid === p.id ? "on" : ""}" style="--pc:${okColor(p.color)}" data-start="${esc(p.id)}"><b>${esc(p.wbs1)}</b><span>${esc(p.name)}</span><span>${esc([p.wbs2, p.wbs3].filter(Boolean).join(" · ")) || "&nbsp;"}</span></button>`).join("")}</div>`
    : `<div class="empty">No projects yet. <button type="button" class="link" data-tab="projects">Add your projects</button> with their Vantagepoint project, phase and task numbers.</div>`}
  <div class="sec"><h2>${isToday ? "Today" : esc(longDate(day))}</h2>
    <div class="daynav"><button type="button" class="btn sm" data-a="prev" aria-label="Previous day">‹</button><input type="date" id="dpick" value="${day}" aria-label="Day"><button type="button" class="btn sm" data-a="next" aria-label="Next day">›</button>${isToday ? "" : `<button type="button" class="link" data-a="today">Today</button>`}</div></div>
  ${ents.length ? dayBar(day) : ""}
  ${sum.length ? `<div class="scroll"><table><thead><tr><th>Project</th><th>Notes</th><th class="r">Actual</th><th class="r">Bill</th></tr></thead><tbody>
    ${sum.map(g => `<tr><td><div class="pn"><span class="dot" style="background:${okColor(g.p.color)}"></span><div><b>${esc(wbs(g.p))}</b><br><span class="mut">${esc(g.p.name)}</span></div></div></td><td class="mut">${esc(g.notes.join("; "))}</td><td class="r">${f2(g.raw)}</td><td class="r big">${f2(g.bill)}</td></tr>`).join("")}
    </tbody><tfoot><tr><td colspan="2">Total</td><td class="r">${f2(raw)}</td><td class="r big">${f2(tot)}</td></tr></tfoot></table></div>`
    : `<div class="empty">No time logged for this day.</div>`}
  <div class="sec"><h2>Entries</h2><button type="button" class="link" data-a="add">+ Add entry</button></div>
  ${ents.map(e => { const p = P(e.pid); return `<div class="ent ${e.end == null ? "live" : ""}" style="--pc:${okColor(p.color)}"><span class="t">${tm(e.start)}<br>–${e.end == null ? "now" : tm(e.end)}</span><span><b>${esc(p.wbs1)}</b> ${esc(p.name)}${e.note ? `<br><span class="n">${esc(e.note)}</span>` : ""}</span><span class="t h">${f2(hrs(e))} h</span><button type="button" class="btn sm" data-edit="${esc(e.id)}">Edit</button></div>`; }).join("") || `<p class="mut">Forgot to start the clock? Add an entry by hand.</p>`}
  ${saveOk ? "" : `<p class="err">This browser is blocking storage, so entries can be lost when the app closes.</p>`}`;
}

function rangeRows(from, to) {
  const days = []; for (let k = from; k <= to; k = addDays(k, 1)) days.push(k);
  const rows = new Map();
  days.forEach((k, i) => {
    for (const g of summary(k)) {
      if (!rows.has(g.p.id)) rows.set(g.p.id, { p: g.p, d: Array(days.length).fill(0), notes: [] });
      const r = rows.get(g.p.id); r.d[i] = g.bill;
      g.notes.forEach(n => { if (!r.notes.includes(n)) r.notes.push(n); });
    }
  });
  return { days, rows: [...rows.values()].sort((a, b) => wbs(a.p).localeCompare(wbs(b.p))) };
}

function weekView() {
  const { days, rows } = rangeRows(wk, addDays(wk, 6));
  const col = days.map((_, i) => rows.reduce((a, r) => a + r.d[i], 0)), all = col.reduce((a, b) => a + b, 0);
  const lbl = k => parseDk(k).toLocaleDateString([], { weekday: "short" }) + "<br>" + parseDk(k).getDate();
  return `<div class="sec"><h2>Week of ${esc(parseDk(wk).toLocaleDateString([], { month: "short", day: "numeric" }))}</h2>
    <div class="daynav"><button type="button" class="btn sm" data-a="wprev" aria-label="Previous week">‹</button><button type="button" class="btn sm" data-a="wnext" aria-label="Next week">›</button>${wk === mondayOf(today()) ? "" : `<button type="button" class="link" data-a="wthis">This week</button>`}</div></div>
  <p class="mut" style="margin-top:0">Billable hours, rounded to 0.25 per project line per day.</p>
  ${rows.length ? `<div class="scroll"><table class="wk"><thead><tr><th>Project</th>${days.map(k => `<th class="r">${lbl(k)}</th>`).join("")}<th class="r">Total</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td><div class="pn"><span class="dot" style="background:${okColor(r.p.color)}"></span><div><b>${esc(wbs(r.p))}</b><br><span class="mut">${esc(r.p.name)}</span></div></div></td>${r.d.map(h => `<td class="r">${h ? f2(h) : `<span class="mut">–</span>`}</td>`).join("")}<td class="r big">${f2(r.d.reduce((a, b) => a + b, 0))}</td></tr>`).join("")}
  </tbody><tfoot><tr><td>Total</td>${col.map(h => `<td class="r">${f2(h)}</td>`).join("")}<td class="r big">${f2(all)}</td></tr></tfoot></table></div>
  <div class="actions" style="margin-top:12px"><button type="button" class="btn solid" data-a="export">Export for Vantagepoint</button><button type="button" class="btn" data-a="copyweek">Copy grid</button></div>
  <div class="sec"><h2>Line descriptions</h2></div>
  ${rows.map(r => `<p><b>${esc(wbs(r.p))}</b> — ${esc(r.notes.join("; ") || "No notes")}</p>`).join("")}`
    : `<div class="empty">No time logged this week.</div>`}`;
}

function projView() {
  const ps = [...S.projects].sort((a, b) => (a.archived ? 1 : 0) - (b.archived ? 1 : 0) || wbs(a).localeCompare(wbs(b)));
  return `<div class="sec"><h2>Projects</h2><button type="button" class="btn solid sm" data-a="padd">+ Add project</button></div>
  <p class="mut" style="margin-top:0">Add one line for each project, phase and task you charge, matching your Vantagepoint timesheet.</p>
  ${ps.length ? ps.map(p => `<div class="prow ${p.archived ? "arch" : ""}"><span class="dot" style="background:${okColor(p.color)}"></span><span class="wbs">${esc(wbs(p))}</span><span class="nm">${esc(p.name)}${p.archived ? ' <span class="mut">(archived)</span>' : ""}</span><span class="ed"><button type="button" class="btn sm" data-pedit="${esc(p.id)}">Edit</button></span></div>`).join("")
    : `<div class="empty">No projects yet. Tap <b>Add project</b> to create your first one.</div>`}`;
}

function render() {
  document.querySelectorAll(".tabs button").forEach(b => { if (b.dataset.tab === view) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  $("#main").innerHTML = view === "track" ? trackView() : view === "week" ? weekView() : projView();
  renderPip();
}
/* ---------- floating mini timer (Document Picture-in-Picture, Chrome/Edge desktop) ---------- */
const canPip = "documentPictureInPicture" in window;
let pipWin = null;
async function popOut() {
  if (pipWin) return;
  try { pipWin = await documentPictureInPicture.requestWindow({ width: PIP_W, height: PIP_SMALL }); }
  catch (e) { toast("Couldn't open the mini timer"); return; }
  const d = pipWin.document;
  for (const ss of document.styleSheets) {
    try { const st = d.createElement("style"); st.textContent = [...ss.cssRules].map(r => r.cssText).join("\n"); d.head.appendChild(st); }
    catch (e) { if (ss.href) { const l = d.createElement("link"); l.rel = "stylesheet"; l.href = ss.href; d.head.appendChild(l); } }
  }
  d.title = "Time Log";
  d.body.className = "pip";
  d.body.addEventListener("click", ev => {
    const t = ev.target.closest("button"); if (!t) return;
    if (t.dataset.start) { pipOpen = false; startJob(t.dataset.start); renderPip(); pipSize(); }
    else if (t.dataset.a === "stop") stopJob();
    else if (t.dataset.a === "more") { pipOpen = !pipOpen; renderPip(); pipSize(); }
    else if (t.dataset.a === "full") { pipOpen = false; showMain(); pipWin.close(); }
  });
  d.body.addEventListener("input", ev => {
    if (ev.target.id !== "pnote") return;
    const r = running(); if (!r) return;
    r.note = ev.target.value; touch(r); persist();
    clearTimeout(noteT); noteT = setTimeout(() => Sync.changed(), 1200);
  });
  // The pop-out stays visible while the main window is hidden behind other apps, where the
  // browser slows the main window's timers. So the pop-out runs its own clock and checks
  // for changes from your other devices every 10 seconds.
  pipWin.setInterval(updateClocks, 1000);
  pipWin.setInterval(() => { if (navigator.onLine) Sync.now(); }, 10000);
  pipWin.addEventListener("focus", () => Sync.now());
  pipWin.addEventListener("pagehide", () => { pipWin = null; pipOpen = false; render(); Sync.now(); showMain(); });
  render();
  hideMain();
}
/* Minimize the main window while the pop-out is open, and bring it back when the pop-out
   closes. Uses Chrome's window controls (window.minimize/restore), which need the
   "manage windows" permission; Chrome asks once. Where they aren't available, nothing happens. */
async function hideMain() {
  if (typeof window.minimize !== "function") return;
  try { await window.minimize(); }
  catch (e) {
    try { if (window.getScreenDetails) await window.getScreenDetails(); await window.minimize(); }  // asks for the permission, then retries
    catch (e2) { console.warn("minimize", e2); }
  }
}
function showMain() {
  try { if (typeof window.restore === "function") window.restore().catch(() => {}); } catch (e) {}
  try { window.focus(); } catch (e) {}
}
/* Slim strip by default (clock, job, three icon buttons). "Switch" opens the project list
   and note box; picking a project folds it back to the strip. Chrome only lets the window
   resize on a click, so the size changes happen in the click handler. */
const PIP_W = 280, PIP_SMALL = 64, PIP_BIG = 360;
let pipOpen = false;
function pipSize() {
  if (!pipWin) return;
  try { pipWin.resizeTo(pipWin.outerWidth, (pipOpen ? PIP_BIG : PIP_SMALL) + (pipWin.outerHeight - pipWin.innerHeight)); } catch (e) {}
}
const ico = {
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/></svg>',
  less: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  full: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>'
};
function renderPip() {
  if (!pipWin) return;
  const d = pipWin.document, r = running(), rp = r && P(r.pid);
  if (d.activeElement && d.activeElement.id === "pnote") return;
  const col = r ? okColor(rp.color) : "var(--line)";
  d.body.innerHTML = `<div class="mini ${r ? "run" : ""}" style="--pc:${col}">
    <div class="strip">
      <span class="bar"></span>
      <div class="info"><div class="clock" id="pclock">${clockTxt(r)}</div>
        <div class="job">${r ? `${esc(rp.wbs1)} · ${esc(rp.name)}` : "Not tracking"}</div></div>
      <button type="button" class="ib" data-a="more" title="${pipOpen ? "Hide projects" : "Switch project"}" aria-label="${pipOpen ? "Hide projects" : "Switch project"}">${pipOpen ? ico.less : ico.more}</button>
      ${r ? `<button type="button" class="ib stop" data-a="stop" title="Stop" aria-label="Stop">${ico.stop}</button>` : ""}
      <button type="button" class="ib" data-a="full" title="Open full app" aria-label="Open full app">${ico.full}</button>
    </div>
    ${pipOpen ? `<div class="drawer">
      ${r ? `<input id="pnote" placeholder="Note for this task" value="${esc(r.note)}" autocomplete="off" aria-label="Note">` : ""}
      <div class="grid">${active().map(p => `<button type="button" class="pj ${r && r.pid === p.id ? "on" : ""}" style="--pc:${okColor(p.color)}" data-start="${esc(p.id)}"><b>${esc(p.wbs1)}</b><span>${esc(p.name)}</span></button>`).join("")}</div>
    </div>` : ""}
  </div>`;
}

function go(v) { view = v; if (location.hash !== "#" + v) history.replaceState(null, "", "#" + v); render(); window.scrollTo(0, 0); }

/* ---------- sheets ---------- */
function sheet(html, onsubmit) {
  const f = $("#sheet"); f.innerHTML = html; $("#modal").classList.add("open");
  f.onsubmit = ev => { ev.preventDefault(); if (onsubmit && onsubmit(new FormData(f)) !== false) { closeSheet(); save(); render(); } };
  f.querySelectorAll("[data-close]").forEach(b => b.onclick = closeSheet);
  const first = f.querySelector("input:not([type=color]),select,textarea"); if (first && matchMedia("(hover:hover)").matches) first.focus();
}
function closeSheet() { $("#modal").classList.remove("open"); }
const head = t => `<div class="head"><h3>${esc(t)}</h3><button type="button" class="x" data-close aria-label="Close">✕</button></div>`;
function textSheet(title, text) { sheet(`${head(title)}<textarea rows="8" readonly id="tx">${esc(text)}</textarea><p class="hint">Select all and copy.</p>`, null); const t = $("#tx"); t.focus(); t.select(); }

const hm = ms => { const d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
const at = (k, t) => { const d = parseDk(k); const [h, m] = t.split(":").map(Number); d.setHours(h, m, 0, 0); return +d; };

function editEntry(e) {
  const isNew = !e;
  const a = active();
  if (isNew && !a.length) { toast("Add a project first"); return go("projects"); }
  const base = e || { pid: a[0].id, start: at(day, "09:00"), end: at(day, "10:00"), note: "" };
  const live = !isNew && base.end == null;
  const opts = S.projects.filter(p => !p.archived || p.id === base.pid).map(p => `<option value="${esc(p.id)}" ${p.id === base.pid ? "selected" : ""}>${esc(wbs(p))} · ${esc(p.name)}</option>`).join("");
  sheet(`${head(isNew ? "Add entry" : "Edit entry")}
    <label>Project<select name="pid" required>${opts}</select></label>
    <label>Date<input type="date" name="d" value="${dk(base.start)}" required></label>
    <div class="row2"><label>Start<input type="time" name="s" value="${hm(base.start)}" required></label><label>End${live ? " (running)" : ""}<input type="time" name="e" value="${base.end == null ? "" : hm(base.end)}"></label></div>
    <label>Note<input name="note" value="${esc(base.note)}" placeholder="What you worked on" autocomplete="off"></label>
    <p class="err" id="merr"></p>
    <div class="actions split">${isNew ? "<span></span>" : `<button type="button" class="btn warn" id="del">Delete</button>`}<span class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn solid">Save</button></span></div>`,
  fd => {
    if (!fd.get("d") || !fd.get("s")) { $("#merr").textContent = "Add a date and start time."; return false; }
    const s = at(fd.get("d"), fd.get("s"));
    let en = fd.get("e") ? at(fd.get("d"), fd.get("e")) : null;
    if (en != null && en <= s) en += 864e5;           // ran past midnight
    if (en == null && !live) { $("#merr").textContent = "Add an end time."; return false; }
    const tgt = isNew ? { id: uid() } : e;
    Object.assign(tgt, { pid: fd.get("pid"), start: s, end: en, note: fd.get("note").trim() }); touch(tgt);
    if (isNew) S.entries.push(tgt);
    day = dk(s);
  });
  const del = $("#del");
  if (del) del.onclick = () => {
    const i = S.entries.indexOf(e); S.entries.splice(i, 1); S.gone[e.id] = now();
    closeSheet(); save(); render();
    toast("Entry deleted", () => { delete S.gone[e.id]; S.entries.splice(i, 0, touch(e)); });
  };
}

function colorPicker(cur) {
  return `<div class="sw" id="sw">${PALETTE.map(c => `<button type="button" style="background:${c}" data-c="${c}" aria-label="Color ${c}" aria-pressed="${c.toLowerCase() === cur.toLowerCase()}"></button>`).join("")}
    <input type="color" id="cc" value="${cur}" aria-label="Custom color"><input type="hidden" name="color" value="${cur}"></div>`;
}
function wireColor() {
  const set = c => { $("#sheet [name=color]").value = c; $("#cc").value = c; document.querySelectorAll("#sw button").forEach(b => b.setAttribute("aria-pressed", b.dataset.c.toLowerCase() === c.toLowerCase())); };
  $("#sw").onclick = ev => { const b = ev.target.closest("button[data-c]"); if (b) set(b.dataset.c); };
  $("#cc").oninput = ev => set(ev.target.value);
}

function editProj(p) {
  const isNew = !p;
  const used = new Set(S.projects.map(x => x.color));
  const cur = p ? p.color : (PALETTE.find(c => !used.has(c)) || PALETTE[S.projects.length % PALETTE.length]);
  const v = p || { wbs1: "", wbs2: "", wbs3: "", name: "", labor: "" };
  sheet(`${head(isNew ? "Add project" : "Edit project")}
    <label>Project name<input name="name" value="${esc(v.name)}" required placeholder="Colorado Springs Temple" autocomplete="off"></label>
    <div class="row3"><label>Project no. (WBS1)<input name="wbs1" value="${esc(v.wbs1)}" required placeholder="2214.00" autocomplete="off"></label><label>Phase (WBS2)<input name="wbs2" value="${esc(v.wbs2)}" placeholder="CPS" autocomplete="off"></label><label>Task (WBS3)<input name="wbs3" value="${esc(v.wbs3)}" placeholder="optional" autocomplete="off"></label></div>
    <label>Labor code<input name="labor" value="${esc(v.labor)}" placeholder="${S.settings.labor ? "Default: " + esc(S.settings.labor) : "optional"}" autocomplete="off"></label>
    <label>Color</label>${colorPicker(cur)}
    <p class="err" id="merr"></p>
    <div class="actions split">${isNew ? "<span></span>" : `<button type="button" class="btn" id="arch">${p.archived ? "Restore" : "Archive"}</button>`}<span class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn solid">Save</button></span></div>
    ${isNew ? "" : `<p class="hint">Archive a project when the job ends. Its logged time stays in your history.</p>`}`,
  fd => {
    const name = fd.get("name").trim(), w1 = fd.get("wbs1").trim();
    if (!name || !w1) { $("#merr").textContent = "Add a project name and number."; return false; }
    const tgt = p || { id: uid(), archived: false };
    Object.assign(tgt, { name, wbs1: w1, wbs2: fd.get("wbs2").trim(), wbs3: fd.get("wbs3").trim(), labor: fd.get("labor").trim(), color: okColor(fd.get("color")) }); touch(tgt);
    if (isNew) { S.projects.push(tgt); toast("Project added"); }
  });
  wireColor();
  const ar = $("#arch");
  if (ar) ar.onclick = () => { touch(p).archived = !p.archived; closeSheet(); save(); render(); toast(p.archived ? "Project archived" : "Project restored"); };
}

/* ---------- export ---------- */
const COLS = ["Employee", "TransDate", "WBS1", "WBS2", "WBS3", "LaborCode", "RegHrs", "OvtHrs", "Comment"];
function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@]/.test(s) && isNaN(+s)) s = "'" + s;   // keep Excel from treating text as a formula
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function vpRows(from, to) {
  const out = [];
  for (let k = from; k <= to; k = addDays(k, 1))
    for (const g of summary(k)) if (g.bill > 0)
      out.push([S.settings.employee, usDate(k), g.p.wbs1, g.p.wbs2, g.p.wbs3, g.p.labor || S.settings.labor, f2(g.bill), "0.00", g.notes.join("; ")]);
  return out;
}
const toCsv = rows => [COLS, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
async function deliver(name, text) {
  const blob = new Blob([text], { type: "text/csv" });
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  try {
    const file = new File([blob], name, { type: "text/csv" });
    if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast("Saved " + name);
}
function exportSheet() {
  const from0 = wk, to0 = addDays(wk, 6);
  sheet(`${head("Export for Vantagepoint")}
    <p class="mut" style="margin:0">One row per day for each project line, with billable hours rounded to 0.25 and your notes as the comment.</p>
    <div class="row2"><label>From<input type="date" name="from" value="${from0}" required></label><label>To<input type="date" name="to" value="${to0}" required></label></div>
    ${S.settings.employee ? "" : `<p class="hint">Tip: add your Vantagepoint employee ID in Settings (tap the sync status at the top) so it fills the Employee column.</p>`}
    <p class="err" id="merr"></p>
    <div class="actions end"><button type="button" class="btn" id="excopy">Copy rows</button><button class="btn solid">Download .csv</button></div>`,
  fd => {
    const f = fd.get("from"), t = fd.get("to");
    if (!f || !t || f > t) { $("#merr").textContent = "Pick a start date on or before the end date."; return false; }
    const rows = vpRows(f, t);
    if (!rows.length) { $("#merr").textContent = "No billable time in those dates."; return false; }
    deliver(`timesheet_${(S.settings.employee || "stg").replace(/[^\w-]/g, "")}_${f}_to_${t}.csv`, toCsv(rows));
  });
  $("#excopy").onclick = () => {
    const f = $("#sheet [name=from]").value, t = $("#sheet [name=to]").value;
    const rows = vpRows(f, t); if (!rows.length) { $("#merr").textContent = "No billable time in those dates."; return; }
    copy([COLS, ...rows].map(r => r.join("\t")).join("\n"), "Rows copied. Paste into Excel.");
  };
}
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { textSheet("Copy", text); } }
function weekTsv() {
  const { days, rows } = rangeRows(wk, addDays(wk, 6));
  return [["Project", "Phase", "Task", "Name", ...days.map(usDate), "Total", "Description"].join("\t"),
    ...rows.map(r => [r.p.wbs1, r.p.wbs2, r.p.wbs3, r.p.name, ...r.d.map(f2), f2(r.d.reduce((a, b) => a + b, 0)), r.notes.join("; ")].join("\t"))].join("\n");
}

/* ---------- account, settings, backup ---------- */
let syncState = { kind: "local", text: "Saved on this device" };
function accountSheet() {
  const signedIn = !!Sync.email;
  let acct;
  if (!Sync.configured()) acct = `<p class="mut">Sync isn't set up. Everything is saved on this device.</p>`;
  else if (signedIn) acct = `<p class="mut" style="margin:0">Signed in as <b>${esc(Sync.email)}</b>. Your projects and time sync to every device signed in to this account.</p>
    <p style="margin:0">${esc(syncState.text)}</p>
    ${Sync.lastError ? `<div class="sync-err"><b>What went wrong</b><p style="margin:4px 0 0">${esc(Sync.lastError.hint || "Supabase returned an error.")}</p><code>${esc(Sync.lastError.raw)}</code></div>` : ""}
    <div class="actions"><button type="button" class="btn sm" id="syncNow">Sync now</button><button type="button" class="btn sm warn" id="signOut">Sign out</button></div>`;
  else acct = `<p class="mut" style="margin:0">Sign in to sync between your phone and computer. Without signing in, everything stays on this device.</p>
    <label>Email<input id="em" type="email" autocomplete="username" inputmode="email"></label>
    <label>Password<input id="pw" type="password" autocomplete="current-password"></label>
    <p class="err" id="signErr"></p>
    <div class="actions"><button type="button" class="btn solid" id="signBtn">Sign in</button></div>`;
  sheet(`${head("Settings & sync")}
    ${acct}<hr>
    <h3 style="font-size:17px">Timesheet</h3>
    <div class="row2"><label>Vantagepoint employee ID<input name="employee" value="${esc(S.settings.employee)}" autocomplete="off"></label><label>Default labor code<input name="labor" value="${esc(S.settings.labor)}" placeholder="optional" autocomplete="off"></label></div>
    <label>Rounding</label>
    <div class="seg"><label style="display:flex;gap:6px;align-items:center;color:var(--ink);font-size:15px"><input type="radio" name="round" value="nearest" style="width:auto;min-height:0" ${S.settings.round !== "up" ? "checked" : ""}> Nearest 0.25</label>
    <label style="display:flex;gap:6px;align-items:center;color:var(--ink);font-size:15px"><input type="radio" name="round" value="up" style="width:auto;min-height:0" ${S.settings.round === "up" ? "checked" : ""}> Always round up</label></div>
    <p class="hint" style="margin:0">Each project line's daily total gets rounded, not each entry.</p>
    <div class="actions end"><button class="btn solid">Save settings</button></div><hr>
    <h3 style="font-size:17px">Backup</h3>
    <p class="mut" style="margin:0">Copy everything as text, or paste a backup (including one from the in-chat version) to add it here.</p>
    <div class="actions"><button type="button" class="btn sm" id="bkCopy">Copy backup</button><button type="button" class="btn sm" id="bkShow">Restore from backup</button></div>
    <div id="bkArea" hidden style="display:grid;gap:8px"><textarea id="bkText" rows="4" aria-label="Backup text" placeholder="Paste backup text here"></textarea><div class="actions"><button type="button" class="btn sm solid" id="bkLoad">Restore</button></div></div>
    <div class="actions split" style="align-items:center"><span class="mut">Version ${APP_VERSION}</span><button type="button" class="link" id="chkUpd">Check for updates</button></div>`,
  fd => { touch(Object.assign(S.settings, { employee: fd.get("employee").trim(), labor: fd.get("labor").trim(), round: fd.get("round") || "nearest" })); toast("Settings saved"); });
  const sb = $("#signBtn");
  if (sb) sb.onclick = async () => {
    const err = $("#signErr"), em = $("#em").value.trim(), pw = $("#pw").value;
    if (!em || !pw) { err.textContent = "Enter your email and password."; return; }
    sb.disabled = true; sb.textContent = "Signing in…"; err.textContent = "";
    try { await Sync.signIn(em, pw); toast("Signed in"); accountSheet(); }
    catch (x) { err.textContent = /invalid/i.test(x.message) ? "That email and password don't match." : (navigator.onLine ? x.message : "You're offline. Connect to sign in."); sb.disabled = false; sb.textContent = "Sign in"; }
  };
  const sn = $("#syncNow"); if (sn) sn.onclick = async () => { sn.disabled = true; sn.textContent = "Syncing…"; await Sync.now(); accountSheet(); };
  const so = $("#signOut"); if (so) so.onclick = async () => { await Sync.signOut(); accountSheet(); };
  $("#chkUpd").onclick = async () => { try { if (window.__swReg) await window.__swReg.update(); } catch (x) {} location.reload(); };
  $("#bkCopy").onclick = () => copy(JSON.stringify(S), "Backup copied");
  $("#bkShow").onclick = () => { $("#bkArea").hidden = false; $("#bkText").focus(); };
  $("#bkLoad").onclick = () => {
    try {
      const d = JSON.parse($("#bkText").value);
      if (!d || !Array.isArray(d.projects) || !Array.isArray(d.entries)) throw 0;
      const inc = normalize(d); inc.projects.forEach(touch); inc.entries.forEach(touch);
      S = normalize(Sync._merge(S, inc)); closeSheet(); save(); render(); toast("Backup restored");
    } catch (e) { toast("That text isn't a Time Log backup"); }
  };
}

function setSync(st) {
  syncState = st;
  const b = $("#sync"); b.className = "sync " + st.kind; $("#syncText").textContent = st.text;
}

/* ---------- events ---------- */
document.querySelector(".tabs").onclick = ev => { const b = ev.target.closest("button[data-tab]"); if (b) go(b.dataset.tab); };
$("#sync").onclick = accountSheet;
$("#modal").onclick = ev => { if (ev.target.id === "modal") closeSheet(); };
document.addEventListener("keydown", ev => { if (ev.key === "Escape") closeSheet(); });
$("#main").addEventListener("click", ev => {
  const t = ev.target.closest("button"); if (!t) return; const d = t.dataset;
  if (d.tab) return go(d.tab);
  if (d.start) return startJob(d.start);
  if (d.edit) return editEntry(S.entries.find(e => e.id === d.edit));
  if (d.pedit) return editProj(S.projects.find(p => p.id === d.pedit));
  const a = d.a;
  if (a === "stop") stopJob();
  else if (a === "prev") { day = addDays(day, -1); render(); } else if (a === "next") { day = addDays(day, 1); render(); } else if (a === "today") { day = today(); render(); }
  else if (a === "wprev") { wk = addDays(wk, -7); render(); } else if (a === "wnext") { wk = addDays(wk, 7); render(); } else if (a === "wthis") { wk = mondayOf(today()); render(); }
  else if (a === "pip") popOut();
  else if (a === "add") editEntry(null);
  else if (a === "padd") editProj(null);
  else if (a === "export") exportSheet();
  else if (a === "copyweek") copy(weekTsv(), "Week copied. Paste into Excel.");
});
let noteT;
$("#main").addEventListener("input", ev => {
  if (ev.target.id !== "note") return;
  const r = running(); if (!r) return;
  r.note = ev.target.value; touch(r); persist();
  clearTimeout(noteT); noteT = setTimeout(() => Sync.changed(), 1200);
});
$("#main").addEventListener("change", ev => { if (ev.target.id === "dpick" && ev.target.value) { day = ev.target.value; render(); } });
window.addEventListener("hashchange", () => { const h = location.hash.slice(1); if (["track", "week", "projects"].includes(h) && h !== view) go(h); });

function updateClocks() {
  const r = running(), c = $("#clock"); if (c) c.textContent = clockTxt(r);
  const pc = pipWin && pipWin.document.getElementById("pclock"); if (pc) pc.textContent = clockTxt(r);
}
let lastMin = new Date().getMinutes();
setInterval(() => {
  updateClocks();
  const m = new Date().getMinutes();
  if (m !== lastMin && !$("#modal").classList.contains("open") && document.activeElement?.id !== "note" && document.activeElement?.id !== "dpick") { lastMin = m; if (view !== "projects") render(); }
}, 1000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !$("#modal").classList.contains("open")) render(); });

/* ---------- start ---------- */
const h0 = location.hash.slice(1); if (["track", "week", "projects"].includes(h0)) view = h0;
render();
Sync.init({
  getState: () => S,
  setState: (data, fromRemote) => {
    const editing = document.activeElement && document.activeElement.id === "note";
    S = normalize(data); persist();
    if (!$("#modal").classList.contains("open") && !editing) render(); else renderPip();
  },
  onStatus: setSync
});

/* ---------- install hint & offline ---------- */
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const hint = $("#installHint");
let dismissed = false; try { dismissed = localStorage.getItem("stg-time-hint") === "1"; } catch (e) {}
function showHint(html) {
  if (standalone || dismissed) return;
  hint.innerHTML = `<div>${html}</div><button type="button" class="x" id="hintX" aria-label="Dismiss">✕</button>`; hint.hidden = false;
  $("#hintX").onclick = () => { hint.hidden = true; try { localStorage.setItem("stg-time-hint", "1"); } catch (e) {} };
}
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (isIOS) showHint(`<b>Install on your iPhone:</b> tap Share, then <em>Add to Home Screen</em>.`);
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  showHint(`<b>Install Time Log</b> as an app on this computer. <button type="button" class="btn sm solid" id="doInstall" style="margin-left:6px">Install</button>`);
  const b = $("#doInstall"); if (b) b.onclick = async () => { e.prompt(); await e.userChoice; hint.hidden = true; };
});
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  const had = !!navigator.serviceWorker.controller; let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!had || reloading) return; reloading = true; location.reload(); });
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
    window.__swReg = reg;
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(e => console.warn("SW", e));
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
window.__app = { get S() { return S; }, vpRows, toCsv };
})();
