/**
 * Mali & House Cleaning Roster: Google Sheets backend (Google Apps Script web app).
 *
 * Setup (once):
 * 1. Make a new Google Sheet (or use your roster sheet). Extensions > Apps Script.
 * 2. Replace the code with this file. Save.
 * 3. Run the function `setup` once (Run button) and allow access. It creates the sheets
 *    "Users", "Gardening" and "Cleaning" with the right headers and one admin user (PIN 1234).
 * 4. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone.
 *    Copy the Web app URL and paste it into the roster page (Settings).
 * 5. Sign in to the dashboard with PIN 1234, open "Users & access", change the admin PIN and add users.
 *
 * Roles: admin (makes the schedule), supervisor (checks work), hod (verifies checked work).
 * Every change is checked against the user's PIN on the server, and times come from the server clock.
 */

const TABS = ['Gardening', 'Cleaning'];
const HEAD = ['ID', 'Work', 'Days', 'Start', 'Finish', 'Resource', 'Status',
  'Checked By', 'Checked At', 'Checked Remarks', 'Verified By', 'Verified At', 'Verified Remarks',
  'Created By', 'Created At', 'Updated At'];
const USER_HEAD = ['Name', 'Role', 'PIN', 'Active', 'Access'];
// Access: which tools the user may open, comma separated: cheque, vehicles, roster (or all). Admins can open everything.
const TZ = 'Asia/Karachi';

function setup() {
  const ss = SpreadsheetApp.getActive();
  let u = ss.getSheetByName('Users');
  if (u && u.getRange(1, 5).getValue() !== 'Access') u.getRange(1, 5).setValue('Access').setFontWeight('bold');
  if (!u) {
    u = ss.insertSheet('Users');
    u.getRange(1, 1, 1, USER_HEAD.length).setValues([USER_HEAD]).setFontWeight('bold');
    u.getRange(2, 1, 1, 5).setValues([['Admin', 'admin', '1234', 'yes', 'all']]);
    u.getRange('C:C').setNumberFormat('@');
  }
  TABS.forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#d9ead3');
      sh.setFrozenRows(1);
      sh.getRange('D:E').setNumberFormat('yyyy-mm-dd');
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
    lock.waitLock(20000);
    const user = auth_(q.pin);
    if (!user) return out_({ ok: false, error: 'Wrong PIN' });
    switch (q.action) {
      case 'login': return out_({ ok: true, user: { name: user.name, role: user.role, access: user.access } });
      case 'users': need_(user, 'admin'); return out_({ ok: true, users: users_() });
      case 'saveUser': need_(user, 'admin'); saveUser_(q.user); return out_({ ok: true });
      case 'deleteUser': need_(user, 'admin'); if (q.name === user.name) throw new Error('You cannot delete yourself'); deleteUser_(q.name); return out_({ ok: true });
      case 'list': return out_({ ok: true, rows: list_(q.tab, q.month), user: { name: user.name, role: user.role } });
      case 'save': need_(user, 'admin'); return out_({ ok: true, row: save_(q.tab, q.row, user) });
      case 'delete': need_(user, 'admin'); del_(q.tab, q.id); return out_({ ok: true });
      case 'check': need_(user, 'supervisor', 'admin'); return out_({ ok: true, row: check_(q.tab, q.id, q.remarks, user) });
      case 'verify': need_(user, 'hod', 'admin'); return out_({ ok: true, row: verify_(q.tab, q.id, q.remarks, user) });
      case 'undo': need_(user, 'admin'); return out_({ ok: true, row: undo_(q.tab, q.id, q.step) });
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
  const sh = SpreadsheetApp.getActive().getSheetByName('Users');
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    const active = String(v[i][3] || 'yes').toLowerCase() !== 'no';
    if (active && String(v[i][2]).trim() === String(pin).trim())
      return { name: String(v[i][0]), role: String(v[i][1]).toLowerCase().trim(), access: String(v[i][4] || '') };
  }
  return null;
}
function need_(user, ...roles) { if (roles.indexOf(user.role) < 0) throw new Error('Your role (' + user.role + ') cannot do this.'); }

