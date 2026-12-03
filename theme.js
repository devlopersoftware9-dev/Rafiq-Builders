/* Rafiq Builders: shared colour scheme for every page. Saved per device in localStorage (rb-colour, rb-mode). */
(function () {
  var T = { purple: ["#534AB7", "#1D9E75", "Purple"], teal: ["#0F6E56", "#185FA5", "Teal"], blue: ["#185FA5", "#3B6D11", "Blue"],
    green: ["#3B6D11", "#BA7517", "Green"], orange: ["#B85C12", "#0F6E56", "Orange"], red: ["#A32D2D", "#185FA5", "Maroon"],
    pink: ["#993556", "#0F6E56", "Pink"], dark: ["#2C2C2A", "#1D9E75", "Charcoal"] };
  function get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var st = document.createElement("style"); st.id = "rb-theme-style";
  document.head.appendChild(st);
  function apply() {
    var k = get("rb-colour", "purple"), m = get("rb-mode", "auto"), c = T[k] || T.purple, r = document.documentElement;
    if (m === "auto") r.removeAttribute("data-theme"); else r.setAttribute("data-theme", m);
    st.textContent = "html:root:root:root{--brand:" + c[0] + ";--brand2:" + c[1] + ";--accent:" + c[0] + ";--accent-ink:#fff;" +
      "--accent-soft:color-mix(in srgb," + c[0] + " 14%,transparent)}" +
      "body>header:not(.app){border-top:5px solid " + c[0] + "}" +
      ".rb-theme-fab{position:fixed;right:14px;bottom:14px;z-index:50;width:44px;height:44px;border-radius:50%;border:0;background:" + c[0] + ";color:#fff;font-size:20px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}" +
      ".rb-theme-dlg{border:0;border-radius:14px;padding:18px;width:min(440px,94vw);background:var(--card,#fff);color:var(--ink,#16243a);box-shadow:0 20px 60px rgba(0,0,0,.35);font:14px/1.45 system-ui,sans-serif}" +
      ".rb-theme-dlg::backdrop{background:rgba(10,20,30,.5)}.rb-theme-dlg h2{margin:0 0 4px;font-size:18px}" +
      ".rb-theme-dlg .sw{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}" +
      ".rb-theme-dlg .sw button{height:52px;border-radius:10px;color:#fff;font-weight:600;font-size:12px;border:3px solid transparent;cursor:pointer}" +
      ".rb-theme-dlg .sw button[aria-pressed=true]{border-color:currentColor;outline:2px solid var(--ink,#16243a)}" +
      ".rb-theme-dlg .md{display:flex;gap:6px}.rb-theme-dlg .md button,.rb-theme-dlg .ok{border:1px solid #ccd;border-radius:8px;padding:7px 12px;background:transparent;color:inherit;cursor:pointer}" +
      ".rb-theme-dlg .md button[aria-pressed=true]{background:" + c[0] + ";color:#fff;border-color:" + c[0] + "}" +
      ".rb-theme-dlg .ok{float:right;margin-top:12px;background:" + c[0] + ";color:#fff;border-color:" + c[0] + "}" +
      "@media print{.rb-theme-fab{display:none}}";
  }
  apply();
  function open() {
    var d = document.querySelector(".rb-theme-dlg");
    if (!d) { d = document.createElement("dialog"); d.className = "rb-theme-dlg"; d.setAttribute("aria-label", "Colour scheme"); document.body.appendChild(d);
      d.addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return;
        if (b.dataset.c) set("rb-colour", b.dataset.c); else if (b.dataset.m) set("rb-mode", b.dataset.m); else if (b.classList.contains("ok")) { d.close(); return; }
        apply(); draw(); }); }
    function draw() {
      var k = get("rb-colour", "purple"), m = get("rb-mode", "auto"), h = "<h2>Colour scheme</h2><div style='font-size:12.5px;opacity:.75'>Applies to the whole app on this device.</div><div class='sw'>";
      for (var n in T) h += "<button type='button' data-c='" + n + "' aria-pressed='" + (n === k) + "' style='background:linear-gradient(135deg," + T[n][0] + " 60%," + T[n][1] + " 60%)'>" + T[n][2] + "</button>";
      h += "</div><div style='font-size:12.5px;opacity:.75;margin-bottom:4px'>Background</div><div class='md'>";
      [["auto", "Automatic"], ["light", "Light"], ["dark", "Dark"]].forEach(function (x) { h += "<button type='button' data-m='" + x[0] + "' aria-pressed='" + (x[0] === m) + "'>" + x[1] + "</button>"; });
      d.innerHTML = h + "</div><button type='button' class='ok'>Done</button>";
    }
    draw(); d.showModal();
  }
  window.RBTheme = { open: open, apply: apply, themes: T };
  // Every page gets a colour button unless it has its own (an element with data-rb-theme).
  document.addEventListener("DOMContentLoaded", function () {
    var own = document.querySelector("[data-rb-theme]");
    if (own) { own.addEventListener("click", function (e) { e.preventDefault(); e.stopImmediatePropagation(); open(); }, true); return; }
    var b = document.createElement("button"); b.type = "button"; b.className = "rb-theme-fab"; b.textContent = "🎨";
    b.title = "Colour scheme"; b.setAttribute("aria-label", "Colour scheme"); b.onclick = open; document.body.appendChild(b);
  });
})();
