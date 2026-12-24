/* ==========================================================================
   MattSUP · Avisos breves (toast) y movimiento (aparición progresiva, foco
   de luz en tarjetas). Todo respeta prefers-reduced-motion.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;

  /* ---- Toast ---------------------------------------------------------------
     MattSUP.toast("Agregado al carrito");
     MattSUP.toast("No se pudo cargar", { type: "error", duration: 4000 });      */
  var region = null;

  function ensureRegion() {
    if (region && d.body.contains(region)) return region;
    region = d.createElement("div");
    region.className = "ms-toasts";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    d.body.appendChild(region);
    return region;
  }

  MS.toast = function (message, opts) {
    opts = opts || {};
    var host = ensureRegion();
    while (host.children.length >= 3) host.removeChild(host.firstChild);
    var isError = opts.type === "error";
    var node = U.el(U.html`<div class="ms-toast${isError ? " ms-toast--error" : ""}">${MS.icon(opts.icon || (isError ? "alert" : "check-circle"))}<span>${message}</span></div>`);
    host.appendChild(node);
    requestAnimationFrame(function () { node.classList.add("is-in"); });
    w.setTimeout(function () {
      node.classList.remove("is-in");
      w.setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 320);
    }, opts.duration || 2600);
  };

  /* ---- Aparición progresiva --------------------------------------------------
     Marca cualquier elemento con [data-ms-reveal] (valores: "", "scale",
     "left", "right"). Para escalonar hermanos: style="--ms-i: 0", 1, 2…
     Los nodos añadidos después (tarjetas del catálogo, etc.) se observan solos. */
  var io = null;
  var mo = null;

  function show(node) {
    node.classList.add("is-in");
    w.setTimeout(function () { node.classList.add("is-done"); }, 1500);
  }

  function observe(root) {
    var nodes = [];
    if (root.nodeType === 1 && root.hasAttribute("data-ms-reveal")) nodes.push(root);
    if (root.querySelectorAll) nodes = nodes.concat(U.$$("[data-ms-reveal]", root));
    nodes.forEach(function (n) {
      if (n.classList.contains("is-in") || n._msObserved) return;
      n._msObserved = true;
      io.observe(n);
    });
  }

  function reveal(root) {
    root = root || d;
    if (U.reducedMotion() || !("IntersectionObserver" in w)) {
      U.$$("[data-ms-reveal]", root).forEach(function (n) { n.classList.add("is-in", "is-done"); });
      return;
    }
    if (!io) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          show(e.target);
          io.unobserve(e.target);
        });
      }, { threshold: 0.01, rootMargin: "0px 0px -7% 0px" });
      d.documentElement.classList.add("ms-reveal-ready");
    }
    observe(root);
    if (!mo && "MutationObserver" in w) {
      mo = new MutationObserver(function (records) {
        records.forEach(function (r) {
          Array.prototype.forEach.call(r.addedNodes, function (n) { if (n.nodeType === 1) observe(n); });
        });
      });
      mo.observe(d.body, { childList: true, subtree: true });
    }
  }

  /* ---- Foco de luz que sigue al cursor ----------------------------------------
     MattSUP.motion.spotlight(contenedor, ".ms-spot") actualiza --ms-mx / --ms-my
     en el elemento bajo el cursor (un solo listener, limitado por fotograma).    */
  function spotlight(container, selector) {
    if (!container || U.reducedMotion()) return;
    var frame = 0, last = null;
    container.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(function () {
        frame = 0;
        var target = last.target.closest ? last.target.closest(selector) : null;
        if (!target || !container.contains(target)) return;
        var r = target.getBoundingClientRect();
        target.style.setProperty("--ms-mx", ((last.clientX - r.left) / r.width * 100).toFixed(1) + "%");
        target.style.setProperty("--ms-my", ((last.clientY - r.top) / r.height * 100).toFixed(1) + "%");
      });
    }, { passive: true });
  }

  MS.motion = { reveal: reveal, spotlight: spotlight };
})(window, document);