function sheet_(tab) {
  if (TABS.indexOf(tab) < 0) throw new Error('Unknown tab');
  return SpreadsheetApp.getActive().getSheetByName(tab);
}
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function day_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v).slice(0, 10);
}
function rowObj_(r) {
  const o = {};
  HEAD.forEach((h, i) => { o[h] = (h === 'Start' || h === 'Finish') ? day_(r[i]) : (r[i] instanceof Date ? Utilities.formatDate(r[i], TZ, 'yyyy-MM-dd HH:mm') : r[i]); });
  return o;
}
function find_(sh, id) {
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 1;
  throw new Error('Row not found');
}
function read_(sh, r) { return rowObj_(sh.getRange(r, 1, 1, HEAD.length).getValues()[0]); }
function write_(sh, r, o) { sh.getRange(r, 1, 1, HEAD.length).setValues([HEAD.map(h => o[h] === undefined ? '' : o[h])]); }

function list_(tab, month) {
  const sh = sheet_(tab), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, HEAD.length).getValues().map(rowObj_)
    .filter(o => o.ID && (!month || String(o.Start).slice(0, 7) === month || String(o.Finish).slice(0, 7) === month));
}

function save_(tab, row, user) {
  const sh = sheet_(tab);
  if (!row || !row.Work || !row.Start) throw new Error('Work and Start date are required');
  const start = day_(row.Start), finish = day_(row.Finish || row.Start);
  if (finish < start) throw new Error('Finish date is before the start date');
  const days = Math.round((new Date(finish) - new Date(start)) / 86400000) + 1;
  if (row.ID) {
    const r = find_(sh, row.ID), o = read_(sh, r);
    if (o.Status === 'Verified') throw new Error('Verified work cannot be changed');
    Object.assign(o, { Work: row.Work, Start: start, Finish: finish, Days: days, Resource: Number(row.Resource) || 0, 'Updated At': now_() });
    write_(sh, r, o); return read_(sh, r);
  }
  const o = { ID: Utilities.getUuid().slice(0, 8), Work: row.Work, Days: days, Start: start, Finish: finish,
    Resource: Number(row.Resource) || 0, Status: 'Pending', 'Created By': user.name, 'Created At': now_() };
  sh.appendRow(HEAD.map(h => o[h] === undefined ? '' : o[h]));
  return read_(sh, sh.getLastRow());
}
function del_(tab, id) {
  const sh = sheet_(tab), r = find_(sh, id), o = read_(sh, r);
  if (o.Status !== 'Pending') throw new Error('Only pending work can be deleted');
  sh.deleteRow(r);
}
function check_(tab, id, remarks, user) {
  const sh = sheet_(tab), r = find_(sh, id), o = read_(sh, r);
  if (o.Status !== 'Pending') throw new Error('This work is already ' + o.Status.toLowerCase());
  Object.assign(o, { Status: 'Checked', 'Checked By': user.name, 'Checked At': now_(), 'Checked Remarks': remarks || '' });
  write_(sh, r, o); return read_(sh, r);
}
function verify_(tab, id, remarks, user) {
  const sh = sheet_(tab), r = find_(sh, id), o = read_(sh, r);
  if (o.Status !== 'Checked') throw new Error(o.Status === 'Pending' ? 'The supervisor has not checked this work yet' : 'Already verified');
  Object.assign(o, { Status: 'Verified', 'Verified By': user.name, 'Verified At': now_(), 'Verified Remarks': remarks || '' });
  write_(sh, r, o); return read_(sh, r);
}
function undo_(tab, id, step) {
  const sh = sheet_(tab), r = find_(sh, id), o = read_(sh, r);
  if (step === 'verify' && o.Status === 'Verified') Object.assign(o, { Status: 'Checked', 'Verified By': '', 'Verified At': '', 'Verified Remarks': '' });
  else if (step === 'check' && o.Status === 'Checked') Object.assign(o, { Status: 'Pending', 'Checked By': '', 'Checked At': '', 'Checked Remarks': '' });
  else throw new Error('Nothing to undo');
  write_(sh, r, o); return read_(sh, r);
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
