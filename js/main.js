/* ==========================================================================
   MattSUP · Arranque de la tienda
   Inicia los módulos registrados, pide el catálogo y activa la aparición
   progresiva. No define nada global.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS || !MS.util) return;

  MS.util.ready(function () {
    MS.boot();
    if (MS.catalog && typeof MS.catalog.load === "function") MS.catalog.load();
    if (MS.motion && typeof MS.motion.reveal === "function") MS.motion.reveal(d);

    var year = String(new Date().getFullYear());
    MS.util.$$("[data-ms-year]").forEach(function (node) { node.textContent = year; });
  });
})(window, document);
