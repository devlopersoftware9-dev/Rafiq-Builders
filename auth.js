// Shared sign-in for all Rafiq Builders tools.
// Users, PINs, roles and which tools each user may open are kept in the Google Sheet "Users" tab
// (through the Apps Script web app in roster/apps-script/Code.gs). Without a connected sheet the
// app runs in demo mode with example users.
(function (root) {
  "use strict";
  // Paste the Apps Script web app link here once it is deployed, so every computer uses it.
  const DEFAULT_API = "https://script.google.com/macros/s/AKfycbxiWSRTBXbN_aWKHQ6mdgfbcOu2Ce5TeeDuKvFJfuwhJcuSJXkF6OZe2ReBBy_W2Lhm/exec";

  const TOOLS = [
    { id: "cheque", name: "Cheque Printer" },
    { id: "vehicles", name: "All Vehicles" },
    { id: "roster", name: "Mali & House Cleaning Roster" },
    { id: "recon", name: "Bank Reconciliation" },
    { id: "vendor", name: "Vendor Reconciliation" }
  ];
  const ROLES = { admin: "Admin", supervisor: "Supervisor", hod: "HOD", user: "User" };
  const KEY = "rb-session", APIKEY = "rb-api";

  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  function apiUrl() { return (ls.get(APIKEY) || DEFAULT_API || "").trim(); }
  function setApiUrl(u) { ls.set(APIKEY, (u || "").trim()); }
  function isDemo() { return !apiUrl(); }

  // ---- demo users (kept in this browser only) ----
  const DEMO_USERS = [
    { name: "Admin", role: "admin", pin: "1234", access: "all", active: "yes" },
    { name: "Hasnain", role: "supervisor", pin: "1111", access: "roster", active: "yes" },
    { name: "Basharat", role: "hod", pin: "2222", access: "roster", active: "yes" },
    { name: "Accounts", role: "user", pin: "3333", access: "cheque", active: "yes" }
  ];
  function demoUsers() { try { return JSON.parse(ls.get("rb-demo-users")) || DEMO_USERS.slice(); } catch (e) { return DEMO_USERS.slice(); } }
  function saveDemoUsers(u) { ls.set("rb-demo-users", JSON.stringify(u)); }
  function demo(q) {
    const users = demoUsers();
    const u = users.find(x => x.pin === String(q.pin || "") && x.active !== "no");
    if (!u) throw new Error("Wrong PIN");
    const me = { name: u.name, role: u.role, access: u.access };
    const admin = () => { if (u.role !== "admin") throw new Error("Only an admin can manage users."); };
    switch (q.action) {
      case "login": return { ok: true, user: me };
      case "users": admin(); return { ok: true, users: users.map(x => Object.assign({}, x)) };
      case "saveUser": {
        admin(); const v = q.user; if (!v.name || !v.pin) throw new Error("Name and PIN are required");
        if (users.some(x => x.pin === v.pin && x.name !== (v.oldName || v.name))) throw new Error("Another user already has this PIN");
        const i = users.findIndex(x => x.name === (v.oldName || v.name));
        const row = { name: v.name, role: v.role, pin: v.pin, access: v.access, active: v.active || "yes" };
        if (i >= 0) users[i] = row; else users.push(row);
        saveDemoUsers(users); return { ok: true };
      }
      case "deleteUser": {
        admin(); if (q.name === u.name) throw new Error("You cannot delete yourself");
        saveDemoUsers(users.filter(x => x.name !== q.name)); return { ok: true };
      }
    }
    throw new Error("Not available in demo mode");
  }

  async function call(action, args, pin) {
    const s = session();
    const body = Object.assign({ action, pin: pin || (s && s.pin) }, args || {});
    if (isDemo()) return demo(body);
    const r = await fetch(apiUrl(), { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "Request failed");
    return j;
  }

  function session() { try { return JSON.parse(ls.get(KEY)); } catch (e) { return null; } }
  async function login(pin) {
    const j = await call("login", {}, pin);
    const s = Object.assign({ pin }, j.user); ls.set(KEY, JSON.stringify(s)); return s;
  }
  function logout() { ls.del(KEY); }
  function allowed(s, toolId) {
    if (!s) return false;
    if (s.role === "admin") return true;
    const a = String(s.access || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
    return a.includes("all") || a.includes(toolId);
  }
  // For tool pages: send the visitor to the dashboard if not signed in or not allowed.
  function guard(toolId) {
    const s = session();
    if (!allowed(s, toolId)) {
      const back = "../?denied=" + encodeURIComponent(toolId);
      location.replace(back);
      return null;
    }
    return s;
  }

  root.RBAuth = { TOOLS, ROLES, apiUrl, setApiUrl, isDemo, call, session, login, logout, allowed, guard };
})(window);
