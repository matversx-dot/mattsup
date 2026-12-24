/* ==========================================================================
   MattSUP · Hoja de revisión de la propuesta
   --------------------------------------------------------------------------
   Muestra la tienda, el panel administrativo y el kit de afiches dentro de un
   marco, a tamaño de escritorio, laptop, tablet o móvil. Los tamaños fijos
   conservan sus píxeles CSS exactos: si no caben a lo ancho, el marco se
   reduce con una transformación y la caja reserva el alto ya escalado.

   Solo para la vista «Tienda», el estado del catálogo y los sellos de ejemplo
   se pasan por la URL (?catalogo=… y ?disponibilidad=demo), que es lo que lee
   js/data/catalog.js con el catálogo de referencia.

   API: MattSUP.revision.setView(id) · .setDevice(id) · .state()
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS || !MS.util) return;
  var U = MS.util;
  var html = U.html;

  /* Esta hoja se publica también como página de entrada (index.html) de la vista
     previa alojada; allí la tienda pasa a llamarse tienda.html. */
  var STORE_PATH = /revision\.html$/i.test(w.location.pathname) ? "index.html" : "tienda.html";

  var VIEWS = {
    tienda: { label: "Tienda", title: "Tienda MattSUP", path: STORE_PATH },
    admin: { label: "Panel administrativo", title: "Panel administrativo de MattSUP", path: "admin/index.html" },
    afiches: { label: "Kit de afiches", title: "Kit de afiches de MattSUP", path: "afiches/index.html" }
  };
  var VIEW_ORDER = ["tienda", "admin", "afiches"];

  var DEVICES = {
    escritorio: { label: "Escritorio", fluid: true },
    laptop: { label: "Laptop", w: 1280, h: 800 },
    tablet: { label: "Tablet", w: 820, h: 1180 },
    movil: { label: "Móvil", w: 390, h: 844 }
  };

  /* Valor del parámetro ?catalogo= para cada estado ("" = sin parámetro). */
  var CATALOG_STATES = { productos: "", cargando: "cargando", vacio: "vacio", error: "error" };

  var KEY = "ms-review";
  var WIDE_QUERY = "(min-width: 700px)";
  var MIN_FLUID_H = 600;   // alto mínimo del marco a todo el ancho
  var MIN_PHONE_H = 520;
  var FLUID_BOTTOM = 56;   // márgenes bajo el marco: así la vista de escritorio cabe sin desplazar la página
  var LOAD_TIMEOUT = 15000;

  var els = {};
  var state = null;
  var frame = null;
  var loadedUrl = "";
  var loadTimer = 0;
  var lastWidth = 0;
  var phoneSize = null;
  var started = false;

  function own(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
  function byId(id) { return d.getElementById(id); }

  function readState() {
    var saved = U.session.get(KEY, null);
    if (!saved || typeof saved !== "object") saved = {};
    return {
      view: own(VIEWS, saved.view) ? saved.view : "tienda",
      device: own(DEVICES, saved.device) ? saved.device : "escritorio",
      catalog: own(CATALOG_STATES, saved.catalog) ? saved.catalog : "productos",
      demo: saved.demo === true
    };
  }

  function isWide() {
    return !!(w.matchMedia && w.matchMedia(WIDE_QUERY).matches);
  }

  function currentUrl() {
    var url = VIEWS[state.view].path;
    if (state.view !== "tienda") return url;
    var query = [];
    if (CATALOG_STATES[state.catalog]) query.push("catalogo=" + CATALOG_STATES[state.catalog]);
    /* Los sellos de ejemplo solo existen cuando el catálogo llega con productos. */
    if (state.demo && state.catalog === "productos") query.push("disponibilidad=demo");
    return query.length ? url + "?" + query.join("&") : url;
  }

  /* ---- Controles ------------------------------------------------------------- */
  function syncControls() {
    U.$$("[data-ms-review-view]", els.tabs).forEach(function (tab) {
      var on = tab.getAttribute("data-ms-review-view") === state.view;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.setAttribute("tabindex", on ? "0" : "-1");
    });
    U.$$("[data-ms-review-device]", els.root).forEach(function (chip) {
      chip.setAttribute("aria-pressed", chip.getAttribute("data-ms-review-device") === state.device ? "true" : "false");
    });
    els.store.hidden = state.view !== "tienda";
    els.catalog.value = state.catalog;
    els.demo.checked = state.demo;
    els.demo.disabled = state.catalog !== "productos";
    els.stage.setAttribute("aria-labelledby", "ms-review-tab-" + state.view);
  }

  /* ---- Marco -------------------------------------------------------------------- */
  function setLoading(on, timedOut) {
    var sk = els.skeleton;
    w.clearTimeout(loadTimer);
    w.clearTimeout(sk._msTimer);
    els.device.setAttribute("aria-busy", on ? "true" : "false");
    if (on) {
      sk.hidden = false;
      sk.classList.remove("is-leaving");
      els.status.textContent = "Cargando " + VIEWS[state.view].label + "…";
      /* Si el marco nunca avisa de la carga, el esqueleto no debe tapar la vista para siempre. */
      loadTimer = w.setTimeout(function () { setLoading(false, true); }, LOAD_TIMEOUT);
      return;
    }
    els.status.textContent = timedOut
      ? VIEWS[state.view].label + ": la vista está tardando en cargar."
      : VIEWS[state.view].label + ": vista cargada.";
    if (U.reducedMotion()) { sk.hidden = true; return; }
    sk.classList.add("is-leaving");
    sk._msTimer = w.setTimeout(function () { sk.hidden = true; }, 380);
  }

  /* Cada cambio de vista o de estado crea un marco nuevo: así la carga siempre
     avisa con su evento load y el botón «atrás» del navegador no acumula pasos. */
  function loadFrame() {
    var url = currentUrl();
    var view = VIEWS[state.view];
    if (els.openLink) els.openLink.setAttribute("href", url);
    if (frame && url === loadedUrl) return;
    loadedUrl = url;

    var node = U.el(html`<iframe class="ms-review__frame" title="${view.title}" src="${url}"></iframe>`);
    node.addEventListener("load", function () {
      if (node === frame) setLoading(false);
    });
    if (frame && frame.parentNode) frame.parentNode.replaceChild(node, frame);
    else els.device.insertBefore(node, els.skeleton);
    frame = node;
    setLoading(true);
  }

  /* Posición del escenario en la página, sin contar el panel plegable abierto:
     el alto del marco fluido no debe cambiar al desplegarlo. */
  function stageTop() {
    var top = els.scaler.getBoundingClientRect().top + (w.pageYOffset || d.documentElement.scrollTop || 0);
    if (els.info && els.info.open && els.infoSummary) {
      top -= Math.max(0, els.info.offsetHeight - els.infoSummary.offsetHeight);
    }
    return top;
  }

  function layout() {
    if (!started) return;
    var device = DEVICES[state.device];
    var wide = isWide();
    var avail = Math.floor(els.scaler.clientWidth);
    if (avail <= 0) return;
    lastWidth = avail;

    var fluid = device.fluid || !wide;
    var width, height, scale = 1;
    if (!fluid) {
      width = device.w;
      height = device.h;
      scale = Math.min(1, avail / width);
    } else if (wide) {
      /* Escritorio: el marco ocupa el ancho disponible y el alto que queda a la vista. */
      width = avail;
      height = Math.max(MIN_FLUID_H, Math.floor(w.innerHeight - stageTop() - FLUID_BOTTOM));
    } else {
      /* Teléfono real: al ocultarse la barra del navegador el alto de la ventana
         cambia un poco; el marco no se redimensiona por eso mientras se desplaza. */
      width = avail;
      height = Math.max(MIN_PHONE_H, Math.floor(w.innerHeight - 88));
      if (phoneSize && phoneSize.w === width && Math.abs(phoneSize.h - height) < 150) height = phoneSize.h;
      phoneSize = { w: width, h: height };
    }

    var rounded = !fluid && (state.device === "tablet" || state.device === "movil");
    els.device.className = "ms-review__device" + (rounded ? " ms-review__device--" + state.device : "");
    els.device.style.width = width + "px";
    els.device.style.height = height + "px";
    els.device.style.marginLeft = (-width / 2) + "px";
    els.device.style.transform = scale < 1 ? "scale(" + scale.toFixed(4) + ")" : "none";
    els.scaler.style.minHeight = "0";
    els.scaler.style.height = Math.ceil(height * scale) + "px";
    els.dims.textContent = width + " × " + height + " · " + Math.round(scale * 100) + " %";
  }

  function update() {
    syncControls();
    loadFrame();
    layout();
    U.session.set(KEY, state);
  }

  function setView(id) {
    if (!own(VIEWS, id) || id === state.view) return;
    state.view = id;
    update();
  }

  function setDevice(id) {
    if (!own(DEVICES, id) || id === state.device) return;
    state.device = id;
    update();
  }

  /* ---- Eventos ------------------------------------------------------------------- */
  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-ms-review-view], [data-ms-review-device]") : null;
    if (!t) return;
    if (t.hasAttribute("data-ms-review-view")) setView(t.getAttribute("data-ms-review-view"));
    else setDevice(t.getAttribute("data-ms-review-device"));
  }

  /* Pestañas: flechas, Inicio y Fin mueven el foco y activan la vista. */
  function onTabKey(e) {
    var tab = e.target && e.target.closest ? e.target.closest("[data-ms-review-view]") : null;
    if (!tab) return;
    var i = VIEW_ORDER.indexOf(tab.getAttribute("data-ms-review-view"));
    var next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % VIEW_ORDER.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + VIEW_ORDER.length) % VIEW_ORDER.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = VIEW_ORDER.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setView(VIEW_ORDER[next]);
    var target = byId("ms-review-tab-" + VIEW_ORDER[next]);
    if (target) target.focus();
  }

  function onChange(e) {
    if (e.target === els.catalog) {
      if (!own(CATALOG_STATES, els.catalog.value)) return;
      state.catalog = els.catalog.value;
      update();
    } else if (e.target === els.demo) {
      state.demo = els.demo.checked;
      update();
    }
  }

  function init() {
    if (started) return;
    els = {
      root: byId("ms-review"), tabs: byId("ms-review-tabs"), store: byId("ms-review-store"),
      catalog: byId("ms-review-catalog"), demo: byId("ms-review-demo"),
      info: byId("ms-review-info"), infoSummary: byId("ms-review-info-summary"),
      stage: byId("ms-review-stage"), dims: byId("ms-review-dims"), open: byId("ms-review-open"),
      scaler: byId("ms-review-scaler"), device: byId("ms-review-device"),
      skeleton: byId("ms-review-skeleton"), status: byId("ms-review-status")
    };
    var required = ["root", "tabs", "store", "catalog", "demo", "stage", "dims", "open", "scaler", "device", "skeleton", "status"];
    if (!required.every(function (key) { return !!els[key]; })) return;
    started = true;

    d.documentElement.classList.add("ms-review-root");
    state = readState();

    els.open.innerHTML = String(html`<a class="ms-btn ms-btn--secondary ms-btn--sm ms-review__open-link" href="${currentUrl()}" target="_blank" rel="noopener noreferrer">${MS.icon ? MS.icon("external", { size: "sm" }) : ""}<span>Abrir en pestaña nueva</span></a>`);
    els.openLink = els.open.firstElementChild;

    els.root.addEventListener("click", onClick);
    els.root.addEventListener("change", onChange);
    els.tabs.addEventListener("keydown", onTabKey);

    var relayout = U.debounce(layout, 80);
    w.addEventListener("resize", relayout);
    w.addEventListener("orientationchange", relayout);
    w.addEventListener("load", layout);
    /* Solo interesa el ancho (el alto lo fija esta misma función) y el recálculo
       se aplaza para no cambiar el tamaño observado dentro del propio aviso. */
    if ("ResizeObserver" in w) {
      new ResizeObserver(function () {
        if (Math.floor(els.scaler.clientWidth) !== lastWidth) relayout();
      }).observe(els.scaler);
    }

    update();
  }

  MS.register("revision", { init: init });

  MS.revision = {
    setView: setView,
    setDevice: setDevice,
    state: function () { return state ? Object.assign({}, state) : null; }
  };

  /* Esta página no carga js/main.js: arranca la aplicación por su cuenta. */
  U.ready(function () { MS.boot(); });
})(window, document);
