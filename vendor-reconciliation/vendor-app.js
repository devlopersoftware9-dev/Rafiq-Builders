/* Vendor Reconciliation page: vendors, their reconciliations, reading files and showing the differences. */
"use strict";
const R = window.Recon, V = window.VendorRecon, A = window.RBAuth;
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs";
const PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = n => { if (n == null || n === "" || isNaN(n)) return ""; const v = R.r2(n), a = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); return v < 0 ? "(" + a + ")" : a; };
const D = R.fmtDate;
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const NAMES = { vendor: "Vendor's statement", ledger: "Our ledger" };

/* ---------------- storage (this browser) ---------------- */
const KEY = "rb-vendor-v1";
let DB = (() => { try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.vendors && d.recs) return d; } catch (e) {} return { vendors: [], recs: [] }; })();
function save() { try { localStorage.setItem(KEY, JSON.stringify(DB)); return true; } catch (e) { alertBox("Could not save: this browser's storage is full. Download a backup and delete old reconciliations.", "bad"); return false; } }
const vendor = id => DB.vendors.find(v => v.id === id), rec = id => DB.recs.find(r => r.id === id);
const recsOf = id => DB.recs.filter(r => r.vendorId === id).sort((a, b) => a.created < b.created ? 1 : -1);

/* ---------------- routing ---------------- */
addEventListener("hashchange", route);
function go(h) { location.hash = h; }
function route() { const h = location.hash.replace(/^#\/?/, "").split("/"); window.scrollTo(0, 0); if (h[0] === "vendor" && vendor(h[1])) return viewVendor(h[1]); if (h[0] === "rec" && rec(h[1])) { TAB = "diff"; return viewRec(h[1]); } viewHome(); }
function head(title, crumbs) { $("hTitle").textContent = title; $("crumbs").innerHTML = crumbs.map(c => c[1] ? `<a href="${c[1]}">${esc(c[0])}</a>` : `<span aria-current="page">${esc(c[0])}</span>`).join(""); document.title = title + " · Rafiq Builders"; }
function alertBox(t, kind) { const m = document.createElement("div"); m.className = "msg " + (kind || "info"); m.textContent = t; $("view").prepend(m); m.scrollIntoView({ block: "nearest" }); }
function download(blob, name) { const u = URL.createObjectURL(blob), l = document.createElement("a"); l.href = u; l.download = name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); }

/* ---------------- vendors ---------------- */
function viewHome() {
  head("Vendor Reconciliation", [["Vendors"]]);
  const list = DB.vendors.slice().sort((a, b) => a.name.localeCompare(b.name));
  $("view").innerHTML = `<div class="bar"><div><h2>Vendors</h2><div class="small muted">Add as many vendors as you need. Each vendor keeps its own file layout and reconciliations.</div></div>
      <div class="btns"><button type="button" id="bk">Download backup</button><label class="small" style="display:inline-flex;align-items:center;cursor:pointer"><span class="tag">Restore backup</span><input type="file" id="rs" accept=".json" hidden></label><button type="button" class="primary" id="add">+ Add vendor</button></div></div>
    ${list.length > 8 ? `<input id="find" type="search" placeholder="Find a vendor" aria-label="Find a vendor">` : ""}
    <div class="grid">${list.map(v => { const rs = recsOf(v.id), s = rs[0] && rs[0].summary;
      return `<a class="card" data-n="${esc(v.name.toLowerCase())}" href="#/vendor/${v.id}"><div class="big">${esc(v.name)}</div><div class="small muted">${esc(v.contact || "")}</div>
        <div>${s ? `<span class="tag ${Math.abs(s.diff) < 0.01 ? "good" : "bad"}">${Math.abs(s.diff) < 0.01 ? "Agrees" : "Difference " + fmt(s.diff)}</span> ` : ""}<span class="tag">${rs.length} reconciliation${rs.length === 1 ? "" : "s"}</span></div></a>`; }).join("") || `<div class="card"><div class="muted">No vendors yet. Click <b>+ Add vendor</b>.</div></div>`}</div>
    <p class="small muted">Everything is saved in this browser on this computer, and files are read on this computer. Use <b>Download backup</b> to keep a copy or move it to another computer.</p>`;
  $("add").onclick = () => vendorDialog(null);
  if ($("find")) $("find").oninput = e => { const q = e.target.value.trim().toLowerCase(); document.querySelectorAll("[data-n]").forEach(c => { c.hidden = !c.dataset.n.includes(q); }); };
  $("bk").onclick = () => download(new Blob([JSON.stringify(DB)], { type: "application/json" }), "vendor-reconciliation-backup-" + new Date().toISOString().slice(0, 10) + ".json");
  $("rs").onchange = async e => { const f = e.target.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); if (!Array.isArray(d.vendors) || !Array.isArray(d.recs)) throw new Error("Not a vendor backup file");
      if (!confirm("Replace the vendor data in this browser with this backup?")) return; DB = d; save(); viewHome(); alertBox("Backup restored.", "good"); }
    catch (err) { alertBox("Could not restore: " + err.message, "bad"); } };
}
function vendorDialog(v) {
  $("venTitle").textContent = v ? "Edit vendor" : "Add a vendor"; $("vName").value = v ? v.name : ""; $("vContact").value = v ? v.contact || "" : ""; $("vCode").value = v ? v.code || "" : ""; $("vMsg").hidden = true; $("vDel").hidden = !v;
  $("venForm").onsubmit = e => { e.preventDefault();
    const n = $("vName").value.trim(), bad = !n ? "Enter the vendor name." : DB.vendors.some(x => x !== v && x.name.toLowerCase() === n.toLowerCase()) ? "This vendor is already added." : "";
    if (bad) { $("vMsg").textContent = bad; $("vMsg").hidden = false; return; }
    const d = { name: n, contact: $("vContact").value.trim(), code: $("vCode").value.trim() }; let t = v;
    if (t) Object.assign(t, d); else { t = Object.assign({ id: uid("v"), layouts: {} }, d); DB.vendors.push(t); }
    save(); $("venDlg").close(); if (v) viewVendor(v.id); else go("#/vendor/" + t.id); };
  $("vDel").onclick = () => { const n = recsOf(v.id).length; if (!confirm(`Delete ${v.name}${n ? ` and ${n} saved reconciliation${n > 1 ? "s" : ""}` : ""}? This cannot be undone.`)) return;
    DB.recs = DB.recs.filter(r => r.vendorId !== v.id); DB.vendors = DB.vendors.filter(x => x !== v); save(); $("venDlg").close(); go("#/"); };
  $("vCancel").onclick = () => $("venDlg").close(); $("venDlg").showModal();
}
function viewVendor(id) {
  const v = vendor(id), rs = recsOf(id); head(v.name, [["Vendors", "#/"], [v.name]]);
  $("view").innerHTML = `<div class="bar"><div><h2>${esc(v.name)}</h2><div class="small muted">${esc([v.contact, v.code && "Ledger code " + v.code].filter(Boolean).join(" · "))}</div></div>
      <div class="btns"><button type="button" id="edit">Edit vendor</button><button type="button" class="primary" id="new">+ New reconciliation</button></div></div>
    <div class="tw"><table><thead><tr><th>Period</th><th class="n">Vendor says we owe</th><th class="n">Our ledger says</th><th class="n">Difference</th><th class="n">Open lines</th><th></th></tr></thead><tbody>
    ${rs.map(r => { const s = r.summary; return `<tr><td class="d">${s ? esc(D(s.from) + " – " + D(s.to)) : `<span class="muted">Files not added yet</span>`}</td><td class="n">${s ? fmt(s.v) : ""}</td><td class="n">${s ? fmt(s.l) : ""}</td><td class="n">${s ? fmt(s.diff) : ""}</td><td class="n">${s ? s.open : ""}</td><td><a href="#/rec/${r.id}">Open</a></td></tr>`; }).join("") || `<tr><td colspan="6" class="muted">No reconciliation yet. Click <b>+ New reconciliation</b>.</td></tr>`}</tbody></table></div>`;
  $("edit").onclick = () => vendorDialog(v);
  $("new").onclick = () => { const empty = rs.find(r => !r.vendor && !r.ledger); if (empty) return go("#/rec/" + empty.id); const r = { id: uid("r"), vendorId: id, created: new Date().toISOString(), manual: [], split: [] }; DB.recs.push(r); save(); go("#/rec/" + r.id); };
}

