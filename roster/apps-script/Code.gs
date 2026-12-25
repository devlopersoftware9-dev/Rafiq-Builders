/**
 * Mali & House Cleaning Roster: Google Sheets backend (Google Apps Script web app).
 *
 * Setup (once):
 * 1. Make a new Google Sheet. Extensions > Apps Script.
 * 2. Replace the code with this file. Save.
 * 3. Run the function `setup` once (Run button) and allow access. It creates the sheets
 *    Users, Gardening, Cleaning, Gardening Template and Cleaning Template.
 *    (An older Gardening/Cleaning sheet with different columns is renamed "... (old)", nothing is deleted.)
 * 4. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone.
 *    Copy the Web app URL and paste it on the dashboard under Settings.
 * 5. Sign in to the dashboard with PIN 1234, open Settings, change the admin PIN and add users.
 *
 * How the roster works:
 *  - Template sheets: one line per area: Area, Worker, Days (e.g. "Mon,Tue,Wed,Thu,Sat,Sun" or "All").
 *  - Each month the admin clicks "Create schedule": one row per area per day goes into the Gardening/Cleaning sheet.
 *  - Supervisor marks a job Done (time stamp) -> HOD verifies (time stamp) or returns it with a note.
 *  - Verified rows are the main record. Nothing is ever overwritten by a new month.
 * Roles: admin (schedule), supervisor (marks done), hod (verifies).
 */

const TABS = ['Gardening', 'Cleaning'];
const HEAD = ['ID', 'Date', 'Area', 'Worker', 'Status', 'Done By', 'Done At', 'Done Remarks',
  'Verified By', 'Verified At', 'Verified Remarks', 'Return Note', 'Created By', 'Created At'];
const T_HEAD = ['Area', 'Worker', 'Days'];
const USER_HEAD = ['Name', 'Role', 'PIN', 'Active', 'Access'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TZ = 'Asia/Karachi';
// All Vehicles page: ID of the Google Sheet that has the vehicle list (the long code in its link) and its tab.
// Fill the ID in only in the deployed script; this repository is public.
const VEHICLE_SHEET_ID = '';
const VEHICLE_TAB = 'E-Tag-ID';

function setup() {
  const ss = SpreadsheetApp.getActive();
  let u = ss.getSheetByName('Users');
  if (u && u.getRange(1, 5).getValue() !== 'Access') u.getRange(1, 5).setValue('Access').setFontWeight('bold');
  if (!u) {
    u = ss.insertSheet('Users');
    u.getRange(1, 1, 1, USER_HEAD.length).setValues([USER_HEAD]).setFontWeight('bold');
    u.getRange('C:C').setNumberFormat('@');
    u.getRange(2, 1, 1, 5).setValues([['Admin', 'admin', '1234', 'yes', 'all']]);
  }
  TABS.forEach(name => {
    let sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() > 0 && sh.getRange(1, 2).getValue() !== 'Date') sh.setName(name + ' (old)'), sh = null;
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#d9ead3');
      sh.setFrozenRows(1);
    }
    sh.getRange('A:B').setNumberFormat('@'); // IDs like "524e7123" must stay text, not become numbers
    let t = ss.getSheetByName(name + ' Template');
    if (!t) {
      t = ss.insertSheet(name + ' Template');
      t.getRange(1, 1, 1, 3).setValues([T_HEAD]).setFontWeight('bold').setBackground('#fce5cd');
      t.setFrozenRows(1);
    }
  });
}

