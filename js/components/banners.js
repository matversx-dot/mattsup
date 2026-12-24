/* ==========================================================================
   MattSUP · Afiches destacados
   Carrusel de desplazamiento nativo (scroll-snap) con un afiche por producto
   del catálogo. Los controles solo llaman a scrollTo: el gesto táctil, la
   rueda y el teclado siguen siendo los del navegador.

   Ganchos del DOM (index.html):
     [data-ms-banners-section]   sección (se oculta si no hay productos)
     #ms-banners-root            raíz del carrusel
   Usa: MattSUP.catalog, MattSUP.cart.ensure, MattSUP.checkout.open,
        MattSUP.productSheet.open
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS) return;
  var U = MS.util;
  var html = U.html;

  var MAX_SLIDES = 6;
  var AUTOPLAY_MS = 7000;
  var TOUCH_RESUME_MS = 4000;
  /* El sprite no trae icono de pausa: se dibuja aquí con el mismo trazo. */
  var PAUSE_ICON = U.raw('<svg class="ms-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8.5 5.5v13M15.5 5.5v13"/></svg>');

  var section = null;
  var root = null;
  var track = null;
  var slides = [];
  var names = [];
  var index = 0;
  var started = false;

  var timer = 0;
  var lockTimer = 0;
  var touchTimer = 0;
  var programmatic = false;
  /* Cada motivo de pausa es independiente: la rotación corre solo si no hay ninguno. */
  var holds = { hover: false, focus: false, touch: false, offscreen: false, hidden: false, overlay: false, user: false };

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  /* ---- Marcado ---------------------------------------------------------------- */
  function slide(product, i, list) {
    var media = MS.catalog.primaryMedia(product);
    var info = MS.catalog.availabilityInfo(product);
    var canBuy = MS.catalog.canBuy(product);
    var titleId = "ms-banner-title-" + i;
    var size = media && media.width && media.height
      ? html` width="${media.width}" height="${media.height}"`
      : "";

    return html`
      <article class="ms-banner ms-banner--${i % 2 ? "blue" : "cyan"}${media ? "" : " ms-banner--text"}" data-ms-slide aria-roledescription="afiche" aria-labelledby="${titleId}">
        ${media ? html`
          <div class="ms-banner__media">
            <span class="ms-banner__halo" aria-hidden="true"></span>
            <span class="ms-banner__platform" aria-hidden="true"></span>
            <span class="ms-photo ms-banner__photo">
              <img src="${U.asset(media.src)}" alt="${media.alt || product.name}"${size} loading="lazy" decoding="async">
            </span>
          </div>` : ""}
        <div class="ms-banner__body">
          <p class="ms-banner__index ms-num" aria-hidden="true">${pad(i + 1)}<span> / ${pad(list.length)}</span></p>
          <p class="ms-eyebrow">${product.category}</p>
          <h3 class="ms-banner__title" id="${titleId}">${product.name}</h3>
          ${product.summary ? html`<p class="ms-banner__summary">${product.summary}</p>` : ""}
          <div class="ms-banner__meta">
            <p class="ms-price ms-price--xl">${U.priceHtml(product.price)}</p>
            ${info ? html`<span class="ms-status ms-status--${info.tone}">${info.label}</span>` : ""}
          </div>
          <div class="ms-banner__actions">
            ${canBuy
              ? html`<button type="button" class="ms-btn ms-btn--primary ms-btn--lg" data-ms-banner-buy="${product.id}">${MS.icon("bag")}Comprar</button>`
              : html`<button type="button" class="ms-btn ms-btn--primary ms-btn--lg" disabled>Agotado</button>`}
            <button type="button" class="ms-btn ms-btn--secondary ms-btn--lg" data-ms-banner-details="${product.id}">Ver detalles</button>
          </div>
        </div>
      </article>`;
  }

  function controls(products) {
    if (products.length < 2) return "";
    return html`
      <div class="ms-banners__bar">
        <div class="ms-banners__dots" role="group" aria-label="Elegir afiche">
          ${products.map(function (p, i) {
            return html`<button type="button" class="ms-banners__dot" data-ms-banner-go="${i}" aria-label="Afiche ${i + 1} de ${products.length}: ${p.shortName}"></button>`;
          })}
        </div>
        <div class="ms-banners__controls">
          <button type="button" class="ms-icon-btn ms-icon-btn--round ms-banners__toggle" data-ms-banner-toggle></button>
          <button type="button" class="ms-icon-btn ms-icon-btn--round ms-banners__arrow" data-ms-banner-prev aria-label="Afiche anterior">${MS.icon("chevron-left")}</button>
          <button type="button" class="ms-icon-btn ms-icon-btn--round ms-banners__arrow" data-ms-banner-next aria-label="Afiche siguiente">${MS.icon("chevron-right")}</button>
        </div>
      </div>
      <p class="ms-sr-only" aria-live="polite" data-ms-banner-status></p>`;
  }

  function renderSkeleton() {
    stop();
    section.hidden = false;
    root.setAttribute("aria-busy", "true");
    track = null;
    slides = [];
    /* El HTML estático ya trae el esqueleto: no se repinta si sigue ahí. */
    if (U.$(".ms-banner--skeleton", root)) return;
    root.innerHTML = String(html`<div class="ms-banner ms-banner--skeleton ms-skeleton" aria-hidden="true"></div>`);
  }

  function render() {
    var products = MS.catalog.all().slice(0, MAX_SLIDES);
    stop();
    if (!products.length) { hide(); return; }

    section.hidden = false;
    root.removeAttribute("aria-busy");
    root.innerHTML = String(html`
      <div class="ms-banners__track" data-ms-banners-track tabindex="0" role="group" aria-roledescription="carrusel" aria-label="Productos destacados">
        ${products.map(slide)}
      </div>
      ${controls(products)}`);

    track = U.$("[data-ms-banners-track]", root);
    slides = U.$$("[data-ms-slide]", track);
    names = products.map(function (p) { return p.shortName; });
    index = 0;
    holds.user = false;

    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("scrollend", unlock);
    track.addEventListener("keydown", onKeydown);
    track.addEventListener("touchstart", onTouchStart, { passive: true });
    track.addEventListener("touchend", onTouchEnd, { passive: true });
    track.addEventListener("touchcancel", onTouchEnd, { passive: true });

    paint(false);
    schedule();
  }

  /* Catálogo vacío o con error: la sección completa desaparece. */
  function hide() {
    stop();
    track = null;
    slides = [];
    root.innerHTML = "";
    root.removeAttribute("aria-busy");
    section.hidden = true;
  }

  /* ---- Posición ------------------------------------------------------------------ */
  function offsetOf(i) { return slides[i].offsetLeft - slides[0].offsetLeft; }

  function nearest() {
    var left = track.scrollLeft, best = 0, bestDistance = Infinity;
    for (var i = 0; i < slides.length; i++) {
      var distance = Math.abs(offsetOf(i) - left);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    return best;
  }

  function paint(announce) {
    U.$$("[data-ms-banner-go]", root).forEach(function (dot, i) {
      if (i === index) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
    slides.forEach(function (s, i) { s.classList.toggle("is-active", i === index); });
    var status = U.$("[data-ms-banner-status]", root);
    if (status && announce) status.textContent = "Afiche " + (index + 1) + " de " + slides.length + ": " + names[index];
  }

  function go(target, opts) {
    opts = opts || {};
    if (!track || !slides.length) return;
    var count = slides.length;
    var next = opts.wrap ? (target % count + count) % count : U.clamp(target, 0, count - 1);
    var smooth = opts.smooth !== false && !U.reducedMotion();

    index = next;
    paint(!opts.auto);

    /* Mientras dura el desplazamiento pedido por código se ignora la detección
       por scroll: evita que los puntos parpadeen al pasar por afiches intermedios. */
    programmatic = true;
    w.clearTimeout(lockTimer);
    lockTimer = w.setTimeout(unlock, smooth ? 900 : 60);

    track.scrollTo({ left: offsetOf(next), behavior: smooth ? "smooth" : "auto" });
  }

  /* Fin del desplazamiento pedido por código: se confirma el afiche que quedó a la vista. */
  function unlock() {
    w.clearTimeout(lockTimer);
    if (!programmatic) return;
    programmatic = false;
    if (!track || !slides.length) return;
    var n = nearest();
    if (n !== index) { index = n; paint(false); }
  }

  var scrollFrame = 0;
  function onScroll() {
    if (programmatic || scrollFrame) return;
    scrollFrame = w.requestAnimationFrame(function () {
      scrollFrame = 0;
      if (!track || programmatic) return;
      var n = nearest();
      if (n === index) return;
      index = n;
      paint(true);
      schedule();
    });
  }

  /* ---- Rotación automática --------------------------------------------------------- */
  function canAutoplay() { return slides.length > 1 && !U.reducedMotion(); }

  function isHeld() {
    for (var key in holds) if (holds[key]) return true;
    return false;
  }

  function stop() {
    w.clearTimeout(timer);
    timer = 0;
    if (root) root.classList.remove("is-playing");
  }

  function schedule() {
    stop();
    paintToggle();
    if (!track || !canAutoplay() || isHeld()) return;
    void root.offsetWidth; // reinicia la barra de progreso del punto activo
    root.classList.add("is-playing");
    timer = w.setTimeout(function () {
      timer = 0;
      go(index + 1, { wrap: true, auto: true });
      schedule();
    }, AUTOPLAY_MS);
  }

  function setHold(reason, value) {
    if (holds[reason] === value) return;
    holds[reason] = value;
    schedule();
  }

  function paintToggle() {
    var btn = root ? U.$("[data-ms-banner-toggle]", root) : null;
    if (!btn) return;
    btn.hidden = !canAutoplay();
    var paused = holds.user;
    btn.setAttribute("aria-label", paused ? "Reanudar la rotación automática" : "Pausar la rotación automática");
    if (btn.getAttribute("data-ms-state") === (paused ? "paused" : "playing")) return;
    btn.setAttribute("data-ms-state", paused ? "paused" : "playing");
    btn.innerHTML = String(paused ? MS.icon("play") : PAUSE_ICON);
  }

  /* ---- Eventos ----------------------------------------------------------------------- */
  function onKeydown(e) {
    if (e.target !== track) return; // solo cuando el foco está en el carrusel, no en sus botones
    var target = null;
    if (e.key === "ArrowRight") target = index + 1;
    else if (e.key === "ArrowLeft") target = index - 1;
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = slides.length - 1;
    if (target === null) return;
    e.preventDefault();
    go(target);
    schedule();
  }

  function onTouchStart() {
    w.clearTimeout(touchTimer);
    setHold("touch", true);
  }
  function onTouchEnd() {
    w.clearTimeout(touchTimer);
    touchTimer = w.setTimeout(function () { setHold("touch", false); }, TOUCH_RESUME_MS);
  }

  function scrollToCatalog() {
    var target = d.getElementById("catalogo");
    if (target) target.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
  }

  function openDetails(id, trigger) {
    if (MS.productSheet && typeof MS.productSheet.open === "function") MS.productSheet.open(id, { trigger: trigger });
    else scrollToCatalog();
  }

  function buy(id, trigger) {
    var product = MS.catalog.byId(id);
    if (!product || !MS.catalog.canBuy(product)) return;
    if (!MS.cart || !MS.checkout || typeof MS.checkout.open !== "function") {
      /* Sin el panel de compra en esta página, el camino sigue por la ficha. */
      openDetails(id, trigger);
      return;
    }
    if (!MS.cart.ensure(id)) {
      if (MS.toast) MS.toast("No pudimos agregar este producto a tu pedido.", { type: "error" });
      return;
    }
    MS.checkout.open({ source: "banner", productId: id, trigger: trigger });
  }

  function onClick(e) {
    if (!e.target.closest) return;
    var btn = e.target.closest("button");
    if (!btn || !root.contains(btn)) return;

    if (btn.hasAttribute("data-ms-banner-buy")) { buy(btn.getAttribute("data-ms-banner-buy"), btn); return; }
    if (btn.hasAttribute("data-ms-banner-details")) { openDetails(btn.getAttribute("data-ms-banner-details"), btn); return; }
    if (btn.hasAttribute("data-ms-banner-go")) { go(parseInt(btn.getAttribute("data-ms-banner-go"), 10) || 0); schedule(); return; }
    if (btn.hasAttribute("data-ms-banner-prev")) { go(index - 1, { wrap: true }); schedule(); return; }
    if (btn.hasAttribute("data-ms-banner-next")) { go(index + 1, { wrap: true }); schedule(); return; }
    if (btn.hasAttribute("data-ms-banner-toggle")) setHold("user", !holds.user);
  }

  function bindOnce() {
    /* La barra de progreso del punto activo dura lo mismo que el temporizador. */
    root.style.setProperty("--ms-banners-interval", AUTOPLAY_MS + "ms");
    root.addEventListener("click", onClick);

    root.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") setHold("hover", true); });
    root.addEventListener("pointerleave", function () { setHold("hover", false); });
    root.addEventListener("focusin", function () { setHold("focus", true); });
    root.addEventListener("focusout", function (e) {
      if (!e.relatedTarget || !root.contains(e.relatedTarget)) setHold("focus", false);
    });

    d.addEventListener("visibilitychange", function () { setHold("hidden", d.hidden); });

    if ("IntersectionObserver" in w) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { setHold("offscreen", !entry.isIntersecting); });
      }, { threshold: 0.35 }).observe(root);
    }

    function overlayState() { setHold("overlay", !!(MS.overlay && MS.overlay.count && MS.overlay.count() > 0)); }
    MS.bus.on("overlay:open", overlayState);
    MS.bus.on("overlay:close", overlayState);

    /* Al cambiar el ancho, el afiche activo vuelve a quedar alineado. */
    w.addEventListener("resize", U.debounce(function () {
      if (track && slides.length) go(index, { smooth: false, auto: true });
    }, 200));
  }

  function onStatus(detail) {
    var status = detail && detail.status;
    if (status === "ready") render();
    else if (status === "error") hide();
    else renderSkeleton();
  }

  function init() {
    if (started) return;
    section = U.$("[data-ms-banners-section]");
    root = d.getElementById("ms-banners-root");
    if (!section || !root) return;
    started = true;
    if (!MS.catalog) { hide(); return; }

    bindOnce();
    MS.bus.on("catalog:status", onStatus);
    onStatus({ status: MS.catalog.status });
  }

  MS.register("banners", { init: init });
})(window, document);