/* ---------------- file readers ---------------- */
let pdfjsLib = null;
async function readPdf(file) {
  if (!pdfjsLib) { pdfjsLib = await import(PDFJS); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  let doc; try { doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; }
  catch (e) { throw new Error(e.name === "PasswordException" ? "This PDF has a password. Save a copy without the password and choose that." : "This PDF could not be opened."); }
  const items = [];
  for (let p = 1; p <= doc.numPages; p++) (await (await doc.getPage(p)).getTextContent()).items.forEach(i => { if (i.str && i.str.trim()) items.push({ page: p, x: i.transform[4], y: i.transform[5], w: i.width, str: i.str }); });
  return items;
}
// {rows} for a normal table, or {gl} for a GL export with many accounts
async function readFile(file, side) {
  if (/\.pdf$/i.test(file.name)) {
    const items = await readPdf(file);
    if (!items.length) throw new Error("This PDF is a scanned picture without text, so its lines cannot be read here. Ask for the Excel or original PDF, or use “Cannot read the file?” below.");
    const g = V.pdfGrid(items, side); if (!g) throw new Error("No table with a date and amount heading was found in this PDF. Ask for the Excel, or use “Cannot read the file?” below.");
    return { rows: g };
  }
  if (!/\.(xlsx?|xlsb|xlsm|csv)$/i.test(file.name)) throw new Error("Choose a PDF, Excel or CSV file.");
  if (/\.csv$/i.test(file.name)) return { rows: V.parseText(await file.text()) };
  if (!window.XLSX) throw new Error("The Excel reader has not loaded yet. Check the internet connection and try again.");
  const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array", cellDates: true, dense: true });
  const sheets = wb.SheetNames.map(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null })).filter(s => s.length);
  if (!sheets.length) throw new Error("This Excel file is empty.");
  if (side === "ledger") { let gl = null; try { gl = R.glAll(sheets); } catch (e) {} if (gl && V.glChoices(gl).length > 1) return { gl }; }
  // the sheet that looks most like a list of entries
  const score = s => { const g = V.guess(s, side); return (g.head >= 0 ? 1000 : 0) + g.roles.filter(Boolean).length * 100 + Math.min(s.length, 99); };
  return { rows: sheets.map(s => ({ s, n: score(s) })).sort((a, b) => b.n - a.n)[0].s };
}

