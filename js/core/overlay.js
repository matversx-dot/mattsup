/* ==========================================================================
   MattSUP · Overlays (ficha, carrito, confirmación de compra…)
   Gestiona en un solo lugar: pila de paneles, fondo, bloqueo de scroll,
   atrapado de foco, tecla Escape y devolución del foco al cerrar.

   Convención de marcado:
     <div class="ms-dialog" id="…" role="dialog" aria-modal="true" hidden>…</div>
     <aside class="ms-drawer" id="…" role="dialog" aria-modal="true" hidden>…</aside>

   API:
     MattSUP.overlay.open(el, { trigger, initialFocus, onClose, beforeClose,
                                backdrop, closeOnBackdrop, closeOnEsc })
     MattSUP.overlay.close(el, motivo)
     MattSUP.overlay.isOpen(el) · MattSUP.overlay.top() · MattSUP.overlay.closeAll()
   Eventos del bus: "overlay:open" {el} · "overlay:close" {el, reason}
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  var stack = [];
  var BASE_Z = 90;
  var FOCUSABLE = [
    "a[href]", "button:not([disabled])", 'input:not([disabled]):not([type="hidden"])',
    "select:not([disabled])", "textarea:not([disabled])", "summary", "video[controls]",
    '[tabindex]:not([tabindex="-1"])'
  ].join(",");

  function focusables(el) {
    return MS.util.$$(FOCUSABLE, el).filter(function (n) {
      return !n.closest("[hidden]") && (n.offsetWidth > 0 || n.offsetHeight > 0 || n === d.activeElement);
    });
  }

  function find(el) {
    for (var i = 0; i < stack.length; i++) if (stack[i].el === el) return i;
    return -1;
  }

  function lockScroll() {
    var root = d.documentElement;
    root.style.setProperty("--ms-scrollbar-w", Math.max(0, w.innerWidth - root.clientWidth) + "px");
    root.classList.add("ms-scroll-locked");
  }
  function unlockScroll() {
    var root = d.documentElement;
    root.classList.remove("ms-scroll-locked");
    root.style.removeProperty("--ms-scrollbar-w");
  }

  function open(el, opts) {
    if (!el || find(el) > -1) return;
    opts = opts || {};
    var depth = stack.length;
    var entry = { el: el, opts: opts, trigger: opts.trigger || d.activeElement, backdrop: null };

    if (opts.backdrop !== false) {
      var bd = d.createElement("div");
      bd.className = "ms-backdrop";
      bd.style.zIndex = String(BASE_Z + depth * 2);
      bd.addEventListener("click", function () { requestClose(entry, "backdrop"); });
      el.parentNode.insertBefore(bd, el);
      entry.backdrop = bd;
    }

    clearTimeout(el._msHideTimer);
    el.style.zIndex = String(BASE_Z + depth * 2 + 1);
    el.hidden = false;
    el.setAttribute("aria-hidden", "false");
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");

    stack.push(entry);
    if (stack.length === 1) lockScroll();

    void el.offsetWidth; // fuerza el primer fotograma para que la transición arranque
    el.classList.add("is-open");
    if (entry.backdrop) entry.backdrop.classList.add("is-open");

    w.setTimeout(function () {
      if (find(el) === -1) return;
      var target = null;
      if (typeof opts.initialFocus === "string") target = el.querySelector(opts.initialFocus);
      else if (opts.initialFocus && opts.initialFocus.focus) target = opts.initialFocus;
      if (!target) target = focusables(el)[0] || el;
      try { target.focus({ preventScroll: true }); } catch (e) { /* elemento no enfocable */ }
    }, 40);

    MS.bus.emit("overlay:open", { el: el });
  }

  function requestClose(entry, reason) {
    if (entry.opts.beforeClose && entry.opts.beforeClose(reason) === false) return;
    close(entry.el, reason);
  }

  function close(el, reason) {
    var i = find(el);
    if (i === -1) return;
    var entry = stack.splice(i, 1)[0];
    var bd = entry.backdrop;

    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
    if (bd) bd.classList.remove("is-open");

    var wait = MS.util.reducedMotion() ? 0 : 380;
    el._msHideTimer = w.setTimeout(function () {
      if (find(el) === -1) el.hidden = true;
    }, wait);
    if (bd) w.setTimeout(function () { if (bd.parentNode) bd.parentNode.removeChild(bd); }, wait);

    if (!stack.length) unlockScroll();

    var t = entry.trigger;
    if (entry.opts.returnFocus !== false && t && t.focus && d.contains(t)) {
      try { t.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
    }
    if (typeof entry.opts.onClose === "function") entry.opts.onClose(reason);
    MS.bus.emit("overlay:close", { el: el, reason: reason });
  }

  function top() { return stack.length ? stack[stack.length - 1] : null; }

  d.addEventListener("keydown", function (e) {
    var entry = top();
    if (!entry) return;

    if (e.key === "Escape") {
      if (entry.opts.closeOnEsc === false) return;
      e.preventDefault();
      requestClose(entry, "escape");
      return;
    }

    if (e.key === "Tab") {
      var list = focusables(entry.el);
      if (!list.length) { e.preventDefault(); entry.el.focus(); return; }
      var first = list[0], last = list[list.length - 1], active = d.activeElement;
      if (!entry.el.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (active === first || active === entry.el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
  });

  MS.overlay = {
    open: open,
    close: close,
    isOpen: function (el) { return find(el) > -1; },
    top: function () { var e = top(); return e ? e.el : null; },
    count: function () { return stack.length; },
    closeAll: function (reason) { stack.slice().reverse().forEach(function (e) { close(e.el, reason || "close-all"); }); }
  };
})(window, document);
