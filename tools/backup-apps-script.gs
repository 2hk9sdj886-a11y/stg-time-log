/**
 * STG Time Log — nightly CSV backup to Google Drive.
 *
 * Every night just after midnight (Central) this signs in to the Time Log database and
 * rewrites one file in your Google Drive, "STG Time Log backup.csv": one row per day per
 * project line with actual and billable hours (rounded like the app) and your notes,
 * newest first, covering your whole history. Same file, same link, updated in place.
 *
 * Setup: add EMAIL and PASSWORD under Project Settings > Script Properties, then run setup().
 */
const SUPABASE_URL = "https://znfbbyzsyzjqibyibcio.supabase.co";
const SUPABASE_KEY = "sb_publishable_lqltSo69ILFVt5l92xMUcg_6EzSCr9t"; // publishable key, safe to share
const TZ = "America/Chicago";
const FILE_NAME = "STG Time Log backup.csv";

/** Run once after adding EMAIL and PASSWORD under Project Settings > Script Properties. */
function setup() {
  stopBackup();
  ScriptApp.newTrigger("backupNow").timeBased().everyDays(1).atHour(0).nearMinute(15).inTimezone(TZ).create();
  backupNow();
  Logger.log("Nightly backup is on. File: " + file_().getUrl());
}

/** Turns the nightly backup off. */
function stopBackup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "backupNow").forEach(t => ScriptApp.deleteTrigger(t));
}

function backupNow() {
  const data = fetchLog_(signIn_());
  const projects = data.projects || [], entries = data.entries || [];
  const byId = {}; projects.forEach(p => byId[p.id] = p);
  const P = id => byId[id] || { wbs1: "?", wbs2: "", wbs3: "", name: "Deleted project", labor: "" };
  const settings = data.settings || {};
  const rnd = h => settings.round === "up" ? Math.ceil(h * 4 - 1e-9) / 4 : Math.round(h * 4) / 4;
  const now = Date.now(), day = ms => Utilities.formatDate(new Date(ms), TZ, "yyyy-MM-dd");

  const groups = {};
  entries.forEach(e => {
    const k = day(e.start) + "|" + e.pid;
    const g = groups[k] || (groups[k] = { date: day(e.start), p: P(e.pid), raw: 0, notes: [] });
    g.raw += Math.max(0, ((e.end == null ? now : e.end) - e.start) / 36e5);
    const n = (e.note || "").trim(); if (n && g.notes.indexOf(n) < 0) g.notes.push(n);
  });
  const rows = Object.keys(groups).sort().reverse().map(k => {
    const g = groups[k];
    return [g.date, g.p.wbs1, g.p.wbs2, g.p.wbs3, g.p.name, g.p.labor || settings.labor || "",
      (Math.round(g.raw * 100) / 100).toFixed(2), rnd(g.raw).toFixed(2), g.notes.join("; ")];
  });
  const header = ["Date", "Project no. (WBS1)", "Phase (WBS2)", "Task (WBS3)", "Project name", "Labor code", "Actual hrs", "Billable hrs", "Notes"];
  const csv = [header].concat(rows).map(r => r.map(cell_).join(",")).join("\r\n") + "\r\n";
  file_().setContent(csv);
}

function cell_(v) {
  let s = String(v == null ? "" : v);
  if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s;   // keep spreadsheets from running text as a formula
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function file_() {
  const it = DriveApp.getFilesByName(FILE_NAME);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFile(FILE_NAME, "", "text/csv");
}

function signIn_() {
  const p = PropertiesService.getScriptProperties();
  const email = p.getProperty("EMAIL"), password = p.getProperty("PASSWORD");
  if (!email || !password) throw new Error("Add EMAIL and PASSWORD under Project Settings > Script Properties first.");
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/auth/v1/token?grant_type=password", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY }, payload: JSON.stringify({ email: email, password: password })
  });
  const j = JSON.parse(res.getContentText() || "{}");
  if (res.getResponseCode() !== 200) throw new Error("Sign-in failed: " + (j.error_description || j.msg || ("HTTP " + res.getResponseCode())));
  return j.access_token;
}

function fetchLog_(token) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/time_state?select=data", {
    muteHttpExceptions: true, headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token }
  });
  if (res.getResponseCode() !== 200) throw new Error("Database read failed: HTTP " + res.getResponseCode() + " " + res.getContentText().slice(0, 200));
  const rows = JSON.parse(res.getContentText());
  if (!rows.length) throw new Error("No Time Log data for this login yet. Open the app and sign in first.");
  return rows[0].data;
}