/* ---------------- check the columns ---------------- */
function takeRows(r, side, rows, name) {
  const v = vendor(r.vendorId); let map = V.guess(rows, side);
  const saved = (v.layouts[side] || {})[V.headKey(rows, map.head)]; if (saved && saved.roles.length === map.roles.length) map = Object.assign(map, { roles: saved.roles.slice(), order: saved.order });
  map.side = side; let out = null;
  const show = () => {
    let err = ""; try { out = V.toLines(rows, map); } catch (e) { out = null; err = e.message; }
    const n = map.roles.length, start = Math.max(0, map.head - 2), pv = rows.slice(start, start + 14);
    const inv = out ? out.lines.filter(l => l.dir === "inv") : [], pay = out ? out.lines.filter(l => l.dir === "pay") : [], tot = a => fmt(a.reduce((s, l) => s + l.amt, 0));
    $("mapBody").innerHTML = `<div class="bar"><h2 id="mapTitle">Check the columns: ${NAMES[side]}</h2></div>
      <div class="small muted">${esc(name)}. Each column's meaning is shown above it. Change it if it is wrong; this layout is remembered for ${esc(v.name)}.</div>
      <div class="tw map" style="max-height:42vh"><table><thead><tr>${map.roles.map((x, i) => `<th><select data-c="${i}" aria-label="Column ${i + 1}">${V.ROLES.map(([k, t]) => `<option value="${k}" ${k === x ? "selected" : ""}>${t}</option>`).join("")}</select></th>`).join("")}</tr></thead>
        <tbody>${pv.map((row, i) => `<tr class="${start + i === map.head ? "hd" : start + i < map.head ? "off" : ""}">${Array.from({ length: n }, (_, c) => `<td>${esc(V.cellText((row || [])[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="btns"><button type="button" id="mSwap">⇄ Swap invoice and payment</button><label style="display:flex;align-items:center;gap:6px">Dates are written<select id="mOrd" style="width:auto"><option value="dmy">day / month / year</option><option value="mdy" ${map.order === "mdy" ? "selected" : ""}>month / day / year</option></select></label></div>
      ${out ? `<div class="msg ${out.breaks.length || out.skipped ? "warn" : "good"}">${out.lines.length} entries, ${esc(D(out.lines[0].date))} to ${esc(D(out.lines[out.lines.length - 1].date))}. Invoices: ${inv.length} (${tot(inv)}). Payments: ${pay.length} (${tot(pay)}).${out.hasBal ? out.breaks.length ? ` The balance column does not add up at ${out.breaks.length} line(s), first on ${esc(D(out.breaks[0].date))}. Check the columns.` : " The balance column adds up on every line." : ""}${out.skipped ? ` ${out.skipped} line(s) have an amount but no readable date and are left out. Check the date column.` : ""}</div>` : `<div class="msg bad">${esc(err)}</div>`}
      <div class="btns" style="justify-content:flex-end"><button type="button" id="mNo">Cancel</button><button type="button" class="primary" id="mOk" ${out ? "" : "disabled"}>Use this file</button></div>`;
    $("mapBody").querySelectorAll("[data-c]").forEach(s => { s.onchange = () => { const k = s.value; if (k && k !== "text" && k !== "doc") map.roles.forEach((x, i) => { if (x === k) map.roles[i] = ""; }); map.roles[+s.dataset.c] = k; show(); }; });
    $("mSwap").onclick = () => { map.roles = map.roles.map(x => x === "inv" ? "pay" : x === "pay" ? "inv" : x); show(); };
    $("mOrd").onchange = e => { map.order = e.target.value; show(); };
    $("mNo").onclick = () => $("mapDlg").close();
    $("mOk").onclick = () => { (v.layouts[side] = v.layouts[side] || {})[V.headKey(rows, map.head)] = { roles: map.roles, order: map.order }; $("mapDlg").close(); setSide(r, side, out, name); };
  };
  show(); if (!$("mapDlg").open) $("mapDlg").showModal();
}
function takeGl(r, gl, name) {
  const v = vendor(r.vendorId), ch = V.glChoices(gl);
  let best = ch.find(c => c.key === v.glKey) || (v.code && ch.find(c => c.key.split("|").includes(v.code))) || null;
  if (!best) { const s = ch.map(c => ({ c, n: V.likeName(v.name, c.name) })).sort((a, b) => b.n - a.n)[0]; if (s.n >= 0.5) best = s.c; }
  $("mapBody").innerHTML = `<h2 id="mapTitle">Which account is ${esc(v.name)}?</h2><div class="small muted">${esc(name)} has ${ch.length} accounts. Choose the vendor's account; it is remembered.</div>
    <label>Find<input type="search" id="gQ"></label><select id="gS" size="10" aria-label="Accounts"></select><div class="msg bad" id="gM" hidden></div>
    <div class="btns" style="justify-content:flex-end"><button type="button" id="mNo">Cancel</button><button type="button" class="primary" id="mOk">Use this account</button></div>`;
  const fill = q => { $("gS").innerHTML = ch.filter(c => c.label.toLowerCase().includes(q)).slice(0, 300).map(c => `<option value="${esc(c.key)}" ${c === best ? "selected" : ""}>${esc(c.label)} · ${c.n}</option>`).join(""); };
  fill(""); if (best) { $("gQ").value = best.name; fill(best.name.toLowerCase()); }
  $("gQ").oninput = e => fill(e.target.value.trim().toLowerCase()); $("mNo").onclick = () => $("mapDlg").close();
  $("mOk").onclick = () => { try { const k = $("gS").value; if (!k) throw new Error("Choose an account."); const s = V.glLines(gl, k); v.glKey = k; $("mapDlg").close(); setSide(r, "ledger", s, name); } catch (e) { $("gM").textContent = e.message; $("gM").hidden = false; } };
  $("mapDlg").showModal();
}
function setSide(r, side, data, name) {
  r[side] = data; r[side + "File"] = name; delete r.from; delete r.to; if (r.vendor && r.ledger) Object.assign(r, V.period(r.vendor, r.ledger));
  if (save()) viewRec(r.id);
}

/* ---------------- a file that cannot be read here: Claude by hand (optional) ---------------- */
const ASK = "Read the attached account statement and give me every entry as CSV in one code block, nothing else. Use exactly these columns: Date,Ref No,Details,Debit,Credit,Balance. Dates as DD/MM/YYYY. Amounts as plain numbers without commas; leave empty when there is none. Put the opening balance in the first row with the Details \"Opening balance\". Copy the figures exactly as printed, in the same order, and do not skip, merge, correct or total any line. Put double quotes around details that contain a comma.";
function aiDialog(r, side) {
  $("aiBody").innerHTML = `<h2 id="aiTitle">Cannot read the file?</h2>
    <div class="small">For scanned PDFs or photos. This is optional and needs only a free Claude account. The file goes to Claude, so use it only if you are allowed to share it.</div>
    <ol style="margin:0;padding-left:20px;display:grid;gap:8px"><li><button type="button" id="aiCopy">Copy the instructions</button></li>
      <li>Open <a href="https://claude.ai/new" target="_blank" rel="noopener">claude.ai</a>, attach the file, paste the instructions and send.</li><li>Copy the table it gives and paste it here:</li></ol>
    <textarea id="aiText" aria-label="Table from Claude" placeholder="Date,Ref No,Details,Debit,Credit,Balance"></textarea>
    <div class="small muted">Always compare the totals with the paper. If a balance does not add up, the next step shows it.</div><div class="msg bad" id="aiM" hidden></div>
    <div class="btns" style="justify-content:flex-end"><button type="button" id="aiNo">Cancel</button><button type="button" class="primary" id="aiOk">Continue</button></div>`;
  $("aiCopy").onclick = async () => { try { await navigator.clipboard.writeText(ASK); $("aiCopy").textContent = "✓ Copied"; } catch (e) { $("aiText").value = ASK; $("aiText").select(); } };
  $("aiNo").onclick = () => $("aiDlg").close();
  $("aiOk").onclick = () => { const rows = V.parseText($("aiText").value); if (rows.length < 2) { $("aiM").textContent = "Paste the table first."; $("aiM").hidden = false; return; } $("aiDlg").close(); takeRows(r, side, rows, "Pasted table"); };
  $("aiDlg").showModal();
}

/* ---------------- one reconciliation ---------------- */
let RES = null, TAB = "diff", PICK = { v: new Set(), l: new Set() };
const TYPES = { exact: "Same date", ref: "Same invoice no.", date: "Date differs", group: "Several lines", amount: "Amount differs", manual: "Matched by you" };
function compute(r) {
  RES = r.vendor && r.ledger ? V.reconcile(r.vendor, r.ledger, r) : null;
  if (RES) r.summary = { from: r.from, to: r.to, v: RES.V.closing, l: RES.L.closing, diff: RES.difference, open: RES.openV.length + RES.openL.length };
}
function viewRec(id) {
  const r = rec(id), v = vendor(r.vendorId); compute(r); PICK = { v: new Set(), l: new Set() };
  const label = RES ? D(r.from) + " – " + D(r.to) : "New reconciliation"; head(v.name, [["Vendors", "#/"], [v.name, "#/vendor/" + v.id], [label]]);
  const box = side => { const s = r[side]; return `<div class="drop ${s ? "done" : ""}"><h3>${side === "vendor" ? "1. " : "2. "}${NAMES[side]}</h3>
      ${s ? `<div class="small">✓ ${esc(r[side + "File"])} · ${s.lines.length} entries · ${esc(D(s.lines[0].date))} to ${esc(D(s.lines[s.lines.length - 1].date))}</div>` : `<div class="small muted">${side === "vendor" ? "The statement the vendor sent." : "The vendor's account from our books."} PDF, Excel or CSV, any layout.</div>`}
      <label>${s ? "Replace the file" : "Choose file"}<input type="file" data-f="${side}" accept=".pdf,.xls,.xlsx,.xlsb,.xlsm,.csv"></label>
      <div class="btns">${s ? `<button type="button" class="lnk" data-swap="${side}">Swap invoice and payment</button>` : ""}<button type="button" class="lnk" data-ai="${side}">Cannot read the file?</button></div><div data-m="${side}"></div></div>`; };
  $("view").innerHTML = `<div class="bar"><h2>${esc(label)}</h2><div class="btns">${RES ? `<button type="button" id="xl">⬇ Download Excel</button>` : ""}<button type="button" class="danger" id="del">Delete</button></div></div>
    <div class="up">${box("vendor")}${box("ledger")}</div>
    ${RES ? `<div class="card"><h3>Dates and opening balances</h3><div class="form"><label>From<input type="date" id="pF" value="${r.from}"></label><label>To<input type="date" id="pT" value="${r.to}"></label>
      <label>Vendor's first balance<input id="oV" inputmode="decimal" value="${r.vendor.opening}"></label><label>Our ledger's first balance<input id="oL" inputmode="decimal" value="${r.ledger.opening}"></label></div>
      <div class="small muted">The first balance is what we owed before the first entry of each file. ${r.ledger.openingFound && r.vendor.openingFound ? "" : "One of the files does not show it, so it was taken as 0. Enter it if there was one. "}Entries outside the dates: ${RES.V.before + RES.L.before} before (in the opening), ${RES.V.after + RES.L.after} after (left out).</div></div>
      ${["vendor", "ledger"].map(s => r[s].breaks.length ? `<div class="msg warn">${NAMES[s]}: the balance column does not add up at ${r[s].breaks.length} line(s), first on ${esc(D(r[s].breaks[0].date))}. A line may be missing or misread.</div>` : "").join("")}
      ${RES.looksSwapped ? `<div class="msg warn">Invoices in one file agree with payments in the other. In one of them the two are probably the wrong way round: click “Swap invoice and payment” under that file.</div>` : ""}
      <div class="chips">${[["vendor", "", "Vendor says we owe", fmt(RES.V.closing), "See statement"], ["ledger", "", "Our ledger says we owe", fmt(RES.L.closing), "See ledger"], ["diff", Math.abs(RES.difference) < 0.01 ? "good" : "bad", "Difference", fmt(RES.difference), "See what it is"], ["match", RES.openV.length + RES.openL.length ? "warn" : "good", "Lines not matched", RES.openV.length + RES.openL.length, "Match by hand"], ["matched", "", "Matched", RES.matches.length, "See matches"]]
        .map(c => `<button type="button" class="chip ${c[1]}" data-go="${c[0]}"><div class="l">${c[2]}</div><div class="v">${c[3]}</div><div class="go">${c[4]} ›</div></button>`).join("")}</div>
      <div class="tabs" role="tablist">${[["diff", "What the difference is"], ["match", "Match by hand"], ["matched", "Matched"], ["vendor", "Vendor's statement"], ["ledger", "Our ledger"]].map(([k, t]) => `<button type="button" role="tab" data-tab="${k}">${t}</button>`).join("")}</div><div id="tab" style="display:grid;gap:10px"></div>` : ""}`;
  const say = (side, t, k) => { document.querySelector(`[data-m="${side}"]`).innerHTML = t ? `<div class="msg ${k}">${esc(t)}</div>` : ""; };
  document.querySelectorAll("[data-f]").forEach(i => { i.onchange = async () => { const f = i.files[0], side = i.dataset.f; if (!f) return; say(side, "Reading the file…", "info");
    try { const x = await readFile(f, side); say(side, ""); if (x.gl) takeGl(r, x.gl, f.name); else takeRows(r, side, x.rows, f.name); } catch (e) { say(side, e.message, "bad"); } i.value = ""; }; });
  document.querySelectorAll("[data-swap]").forEach(b => { b.onclick = () => { const v2 = b.dataset.swap; V.swap(r[v2]); save(); viewRec(id); }; });
  document.querySelectorAll("[data-ai]").forEach(b => { b.onclick = () => aiDialog(r, b.dataset.ai); });
  $("del").onclick = () => { if (!confirm("Delete this reconciliation?")) return; DB.recs = DB.recs.filter(x => x !== r); save(); go("#/vendor/" + v.id); };
  if (!RES) return; save();
  $("pF").onchange = $("pT").onchange = () => { const f = $("pF").value, t = $("pT").value; if (!f || !t || f > t) return alertBox("The From date must be before the To date.", "bad"); r.from = f; r.to = t; save(); viewRec(id); };
  [["oV", "vendor"], ["oL", "ledger"]].forEach(([i, s]) => { $(i).onchange = e => { const n = R.num(e.target.value); if (isNaN(n)) return alertBox("Enter the balance as a number.", "bad"); r[s].opening = n; r[s].openingFound = true; save(); viewRec(id); }; });
  document.querySelectorAll("[data-tab]").forEach(b => { b.onclick = () => { TAB = b.dataset.tab; drawTab(r); }; });
  document.querySelectorAll("[data-go]").forEach(b => { b.onclick = () => { TAB = b.dataset.go; drawTab(r); $("tab").previousElementSibling.scrollIntoView({ block: "start" }); }; });
  $("xl").onclick = () => exportExcel(r, v); drawTab(r);
}
// Draw again after a change without losing the place: page scroll, table scroll and the focused control.
function redraw(id) {
  const y = window.scrollY, tops = [...document.querySelectorAll("#tab .tw")].map(t => [t.scrollTop, t.scrollLeft]), f = document.activeElement;
  const at = f && f.closest("#tab") ? [...document.querySelectorAll("#tab tr")].indexOf(f.closest("tr")) : -1, tag = f ? f.tagName : "";
  viewRec(id);
  document.querySelectorAll("#tab .tw").forEach((t, i) => { if (tops[i]) { t.scrollTop = tops[i][0]; t.scrollLeft = tops[i][1]; } });
  window.scrollTo(0, y);
  const row = at > 0 && document.querySelectorAll("#tab tr")[at], c = row && row.querySelector(tag.toLowerCase()); if (c) c.focus({ preventScroll: true });
}
const line = l => `<td class="d">${esc(D(l.date))}</td><td>${esc(l.doc)}</td><td class="wrap">${esc(l.text)}</td>`;
const HD = `<th>Date</th><th>Ref no.</th><th>Details</th>`;
function drawTab(r) {
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === TAB)); const el = $("tab");
  if (TAB === "diff") {
    el.innerHTML = `<div class="small muted">Vendor ${fmt(RES.V.closing)} − our ledger ${fmt(RES.L.closing)} = <b>${fmt(RES.difference)}</b>. Click a line to see its entries. + makes the vendor's figure higher, ( ) makes it lower.</div>
      ${RES.groups.map(g => `<details class="dif"><summary><span class="t">${esc(g.label)} <span class="tag">${g.items.length}</span><div class="small muted">${esc(g.action)}</div></span><span class="a ${g.total < 0 ? "neg" : ""}">${g.total > 0 ? "+" : ""}${fmt(g.total)}</span></summary>
        <div class="tw"><table><thead><tr>${HD}<th class="n">Effect</th></tr></thead><tbody>${g.items.map(x => `<tr>${line(x)}<td class="n">${fmt(x.gap)}</td></tr>`).join("")}</tbody></table></div></details>`).join("") || `<div class="msg good">Everything agrees.</div>`}
      <div class="dif sum"><div class="line"><span class="t">Difference</span><span class="a">${fmt(RES.difference)}</span></div></div>`;
  } else if (TAB === "match") {
    const tb = (k, arr, t) => `<div style="display:grid;gap:6px;align-content:start"><h3>${t} <span class="tag">${arr.length}</span></h3><div class="tw"><table><thead><tr><th></th>${HD}<th class="n">Invoice</th><th class="n">Payment</th></tr></thead><tbody>${arr.map((x, i) => `<tr class="pick"><td><input type="checkbox" style="width:auto;min-width:0" data-p="${k}" data-i="${i}" aria-label="Choose"></td>${line(x)}<td class="n">${x.dir === "inv" ? fmt(x.amt) : ""}</td><td class="n">${x.dir === "pay" ? fmt(x.amt) : ""}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Nothing open.</td></tr>`}</tbody></table></div></div>`;
    el.innerHTML = `<div class="bar"><div class="small muted">Tick the lines that belong together on both sides, then click Match. If the amounts are not the same, the rest stays as a difference.</div><div class="btns"><span id="pS" class="small"></span><button type="button" class="primary" id="pM" disabled>Match</button></div></div><div class="two">${tb("v", RES.openV, NAMES.vendor)}${tb("l", RES.openL, NAMES.ledger)}</div>`;
    const upd = () => { const s = (k, a) => [...PICK[k]].reduce((t, i) => t + V.eff(a[i]), 0), a = s("v", RES.openV), b = s("l", RES.openL); $("pM").disabled = !PICK.v.size || !PICK.l.size; $("pS").textContent = PICK.v.size || PICK.l.size ? `Vendor ${fmt(a)} · ours ${fmt(b)} · difference ${fmt(a - b)}` : ""; };
    PICK = { v: new Set(), l: new Set() };
    el.querySelectorAll("tr.pick").forEach(tr => { const c = tr.querySelector("input"); tr.onclick = e => { if (e.target !== c) c.checked = !c.checked; PICK[c.dataset.p][c.checked ? "add" : "delete"](+c.dataset.i); tr.classList.toggle("on", c.checked); upd(); }; });
    $("pM").onclick = () => { r.manual.push({ v: [...PICK.v].map(i => RES.openV[i].sig), l: [...PICK.l].map(i => RES.openL[i].sig) }); save(); redraw(r.id); };
  } else if (TAB === "matched") {
    el.innerHTML = `<div class="tw"><table><thead><tr><th>How</th><th>Vendor's statement</th><th class="n">Amount</th><th>Our ledger</th><th class="n">Amount</th><th class="n">Difference</th><th></th></tr></thead><tbody>${RES.matches.map((m, i) => { const c = a => a.map(x => `<div><b>${esc(D(x.date))}</b> ${esc([x.doc, x.text].filter(Boolean).join(" · "))}</div>`).join(""), n = a => a.map(x => `<div>${fmt(V.eff(x))}</div>`).join("");
      return `<tr><td>${TYPES[m.type]}${m.note ? `<div class="small muted">${esc(m.note)}</div>` : ""}</td><td class="wrap">${c(m.v)}</td><td class="n">${n(m.v)}</td><td class="wrap">${c(m.l)}</td><td class="n">${n(m.l)}</td><td class="n">${m.diff ? fmt(m.diff) : ""}</td><td><button type="button" data-un="${i}">Undo</button></td></tr>`; }).join("") || `<tr><td colspan="7" class="muted">No matches.</td></tr>`}</tbody></table></div>`;
    el.querySelectorAll("[data-un]").forEach(b => { b.onclick = () => { const m = RES.matches[+b.dataset.un]; if (m.type === "manual") { const s = m.v[0].sig; r.manual = r.manual.filter(x => !x.v.includes(s)); } else r.split.push(m.key); save(); redraw(r.id); }; });
  } else {
    const s = TAB === "vendor" ? RES.V : RES.L;
    el.innerHTML = `<div class="tw"><table><thead><tr>${HD}<th class="n">Invoice</th><th class="n">Payment</th><th class="n">We owe</th><th>Status</th></tr></thead><tbody><tr class="sec"><td colspan="5">Opening balance</td><td class="n">${fmt(s.opening)}</td><td></td></tr>${s.lines.map(x => `<tr>${line(x)}<td class="n">${x.dir === "inv" ? fmt(x.amt) : ""}</td><td class="n">${x.dir === "pay" ? fmt(x.amt) : ""}</td><td class="n">${fmt(x.balance)}</td><td>${x.m ? `<span class="tag good">Matched</span>` : `<span class="tag warn">Open</span>`}</td></tr>`).join("")}</tbody></table></div>`;
  }
}

