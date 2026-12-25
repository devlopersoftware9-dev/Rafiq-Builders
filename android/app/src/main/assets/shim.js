/* Runs before every page in the Android app. A WebView cannot print, save files made by the page,
   or open pop-up windows by itself, so those calls are handed to the app (RBNative). */
(function () {
  "use strict";
  if (window !== window.top || !window.RBNative || window.__rbShim) return;
  window.__rbShim = true;
  var N = window.RBNative, blobs = new Map(), CHUNK = 768 * 1024; // a multiple of 3, so the base64 pieces join up

  var make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = function (o) { var u = make(o); if (o instanceof Blob) blobs.set(u, o); return u; };
  URL.revokeObjectURL = function (u) { blobs.delete(u); drop(u); };

  function dataUrl(blob) {
    return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; r.readAsDataURL(blob); });
  }
  async function send(blob, name, then) {
    var id = N.begin();
    try {
      for (var i = 0; i < blob.size; i += CHUNK) {
        var d = await dataUrl(blob.slice(i, i + CHUNK));
        if (!N.chunk(id, d.slice(d.indexOf(",") + 1))) throw new Error("write");
      }
      N.end(id, name, (blob.type || "").split(";")[0], then);
    } catch (e) { N.fail(id); }
  }

  // Downloads: <a download href="blob:...">, clicked by a script or by the user.
  function save(a) {
    var b = a.hasAttribute("download") && blobs.get(a.href);
    if (b) send(b, a.download || "file", "save");
    return !!b;
  }
  var click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!save(this)) click.call(this); };
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[download]");
    if (a && save(a)) e.preventDefault();
  });

  // Pop-ups: a PDF made by the page goes to the print screen, a web link to the phone's browser.
  window.open = function (u) {
    u = String(u || "");
    var b = blobs.get(u);
    if (b) send(b, document.title, b.type.indexOf("application/pdf") === 0 ? "print" : "save");
    else if (/^https?:/.test(u)) N.external(u);
    else return null;
    return { closed: false, focus: function () {}, close: function () {} };
  };

  // Printing: the page itself, or a report prepared in a hidden frame.
  function wide(doc) {
    var css = Array.prototype.map.call(doc.querySelectorAll("style"), function (s) { return s.textContent; }).join(" ");
    return /@page[^{]*\{[^}]*landscape/.test(css);
  }
  window.print = function () { N.printPage(document.title, wide(document)); };
  async function printFrame(doc) {
    var root = doc.documentElement.cloneNode(true), imgs = root.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) { var b = blobs.get(imgs[i].getAttribute("src")); if (b) imgs[i].setAttribute("src", await dataUrl(b)); }
    send(new Blob(["<!DOCTYPE html>" + root.outerHTML], { type: "text/html" }), document.title, wide(doc) ? "html-wide" : "html");
  }
  var cw = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, enumerable: true, get: function () {
    var w = cw.get.call(this);
    try { if (w) { var d = w.document; w.print = function () { printFrame(d); }; } } catch (e) { /* another site's frame */ }
    return w;
  } });
})();
