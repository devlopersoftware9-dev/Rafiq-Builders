/* Bank Reconciliation core: statement and ledger readers, matching, BRS and JV booking.
 * Pure functions, no page access, so the same file runs in the browser and in Node tests.
 * Amounts are whole-paisa safe: everything is rounded to 2 decimals.
 *
 * Sides and signs
 *   Bank line:   dir "in" = credit (money into the bank), "out" = debit.
 *   Ledger line: dir "in" = debit (receipt),               "out" = credit (payment).
 *   gap(item)  = effect on (Bank balance - Ledger balance):
 *                bank in +amt, bank out -amt, ledger in -amt, ledger out +amt.
 *   For any period: BankClose - LedgerClose = sum of gap() of every unmatched item
 *   (current lines + brought forward items + opening difference). "Unexplained" must be 0.
 */
(function (root) {
  "use strict";
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, "0");

  function dmy(s) { // "03-Aug-2026" or "03/08/2026" -> "2026-08-03"
    s = String(s || "").trim();
    let m = s.match(/^(\d{1,2})[-\s\/]([A-Za-z]{3})[A-Za-z]*[-\s\/,]+(\d{2,4})$/);
    if (m && MON[m[2].toLowerCase()]) return fy(m[3]) + "-" + pad(MON[m[2].toLowerCase()]) + "-" + pad(m[1]);
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);
    if (m) return fy(m[3]) + "-" + pad(m[2]) + "-" + pad(m[1]);
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    return "";
  }
  function fy(y) { y = +y; return y < 100 ? 2000 + y : y; }
  function isoDate(v) {
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + "-" + pad(v.getMonth() + 1) + "-" + pad(v.getDate());
    if (typeof v === "number" && v > 20000 && v < 80000) { // Excel serial date
      const d = new Date(Math.round((v - 25569) * 86400000)); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
    }
    return dmy(v);
  }
  function num(v) {
    if (typeof v === "number") return r2(v);
    let s = String(v == null ? "" : v).replace(/PKR|Rs\.?/gi, "").replace(/,/g, "").trim();
    if (!s || s === "-") return 0;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/(Dr|-)$/i.test(s)) { neg = true; s = s.replace(/(Dr|-)$/i, ""); }
    s = s.replace(/Cr$/i, "");
    const n = parseFloat(s);
    return isNaN(n) ? NaN : r2(neg ? -n : n);
  }
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000); // b - a in days
  function fmtDate(iso) { if (!iso) return ""; const [y, m, d] = iso.split("-"); return d + "-" + Object.keys(MON)[+m - 1].replace(/^./, c => c.toUpperCase()) + "-" + y; }

  /* ------------------------------------------------------------------ UBL statement (PDF text items) */
  // items: [{page, x, y, str}] from pdf.js (y grows upwards).
  function parseUBL(items) {
    const meta = { bank: "UBL", accountNumber: "", title: "", iban: "", from: "", to: "" };
    const p1 = items.filter(i => i.page === 1);
    const after = (label, list) => { const i = list.findIndex(t => t.str.trim().startsWith(label)); return i >= 0 ? list[i + 1] && list[i + 1].str.trim() : ""; };
    meta.accountNumber = (after("Account Number", p1) || "").replace(/\s/g, "");
    const per = p1.find(t => /\d{2}-[A-Za-z]{3}-\d{4}\s*-\s*\d{2}-[A-Za-z]{3}-\d{4}/.test(t.str));
    if (per) { const m = per.str.match(/(\d{2}-[A-Za-z]{3}-\d{4})\s*-\s*(\d{2}-[A-Za-z]{3}-\d{4})/); meta.from = dmy(m[1]); meta.to = dmy(m[2]); }
    meta.iban = after("IBAN No", p1) || "";
    const acct = p1.find(t => t.str.trim().startsWith("Account Number"));
    const act = p1.find(t => t.str.trim() === "Activity Summary");
    const titleItem = p1.filter(t => t.x < 120 && acct && act && t.y < acct.y && t.y > act.y).sort((a, b) => b.y - a.y)[0];
    meta.title = titleItem ? titleItem.str.trim() : "";

    const pages = [...new Set(items.map(i => i.page))].sort((a, b) => a - b);
    const tx = []; let opening = null, cur = null;
    for (const p of pages) {
      const its = items.filter(i => i.page === p);
      const hd = its.find(i => i.str.trim() === "DATE");
      if (!hd) continue;
      const hy = hd.y;
      const col = n => { const h = its.find(i => Math.abs(i.y - hy) < 2 && i.str.trim().toUpperCase().startsWith(n)); return h ? h.x : null; };
      const cols = [["date", hd.x], ["text", col("PARTICULARS")], ["inst", col("INST")], ["debit", col("DEBIT")], ["credit", col("CREDIT")], ["balance", col("BALANCE")]]
        .filter(c => c[1] != null).sort((a, b) => a[1] - b[1]);
      const foot = its.filter(i => /^For latest schedule|^UBL website/.test(i.str.trim())).reduce((m, i) => Math.max(m, i.y), 0);
      const body = its.filter(i => i.y < hy - 2 && i.y > foot + 2);
      const lines = [];
      body.sort((a, b) => b.y - a.y || a.x - b.x).forEach(i => {
        const l = lines.find(l => Math.abs(l.y - i.y) < 2.5); if (l) l.items.push(i); else lines.push({ y: i.y, items: [i] });
      });
      for (const l of lines) {
        const cell = {};
        l.items.sort((a, b) => a.x - b.x).forEach(i => {
          let c = cols[0][0]; for (const [n, x] of cols) if (i.x >= x - 6) c = n;
          cell[c] = (cell[c] ? cell[c] + " " : "") + i.str.trim();
        });
        const d = cell.date && dmy(cell.date);
        if (d) {
          const row = { date: d, text: cell.text || "", inst: cell.inst || "", debit: num(cell.debit), credit: num(cell.credit), balance: num(cell.balance), pos: { page: p, top: l.y, low: l.y } };
          if (/Opening Balance/i.test(row.text)) { opening = row.balance; cur = null; continue; }
          cur = row; tx.push(row);
        } else if (cur) {
          if (cell.text) { cur.text += " " + cell.text; if (cur.pos.page === p) cur.pos.low = l.y; }
          if (cell.inst) cur.inst += (cur.inst ? " " : "") + cell.inst;
        }
      }
    }
    const st = finishStatement(meta, opening, tx);
    // where each line is printed; not enumerable, so it is not saved with the statement
    return Object.defineProperty(st, "pos", { value: tx.map(t => t.pos) });
  }

  function finishStatement(meta, opening, tx) {
    const breaks = [];
    if (opening == null && tx.length) opening = r2(tx[0].balance + tx[0].debit - tx[0].credit);
    let bal = opening;
    const lines = tx.map((t, k) => {
      const exp = r2(bal + t.credit - t.debit);
      if (Math.abs(exp - t.balance) > 0.009) breaks.push({ n: k + 1, date: t.date, expected: exp, shown: t.balance });
      bal = t.balance;
      const amt = r2(t.credit || t.debit), dir = t.credit > 0 ? "in" : "out";
      return { id: "B" + (k + 1), side: "bank", n: k + 1, date: t.date, text: t.text.replace(/\s+/g, " ").trim(), inst: t.inst, debit: t.debit, credit: t.credit, balance: t.balance, dir, amt };
    });
    const closing = lines.length ? lines[lines.length - 1].balance : opening;
    if (!meta.from && lines.length) meta.from = lines[0].date;
    if (!meta.to && lines.length) meta.to = lines[lines.length - 1].date;
    return Object.assign(meta, { opening: r2(opening), closing: r2(closing), lines, breaks });
  }

  /* ------------------------------------------------------------------ Ledger (Excel rows) */
  // rows: array of arrays (SheetJS sheet_to_json header:1, cellDates true).
  function parseLedger(rows) {
    const low = v => String(v == null ? "" : v).trim().toLowerCase();
    let hi = rows.findIndex(r => r && r.some(c => low(c) === "debit") && r.some(c => low(c) === "credit"));
    if (hi < 0) throw new Error("Could not find the Debit and Credit columns in the ledger file.");
    const H = rows[hi].map(low);
    const ci = { debit: H.indexOf("debit"), credit: H.indexOf("credit"), balance: H.findIndex(h => h === "balance" || h === "closing balance") };
    const data = rows.slice(hi + 1);
    const ncol = Math.max(...data.slice(0, 50).map(r => (r || []).length), H.length);
    // date column: the one with most date values
    let best = -1, bestN = 0;
    for (let c = 0; c < ncol; c++) { const n = data.slice(0, 60).filter(r => r && isoDate(r[c])).length; if (n > bestN) { bestN = n; best = c; } }
    if (best < 0) throw new Error("Could not find a date column in the ledger file.");
    ci.date = best;
    const used = new Set(Object.values(ci));
    const text = [];
    for (let c = 0; c < ncol; c++) {
      if (used.has(c)) continue;
      const vals = data.slice(0, 80).map(r => r && r[c]).filter(v => v != null && String(v).trim() && typeof v !== "number");
      if (vals.length > 3 && new Set(vals.map(v => String(v).trim())).size === 1) continue; // same in every row (e.g. account code in a GL)
      if (vals.length) text.push({ c, n: vals.length, len: vals.reduce((s, v) => s + String(v).length, 0) / vals.length });
    }
    // doc #: short codes; details: longest text; narration: the rest
    const doc = text.filter(t => t.len < 20).sort((a, b) => b.n - a.n)[0];
    const rest = text.filter(t => t !== doc).sort((a, b) => a.c - b.c);
    const lines = []; let opening = null, k = 0;
    for (const r of data) {
      if (!r) continue;
      const joined = r.map(v => String(v == null ? "" : v)).join(" ");
      if (/grand total|end of report/i.test(joined)) break;
      const d = isoDate(r[ci.date]);
      if (!d) continue;
      const dr = num(r[ci.debit]) || 0, cr = num(r[ci.credit]) || 0, bal = ci.balance >= 0 ? num(r[ci.balance]) : NaN;
      const texts = rest.map(t => String(r[t.c] == null ? "" : r[t.c]).trim()).filter(Boolean);
      if (/opening balance/i.test(joined) && !lines.length) { opening = isNaN(bal) ? r2(dr - cr) : bal; continue; }
      if (!dr && !cr) continue;
      k++;
      lines.push({ id: "L" + k, side: "ledger", n: k, date: d, text: texts[0] || "", narration: texts.slice(1).join(" · "), doc: doc ? String(r[doc.c] == null ? "" : r[doc.c]).trim() : "",
        debit: dr, credit: cr, balance: bal, dir: dr > 0 ? "in" : "out", amt: r2(dr || cr) });
    }
    if (opening == null) opening = lines.length && !isNaN(lines[0].balance) ? r2(lines[0].balance - lines[0].debit + lines[0].credit) : 0;
    const breaks = []; let bal = opening;
    lines.forEach(l => { const e = r2(bal + l.debit - l.credit); if (!isNaN(l.balance) && Math.abs(e - l.balance) > 0.009) breaks.push({ n: l.n, date: l.date, expected: e, shown: l.balance }); bal = isNaN(l.balance) ? e : l.balance; });
    const closing = lines.length ? (isNaN(lines[lines.length - 1].balance) ? bal : lines[lines.length - 1].balance) : opening;
    return { opening: r2(opening), closing: r2(closing), from: lines.length ? lines[0].date : "", to: lines.length ? lines[lines.length - 1].date : "", lines, breaks,
      title: String((rows[0] || []).filter(Boolean).join(" ")).trim() };
  }

  /* ------------------------------------------------------------------ names */
  const STOP = new Set(["muhammad", "mohammad", "muhammed", "mohd", "md", "m", "hafiz", "hafiza", "syed", "sayed", "bibi", "mst", "mrs", "mr", "miss", "d", "o", "s", "w", "of", "the", "and", "at", "by", "bank", "branch", "acct", "ac", "a", "c"]);
  const BANKS = /\b(UBL|HBL|MCB|ABL|BAHL|BAFL|MEEZAN|MEZN|NBP|BOP|SCB|JS|JSBL|SNBL|SONERI|FAYSAL|FBL|ASKARI|AKBL|HMB|HABIB|BIPL|BANK ISLAMI|ALFALAH|EASYPAISA|JAZZCASH|TMB|MMBL|NAYAPAY|SADAPAY|UMBL|KHUSHHALI|SUMMIT|SILK|DIB|AL BARAKA|ZTBL|FWBL|BOK|SINDH)\b.*$/;
  function bankName(t) {
    t = String(t || "").toUpperCase().replace(/\s+/g, " ");
    let m;
    if ((m = t.match(/CASH DEPOSITED BY (.+?) AT /))) return m[1];
    if ((m = t.match(/TRANSFER (?:FROM|TO) (.+?) \(A\/C/))) return m[1];
    if ((m = t.match(/P2P FT (?:FROM|TO) (.+?) ACCT/))) return m[1].replace(BANKS, "").trim();
    if ((m = t.match(/FR(?:OM)?: ?(.+?) BANK/))) return m[1];
    if ((m = t.match(/\b(?:FROM|TO|BY) (.+?)(?: AT | ACCT|$)/))) return m[1];
    return "";
  }
  function ledgerName(l) {
    const t = String(l.text || "") + " " + String(l.narration || "");
    const m = t.match(/S\/D of (.+?)(?: - Class|$)/i);
    const st = t.match(/^\s*\d+-(.+?) S\/D/i);
    return { parent: m ? m[1] : "", student: st ? st[1] : "", all: m ? "" : t };
  }
  function skel(w) { w = w.toLowerCase().replace(/[^a-z]/g, ""); if (!w) return ""; return (w[0] + w.slice(1).replace(/[aeiouyh]/g, "")).replace(/(.)\1+/g, "$1"); }
  function toks(s) { return String(s || "").toLowerCase().split(/[^a-z]+/).filter(w => w && !STOP.has(w)).map(skel).filter(w => w.length > 1); }
  function nameScore(bankText, lg) {
    const a = toks(bankName(bankText)); if (!a.length) return 0;
    const n = ledgerName(lg);
    const best = [n.parent, n.student, n.all].filter(Boolean).map(s => { const b = toks(s); if (!b.length) return 0; const hit = a.filter(x => b.includes(x)).length; return hit / Math.min(a.length, b.length); });
    return best.length ? Math.max(...best) : 0;
  }

  /* ------------------------------------------------------------------ classification and JV heads */
  function classify(it, ctx) {
    const t = String(it.text || "").toUpperCase();
    if (it.side === "bank") {
      if (it.synthetic === "opening") return { cat: "Opening difference", head: "Rounding / Misc Income" };
      if (/CHARGES|FED |EXCISE|W\.?H\.?T|WITHHOLDING|SMS|COMMISSION|SERVICE FEE|ZAKAT/.test(t)) return { cat: "Bank charges", head: "Bank Charges" };
      if (/PROFIT/.test(t) && it.dir === "in") return { cat: "Bank profit", head: "Bank Profit" };
      if (/ROYAL/.test(t)) return { cat: "Transfer between own accounts", head: "Inter-account transfer: " + title(bankName(t) || "Own account") };
      if (it.dir === "out") {
        const d = +it.date.slice(8);
        if (/P2P FT TO|INTERNAL FUNDS|IBFT|FUNDS TRANSFER/.test(t) && d <= 10 && it.amt < 200000) return { cat: "Staff salary", head: "Salary Payable: " + title(bankName(t)) };
        return { cat: "Payment not in ledger", head: "Suspense: " + title(bankName(t) || "payment") };
      }
      if (/CASH DEPOSITED/.test(t)) return { cat: "Receipt not in ledger", head: "Suspense: cash deposit " + title(bankName(t)) };
      return { cat: "Receipt not in ledger", head: "Suspense: receipt " + title(bankName(t)) };
    }
    if (it.synthetic === "diff") return { cat: "Amount difference", head: it.head || "Student fee: " + it.text };
    if (it.dir === "in") return { cat: "Receipt not in bank", head: "Student fee: " + (String(it.text || "").split(" S/D")[0] || it.doc) };
    return { cat: "Payment not in bank", head: "Payee: " + (it.text || it.narration || it.doc) };
  }
  function title(s) { return String(s || "").toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).trim(); }
  const gap = it => (it.side === "bank" ? 1 : -1) * (it.dir === "in" ? 1 : -1) * it.amt;
  const sig = it => [it.side, it.date, it.dir, it.amt, String(it.text || "").slice(0, 40), it.doc || ""].join("|");

  /* ------------------------------------------------------------------ matching */
  // opts: { bf: [items brought forward], openingDiff, decisions: {sig: {action, head, possible:"yes"|"no"}}, window: [-2, 7] }
  function reconcile(stmt, ledger, opts) {
    opts = opts || {};
    const W0 = -3, W1 = 10; // bank date - ledger date allowed
    const dec = opts.decisions || {};
    const B = stmt.lines.map(l => Object.assign({}, l));
    const L = ledger.lines.map(l => Object.assign({}, l));
    (opts.bf || []).forEach((x, i) => { const it = Object.assign({}, x, { id: "F" + (i + 1), bf: true }); (it.side === "bank" ? B : L).push(it); });
    const openingGap = r2(stmt.opening - ledger.opening - (opts.bf || []).reduce((s, x) => s + gap(x), 0));
    if (Math.abs(openingGap) > 0.009) B.push({ id: "O1", side: "bank", synthetic: "opening", date: stmt.from || ledger.from, dir: openingGap > 0 ? "in" : "out", amt: Math.abs(openingGap), text: "Opening balance difference (bank " + stmt.opening + " vs ledger " + ledger.opening + ")" });
    const free = it => !it.m;
    const matches = [];
    const link = (bs, ls, type, extra) => { const m = Object.assign({ id: "M" + (matches.length + 1), type, bank: bs.map(x => x.id), ledger: ls.map(x => x.id) }, extra || {}); bs.concat(ls).forEach(x => x.m = m.id); matches.push(m); return m; };
    const inWin = (b, l, w0, w1) => { const d = days(l.date, b.date); return d >= (w0 == null ? W0 : w0) && d <= (w1 == null ? W1 : w1); };

    // 1) one to one, same amount: best by date gap, then name. Without a name match only a short date gap is allowed here.
    const oneToOne = (w0, w1, needName) => {
      const cand = [];
      B.forEach(b => { if (b.synthetic || !free(b)) return; L.forEach(l => {
        if (!free(l) || b.dir !== l.dir || Math.abs(b.amt - l.amt) > 0.009) return;
        const d = days(l.date, b.date), s = nameScore(b.text, l);
        const ok = s >= 0.5 ? (d >= W0 && d <= W1) : (!needName && d >= w0 && d <= w1);
        if (ok) cand.push({ b, l, d, s, cost: Math.abs(d) + (d < 0 ? 1 : 0) + (1 - s) * 1.5 });
      }); });
      cand.sort((x, y) => x.cost - y.cost || x.b.n - y.b.n);
      cand.forEach(c => { if (free(c.b) && free(c.l)) link([c.b], [c.l], c.d === 0 ? "exact" : "date", { days: c.d, name: r2(c.s) }); });
    };
    oneToOne(-1, 3);

    // 2) one bank = several ledger (family pays for several children), and one ledger = several bank, by name
    const subset = (pool, target, maxN) => {
      pool = pool.slice(0, 18); const n = pool.length; let found = null;
      const rec = (i, sum, pick) => { if (found) return; if (Math.abs(sum - target) < 0.009 && pick.length >= 2) { found = pick.slice(); return; }
        if (i >= n || pick.length >= maxN || sum > target + 0.009) return;
        pick.push(pool[i]); rec(i + 1, sum + pool[i].amt, pick); pick.pop(); rec(i + 1, sum, pick); };
      rec(0, 0, []); return found;
    };
    B.filter(b => free(b) && !b.synthetic).forEach(b => {
      const pool = L.filter(l => free(l) && l.dir === b.dir && l.amt < b.amt && inWin(b, l) && nameScore(b.text, l) >= 0.5).sort((x, y) => Math.abs(days(x.date, b.date)) - Math.abs(days(y.date, b.date)));
      const s = subset(pool, b.amt, 6); if (s) link([b], s, "group", { note: s.length + " ledger entries paid together" });
    });
    L.filter(free).forEach(l => {
      const pool = B.filter(b => free(b) && !b.synthetic && b.dir === l.dir && b.amt < l.amt && inWin(b, l) && nameScore(b.text, l) >= 0.5);
      const s = subset(pool, l.amt, 4); if (s) link(s, [l], "group", { note: s.length + " bank entries for one ledger entry" });
    });
    // same day, no name to go by: 2 or 3 entries that add up exactly (checked by the user)
    B.filter(b => free(b) && !b.synthetic).forEach(b => {
      const pool = L.filter(l => free(l) && l.dir === b.dir && l.amt < b.amt && l.date === b.date);
      const s = subset(pool, b.amt, 3); if (s) link([b], s, "group", { note: s.length + " ledger entries on the same day add up to this amount (no name to confirm)", weak: true });
    });
    L.filter(free).forEach(l => {
      const pool = B.filter(b => free(b) && !b.synthetic && b.dir === l.dir && b.amt < l.amt && b.date === l.date);
      const s = subset(pool, l.amt, 2); if (s) link(s, [l], "group", { note: "2 bank entries on the same day add up to this amount (no name to confirm)", weak: true });
    });
    // same amount, no name, up to 7 days later in the bank
    oneToOne(-2, 7);

    // 4) possible matches: name matches, amount close (user decides)
    const pcand = [];
    B.filter(b => free(b) && !b.synthetic).forEach(b => L.filter(free).forEach(l => {
      if (b.dir !== l.dir || !inWin(b, l, -3, 10)) return;
      const s = nameScore(b.text, l), diff = Math.abs(b.amt - l.amt);
      if (s >= 0.5 && diff <= Math.max(b.amt, l.amt) * 0.15) pcand.push({ b, l, s, diff });
    }));
    pcand.sort((x, y) => y.s - x.s || x.diff - y.diff);
    const extra = [];
    pcand.forEach(c => {
      if (!free(c.b) || !free(c.l)) return;
      const key = "P|" + sig(c.b) + "|" + sig(c.l), d = dec[key] || {};
      if (d.possible === "no") return;
      const m = link([c.b], [c.l], "possible", { key, confirmed: d.possible === "yes", diff: r2(c.b.amt - c.l.amt), days: days(c.l.date, c.b.date), name: r2(c.s) });
      if (m.confirmed) { // the difference stays open as its own item
        const big = c.b.amt > c.l.amt ? c.b : c.l;
        const it = { id: "D" + (extra.length + 1), side: big.side, synthetic: "diff", date: big.date, dir: big.dir, amt: Math.abs(m.diff), text: "Difference: " + (big.side === "bank" ? c.b.text : (c.l.text || c.l.narration)), doc: c.l.doc, pair: m.id };
        extra.push(it);
      }
    });
    extra.forEach(it => (it.side === "bank" ? B : L).push(it));

    // 3) JV booked as one total in the ledger: groups of bank items (same suggested JV) or ledger items (same reversal)
    const groups = suggestGroups(B.filter(free), L.filter(free), dec);
    groups.forEach(g => {
      const tot = r2(g.items.reduce((s, x) => s + x.amt, 0)); if (g.items.length < 2) return;
      const sideDir = g.items[0].dir, isBank = g.items[0].side === "bank";
      const hit = L.find(l => free(l) && (isBank ? l.dir === sideDir : l.dir !== sideDir) && Math.abs(l.amt - tot) < 0.009 && Math.abs(days(g.date, l.date)) <= 40 && !g.items.includes(l));
      if (hit && !isBank && !opts.oldContra) return; // a contra entry: the user confirms it, see below
      if (hit) { if (isBank) link(g.items, [hit], "jv", { note: "Booked by " + (hit.doc || "JV") }); else link([], g.items.concat([hit]), "reversed", { note: "Reversed by " + (hit.doc || "JV") }); }
    });
    // ledger entry reversed one by one in the ledger (same amount, opposite direction)
    // (periods closed before the user had to confirm these keep the result they were closed with)
    if (opts.oldContra) L.filter(free).forEach(l => {
      if (!free(l)) return;
      const r = L.find(x => free(x) && x !== l && x.dir !== l.dir && Math.abs(x.amt - l.amt) < 0.009 && /JV|REVERS/i.test((x.doc || "") + " " + (x.narration || "") + " " + x.text) && days(l.date, x.date) >= 0 && days(l.date, x.date) <= 60);
      if (r) link([], [l, r], "reversed", { note: "Reversed by " + (r.doc || "JV") });
    });

    if (!opts.oldContra) contraPairs(B.filter(b => free(b) && !b.synthetic), L.filter(l => free(l) && !l.synthetic), dec).forEach(c => {
      if (c.bank.concat(c.ledger).every(free)) link(c.bank, c.ledger, "contra", { key: c.key, kind: c.kind, sure: c.sure, days: c.days, confirmed: (dec[c.key] || {}).possible === "yes" });
    });

    // open items + decisions
    const asked = new Map(matches.filter(m => (m.type === "possible" || m.type === "contra") && !m.confirmed).map(m => [m.id, m.type]));
    const open = B.concat(L).filter(it => !it.m || asked.has(it.m));
    const endDate = stmt.to || ledger.to;
    open.forEach(it => {
      const c = classify(it); it.cat = c.cat;
      const d = dec[sig(it)] || {};
      const learned = opts.heads && opts.heads[nameKey(it)];
      it.head = d.head || learned || c.head;
      let def = "jv";
      if (it.side === "ledger") def = (it.dir === "out" || days(it.date, endDate) <= 3) ? "carry" : "reverse";
      if (it.synthetic === "diff") def = "jv";
      it.action = d.action || def;
      if (asked.get(it.m) === "contra") { it.cat = "Contra entry to confirm"; it.action = "carry"; it.check = true; } // already corrected, so no JV is suggested
      it.gap = r2(gap(it));
    });
    const sumGap = open.reduce((s, x) => s + gap(x), 0);
    const unexplained = r2(stmt.closing - ledger.closing - sumGap);
    const effect = it => it.action === "carry" ? 0 : r2(gap(it)); // what a JV does to the ledger balance
    const ledgerAfter = r2(ledger.closing + open.reduce((s, x) => s + effect(x), 0));
    const carry = open.filter(x => x.action === "carry");
    return { B, L, matches, open, groups: suggestGroups(open.filter(x => x.action !== "carry" && x.side === "bank"), open.filter(x => x.action !== "carry" && x.side === "ledger"), dec),
      openingGap, unexplained, ledgerAfter, carry, bankClose: stmt.closing, ledgerClose: ledger.closing, stmt, ledger };
  }
  const nameKey = it => (it.side === "bank" ? bankName(it.text) : ledgerName(it).parent || it.text || "").toUpperCase().replace(/\s+/g, " ").trim();

  /* ------------------------------------------------------------------ contra entries */
  // Entries that cancel or correct each other. They are only suggested; the user confirms each one. Kinds:
  //   ledger: a wrong ledger entry and the later JV that takes it out again (one entry, or all receipts of a day in one JV)
  //   late:   a bank entry and the JV that brought it into this ledger afterwards, more days later than a normal match allows
  //   bank:   a payment that the bank returned
  // sure: "name" (same person or document), "moved" (the JV is with another bank account, or says reversed), "amount" (only the amount agrees)
  function contraPairs(B, L, dec) {
    const txt = x => ((x.doc || "") + " " + (x.text || "") + " " + (x.narration || "")).toUpperCase();
    const isJv = l => /JV|REVERS|RECTIF|CONTRA/.test(txt(l)), HEADS = /SALAR|WAGES|SECURIT|LOAN|ADVANCE|CHARGES|TAX/;
    const moved = l => /REVERS|RECTIF|CONTRA/.test(txt(l)) || (/\b(UBL|HBL|MCB|BOP|BOPT|ABL|BANK|MEEZAN|ALFALAH|AL-HABIB|MOBILINK)\b/.test(txt(l)) && !HEADS.test(txt(l)));
    const words = s => new Set(String(s || "").toUpperCase().match(/[A-Z]{3,}/g) || []), COMMON = /^(MUHAMMAD|MOHAMMAD|MISS|THE|ROYAL|SCHOOL|BOYS|GIRLS|PRIMARY|PRE|HIGHER|SECONDARY|UBL|BANK|FROM|STUDENTS|RECEIVABLE|TUITION|FEE|FEES|SALARIES|WAGES|PAYABLE|TRANSFER|FUNDS|IBFT|RAAST|CASH|DEPOSITED)$/;
    const same = (a, b) => { const A = [...words(a)].filter(w => !COMMON.test(w)), W = words(b); return A.filter(w => W.has(w)).length >= 2; };
    const code = x => (String(x.text || "").match(/\b\d{5}(?=-)/) || [])[0];
    const out = [], eq = (a, b) => Math.abs(a - b) < 0.009;
    const add = (kind, bank, ledger, d, sure) => {
      const key = "C|" + kind + "|" + bank.concat(ledger).map(sig).sort().join("&"), v = (dec[key] || {}).possible;
      if (v !== "no") out.push({ kind, bank, ledger, days: d, sure, key, rank: v === "yes" ? 0 : sure === "name" ? 1 : sure === "moved" ? 2 : 3 });
    };
    const sureOf = (l, x, d) => (l.doc && l.doc === x.doc) || (code(l) && code(l) === code(x)) || same(l.text, x.text) ? "name" : moved(x) ? "moved"
      : d <= 60 && HEADS.test(txt(l)) === HEADS.test(txt(x)) ? "amount" : "";
    L.forEach(x => {
      if (!isJv(x)) return;
      L.forEach(l => { const d = days(l.date, x.date); if (l === x || l.dir === x.dir || !eq(l.amt, x.amt) || d < -3 || d > 92 || (isJv(l) && (d < 0 || (d === 0 && l.n > x.n)))) return;
        const sure = sureOf(l, x, d); if (sure) add("ledger", [], [l, x], d, sure); });
      B.forEach(b => { const d = days(b.date, x.date); if (b.dir !== x.dir || !eq(b.amt, x.amt) || d < 1 || d > 92) return;
        const sure = nameScore(b.text, x) >= 0.5 ? "name" : moved(x) ? "moved" : ""; if (sure) add("late", [b], [x], d, sure); });
    });
    B.forEach(x => B.forEach(b => { const d = days(b.date, x.date); if (b === x || b.dir === x.dir || !eq(b.amt, x.amt) || d < 0 || d > 15 || (d === 0 && b.n > x.n)) return;
      const says = /REVERS|RETURN|REJECT|REFUND/.test(txt(x)), name = same(bankName(b.text), bankName(x.text)); if (says || name) add("bank", [b, x], [], d, name ? "name" : "moved"); }));
    const byDay = new Map(); L.forEach(l => { if (l.dir === "in") byDay.set(l.date, (byDay.get(l.date) || []).concat(l)); });
    byDay.forEach((g, date) => { if (g.length < 2) return; const tot = r2(g.reduce((s, l) => s + l.amt, 0));
      L.forEach(x => { const d = days(date, x.date); if (x.dir === "out" && isJv(x) && eq(x.amt, tot) && d >= -3 && d <= 40 && !HEADS.test(txt(x))) add("ledger", [], g.concat(x), d, moved(x) ? "moved" : "amount"); }); });
    return out.sort((a, b) => a.rank - b.rank || Math.abs(a.days) - Math.abs(b.days));
  }

  // Which open items go into one JV: staff salaries per month, bank charges per month, reversals per date; the rest one JV each.
  function suggestGroups(bankItems, ledgerItems) {
    const map = new Map();
    const add = (k, it, label) => { if (!map.has(k)) map.set(k, { key: k, label, items: [], date: it.date }); const g = map.get(k); g.items.push(it); if (it.date > g.date) g.date = it.date; };
    bankItems.forEach(it => {
      const c = classify(it), mon = it.date.slice(0, 7);
      if (c.cat === "Staff salary") add("sal|" + mon, it, "Staff salaries " + monName(mon));
      else if (c.cat === "Bank charges") add("chg|" + mon, it, "Bank charges " + monName(mon));
      else if (it.synthetic === "opening") add("b|" + it.id, it, "Opening balance difference");
      else add("b|" + it.id, it, c.cat + ": " + title(bankName(it.text) || it.text.slice(0, 30)));
    });
    ledgerItems.forEach(it => {
      if (it.dir === "in" && !it.synthetic) add("rev|" + it.date, it, "Reverse receipts not deposited " + fmtDate(it.date));
      else add("l|" + it.id, it, classify(it).cat + ": " + (it.text || it.doc));
    });
    return [...map.values()];
  }
  function monName(ym) { const [y, m] = ym.split("-"); return Object.keys(MON)[+m - 1].replace(/^./, c => c.toUpperCase()) + "-" + y; }

  /* ------------------------------------------------------------------ JV booking lines */
  // bankHead: the ledger name of this bank account. Returns [{jv, date, head, narration, debit, credit}]
  function jvLines(res, bankHead) {
    const items = res.open.filter(x => x.action !== "carry");
    const groups = suggestGroups(items.filter(x => x.side === "bank"), items.filter(x => x.side === "ledger"));
    groups.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const out = [];
    groups.forEach((g, gi) => {
      const jv = "NEW-JV-" + pad(gi + 1);
      let bankDr = 0;
      g.items.forEach(it => {
        const toBank = gap(it) > 0; // ledger bank balance goes up
        const nar = narration(it);
        if (toBank) out.push({ jv, date: g.date, head: it.head, narration: nar, debit: 0, credit: it.amt, ref: it.id });
        else out.push({ jv, date: g.date, head: it.head, narration: nar, debit: it.amt, credit: 0, ref: it.id });
        bankDr += toBank ? it.amt : -it.amt;
      });
      bankDr = r2(bankDr);
      out.push({ jv, date: g.date, head: bankHead, narration: g.label + (g.items.length > 1 ? " (" + g.items.length + " entries)" : ""), debit: bankDr > 0 ? bankDr : 0, credit: bankDr < 0 ? -bankDr : 0, bank: true });
    });
    return out;
  }
  function narration(it) {
    if (it.synthetic === "opening") return it.text;
    if (it.side === "bank" && /^Salary Payable/.test(it.head || "")) return "Salary paid " + monName(it.date.slice(0, 7)) + " via bank: " + title(bankName(it.text)) + " (" + fmtDate(it.date) + ")";
    if (it.side === "bank") return fmtDate(it.date) + " " + it.text.slice(0, 70);
    if (it.action === "reverse" && it.dir === "in") return "Reverse: fee not deposited in bank " + (it.doc || "") + " " + String(it.text || "").split(" - Class")[0];
    return (it.action === "reverse" ? "Reverse: " : "") + (it.doc ? it.doc + " " : "") + (it.text || it.narration);
  }

  /* ------------------------------------------------------------------ date-wise view */
  function datewise(res) {
    const days_ = new Map();
    const get = d => { if (!days_.has(d)) days_.set(d, { date: d, bIn: 0, bOut: 0, lIn: 0, lOut: 0, bal: null }); return days_.get(d); };
    res.stmt.lines.forEach(l => { const g = get(l.date); g[l.dir === "in" ? "bIn" : "bOut"] += l.amt; g.bal = l.balance; });
    res.ledger.lines.forEach(l => { const g = get(l.date); g[l.dir === "in" ? "lIn" : "lOut"] += l.amt; g.lbal = l.balance; });
    let cum = r2(res.stmt.opening - res.ledger.opening);
    return [...days_.values()].sort((a, b) => a.date < b.date ? -1 : 1).map(g => {
      const net = r2(g.bIn - g.bOut - g.lIn + g.lOut); cum = r2(cum + net);
      return Object.assign(g, { bIn: r2(g.bIn), bOut: r2(g.bOut), lIn: r2(g.lIn), lOut: r2(g.lOut), inDiff: r2(g.bIn - g.lIn), outDiff: r2(g.bOut - g.lOut), net, cum });
    });
  }

  /* ------------------------------------------------------------------ what the difference is made of */
  // Groups of open items with their effect on (bank - ledger), biggest first. Over all open items the
  // group totals add up to the difference (less anything unexplained). filter: optional, picks the items.
  function breakdown(res, filter) {
    const WHY = { "bank|in": "Received in the bank, not in the ledger", "bank|out": "Paid from the bank, not in the ledger",
      "ledger|in": "Receipt in the ledger, not in the bank", "ledger|out": "Payment in the ledger, not in the bank" };
    const GENERIC = /^(Receipt|Payment) not in /;
    const possible = new Set(res.matches.filter(m => m.type === "possible").map(m => m.id));
    const map = new Map();
    res.open.filter(filter || (() => true)).forEach(it => {
      const label = it.synthetic === "opening" ? "Opening balance difference"
        : it.synthetic === "diff" ? "Same payment, different amount (confirmed)"
        : it.check ? "Contra entries, not confirmed yet"
        : possible.has(it.m) ? "Possible matches with a different amount (not decided yet)"
        : WHY[it.side + "|" + it.dir] + (GENERIC.test(it.cat) ? "" : ": " + it.cat);
      if (!map.has(label)) map.set(label, { label, items: [], total: 0 });
      const g = map.get(label); g.items.push(it); g.total += gap(it);
    });
    return [...map.values()].map(g => Object.assign(g, { total: r2(g.total), items: g.items.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0) }))
      .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  }

  /* ------------------------------------------------------------------ comments for the bank statement PDF */
  function contraText(res, m, it) {
    const o = res.B.concat(res.L).filter(x => x !== it && m[x.side].includes(x.id)), one = o.find(x => x.side !== it.side || x.dir !== it.dir) || o[0];
    return "CONTRA ENTRY? " + (m.kind === "late" ? "Booked later: " : m.kind === "bank" ? "Returned by the bank: " : "Cancels with ") + (one.side === "bank" ? "bank " : "ledger ") + fmtDate(one.date) + " " + (one.doc ? one.doc + " " : "") + money(one.amt) + ". Not confirmed yet.";
  }
  // One entry for every statement line that is not matched: {line, kind: "open" | "possible", text}
  function lineComments(res) {
    const find = id => res.L.find(x => x.id === id), out = [];
    res.B.forEach(b => {
      if (b.synthetic || b.bf) return;
      const m = b.m && res.matches.find(x => x.id === b.m);
      if (!m) out.push({ line: b, kind: "open", text: "NOT MATCHED: not in the ledger. " + (/^(Receipt|Payment) not in /.test(b.cat) ? "" : b.cat + ". ") + (b.action === "carry" ? "Carried to the next period." : "Book a JV.") });
      else if (b.check) out.push({ line: b, kind: "possible", text: contraText(res, m, b) });
      else if (m.type === "possible") { const l = find(m.ledger[0]);
        out.push({ line: b, kind: "possible", text: (m.confirmed ? "AMOUNT DIFFERS: " : "NOT MATCHED: maybe ") + "ledger " + fmtDate(l.date) + " " + (l.doc ? l.doc + " " : "") + "has " + money(l.amt) + ", difference " + money(Math.abs(m.diff)) + "." + (m.confirmed ? "" : " Please check.") }); }
    });
    return out;
  }

  // The same for the ledger. Items brought forward from earlier periods come last (bf: true).
  function ledgerComments(res) {
    const out = [];
    res.L.forEach(l => {
      if (l.synthetic) return;
      const m = l.m && res.matches.find(x => x.id === l.m);
      if (!m) out.push({ line: l, bf: !!l.bf, kind: "open", text: "NOT MATCHED: not in the bank statement. " + (l.action === "carry" ? "Carried to the next period." : "Reverse it in the ledger.") });
      else if (l.check) out.push({ line: l, bf: !!l.bf, kind: "possible", text: contraText(res, m, l) });
      else if (m.type === "possible") { const b = res.B.find(x => x.id === m.bank[0]);
        out.push({ line: l, bf: !!l.bf, kind: "possible", text: (m.confirmed ? "AMOUNT DIFFERS: " : "NOT MATCHED: maybe ") + "bank " + fmtDate(b.date) + " has " + money(b.amt) + ", difference " + money(Math.abs(m.diff)) + "." + (m.confirmed ? "" : " Please check.") }); }
    });
    return out;
  }

  // Items that stay open when a period is closed: they are checked again in the next period.
  function carryForward(res) {
    return res.open.map(it => ({ side: it.side, date: it.date, dir: it.dir, amt: it.amt, text: it.text, doc: it.doc || "", narration: it.narration || "", head: it.head,
      synthetic: it.synthetic || "", from: it.from || ((res.stmt.from || "") + " to " + (res.stmt.to || "")) }));
  }



  /* ------------------------------------------------------------------ school GL (all accounts, Dr/Cr, may run over several sheets) */
  // sheets: [rows, rows, ...]. Columns found by name: Document No., Trans Date, Account Code, Account Desc, Subs. Code, SubsideryName, Dr, Cr.
  // A sheet without its own header row uses the columns of the sheet before it.
  function glColumns(r) {
    const low = (r || []).map(v => String(v == null ? "" : v).trim().toLowerCase().replace(/[.\s]+/g, " ").trim());
    const f = (...names) => low.findIndex(h => names.some(n => h === n || h.startsWith(n)));
    const c = { doc: f("document no", "doc no", "voucher"), date: f("trans date", "date"), code: f("account code"), desc: f("account desc", "account name"),
      sub: f("subs code", "sub code"), subName: f("subsideryname", "subsidiaryname", "subsidiary name", "subsidery name"), dr: f("dr", "debit"), cr: f("cr", "credit"), nar: f("narration", "description", "remarks") };
    return c.code >= 0 && c.dr >= 0 && c.cr >= 0 && c.date >= 0 ? c : null;
  }
  function glAll(sheets) {
    let cols = null; const out = [];
    sheets.forEach(rows => { let start = 0;
      const hi = rows.slice(0, 15).findIndex(r => glColumns(r)); if (hi >= 0) { cols = glColumns(rows[hi]); start = hi + 1; }
      if (!cols) return;
      for (let i = start; i < rows.length; i++) { const r = rows[i]; if (!r) continue; const d = isoDate(r[cols.date]); if (!d) continue;
        out.push({ doc: String(r[cols.doc] == null ? "" : r[cols.doc]).trim(), date: d, code: String(r[cols.code] == null ? "" : r[cols.code]).trim(), desc: cols.desc >= 0 ? String(r[cols.desc] || "").trim() : "",
          sub: cols.sub >= 0 && r[cols.sub] != null ? String(r[cols.sub]).trim() : "", subName: cols.subName >= 0 ? String(r[cols.subName] || "").trim() : "", nar: cols.nar >= 0 ? String(r[cols.nar] || "").trim() : "",
          dr: num(r[cols.dr]) || 0, cr: num(r[cols.cr]) || 0 }); } });
    if (!cols) throw new Error("Could not find the GL columns (Account Code, Trans Date, Dr, Cr).");
    return out;
  }
  // Bank-like accounts in the GL, to choose from.
  function glAccounts(rows) {
    const m = new Map(); rows.forEach(r => { const k = r.code; if (!m.has(k)) m.set(k, { code: k, desc: r.desc, n: 0 }); m.get(k).n++; });
    return [...m.values()].sort((a, b) => a.code < b.code ? -1 : 1);
  }
  function parseGL(rows, code, opening) {
    code = String(code || "").trim();
    const byDoc = new Map(); rows.forEach(r => { if (!byDoc.has(r.doc)) byDoc.set(r.doc, []); byDoc.get(r.doc).push(r); });
    const mine = rows.filter(r => r.code === code && (r.dr || r.cr));
    const lines = mine.map((r, k) => {
      const other = (byDoc.get(r.doc) || []).filter(x => x !== r && x.code !== code);
      const who = [...new Set(other.concat([r]).filter(x => x.subName).map(x => (x.sub ? x.sub.padStart(5, "0") + "-" : "") + x.subName))].slice(0, 3).join(", ");
      const heads = [...new Set(other.map(x => x.desc).filter(Boolean))].slice(0, 2).join(", ");
      return { id: "L" + (k + 1), side: "ledger", n: k + 1, date: r.date, text: who || heads, narration: [r.nar, heads].filter(Boolean).join(" · "), doc: r.doc,
        debit: r.dr, credit: r.cr, balance: NaN, dir: r.dr > 0 ? "in" : "out", amt: r2(r.dr || r.cr) };
    }).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    let bal = r2(opening || 0); lines.forEach((l, k) => { l.id = "L" + (k + 1); l.n = k + 1; bal = r2(bal + l.debit - l.credit); l.balance = bal; });
    return { opening: r2(opening || 0), closing: bal, lines, breaks: [], from: lines.length ? lines[0].date : "", to: lines.length ? lines[lines.length - 1].date : "", title: code + " " + (mine[0] ? mine[0].desc : "") };
  }

  /* ------------------------------------------------------------------ folder mode helpers */
  // Join several statements of one account into one, in date order. startBalance: the last closing (or null).
  // Returns {stmt, used:[i...], error}
  const money = n => (+n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  function chainStatements(list, startBalance, afterDate) {
    const seen = new Set();
    let cands = list.map((s, i) => Object.assign({ i }, s)).filter(s => {
      const k = s.from + "|" + s.to + "|" + s.opening + "|" + s.closing; if (seen.has(k)) return false; seen.add(k); return true; })
      .filter(s => !afterDate || s.to > afterDate)
      .map(s => { // a statement that starts before the last closing date: use only the part after it
        if (!afterDate || s.from > afterDate) return s;
        const before = s.lines.filter(l => l.date <= afterDate), rest = s.lines.filter(l => l.date > afterDate);
        if (!rest.length) return null;
        const op = before.length ? before[before.length - 1].balance : s.opening;
        return Object.assign({}, s, { from: afterDate, opening: op, lines: rest, breaks: (s.breaks || []).filter(b => b.date > afterDate), sliced: true });
      }).filter(Boolean)
      .sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1);
    if (!cands.length) return { error: afterDate ? "No statement in the folder for this account after " + fmtDate(afterDate) + "." : "No statement in the folder for this account." };
    let bal = startBalance, chain = [];
    if (bal == null) { chain.push(cands[0]); bal = cands[0].closing; cands = cands.slice(1); }
    for (;;) {
      const nx = cands.find(s => Math.abs(s.opening - bal) < 0.01 && (!chain.length || s.from >= chain[chain.length - 1].to));
      if (!nx) break;
      chain.push(nx); bal = nx.closing; cands = cands.filter(s => s !== nx);
    }
    if (!chain.length) {
      const f = cands[0];
      return { error: "The statements in the folder do not continue from the last closing balance " + money(startBalance) + ". The earliest one opens with " + money(f.opening) + " on " + fmtDate(f.from) + ". A statement may be missing." };
    }
    const lines = [].concat(...chain.map(s => s.lines.map(l => Object.assign({}, l))));
    lines.forEach((l, k) => { l.id = "B" + (k + 1); l.n = k + 1; });
    const first = chain[0], last = chain[chain.length - 1];
    const later = cands.filter(s => s.from > last.to);
    return { used: chain.map(s => s.i), notJoined: later.length, stmt: Object.assign({}, first, { from: first.from, to: last.to, opening: first.opening, closing: last.closing, lines,
      breaks: [].concat(...chain.map(s => s.breaks || [])) }) };
  }

  // Month-wise period from any set of statements of one account (overlapping, long or short).
  // afterDate: last closed date (the month starts the day after). startBalance: bank balance at the end of afterDate.
  // Without a closed period, the month of the earliest statement is used.
  function addDays(iso, n) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function monthEnd(iso) { const d = new Date(iso.slice(0, 7) + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); }
  function buildMonth(list, startBalance, afterDate) {
    list = list.filter(s => s.from && s.to);
    if (!list.length) return { error: "No statement in the folder for this account." };
    let cur = afterDate, bal = startBalance;
    if (!cur) { const first = list.slice().sort((a, b) => a.from < b.from ? -1 : 1)[0]; cur = addDays(first.from, -1); bal = first.opening; }
    const start = addDays(cur, 1); let end = monthEnd(start); if (end === start) end = monthEnd(addDays(start, 1));
    const used = [], lines = [];
    while (cur < end) {
      const next = addDays(cur, 1);
      const cov = list.filter(s => s.from <= next && s.to >= next).sort((a, b) => a.to > b.to ? -1 : a.to < b.to ? 1 : 0);
      if (!cov.length) {
        const latest = list.reduce((m, s) => s.to > m ? s.to : m, "");
        return { error: latest < next ? `The statements for this account go up to ${fmtDate(latest)}. To make the ${monName(start.slice(0, 7))} reconciliation, put a statement in the folder that runs to at least ${fmtDate(end)}.`
          : `No statement covers ${fmtDate(next)}. A statement for the days from ${fmtDate(next)} is missing.`, month: start };
      }
      // the statement whose balance at the end of "cur" agrees with ours
      const balAt = s => { const b = s.lines.filter(l => l.date <= cur); return b.length ? b[b.length - 1].balance : s.opening; };
      const s = cov.find(x => Math.abs(balAt(x) - bal) < 0.01);
      if (!s) return { error: `The statements do not agree with the last closing balance ${money(bal)} on ${fmtDate(cur)}: ` + cov.map(x => (x.file || "statement") + " shows " + money(balAt(x))).join(", ") + ".", month: start };
      const upto = s.to < end ? s.to : end;
      const part = s.lines.filter(l => l.date > cur && l.date <= upto);
      part.forEach(l => lines.push(Object.assign({}, l)));
      if (part.length) bal = part[part.length - 1].balance;
      if (!used.includes(s)) used.push(s);
      cur = upto;
    }
    lines.forEach((l, k) => { l.id = "B" + (k + 1); l.n = k + 1; });
    const base = used[0];
    const breaks = []; let b = startBalance == null ? (base.lines.filter(l => l.date <= addDays(start, -1)).pop() || { balance: base.opening }).balance : startBalance;
    const opening = b;
    lines.forEach(l => { const e = r2(b + l.credit - l.debit); if (Math.abs(e - l.balance) > 0.009) breaks.push({ n: l.n, date: l.date, expected: e, shown: l.balance }); b = l.balance; });
    return { used: used.map(u => list.indexOf(u)), stmt: Object.assign({}, base, { from: start, to: end, opening: r2(opening), closing: r2(bal), lines, breaks }) };
  }
  // Ledger entries after afterDate (exclusive) up to toDate (inclusive). Opening = balance just before.
  function cutLedger(lg, afterDate, toDate) {
    let bal = lg.opening; const before = [], keep = [];
    lg.lines.forEach(l => { if (afterDate && l.date <= afterDate) { before.push(l); bal = r2(bal + l.debit - l.credit); } else if (!toDate || l.date <= toDate) keep.push(Object.assign({}, l)); });
    const later = lg.lines.length - before.length - keep.length;
    let b = bal; keep.forEach((l, k) => { l.id = "L" + (k + 1); l.n = k + 1; b = r2(b + l.debit - l.credit); l.balance = b; });
    return Object.assign({}, lg, { opening: r2(bal), closing: r2(b), lines: keep, from: keep.length ? keep[0].date : "", to: keep.length ? keep[keep.length - 1].date : "", breaks: [], later });
  }
  // GL with many accounts: keep the header and the rows of one account (code or name in any text cell).
  function glRows(rows, code) {
    const c = String(code || "").trim().toLowerCase(); if (!c) return rows;
    const low = v => String(v == null ? "" : v).trim().toLowerCase();
    const hi = rows.findIndex(r => r && r.some(x => low(x) === "debit") && r.some(x => low(x) === "credit"));
    const hit = r => r && r.some(x => { const t = low(x); return t === c || t.startsWith(c + " ") || t.startsWith(c + "-") || t.startsWith(c + ":") || t.endsWith(" " + c); });
    return rows.slice(0, hi + 1).concat(rows.slice(hi + 1).filter(hit));
  }

  /* ------------------------------------------------------------------ what a new ledger (or statement) corrected */
  // before, after: results of reconcile for the same period. Returns
  // {before, after: {bank, ledger, diff, open}, fixed: [{side, date, dir, amt, text, doc, why, how}], fresh: [same with why], other: [same with how]}:
  // entries that were open and are not any more, entries that are open only now, and ledger changes that touch neither.
  function corrections(before, after) {
    const keyed = list => { const n = {}, m = new Map(); list.forEach(i => { const k = i.synthetic === "opening" ? "opening|" + i.amt + i.dir : sig(i); n[k] = (n[k] || 0) + 1; m.set(k + "#" + n[k], i); }); return m; };
    const flip = m => new Map([...m].map(([k, i]) => [i, k]));
    const all = x => keyed(x.B.concat(x.L)), b = all(before), a = all(after), bk = flip(b), ak = flip(a);
    const open = x => new Set(x.open), bOpen = open(before), aOpen = open(after);
    const say = i => [i.doc, fmtDate(i.date), String(i.text || i.narration || "").slice(0, 60), money(i.amt)].filter(Boolean).join(" ");
    const few = l => l.slice(0, 3).map(say).join("; ") + (l.length > 3 ? " and " + (l.length - 3) + " more" : "");
    const real = i => i.side === "ledger" && !i.synthetic && !i.bf;
    const gone = [...b].filter(([k, i]) => real(i) && !a.has(k)).map(x => x[1]), added = [...a].filter(([k, i]) => real(i) && !b.has(k)).map(x => x[1]);
    const now = new Map(), was = new Map(); // a line that was edited: same document number, other amount, date or text
    [(x, y) => x.text === y.text, (x, y) => Math.abs(x.amt - y.amt) < 0.009, (x, y) => gone.filter(i => i.doc === x.doc).length === 1 && added.filter(i => i.doc === x.doc).length === 1].forEach(ok =>
      gone.forEach(x => { if (!x.doc || now.has(x)) return; const y = added.find(i => i.doc === x.doc && !was.has(i) && ok(x, i)); if (y) { now.set(x, y); was.set(y, x); } }));
    const edit = (x, y) => [x.dir !== y.dir ? "side " + (x.dir === "in" ? "receipt" : "payment") + " to " + (y.dir === "in" ? "receipt" : "payment") : "", Math.abs(x.amt - y.amt) > 0.009 ? "amount " + money(x.amt) + " to " + money(y.amt) : "",
      x.date !== y.date ? "date " + fmtDate(x.date) + " to " + fmtDate(y.date) : "", x.text !== y.text ? "name \"" + String(x.text).slice(0, 40) + "\" to \"" + String(y.text).slice(0, 40) + "\"" : ""].filter(Boolean).join(", ") || "details changed";
    const told = new Set(), row = (i, x) => Object.assign({ side: i.side, date: i.date, dir: i.dir, amt: i.amt, text: String(i.text || i.narration || "").slice(0, 90), doc: i.doc || "" }, x);
    const why = res => { const m = new Map(); breakdown(res).forEach(g => g.items.forEach(i => m.set(i, g.label))); return m; }, wb = why(before), wa = why(after);
    const how = i => {
      if (i.synthetic === "opening") return "Opening balance corrected";
      const y = a.get(bk.get(i));
      if (!y) {
        if (i.synthetic === "diff") return "Amount corrected in the ledger";
        if (i.side === "bank") return "Not in the new statement";
        if (now.has(i)) { told.add(now.get(i)); return "Corrected in the ledger: " + edit(i, now.get(i)); }
        told.add(i); return "Removed from the ledger";
      }
      const m = after.matches.find(x => x.id === y.m); if (!m) return "Matched";
      const ls = m.ledger.map(id => after.L.find(x => x.id === id)).filter(x => x && x !== y), bs = m.bank.map(id => after.B.find(x => x.id === id)).filter(x => x && x !== y);
      ls.forEach(x => told.add(x));
      if (m.type === "possible") return "Confirmed as the same payment: " + few(y.side === "bank" ? ls : bs);
      if (m.type === "contra" && m.kind === "bank") return "Contra entry confirmed, returned by the bank: " + few(bs);
      if (m.type === "contra" && m.kind === "late") return "Contra entry confirmed, " + (y.side === "bank" ? "booked later by " + few(ls) : "belongs to the bank entry " + few(bs));
      if (m.type === "contra") return "Contra entry confirmed, cancels with " + few(ls.filter(x => x.dir !== y.dir).length ? ls.filter(x => x.dir !== y.dir) : ls);
      if (m.type === "reversed") return "Reversed in the ledger: " + few(ls.filter(x => x.dir !== y.dir).length ? ls.filter(x => x.dir !== y.dir) : ls);
      if (y.side === "ledger" && bs.length) return "Matched with the bank: " + few(bs);
      const edited = ls.find(x => was.has(x)); if (edited) return "Corrected in the ledger: " + (edited.doc ? edited.doc + " " : "") + edit(was.get(edited), edited);
      return (ls.some(x => added.includes(x)) ? (m.type === "jv" || ls.some(x => /^JV/i.test(x.doc || "")) ? "Booked by JV: " : "Entered in the ledger: ") : "Matched with the ledger: ") + few(ls);
    };
    const stillOpen = i => { const y = a.get(bk.get(i)); return y && aOpen.has(y); };
    const fixed = before.open.filter(i => !stillOpen(i)).map(i => { if (now.has(i) && aOpen.has(now.get(i))) return null; // edited but still not matched
      return row(i, { why: wb.get(i) || "", how: how(i) }); }).filter(Boolean);
    const fresh = after.open.filter(i => { const x = b.get(ak.get(i)); return !(x && bOpen.has(x)); }).map(i => { told.add(i); return row(i, { why: wa.get(i) || "", how: was.has(i) ? "Changed in the ledger: " + edit(was.get(i), i) : "" }); });
    gone.forEach(i => { if (now.has(i) && told.has(now.get(i))) told.add(i); });
    const other = gone.filter(i => !told.has(i) && !bOpen.has(i)).map(i => row(i, { how: now.has(i) ? "Changed: " + edit(i, now.get(i)) : "Removed from the ledger" }))
      .concat(added.filter(i => !told.has(i) && !was.has(i)).map(i => row(i, { how: "Added to the ledger" })));
    const by = (x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0, sum = x => ({ bank: x.bankClose, ledger: x.ledgerClose, diff: r2(x.bankClose - x.ledgerClose), open: x.open.length });
    return { before: sum(before), after: sum(after), fixed: fixed.sort(by), fresh: fresh.sort(by), other: other.sort(by) };
  }

  /* ------------------------------------------------------------------ entries posted in another account's ledger */
  // me, others: {id, open: [open items]}. An entry in one account's bank that is open there, and in another account's
  // ledger where it is open too, was most likely posted to the wrong account.
  // Returns [{bankAcc, ledgerAcc, bank: [items], ledger: [items], dir, amt, date (for the correcting JV), sure: "name" | "total" | "amount"}]; every item is used once.
  function crossAccounts(me, others) {
    const real = (x, side) => x.open.filter(i => i.side === side && !i.synthetic);
    const pairs = []; others.forEach(o => pairs.push({ b: me, l: o }, { b: o, l: me }));
    pairs.forEach(p => { p.B = real(p.b, "bank"); p.L = real(p.l, "ledger"); });
    const used = new Set(), free = i => !used.has(i), out = [], same = (x, y) => Math.abs(x - y) < 0.009;
    const total = a => r2(a.reduce((t, i) => t + i.amt, 0));
    const take = (p, bs, ls, sure) => { bs.concat(ls).forEach(i => used.add(i)); out.push({ bankAcc: p.b.id, ledgerAcc: p.l.id, bank: bs, ledger: ls, dir: bs[0].dir, amt: total(bs), sure, date: bs.concat(ls).reduce((m, i) => i.date > m ? i.date : m, "") }); };
    const oneToOne = (lo, hi, ok) => { const c = [];
      pairs.forEach(p => p.B.forEach(b => { if (!free(b)) return; p.L.forEach(l => { if (!free(l) || b.dir !== l.dir || !same(b.amt, l.amt)) return;
        const d = days(l.date, b.date); if (d >= lo && d <= hi) c.push({ p, b, l, d, s: nameScore(b.text, l) }); }); }));
      ok(c).sort((x, y) => y.s - x.s || Math.abs(x.d) - Math.abs(y.d)).forEach(x => { if (free(x.b) && free(x.l)) take(x.p, [x.b], [x.l], x.s >= 0.5 ? "name" : "amount"); }); };
    // 1) same amount and name
    oneToOne(-5, 15, c => c.filter(x => x.s >= 0.5));
    // 2) one ledger entry for a whole group in the bank (salaries or charges of a month), or a family's fees paid together
    pairs.forEach(p => {
      suggestGroups(p.B.filter(free), []).forEach(g => { if (g.items.length < 2) return; const t = total(g.items);
        const l = p.L.find(x => free(x) && x.dir === g.items[0].dir && same(x.amt, t) && Math.abs(days(g.date, x.date)) <= 40); if (l) take(p, g.items, [l], "total"); });
      p.B.filter(free).forEach(b => { if (!free(b)) return; const pool = p.L.filter(l => free(l) && l.dir === b.dir && l.amt < b.amt && days(l.date, b.date) >= -5 && days(l.date, b.date) <= 15 && nameScore(b.text, l) >= 0.5);
        if (pool.length > 1 && pool.length < 7 && same(total(pool), b.amt)) take(p, [b], pool, "name"); });
    });
    // 3) same amount near the same date without a name: only when there is no second entry it could be
    oneToOne(-3, 7, c => c.filter(x => c.filter(y => y.b === x.b).length === 1 && c.filter(y => y.l === x.l).length === 1));
    const rank = { name: 0, total: 1, amount: 2 };
    return out.sort((x, y) => rank[x.sure] - rank[y.sure] || (x.bank[0].date < y.bank[0].date ? -1 : 1));
  }

  const API = { r2, dmy, isoDate, num, days, fmtDate, parseUBL, finishStatement, parseLedger, bankName, ledgerName, nameScore, classify, reconcile, jvLines, datewise, breakdown, lineComments, ledgerComments, carryForward, glAll, glAccounts, parseGL, chainStatements, buildMonth, monthEnd, cutLedger, glRows, sig, gap, nameKey, suggestGroups, crossAccounts, corrections };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.Recon = API;
})(typeof window !== "undefined" ? window : globalThis);