/* ---------------- Excel ---------------- */
function exportExcel(r, v) {
  if (!window.XLSX) return alertBox("The Excel writer has not loaded yet. Check the internet connection and try again.", "bad");
  const wb = XLSX.utils.book_new(), dt = i => i ? new Date(i + "T00:00:00") : "", per = D(r.from) + " to " + D(r.to);
  const sheet = (name, title, hd, rows, w) => { const ws = XLSX.utils.aoa_to_sheet([[title], [v.name + " · " + per], [], hd].concat(rows), { cellDates: true, dateNF: "dd-mmm-yyyy" }); ws["!cols"] = w.map(x => ({ wch: x })); XLSX.utils.book_append_sheet(wb, ws, name); };
  sheet("Summary", "Vendor reconciliation: " + v.name, ["Particulars", "Amount (PKR)", "Entries", "What to do"], [["Balance as per our ledger", RES.L.closing, "", ""]].concat(RES.groups.map(g => [g.label, g.total, g.items.length, g.action]), [["Balance as per the vendor's statement", RES.V.closing, "", ""], ["Difference (vendor - our ledger)", RES.difference, "", ""]]), [62, 16, 10, 60]);
  sheet("Differences", "Every entry that makes the difference", ["Reason", "Date", "Ref no.", "Details", "Effect", "What to do"], [].concat(...RES.groups.map(g => g.items.map(x => [g.label, dt(x.date), x.doc, x.text, x.gap, g.action]))), [56, 13, 18, 60, 14, 56]);
  sheet("Matched", "Matched entries", ["How", "Vendor date", "Vendor ref", "Vendor details", "Vendor amount", "Our date", "Our ref", "Our details", "Our amount", "Difference"], [].concat(...RES.matches.map(m => Array.from({ length: Math.max(m.v.length, m.l.length) }, (_, i) => { const a = m.v[i], b = m.l[i]; return [i ? "" : TYPES[m.type]].concat(a ? [dt(a.date), a.doc, a.text, V.eff(a)] : ["", "", "", ""], b ? [dt(b.date), b.doc, b.text, V.eff(b)] : ["", "", "", ""], [i ? "" : m.diff]); }))), [18, 13, 16, 44, 14, 13, 16, 44, 14, 12]);
  [["Vendor statement", RES.V], ["Our ledger", RES.L]].forEach(([n, s]) => sheet(n, n, ["Date", "Ref no.", "Details", "Invoice", "Payment", "We owe", "Status"], [["", "", "Opening balance", "", "", s.opening, ""]].concat(s.lines.map(x => [dt(x.date), x.doc, x.text, x.dir === "inv" ? x.amt : "", x.dir === "pay" ? x.amt : "", x.balance, x.m ? "Matched" : "Open"])), [13, 18, 64, 14, 14, 14, 10]));
  XLSX.writeFile(wb, v.name.replace(/[^\w\- ]+/g, "") + " reconciliation " + r.from + " to " + r.to + ".xlsx");
}

const me = A.session(); if (me) $("who").textContent = me.name;
route();
