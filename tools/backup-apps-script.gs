/**
 * STG Time Log — nightly Google Sheets backup.
 *
 * Paste this into the backup spreadsheet (Extensions > Apps Script), save, reload the
 * sheet, then use the "Time Log" menu > "Set up nightly backup".
 *
 * Every night just after midnight (Central) it signs in to the Time Log database,
 * rewrites the Daily Hours, Entries and Projects tabs, and saves a full JSON copy of
 * the log to the Drive folder "STG Time Log backups" (the last 60 are kept).
 * The JSON copy can be pasted into the app's "Restore from backup".
 */
const SUPABASE_URL = "https://znfbbyzsyzjqibyibcio.supabase.co";
const SUPABASE_KEY = "sb_publishable_lqltSo69ILFVt5l92xMUcg_6EzSCr9t"; // publishable key, safe to share
const TZ = "America/Chicago";
const FOLDER_NAME = "STG Time Log backups";
const KEEP_JSON = 60;

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Time Log")
    .addItem("Set up nightly backup", "setup")
    .addItem("Back up now", "backupNow")
    .addItem("Stop nightly backup", "stopBackup")
    .addToUi();
}

function setup() {
  const ui = SpreadsheetApp.getUi();
  const em = ui.prompt("Time Log backup", "Your Time Log sign-in email:", ui.ButtonSet.OK_CANCEL);
  if (em.getSelectedButton() !== ui.Button.OK) return;
  const pw = ui.prompt("Time Log backup", "Your Time Log password (stored only in this script's private settings):", ui.ButtonSet.OK_CANCEL);
  if (pw.getSelectedButton() !== ui.Button.OK) return;
  const props = PropertiesService.getScriptProperties();
  props.setProperties({ EMAIL: em.getResponseText().trim(), PASSWORD: pw.getResponseText() });
  try { signIn_(); } catch (e) { ui.alert("Sign-in failed: " + e.message); return; }
  stopBackup(true);
  ScriptApp.newTrigger("backupNow").timeBased().everyDays(1).atHour(0).nearMinute(15).inTimezone(TZ).create();
  backupNow();
  ui.alert("Done. Your hours were backed up just now, and will be again every night shortly after midnight.");
}

function stopBackup(quiet) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "backupNow").forEach(t => ScriptApp.deleteTrigger(t));
  if (quiet !== true) SpreadsheetApp.getActive().toast("Nightly backup stopped.");
}

function signIn_() {
  const p = PropertiesService.getScriptProperties();
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/auth/v1/token?grant_type=password", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY },
    payload: JSON.stringify({ email: p.getProperty("EMAIL"), password: p.getProperty("PASSWORD") })
  });
  const j = JSON.parse(res.getContentText() || "{}");
  if (res.getResponseCode() !== 200) throw new Error(j.error_description || j.msg || ("HTTP " + res.getResponseCode()));
  return j.access_token;
}

function fetchLog_(token) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/time_state?select=data,updated_at", {
    muteHttpExceptions: true, headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + token }
  });
  if (res.getResponseCode() !== 200) throw new Error("Database read failed: HTTP " + res.getResponseCode() + " " + res.getContentText().slice(0, 200));
  const rows = JSON.parse(res.getContentText());
  if (!rows.length) throw new Error("No Time Log data found for this login yet. Open the app and sign in first.");
  return rows[0].data;
}