function doGet(e) { return handle_(e && e.parameter ? e.parameter : {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }
  return handle_(body);
}

function handle_(q) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const user = auth_(q.pin);
    if (!user) return out_({ ok: false, error: 'Wrong PIN' });
    switch (q.action) {
      case 'login': return out_({ ok: true, user: { name: user.name, role: user.role, access: user.access } });
      case 'users': need_(user, 'admin'); return out_({ ok: true, users: users_() });
      case 'saveUser': need_(user, 'admin'); saveUser_(q.user); return out_({ ok: true });
      case 'deleteUser': need_(user, 'admin'); if (q.name === user.name) throw new Error('You cannot delete yourself'); deleteUser_(q.name); return out_({ ok: true });
      case 'vehicles': access_(user, 'vehicles'); return out_({ ok: true, table: vehicles_() });
      case 'saveVehicle': access_(user, 'vehicles'); saveVehicle_(q.old, q.vehicle); return out_({ ok: true, table: vehicles_() });
      case 'list': return out_({ ok: true, rows: list_(q.tab, q) });
      case 'template': return out_({ ok: true, lines: template_(q.tab) });
      case 'saveTemplate': need_(user, 'admin', 'supervisor'); saveTemplate_(q.tab, q.lines); return out_({ ok: true });
      case 'addJobs': need_(user, 'admin', 'supervisor'); return out_({ ok: true, added: addJobs_(q.tab, q.lines, q.from, q.to, user) });
      case 'generate': need_(user, 'admin', 'supervisor'); return out_({ ok: true, added: generate_(q.tab, q.month, user) });
      case 'edit': need_(user, 'admin', 'supervisor'); return out_({ ok: true, row: edit_(q.tab, q.row) });
      case 'delete': need_(user, 'admin', 'supervisor'); return out_({ ok: true, deleted: del_(q.tab, q.ids) });
      case 'done': need_(user, 'supervisor', 'admin'); return out_({ ok: true, n: stepMany_(q.tab, q.ids, 'done', q.remarks, user) });
      case 'verify': need_(user, 'hod', 'admin'); return out_({ ok: true, n: stepMany_(q.tab, q.ids, 'verify', q.remarks, user) });
      case 'return': need_(user, 'hod', 'admin'); return out_({ ok: true, n: stepMany_(q.tab, q.ids, 'return', q.remarks, user) });
      case 'undo': need_(user, 'admin'); return out_({ ok: true, n: stepMany_(q.tab, q.ids, 'undo', '', user) });
      default: return out_({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return out_({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function auth_(pin) {
  if (!pin) return null;
  const v = usersSheet_().getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    const active = String(v[i][3] || 'yes').toLowerCase() !== 'no';
    if (active && String(v[i][2]).trim() === String(pin).trim())
      return { name: String(v[i][0]), role: String(v[i][1]).toLowerCase().trim(), access: String(v[i][4] || '') };
  }
  return null;
}
function need_(user, ...roles) { if (roles.indexOf(user.role) < 0) throw new Error('Your role (' + user.role + ') cannot do this.'); }
function access_(user, tool) {
  const a = user.access.toLowerCase().split(/[,\s]+/);
  if (user.role !== 'admin' && a.indexOf('all') < 0 && a.indexOf(tool) < 0) throw new Error('You do not have access to this tool.');
}
function vehicleSheet_() {
  if (!VEHICLE_SHEET_ID) throw new Error('Vehicle sheet is not linked');
  const sh = SpreadsheetApp.openById(VEHICLE_SHEET_ID).getSheetByName(VEHICLE_TAB);
  if (!sh) throw new Error('The tab "' + VEHICLE_TAB + '" was not found');
  return sh;
}
// The vehicle tab as shown in the sheet, heading row included.
function vehicles_() { return vehicleSheet_().getDataRange().getDisplayValues(); }
// Adds a vehicle (old empty) or changes the given fields of the vehicle numbered old. Formula columns are never typed over.
function saveVehicle_(old, v) {
  const sh = vehicleSheet_(), t = sh.getDataRange().getDisplayValues(), plain = s => String(s || '').toLowerCase().replace(/[\s-]/g, '');
  const h = t.findIndex(r => r.indexOf('Number') >= 0 && r.indexOf('E-Tag-ID') >= 0);
  if (h < 0) throw new Error('The heading row was not found in the sheet');
  const num = t[h].indexOf('Number'), fields = ['Number', 'Owner Name', 'Car/Bike', 'E-Tag-ID', 'Register Date'].filter(f => v && v[f] !== undefined);
  const find = n => t.findIndex((r, i) => i > h && plain(r[num]) === plain(n));
  let row = old ? find(old) : -1;
  if (old && row < 0) throw new Error(old + ' was not found in the sheet');
  if (!old && !plain(v && v.Number)) throw new Error('Vehicle number is required');
  if (v.Number !== undefined) {
    if (!plain(v.Number)) throw new Error('Vehicle number is required');
    const same = find(v.Number);
    if (same >= 0 && same !== row) throw new Error(v.Number + ' is already in the sheet');
  }
  fields.forEach(f => { if (t[h].indexOf(f) < 0) throw new Error('The column "' + f + '" was not found in the sheet'); });
  if (!old) row = addVehicleRow_(sh, t, h, num);
  fields.forEach(f => sh.getRange(row + 1, t[h].indexOf(f) + 1).setValue(String(v[f]).trim().replace(/^[=+@'-]+/, '')));
}
// Makes room for a vehicle at the end of the list and returns its 0-based row. The new row goes in above the last vehicle,
// which then moves up into it, so that the sheet's table grows; the formulas stay in the last row for the new vehicle.
function addVehicleRow_(sh, t, h, num) {
  let last = t.length - 1;
  while (last > h && !String(t[last][num]).trim()) last--;
  if (last === h) return h + 1;
  sh.insertRowBefore(last + 1);
  const from = sh.getRange(last + 2, 1, 1, t[h].length), vals = from.getValues()[0], forms = from.getFormulasR1C1()[0];
  t[h].forEach((name, c) => {
    const to = sh.getRange(last + 1, c + 1);
    if (forms[c]) to.setFormulaR1C1(forms[c]);
    else if (vals[c] !== '') { to.setValue(vals[c]); sh.getRange(last + 2, c + 1).clearContent(); }
  });
  return last + 1;
}

function sheet_(tab) {
  if (TABS.indexOf(tab) < 0) throw new Error('Unknown tab');
  const sh = SpreadsheetApp.getActive().getSheetByName(tab);
  if (!sh) throw new Error('Run setup first');
  return sh;
}
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function day_(v) { return !v ? '' : v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v).slice(0, 10); }
function rowObj_(r) {
  const o = {};
  HEAD.forEach((h, i) => { o[h] = h === 'Date' ? day_(r[i]) : (r[i] instanceof Date ? Utilities.formatDate(r[i], TZ, 'yyyy-MM-dd HH:mm') : r[i]); });
  return o;
}
function all_(sh) {
  const n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, HEAD.length).getValues().map(rowObj_);
}
function rowArr_(o) { return HEAD.map(h => o[h] === undefined ? '' : o[h]); }

function list_(tab, q) {
  const t = today_();
  return all_(sheet_(tab)).filter(o => o.ID &&
    (!q.month || o.Date.slice(0, 7) === q.month) &&
    (!q.status || o.Status === q.status) &&
    (!q.upToToday || o.Date <= t));
}

function tSheet_(tab) { sheet_(tab); return SpreadsheetApp.getActive().getSheetByName(tab + ' Template'); }
function template_(tab) {
  const sh = tSheet_(tab), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 3).getValues().filter(r => r[0]).map(r => ({ Area: String(r[0]), Worker: String(r[1]), Days: String(r[2] || 'All') }));
}
function saveTemplate_(tab, lines) {
  const sh = tSheet_(tab), n = sh.getLastRow();
  if (n > 1) sh.getRange(2, 1, n - 1, 3).clearContent();
  const rows = (lines || []).filter(l => l && l.Area).map(l => [String(l.Area).trim(), String(l.Worker || '').trim(), String(l.Days || 'All')]);
  if (rows.length) sh.getRange(2, 1, rows.length, 3).setValues(rows);
}
function onDay_(days, date) {
  const s = String(days || 'All');
  if (/^all$/i.test(s.trim())) return true;
  return s.split(',').map(x => x.trim().slice(0, 3).toLowerCase()).indexOf(DAYS[new Date(date + 'T00:00:00Z').getUTCDay()].toLowerCase()) >= 0;
}
function dates_(from, to) {
  const out = []; let d = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
  if (isNaN(d) || isNaN(end) || end < d) throw new Error('Check the dates');
  while (d <= end && out.length < 400) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}
// Adds one job per line per matching day; skips a job that already exists for the same date and area.
function addJobs_(tab, lines, from, to, user) {
  const sh = sheet_(tab), have = {};
  all_(sh).forEach(o => { have[o.Date + '|' + String(o.Area).toLowerCase()] = 1; });
  const rows = [], stamp = now_();
  dates_(from, to).forEach(d => (lines || []).forEach(l => {
    if (!l.Area || !onDay_(l.Days, d)) return;
    const k = d + '|' + String(l.Area).toLowerCase();
    if (have[k]) return; have[k] = 1;
    rows.push(rowArr_({ ID: Utilities.getUuid().slice(0, 8), Date: d, Area: l.Area, Worker: l.Worker || '', Status: 'Pending', 'Created By': user.name, 'Created At': stamp }));
  }));
  if (rows.length) {
    const at = sh.getLastRow() + 1;
    sh.getRange(at, 1, rows.length, 2).setNumberFormat('@'); // keep ID and Date as text
    sh.getRange(at, 1, rows.length, HEAD.length).setValues(rows);
  }
  return rows.length;
}
function generate_(tab, month, user) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Pick a month');
  const lines = template_(tab);
  if (!lines.length) throw new Error('The template is empty. Add areas to the template first.');
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  return addJobs_(tab, lines, month + '-01', month + '-' + String(last).padStart(2, '0'), user);
}
function find_(sh, id) {
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 1;
  return 0;
}
function edit_(tab, row) {
  const sh = sheet_(tab), r = find_(sh, row && row.ID);
  if (!r) throw new Error('Job not found');
  const o = rowObj_(sh.getRange(r, 1, 1, HEAD.length).getValues()[0]);
  if (o.Status === 'Verified') throw new Error('Verified work cannot be changed');
  Object.assign(o, { Date: day_(row.Date) || o.Date, Area: row.Area || o.Area, Worker: row.Worker == null ? o.Worker : row.Worker });
  sh.getRange(r, 1, 1, HEAD.length).setValues([rowArr_(o)]);
  return o;
}
function del_(tab, ids) {
  const sh = sheet_(tab); let n = 0;
  const rows = (ids || []).map(id => find_(sh, id)).filter(r => r).sort((a, b) => b - a);
  rows.forEach(r => { if (sh.getRange(r, 5).getValue() === 'Pending') { sh.deleteRow(r); n++; } });
  return n;
}
function stepMany_(tab, ids, step, remarks, user) {
  const sh = sheet_(tab), stamp = now_(); let n = 0;
  (ids || []).forEach(id => {
    const r = find_(sh, id); if (!r) return;
    const o = rowObj_(sh.getRange(r, 1, 1, HEAD.length).getValues()[0]);
    if (step === 'done' && o.Status === 'Pending') Object.assign(o, { Status: 'Done', 'Done By': user.name, 'Done At': stamp, 'Done Remarks': remarks || '' });
    else if (step === 'verify' && o.Status === 'Done') Object.assign(o, { Status: 'Verified', 'Verified By': user.name, 'Verified At': stamp, 'Verified Remarks': remarks || '' });
    else if (step === 'return' && o.Status === 'Done') Object.assign(o, { Status: 'Pending', 'Done By': '', 'Done At': '', 'Done Remarks': '', 'Return Note': user.name + ', ' + stamp + ': ' + (remarks || 'returned') });
    else if (step === 'undo' && o.Status === 'Verified') Object.assign(o, { Status: 'Done', 'Verified By': '', 'Verified At': '', 'Verified Remarks': '' });
    else if (step === 'undo' && o.Status === 'Done') Object.assign(o, { Status: 'Pending', 'Done By': '', 'Done At': '', 'Done Remarks': '' });
    else return;
    sh.getRange(r, 1, 1, HEAD.length).setValues([rowArr_(o)]); n++;
  });
  if (!n) throw new Error('Nothing changed (the job may already be done or verified)');
  return n;
}

function usersSheet_() { return SpreadsheetApp.getActive().getSheetByName('Users'); }
function users_() {
  const v = usersSheet_().getDataRange().getValues();
  return v.slice(1).filter(r => r[0]).map(r => ({ name: String(r[0]), role: String(r[1]).toLowerCase(), pin: String(r[2]), active: String(r[3] || 'yes'), access: String(r[4] || '') }));
}
function saveUser_(u) {
  if (!u || !u.name || !u.pin) throw new Error('Name and PIN are required');
  const sh = usersSheet_(), v = sh.getDataRange().getValues(), key = u.oldName || u.name;
  for (let i = 1; i < v.length; i++) if (String(v[i][2]) === String(u.pin) && String(v[i][0]) !== key) throw new Error('Another user already has this PIN');
  const row = [u.name, u.role || 'user', String(u.pin), u.active || 'yes', u.access || ''];
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === key) { sh.getRange(i + 1, 1, 1, 5).setValues([row]); return; }
  sh.appendRow(row); sh.getRange(sh.getLastRow(), 3).setNumberFormat('@').setValue(String(u.pin));
}
function deleteUser_(name) {
  const sh = usersSheet_(), v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][0]) === name) { sh.deleteRow(i + 1); return; }
  throw new Error('User not found');
}
