/* ==========================================================================
   MattSUP · Encabezado
   Estado al desplazarse, menú móvil, enlace de la sección en pantalla y
   acceso al buscador del catálogo.

   Ganchos del DOM (index.html):
     [data-ms-header]        encabezado
     #ms-nav                 navegación principal (panel bajo el encabezado < 900 px)
     [data-ms-menu-toggle]   botón del menú móvil
     [data-ms-search-open]   botón de búsqueda → MattSUP.catalogView.focusSearch()
     [data-ms-cart-open]     botón del carrito: el clic y el número de
     [data-ms-cart-count]    unidades los gestiona el módulo del carrito.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS) return;
  var U = MS.util;

  var MOBILE = "(max-width: 899px)";
  var header = null;
  var nav = null;
  var toggle = null;
  var started = false;
  var menuOpen = false;

  function scrollToSection(id) {
    var target = d.getElementById(id);
    if (!target) return null;
    target.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
    return target;
  }

  /* ---- Menú móvil ---------------------------------------------------------- */
  function setMenu(open, opts) {
    opts = opts || {};
    if (!toggle || open === menuOpen) return;
    menuOpen = open;
    header.classList.toggle("is-menu-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
    try {
      if (open) {
        var first = U.$(".ms-nav__link", nav);
        if (first) first.focus({ preventScroll: true });
      } else if (opts.returnFocus) {
        toggle.focus({ preventScroll: true });
      }
    } catch (e) { /* elemento no enfocable */ }
  }

  function bindMenu() {
    if (!toggle || !nav) return;

    toggle.addEventListener("click", function () { setMenu(!menuOpen, { returnFocus: true }); });

    nav.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("a[href]")) setMenu(false);
    });

    d.addEventListener("click", function (e) {
      if (menuOpen && !header.contains(e.target)) setMenu(false);
    });

    d.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !menuOpen) return;
      /* Con un panel modal abierto, Escape pertenece a ese panel. */
      if (MS.overlay && MS.overlay.count && MS.overlay.count() > 0) return;
      e.preventDefault();
      setMenu(false, { returnFocus: true });
    });

    /* Al salir con Tab del último enlace, el panel no queda abierto detrás. */
    header.addEventListener("focusout", function (e) {
      if (menuOpen && e.relatedTarget && !header.contains(e.relatedTarget)) setMenu(false);
    });

    if (w.matchMedia) {
      var mq = w.matchMedia(MOBILE);
      var onChange = function () { if (!mq.matches) setMenu(false); };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    MS.bus.on("overlay:open", function () { setMenu(false); });
  }

  /* ---- Encabezado denso tras 8 px de scroll ----------------------------------- */
  function bindScroll() {
    var ticking = false;
    function apply() {
      ticking = false;
      header.classList.toggle("is-scrolled", (w.pageYOffset || d.documentElement.scrollTop || 0) > 8);
    }
    w.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      w.requestAnimationFrame(apply);
    }, { passive: true });
    apply();
  }

  /* ---- Enlace de la sección en pantalla ----------------------------------------
     Una franja estrecha en el centro del viewport decide qué sección cuenta
     como «en pantalla»; así nunca hay dos enlaces marcados a la vez.           */
  function bindCurrentSection() {
    if (!("IntersectionObserver" in w) || !nav) return;
    var links = U.$$('.ms-nav__link[href^="#"]', nav);
    var ids = [];
    var visible = {};

    links.forEach(function (a) {
      var id = a.getAttribute("href").slice(1);
      if (id && d.getElementById(id) && ids.indexOf(id) === -1) ids.push(id);
    });
    if (!ids.length) return;
    /* Orden del documento, no el del menú: si dos secciones tocan la franja, gana la de más abajo. */
    ids.sort(function (x, y) {
      return d.getElementById(x).compareDocumentPosition(d.getElementById(y)) & 4 ? -1 : 1;
    });

    function paint() {
      var current = "";
      ids.forEach(function (id) { if (visible[id]) current = id; });
      links.forEach(function (a) {
        if (current && a.getAttribute("href") === "#" + current) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
      });
    }

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) { visible[entry.target.id] = entry.isIntersecting; });
      paint();
    }, { rootMargin: "-42% 0px -52% 0px", threshold: 0 });

    ids.forEach(function (id) { io.observe(d.getElementById(id)); });
  }

  /* ---- Búsqueda -------------------------------------------------------------- */
  function bindSearch() {
    var btn = U.$("[data-ms-search-open]", header);
    if (!btn) return;
    btn.addEventListener("click", function () {
      setMenu(false);
      var focused = false;
      /* El foco se pide dentro del gesto del usuario: en móvil es lo que abre el teclado. */
      if (MS.catalogView && typeof MS.catalogView.focusSearch === "function") {
        try { focused = MS.catalogView.focusSearch() !== false; } catch (e) { focused = false; }
      }
      var section = scrollToSection("catalogo");
      if (!focused && section) {
        try { section.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
      }
    });
  }

  /* ---- Indicador del carrito ----------------------------------------------------
     El número y su animación son del módulo del carrito. Aquí solo se refleja
     el estado «vacío» en el botón, para que el «0» inicial nunca llegue a verse. */
  function bindCartState() {
    var btn = U.$("[data-ms-cart-open]", header);
    if (!btn || !MS.cart) return;

    function sync() {
      var count = 0;
      try { count = MS.cart.count(); } catch (e) { count = 0; }
      btn.classList.toggle("is-empty", count < 1);
    }

    MS.bus.on("cart:change", sync);
    MS.bus.on("catalog:ready", sync);
    sync();
  }

  function init() {
    if (started) return;
    header = U.$("[data-ms-header]");
    if (!header) return;
    started = true;
    nav = d.getElementById("ms-nav");
    toggle = U.$("[data-ms-menu-toggle]", header);

    bindScroll();
    bindMenu();
    bindCurrentSection();
    bindSearch();
    bindCartState();
  }

  MS.register("header", { init: init });
})(window, document);