function backupNow() {
  const data = fetchLog_(signIn_());
  const ss = SpreadsheetApp.getActive();
  const projects = data.projects || [], entries = (data.entries || []).slice().sort((a, b) => a.start - b.start);
  const byId = {}; projects.forEach(p => byId[p.id] = p);
  const P = id => byId[id] || { wbs1: "?", wbs2: "", wbs3: "", name: "Deleted project", labor: "" };
  const up = data.settings && data.settings.round === "up";
  const rnd = h => up ? Math.ceil(h * 4 - 1e-9) / 4 : Math.round(h * 4) / 4;
  const now = Date.now(), d = ms => Utilities.formatDate(new Date(ms), TZ, "yyyy-MM-dd"), t = ms => Utilities.formatDate(new Date(ms), TZ, "h:mm a");

  // Daily Hours: one row per day per project line, rounded like the app.
  const groups = {};
  entries.forEach(e => {
    const k = d(e.start) + "|" + e.pid;
    const g = groups[k] || (groups[k] = { date: d(e.start), p: P(e.pid), raw: 0, notes: [] });
    g.raw += Math.max(0, ((e.end == null ? now : e.end) - e.start) / 36e5);
    const n = (e.note || "").trim(); if (n && g.notes.indexOf(n) < 0) g.notes.push(n);
  });
  const daily = Object.keys(groups).sort().reverse().map(k => {
    const g = groups[k];
    return [g.date, g.p.wbs1, g.p.wbs2, g.p.wbs3, g.p.name, g.p.labor || (data.settings || {}).labor || "", Math.round(g.raw * 100) / 100, rnd(g.raw), g.notes.join("; ")];
  });
  write_(ss, "Daily Hours", ["Date", "Project no. (WBS1)", "Phase (WBS2)", "Task (WBS3)", "Project name", "Labor code", "Actual hrs", "Billable hrs", "Notes"], daily);

  write_(ss, "Entries", ["Date", "Start", "End", "Hours", "Project no.", "Phase", "Task", "Project name", "Note"],
    entries.slice().reverse().map(e => { const p = P(e.pid); return [d(e.start), t(e.start), e.end == null ? "running" : t(e.end), Math.round(((e.end == null ? now : e.end) - e.start) / 36e3) / 100, p.wbs1, p.wbs2, p.wbs3, p.name, e.note || ""]; }));

  write_(ss, "Projects", ["Project no. (WBS1)", "Phase (WBS2)", "Task (WBS3)", "Project name", "Labor code", "Color", "Archived"],
    projects.map(p => [p.wbs1, p.wbs2, p.wbs3, p.name, p.labor || "", p.color || "", p.archived ? "Yes" : ""]));

  // Full JSON copy for restoring into the app.
  const folder = folder_();
  folder.createFile("time-log-backup-" + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd_HHmm") + ".json", JSON.stringify(data), "application/json");
  const files = []; const it = folder.getFiles(); while (it.hasNext()) files.push(it.next());
  files.sort((a, b) => b.getDateCreated() - a.getDateCreated()).slice(KEEP_JSON).forEach(f => f.setTrashed(true));

  const blank = ss.getSheetByName("Sheet1");
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);

  const info = ss.getSheetByName("About") || ss.insertSheet("About", 0);
  info.clear();
  info.getRange(1, 1, 5, 2).setValues([
    ["Last backup", Utilities.formatDate(new Date(), TZ, "EEE MMM d, yyyy h:mm a") + " Central"],
    ["Entries", entries.length], ["Projects", projects.length],
    ["Full JSON copies", "Drive folder \"" + FOLDER_NAME + "\" (last " + KEEP_JSON + " kept)"],
    ["To restore", "Open the newest JSON file, copy all its text, and paste it into the app: status pill > Restore from backup."]
  ]);
  info.getRange("A1:A5").setFontWeight("bold"); info.autoResizeColumns(1, 2);
}

function write_(ss, name, header, rows) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  // Text columns stay text so "2214.00" isn't turned into the number 2214.
  sh.getRange(1, 1, Math.max(rows.length + 1, 2), header.length).setNumberFormat("@");
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold");
  if (rows.length) {
    sh.getRange(2, 1, rows.length, header.length).setValues(rows);
    header.forEach((h, i) => { if (/hrs|Hours/.test(h)) sh.getRange(2, i + 1, rows.length, 1).setNumberFormat("0.00"); });
  }
  sh.setFrozenRows(1);
  sh.autoResizeColumns(1, header.length);
}

function folder_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}
