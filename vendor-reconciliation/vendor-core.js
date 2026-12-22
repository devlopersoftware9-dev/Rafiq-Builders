/* Vendor Reconciliation core: reads any vendor statement or ledger layout, then matches the two.
 * Pure functions, no page access, so the same file runs in the browser and in Node tests.
 *
 * Every file becomes a grid (rows of cells), each column gets a role, and the rows become lines:
 *   dir "inv" = we owe the vendor more (invoice, bill), "pay" = we owe less (payment, return).
 *   Balances are "what we owe the vendor": positive = payable.
 * Vendor closing - our closing = opening difference + open vendor lines - open ledger lines + amount differences.
 */
(function (root) {
  "use strict";
  const R = typeof module !== "undefined" && module.exports ? require("../bank-reconciliation/recon-core.js") : root.Recon;
  const r2 = R.r2, days = R.days;
  const cellText = v => v == null ? "" : v instanceof Date ? R.isoDate(v) : String(v).replace(/\s+/g, " ").trim();

  const ROLES = [["", "Ignore"], ["date", "Date"], ["doc", "Invoice / ref no."], ["text", "Details"], ["inv", "Invoice (owe more)"], ["pay", "Payment (owe less)"],
    ["amt", "Amount (one column)"], ["type", "Dr / Cr"], ["bal", "Balance"]];

  /* ------------------------------------------------------------------ values */
  const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  function date(v, order) { // order "mdy" for month first
    if (v instanceof Date || typeof v === "number") return R.isoDate(v);
    let s = cellText(v).replace(/[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm)?Z?$/i, "");
    let m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/); if (m) s = m[2] + "-" + m[1] + "-" + m[3];
    if (order === "mdy") s = s.replace(/^(\d{1,2})([-\/.])(\d{1,2})([-\/.]\d{2,4})$/, "$3$2$1$4");
    const d = R.isoDate(s.replace(/^(\d{1,2})(st|nd|rd|th)\b/i, "$1").replace(/^(\d{1,2})[.\s]+([A-Za-z]{3,})[.\s,]+/, "$1-$2-"));
    return d && +d.slice(5, 7) >= 1 && +d.slice(5, 7) <= 12 && +d.slice(8) >= 1 && +d.slice(8) <= 31 ? d : "";
  }
  const MONEY = /^\(?-?\s*(?:PKR|Rs\.?)?\s*-?[\d,]*\d(?:\.\d+)?\s*\)?\s*(?:\/-|-)?\s*(?:dr|cr)?\.?$/i;
  const isMoney = v => typeof v === "number" || MONEY.test(cellText(v));
  function money(v) { if (typeof v === "number") return r2(v); const s = cellText(v); return isMoney(s) ? R.num(s.replace(/\/-/, "").replace(/\.$/, "")) || 0 : 0; }
  const leadDate = s => { const m = cellText(s).match(/^(\d{1,4}[-\/. ][A-Za-z0-9]{1,9}[-\/. ,]+\d{1,4})\s+(\S.*)$/); return m ? [m[1], m[2]] : null; };

  /* ------------------------------------------------------------------ columns */
  function headRole(h, side) {
    h = cellText(h).toLowerCase(); if (!h || h.length > 40) return "";
    if (/\b(qty|quantity|rate|price|discount|tax|gst|due date|weight|unit|s\.? ?no|sr\.?|sl\.?)\b/.test(h) && !/amount/.test(h)) return "";
    if (/balance|\bbal\b|outstanding/.test(h)) return "bal";
    if (/^(dr ?\/ ?cr|cr ?\/ ?dr|dc|d\/c)\.?$/.test(h)) return "type";
    if (/\b(debit|dr)\b/.test(h)) return side === "vendor" ? "inv" : "pay";
    if (/\b(credit|cr)\b/.test(h)) return side === "vendor" ? "pay" : "inv";
    if (/\bdate|\bdated\b/.test(h)) return "date";
    if (/amount|value|\btotal\b|sales?\b|purchases?\b|received|receipts?\b|payments?\b|\bpaid\b/.test(h) && !/\b(no|number|type|mode)\b|#/.test(h)) {
      if (/received|receipt|payment|paid/.test(h)) return "pay";
      if (/invoice|bill|sale|purchase/.test(h)) return "inv";
      return "amt";
    }
    if (/particular|description|detail|narration|remark|item|product|type|mode/.test(h)) return "text";
    if (/\binv|bill|voucher|\bvch|\bdoc|\bref|cheque|\bchq|\bgrn|\bno\b|number|#/.test(h)) return "doc";
    return "";
  }
  function headScore(row, side) {
    const roles = (row || []).map(c => typeof c === "number" || c instanceof Date ? "" : headRole(c, side)).filter(Boolean);
    const set = new Set(roles);
    return set.has("date") || set.has("bal") ? (["inv", "pay", "amt", "bal"].some(x => set.has(x)) ? set.size : 0) : 0;
  }
  // Best guess of the layout: {head: row index or -1, roles: [role per column], order}
  function guess(rows, side) {
    let head = -1, best = 1;
    rows.slice(0, 60).forEach((r, i) => { const s = headScore(r, side); if (s > best) { best = s; head = i; } });
    const data = rows.slice(head + 1, head + 201), ncol = Math.max(0, ...rows.slice(Math.max(head, 0), head + 201).map(r => (r || []).length));
    const roles = Array(ncol).fill("");
    if (head >= 0) rows[head].forEach((c, i) => { roles[i] = headRole(c, side); });
    const count = (c, f) => data.filter(r => r && r[c] != null && f(r[c])).length;
    const isDate = v => typeof v !== "number" && !!(date(v) || date(v, "mdy") || (leadDate(v) && date(leadDate(v)[0])));
    // one column each for date, invoice, payment, balance; a header without values under it does not count
    const only = (k, f) => { const cs = roles.map((x, i) => x === k ? i : -1).filter(i => i >= 0); if (cs.length < 2) return; const keep = cs.slice().sort((a, b) => count(b, f) - count(a, f) || a - b)[0]; cs.forEach(i => { if (i !== keep) roles[i] = ""; }); };
    only("date", isDate); ["inv", "pay", "bal", "amt"].forEach(k => only(k, isMoney)); only("type", v => /^(dr|cr|d|c)/i.test(cellText(v)));
    const dc = roles.indexOf("date");
    if (dc < 0 || !count(dc, v => isDate(v) || typeof v === "number")) {
      let b = -1, n = 0; for (let c = 0; c < ncol; c++) { const k = count(c, isDate); if (k > n) { n = k; b = c; } }
      if (b >= 0) { if (dc >= 0) roles[dc] = ""; roles[b] = "date"; }
    }
    if (roles.includes("inv") || roles.includes("pay")) roles.forEach((x, i) => { if (x === "amt") roles[i] = ""; });
    if (head < 0) { // no headings: last money columns are taken as debit, credit, balance
      const ms = []; for (let c = 0; c < ncol; c++) if (!roles[c] && count(c, v => isMoney(v) && !isDate(v)) > data.length * 0.2) ms.push(c);
      const set = ms.length >= 3 ? (side === "vendor" ? ["inv", "pay", "bal"] : ["pay", "inv", "bal"]) : ms.length === 2 ? ["amt", "bal"] : ["amt"];
      ms.slice(-set.length).forEach((c, i) => { roles[c] = set[i]; });
    }
    if (!roles.includes("text")) { let b = -1, n = 0; for (let c = 0; c < ncol; c++) if (!roles[c]) { const k = data.reduce((s, r) => s + (r && typeof r[c] === "string" && !isMoney(r[c]) ? r[c].length : 0), 0); if (k > n) { n = k; b = c; } } if (b >= 0) roles[b] = "text"; }
    if (head < 0 && !roles.includes("doc")) { const c = roles.findIndex((x, i) => !x && count(i, v => /\d/.test(cellText(v)) && cellText(v).length <= 20) > data.length * 0.6); if (c >= 0) roles[c] = "doc"; }
    // month first only when the values prove it
    const d2 = roles.indexOf("date"); let dm = 0, md = 0;
    if (d2 >= 0) data.forEach(r => { const m = r && cellText(r[d2]).match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}/); if (m) { if (+m[1] > 12) dm++; if (+m[2] > 12) md++; } });
    return { head, roles, order: md && !dm ? "mdy" : "dmy" };
  }
  const headKey = (rows, head) => head >= 0 ? rows[head].map(c => cellText(c).toLowerCase()).join("|") : "none|" + Math.max(0, ...rows.slice(0, 50).map(r => (r || []).length));

  /* ------------------------------------------------------------------ PDF text to grid */
  // items: [{page, x, y, w, str}]. Columns come from the heading line of the table (kept for pages without one).
  function pdfGrid(items, side) {
    let parts = [];
    items.forEach(i => { // some PDFs put a whole line in one text item, with runs of spaces between the cells
      const w = i.w || i.str.length * 5, cw = w / i.str.length, re = /\S+(?: \S+)*/g; let m;
      while ((m = re.exec(i.str))) parts.push({ page: i.page, x: i.x + m.index * cw, r: i.x + (m.index + m[0].length) * cw, y: i.y, str: m[0] });
    });
    // two narrow cells joined into one text ("INV-4102 Bricks"): cut where another column usually starts
    const starts = new Map(); parts.forEach(i => { const k = Math.round(i.x); starts.set(k, (starts.get(k) || 0) + 1); });
    const often = [...starts].filter(([, n]) => n >= Math.max(4, parts.filter(i => isMoney(i.str)).length * 0.1)).map(([x]) => x);
    parts = [].concat(...parts.map(i => { const cw = (i.r - i.x) / i.str.length; let best = null;
      if (i.str.includes(" ") && !date(i.str)) for (const m of i.str.matchAll(/ (?=\S)/g)) { const x = i.x + (m.index + 1) * cw; often.forEach(o => { const d = Math.abs(o - x); if (o > i.x + 8 && d < 6 && (!best || d < best.d)) best = { d, o, at: m.index }; }); }
      return best ? [Object.assign({}, i, { str: i.str.slice(0, best.at), r: best.o - 6 }), Object.assign({}, i, { str: i.str.slice(best.at + 1), x: best.o })] : [i]; }));
    const lines = [];
    [...new Set(parts.map(i => i.page))].sort((a, b) => a - b).forEach(p => {
      const pl = [];
      parts.filter(i => i.page === p).sort((a, b) => b.y - a.y || a.x - b.x).forEach(i => { const l = pl[pl.length - 1]; if (l && Math.abs(l.y - i.y) < 3) l.items.push(i); else pl.push({ y: i.y, items: [i] }); });
      pl.forEach(l => { // words close together are one cell
        const out = [];
        l.items.sort((a, b) => a.x - b.x).forEach(i => { const q = out[out.length - 1], cw = (i.r - i.x) / i.str.length;
          if (q && i.x - q.r < Math.max(cw, 3) * 0.9 && !(isMoney(q.str) && isMoney(i.str))) { q.str += (i.x - q.r > 0.5 ? " " : "") + i.str; q.r = i.r; }
          else out.push(Object.assign({}, i)); });
        l.items = out;
      });
      lines.push(...pl);
    });
    // headings written over two or three lines ("Voucher" / "No") become one line
    const plain = l => !l.items.some(i => isMoney(i.str) || date(i.str) || (leadDate(i.str) && date(leadDate(i.str)[0])) || OPEN.test(i.str) || i.r - i.x > 110);
    let best = 1; lines.forEach(l => { best = Math.max(best, headScore(l.items.map(i => i.str), side)); });
    if (best < 2) return null;
    lines.forEach((l, k) => {
      if (l.gone || headScore(l.items.map(i => i.str), side) < best) return; l.head = true;
      const page = l.items[0].page; let top = l.y, low = l.y; const near = [l];
      for (let j = k - 1; j >= 0 && lines[j].items[0].page === page && lines[j].y - top < 15 && plain(lines[j]); j--) { near.unshift(lines[j]); top = lines[j].y; }
      for (let j = k + 1; j < lines.length && lines[j].items[0].page === page && low - lines[j].y < 15 && plain(lines[j]); j++) { near.push(lines[j]); low = lines[j].y; }
      if (near.length > 3) return;
      const cols = []; near.forEach(n => { n.items.forEach(i => { const c = cols.find(c => Math.min(c.r, i.r) > Math.max(c.x, i.x)); if (c) { c.str += " " + i.str; c.x = Math.min(c.x, i.x); c.r = Math.max(c.r, i.r); } else cols.push(Object.assign({}, i)); }); if (n !== l) n.gone = true; });
      l.items = cols.sort((a, b) => a.x - b.x);
    });
    // how far right the text of each column goes, so short text under a centred heading finds its column
    const reach = new Map(); lines.forEach(l => { if (!l.head && !l.gone) l.items.forEach(i => { const k = Math.round(i.x); if (often.includes(k)) reach.set(k, Math.max(reach.get(k) || 0, i.r)); }); });
    const key = l => l.items.map(i => i.str.toLowerCase()).join("|");
    let C = null, hk = ""; const grid = [], body = [];
    lines.filter(l => !l.gone).forEach(l => {
      if (l.head && (!C || key(l) === hk)) { if (!C) { hk = key(l); body.push({ row: l.items.map(i => i.str), y: l.y, page: 0, own: true }); } C = l.items; return; }
      if (!C) return;
      const row = Array(C.length).fill(null), role = C.map(c => headRole(c.str, side)); let own = false;
      l.items.forEach(i => {
        const right = reach.get(Math.round(i.x)) || i.r, over = C.map((c, k) => ({ k, o: Math.min(c.r, Math.max(right, i.r)) - Math.max(c.x, i.x) }));
        const hit = over.filter(o => o.o > 0); let k;
        if (isMoney(i.str) && !date(i.str)) k = C.map((c, k) => ({ k, d: Math.min(Math.abs(c.r - i.r), Math.abs(c.x - i.x), Math.abs(c.x + c.r - i.x - i.r) / 2) })).sort((a, b) => a.d - b.d)[0].k;
        else if (hit.length) k = hit[0].k;
        else k = over.sort((a, b) => b.o - a.o)[0].k;
        row[k] = row[k] ? row[k] + " " + i.str : i.str;
        if ((isMoney(i.str) && (/inv|pay|amt/.test(role[k]) || (role[k] === "bal" && l.items.some(q => OPEN.test(q.str) || SKIP.test(q.str))))) || date(i.str) || (leadDate(i.str) && date(leadDate(i.str)[0]))) own = true;
      });
      body.push({ row, y: l.y, page: l.items[0].page, own });
    });
    // wrapped details: a line without date or figures belongs to the entry on the side of its nearest line
    const dist = (a, b) => body[b] && body[a] && body[a].page === body[b].page ? Math.abs(body[a].y - body[b].y) : 99;
    const goal = k => { const up = dist(k, k - 1), dn = dist(k, k + 1), cut = body[k].row.some(c => /\w[-\/]$/.test(c || "")), st = up <= dn + (cut ? -3 : 0.5) ? -1 : 1; if (Math.min(up, dn) > 20) return -1;
      let j = k + st, n = 0; while (body[j] && !body[j].own && n++ < 5 && dist(j, j - st) <= 20) j += st; return body[j] && body[j].own && body[j].page === body[k].page ? j : -1; };
    const extra = new Map(); body.forEach((x, k) => { if (x.own) return; const g = goal(k); if (g >= 0) { if (!extra.has(g)) extra.set(g, []); extra.get(g).push(k); } });
    body.forEach((x, k) => { if (!x.own) return; const all = (extra.get(k) || []).concat([k]).sort((a, b) => a - b);
      grid.push(x.row.map((_, c) => all.map(j => body[j].row[c]).filter(Boolean).join(" ").replace(/(\w[-\/]) (?=\d)/g, "$1") || null)); });
    return grid;
  }

  // CSV or tab separated text (for example the table Claude gives back)
  function parseText(t) {
    t = String(t || "").replace(/\r/g, ""); const f = t.match(/```[^\n]*\n([\s\S]*?)```/); if (f) t = f[1];
    t = t.trim(); if (!t) return [];
    if (/^\s*\|/m.test(t)) return t.split("\n").filter(l => /^\s*\|/.test(l) && !/^[\s|:\-]+$/.test(l)).map(l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
    const sep = t.split("\n")[0].includes("\t") ? "\t" : ","; const rows = [[]]; let cur = "", q = false;
    for (let i = 0; i < t.length; i++) { const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"' && !cur.trim()) { q = true; cur = ""; }
      else if (c === sep) { rows[rows.length - 1].push(cur.trim()); cur = ""; }
      else if (c === "\n") { rows[rows.length - 1].push(cur.trim()); cur = ""; rows.push([]); }
      else cur += c; }
    rows[rows.length - 1].push(cur.trim()); return rows;
  }

  /* ------------------------------------------------------------------ grid to lines */
  const OPEN = /opening\s*bal|\bbalance\s*(b\/?f|b\/d|forward)|brought\s*forward|previous\s*balance|\bb\/f\b/i;
  const SKIP = /^\W*(grand\s*|sub\s*|page\s*)?totals?\b|closing\s*bal|balance\s*c\/?[fd]|carried\s*forward|end of (report|statement)/i;
  function toLines(rows, map) {
    const col = k => map.roles.map((x, i) => x === k ? i : -1).filter(i => i >= 0);
    const one = k => { const c = col(k); return c.length ? c[0] : -1; };
    const cd = one("date"), ci = one("inv"), cp = one("pay"), ca = one("amt"), ct = one("type"), cb = one("bal"), docs = col("doc"), texts = col("text");
    if (cd < 0) throw new Error("Choose which column has the date.");
    if (ci < 0 && cp < 0 && ca < 0) throw new Error("Choose which column has the amounts.");
    let raw = [], skipped = 0, opening = null, last = null, lastDate = "";
    rows.slice(map.head + 1).forEach(r => {
      if (!r || !r.some(c => cellText(c))) return;
      let dv = r[cd], extra = "";
      let d = date(dv, map.order); if (!d) { const s = leadDate(dv); if (s && date(s[0], map.order)) { d = date(s[0], map.order); extra = s[1]; } }
      const text = [extra].concat(texts.map(c => cellText(r[c]))).filter(Boolean).join(" · "), doc = docs.map(c => cellText(r[c])).filter(Boolean).join(" / ");
      const all = r.map(cellText).filter(Boolean).join(" ");
      let e = 0;
      if (ca >= 0) { e = money(r[ca]); const t = ct >= 0 ? cellText(r[ct]) : (cellText(r[ca]).match(/(dr|cr)\.?$/i) || [""])[0];
        if (/^c/i.test(t)) e = (map.side === "vendor" ? -1 : 1) * Math.abs(e); else if (/^d/i.test(t)) e = (map.side === "vendor" ? 1 : -1) * Math.abs(e); }
      else e = r2((ci >= 0 ? money(r[ci]) : 0) - (cp >= 0 ? money(r[cp]) : 0));
      const bal = cb >= 0 && cellText(r[cb]) && isMoney(r[cb]) ? money(r[cb]) : null;
      if (OPEN.test(all)) { if (!raw.length && opening == null) opening = bal != null ? { bal } : { e }; last = null; return; }
      if (SKIP.test(text || all) || SKIP.test(cellText(dv))) { last = null; return; }
      if (!e) { if (!d && last && !doc && text && bal == null && last.more < 3) { last.text = (last.text + " " + text).trim(); last.more++; } return; }
      if (!d) { if (!(text || doc)) return; if (!lastDate || cellText(dv)) { skipped++; return; } d = lastDate; } // the date is often shown only once a day
      lastDate = d; last = { date: d, text, doc, e, bal, more: 0 }; raw.push(last);
    });
    if (!raw.length) throw new Error("No entries were found with these columns. Check the date and amount columns.");
    let newestFirst = raw[0].date > raw[raw.length - 1].date; if (newestFirst) raw.reverse();
    // does the printed balance go up with an invoice, or down?
    let up = 0, down = 0;
    for (let i = 1; i < raw.length; i++) { const a = raw[i - 1].bal, b = raw[i].bal; if (a == null || b == null) continue; if (Math.abs(b - a - raw[i].e) < 0.02) up++; if (Math.abs(b - a + raw[i].e) < 0.02) down++; }
    let sgn = down > up ? -1 : 1;
    if (!up && !down && opening && opening.bal != null && raw[0].bal != null && Math.abs(raw[0].bal - opening.bal + raw[0].e) < 0.02) sgn = -1;
    let op = opening ? (opening.bal != null ? sgn * opening.bal : opening.e) : raw[0].bal != null ? r2(sgn * raw[0].bal - raw[0].e) : 0;
    const hasBal = raw.some(x => x.bal != null);
    let bal = op = r2(op); const breaks = [];
    const lines = raw.map((x, i) => {
      bal = r2(bal + x.e); if (x.bal != null && Math.abs(sgn * x.bal - bal) > 0.02) { breaks.push({ n: i + 1, date: x.date }); bal = r2(sgn * x.bal); }
      return { date: x.date, text: x.text, doc: x.doc, dir: x.e > 0 ? "inv" : "pay", amt: Math.abs(x.e) };
    });
    return { opening: op, openingFound: !!opening || hasBal, hasBal, skipped, breaks, lines: lines.map((l, i) => ({ l, i })).sort((a, b) => a.l.date < b.l.date ? -1 : a.l.date > b.l.date ? 1 : a.i - b.i).map(x => x.l) };
  }

  /* ------------------------------------------------------------------ our GL with every account in one file */
  function glChoices(rows) { // rows from Recon.glAll
    const m = new Map();
    rows.forEach(r => { const k = r.code + "|" + r.sub; if (!m.has(k)) m.set(k, { key: k, label: [r.subName, r.desc].filter(Boolean).join(" · ") + " (" + [r.code, r.sub].filter(Boolean).join(" / ") + ")", name: r.subName || r.desc, n: 0 }); m.get(k).n++; });
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  const words = s => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^(the|and|pvt|ltd|private|limited|traders|company|sons)$/.test(w));
  function likeName(a, b) { const x = words(a), y = words(b); return x.length ? x.filter(w => y.includes(w)).length / x.length : 0; }
  function glLines(rows, key) {
    const byDoc = new Map(); rows.forEach(r => { if (!byDoc.has(r.doc)) byDoc.set(r.doc, []); byDoc.get(r.doc).push(r); });
    const lines = rows.filter(r => r.code + "|" + r.sub === key && r2(r.dr - r.cr)).map(r => {
      const heads = [...new Set((byDoc.get(r.doc) || []).filter(x => x !== r && x.code !== r.code).map(x => x.desc).filter(Boolean))].slice(0, 2).join(", "), e = r2(r.cr - r.dr);
      return { date: r.date, text: [r.nar, heads].filter(Boolean).join(" · "), doc: r.doc, dir: e > 0 ? "inv" : "pay", amt: Math.abs(e) };
    }).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    if (!lines.length) throw new Error("This account has no entries in the file.");
    return { opening: 0, openingFound: false, hasBal: false, breaks: [], lines };
  }

  /* ------------------------------------------------------------------ matching */
  const eff = l => l.dir === "inv" ? l.amt : -l.amt;
  function swap(s) { s.opening = r2(-s.opening); s.lines.forEach(l => { l.dir = l.dir === "inv" ? "pay" : "inv"; }); return s; }
  // Dates both files are compared for: the vendor's dates, widened to our entries of the same first and last month.
  function period(v, l) {
    const a = v.lines, b = l.lines, vf = a[0].date, vt = a[a.length - 1].date;
    const inF = b.filter(x => x.date.slice(0, 7) === vf.slice(0, 7)), inT = b.filter(x => x.date.slice(0, 7) === vt.slice(0, 7));
    return { from: inF.length && inF[0].date < vf ? inF[0].date : vf, to: inT.length && inT[inT.length - 1].date > vt ? inT[inT.length - 1].date : vt };
  }
  function cut(s, side, from, to) {
    let op = s.opening, before = 0, after = 0; const keep = [], seen = {};
    s.lines.forEach(l => { if (from && l.date < from) { op += eff(l); before++; } else if (to && l.date > to) after++; else {
      const k = [l.date, l.dir, l.amt, l.doc, l.text.slice(0, 40)].join("|"); seen[k] = (seen[k] || 0) + 1;
      keep.push(Object.assign({}, l, { side, id: side[0] + (keep.length + 1), sig: k + "|" + seen[k] })); } });
    op = r2(op); let bal = op; keep.forEach(l => { bal = r2(bal + eff(l)); l.balance = bal; });
    return { opening: op, closing: bal, lines: keep, before, after };
  }
  const refs = l => { // invoice numbers in the reference, or marked as one in the details
    const out = new Set(), add = t => { const m = String(t).match(/\d+/g); if (m) { const n = m.sort((a, b) => b.length - a.length)[0].replace(/^0+/, ""); if (n.length >= 2) out.add(n); } };
    String(l.doc || "").split(/[\s,;]+|\s\/\s/).forEach(add);
    (String(l.text || "").match(/\b(?:inv(?:oice)?|bill|ch(?:e?que|q)|ref|grn|dc)\b[\s.:#\-]*(?:no|number)?[\s.:#\-]*[A-Z]{0,5}[-\/]?\d[\w\-\/]*/gi) || []).forEach(add);
    return out;
  };
  // opts: {from, to, manual: [{v: [sig], l: [sig]}], split: [key]} ; split = automatic matches the user undid
  function reconcile(vs, ls, opts) {
    opts = opts || {};
    const V = cut(vs, "vendor", opts.from, opts.to), L = cut(ls, "ledger", opts.from, opts.to), split = new Set(opts.split || []);
    const matches = [], free = x => !x.m, sum = a => r2(a.reduce((s, x) => s + eff(x), 0));
    V.lines.concat(L.lines).forEach(x => { x.refs = refs(x); });
    const common = (a, b) => { for (const x of a.refs) if (b.refs.has(x)) return x; return ""; };
    const link = (v, l, type, note) => {
      const key = v.map(x => x.sig).join("+") + "=" + l.map(x => x.sig).join("+"); if (type !== "manual" && split.has(key)) return false;
      const m = { id: "M" + (matches.length + 1), key, type, v, l, diff: r2(sum(v) - sum(l)), note: note || "" }; v.concat(l).forEach(x => { x.m = m.id; }); matches.push(m); return true;
    };
    (opts.manual || []).forEach(m => { const v = V.lines.filter(x => free(x) && m.v.includes(x.sig)), l = L.lines.filter(x => free(x) && m.l.includes(x.sig)); if (v.length === m.v.length && l.length === m.l.length) link(v, l, "manual"); });
    const pairs = (ok, type) => {
      const c = [];
      V.lines.filter(free).forEach(v => L.lines.filter(free).forEach(l => { if (v.dir !== l.dir) return; const g = Math.abs(days(v.date, l.date)), k = ok(v, l, g); if (k) c.push({ v, l, g }); }));
      c.sort((a, b) => a.g - b.g); c.forEach(x => { if (free(x.v) && free(x.l)) link([x.v], [x.l], typeof type === "function" ? type(x) : type); });
    };
    const same = (a, b) => Math.abs(a.amt - b.amt) < 0.01;
    pairs((v, l) => same(v, l) && common(v, l), "ref");
    // several lines with one invoice number = one line on the other side
    const byRef = (A, B, flip) => A.filter(free).forEach(a => { if (!free(a)) return; for (const r of a.refs) {
      const g = B.filter(b => free(b) && b.dir === a.dir && b.refs.has(r)); if (g.length > 1 && Math.abs(sum(g) - eff(a)) < 0.01 && (flip ? link(g, [a], "group", "Same invoice no.") : link([a], g, "group", "Same invoice no."))) return; } });
    byRef(V.lines, L.lines, false); byRef(L.lines, V.lines, true);
    pairs((v, l, g) => same(v, l) && g <= 7, x => x.g ? "date" : "exact");
    pairs((v, l) => common(v, l) && Math.abs(v.amt - l.amt) <= Math.max(v.amt, l.amt) * 0.5, "amount");
    pairs((v, l, g) => same(v, l) && g <= 45, "date");
    // 2 or 3 lines within 3 days that add up exactly
    const add = (A, B, flip) => A.filter(free).forEach(a => {
      const pool = B.filter(b => free(b) && b.dir === a.dir && b.amt < a.amt && Math.abs(days(a.date, b.date)) <= 3).slice(0, 25); let hit = null;
      for (let i = 0; i < pool.length && !hit; i++) for (let j = i + 1; j < pool.length && !hit; j++) { const s = pool[i].amt + pool[j].amt; if (Math.abs(s - a.amt) < 0.01) hit = [pool[i], pool[j]]; else if (s < a.amt) for (let k = j + 1; k < pool.length; k++) if (Math.abs(s + pool[k].amt - a.amt) < 0.01) { hit = [pool[i], pool[j], pool[k]]; break; } }
      if (hit) flip ? link(hit, [a], "group", "Amounts add up, please check") : link([a], hit, "group", "Amounts add up, please check");
    });
    add(V.lines, L.lines, false); add(L.lines, V.lines, true);

    const openV = V.lines.filter(free), openL = L.lines.filter(free), diffs = matches.filter(m => Math.abs(m.diff) > 0.009);
    const groups = [], grp = (key, label, action, items, total) => { if (items.length) groups.push({ key, label, action, items, total: r2(total) }); };
    const openDiff = r2(V.opening - L.opening);
    if (Math.abs(openDiff) > 0.009) grp("open", "Opening balance difference", "Compare the earlier period, or correct the opening balances above", [{ side: "", date: opts.from || "", text: "Vendor " + V.opening + ", our ledger " + L.opening, doc: "", gap: openDiff }], openDiff);
    const g = (key, label, action, arr, s) => grp(key, label, action, arr.map(x => Object.assign(x, { gap: r2(s * eff(x)) })), s * sum(arr));
    g("vinv", "Invoice from the vendor, not in our ledger", "Get the invoice and book it", openV.filter(x => x.dir === "inv"), 1);
    g("lpay", "Payment in our ledger, not in the vendor's statement", "Ask the vendor to enter it; send the payment proof", openL.filter(x => x.dir === "pay"), -1);
    g("vpay", "Payment or return in the vendor's statement, not in our ledger", "Find the payment or return and book it", openV.filter(x => x.dir === "pay"), 1);
    g("linv", "Invoice in our ledger, not in the vendor's statement", "Check for a duplicate or wrong vendor; ask the vendor", openL.filter(x => x.dir === "inv"), -1);
    grp("diff", "Same entry, different amount", "Check the invoice and correct the wrong side", diffs.map(m => ({ side: "both", date: m.v[0].date, text: "Vendor " + r2(Math.abs(sum(m.v))) + ", our ledger " + r2(Math.abs(sum(m.l))) + " · " + (m.v[0].text || m.l[0].text), doc: m.v[0].doc || m.l[0].doc, gap: m.diff })), diffs.reduce((s, m) => s + m.diff, 0));
    const difference = r2(V.closing - L.closing), unexplained = r2(difference - groups.reduce((s, x) => s + x.total, 0));
    // if invoices and payments are the wrong way round in one file, far more amounts agree crosswise
    const cnt = f => { const m = new Map(); L.lines.forEach(x => { const k = f(x.dir) + x.amt; m.set(k, (m.get(k) || 0) + 1); }); let n = 0; V.lines.forEach(x => { const k = x.dir + x.amt; if (m.get(k)) { n++; m.set(k, m.get(k) - 1); } }); return n; };
    const straight = cnt(d => d), crossed = cnt(d => d === "inv" ? "pay" : "inv");
    return { V, L, matches, openV, openL, groups, difference, unexplained, looksSwapped: crossed >= 3 && crossed > straight * 2 };
  }

  const API = { ROLES, date, money, isMoney, cellText, guess, headKey, pdfGrid, parseText, toLines, glChoices, likeName, glLines, swap, period, cut, eff, reconcile };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.VendorRecon = API;
})(typeof window !== "undefined" ? window : globalThis);
