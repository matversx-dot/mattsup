/* ==========================================================================
   MattSUP · Hero
   Composición con las fotografías reales del catálogo (hasta tres piezas en
   capas), antetítulo con las categorías reales y fila de datos confirmados.

   Ganchos del DOM (index.html):
     [data-ms-hero]           sección
     [data-ms-hero-eyebrow]   antetítulo → categorías del catálogo
     [data-ms-hero-facts]     lista de datos → MattSUP.config
     #ms-hero-stage           escenario de las fotografías
   Usa: MattSUP.catalog, MattSUP.productSheet.open(id, { trigger })
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS) return;
  var U = MS.util;
  var html = U.html;

  var MAX_TILES = 3;
  var PARALLAX_PX = 10;
  /* Profundidad de cada capa: la pieza frontal se mueve más que las de fondo. */
  var DEPTH = [1, -0.55, 0.7];

  var hero = null;
  var stage = null;
  var layers = [];
  var started = false;
  var parallaxBound = false;

  function enabled(item) { return !!(item && item.enabled); }

  /* ---- Datos confirmados (pago, entrega, atención) ----------------------------- */
  function renderFacts() {
    var list = U.$("[data-ms-hero-facts]", hero);
    var cfg = MS.config;
    if (!list || !cfg) return;

    var payment = (cfg.payments || []).filter(enabled)[0];
    var modes = (cfg.delivery || []).filter(enabled);
    var hasWhatsapp = !!(cfg.contact && cfg.contact.whatsapp);
    var items = [];

    if (payment) {
      items.push(html`<li class="ms-hero__fact ms-hero__fact--pay">${MS.icon(payment.icon || "wallet")}<span>Pago con ${payment.label}</span></li>`);
    }
    if (modes.length) {
      items.push(html`<li class="ms-hero__fact ms-hero__fact--delivery">${MS.icon("truck")}<span>${modes.map(function (m) { return m.label; }).join(" · ")}</span></li>`);
    }
    if (hasWhatsapp) {
      items.push(html`<li class="ms-hero__fact ms-hero__fact--contact">${MS.icon("whatsapp")}<span>Atención por WhatsApp</span></li>`);
    }

    list.innerHTML = String(html`${items}`);
    list.hidden = !items.length;
  }

  /* ---- Antetítulo con las categorías reales -------------------------------------- */
  function renderEyebrow() {
    var node = U.$("[data-ms-hero-eyebrow]", hero);
    if (!node) return;
    var names = MS.catalog.categories().map(function (c) { return c.name; }).filter(Boolean);
    if (names.length) node.textContent = names.join(" · ");
  }

  /* ---- Escenario ------------------------------------------------------------------ */
  function decor() {
    return html`<span class="ms-hero__glow" data-ms-depth="-0.3" aria-hidden="true"></span><span class="ms-hero__ring" aria-hidden="true"></span>`;
  }

  function showStage(visible) {
    stage.hidden = !visible;
    hero.classList.toggle("ms-hero--solo", !visible);
  }

  function renderSkeleton() {
    showStage(true);
    stage.setAttribute("aria-busy", "true");
    /* El HTML estático ya trae el esqueleto: no se repinta si sigue ahí. */
    if (U.$(".ms-hero-tile__card--skeleton", stage)) return;
    var order = [2, 3, 1];
    stage.innerHTML = String(html`${decor()}
      <div class="ms-hero__tiles ms-hero__tiles--n3" aria-hidden="true">
        ${order.map(function (n) {
          return html`<div class="ms-hero-tile ms-hero-tile--${n}"><span class="ms-hero-tile__card ms-hero-tile__card--skeleton ms-skeleton"></span></div>`;
        })}
      </div>`);
    layers = [];
  }

  function tile(product, i) {
    var media = MS.catalog.primaryMedia(product);
    var size = media.width && media.height
      ? html` width="${media.width}" height="${media.height}"`
      : "";
    return html`
      <li class="ms-hero-tile ms-hero-tile--${i + 1} ms-enter ms-enter--scale" style="--ms-i: ${i + 1}">
        <div class="ms-hero-tile__shift" data-ms-depth="${DEPTH[i]}">
          <div class="ms-hero-tile__float">
            <button type="button" class="ms-hero-tile__card" data-ms-hero-open="${product.id}" aria-label="Ver detalles de ${product.name}, ${U.money(product.price)}">
              <span class="ms-photo ms-hero-tile__photo">
                <img src="${U.asset(media.src)}" alt="${media.alt || product.name}"${size} decoding="async">
              </span>
              <span class="ms-hero-tile__caption">
                <span class="ms-hero-tile__name">${product.shortName}</span>
                <span class="ms-price ms-hero-tile__price">${U.priceHtml(product.price)}</span>
              </span>
            </button>
          </div>
        </div>
      </li>`;
  }

  function renderTiles() {
    var products = MS.catalog.all().filter(function (p) { return !!MS.catalog.primaryMedia(p); }).slice(0, MAX_TILES);
    if (!products.length) { collapse(); return; }

    showStage(true);
    stage.removeAttribute("aria-busy");
    stage.innerHTML = String(html`${decor()}
      <ul class="ms-hero__tiles ms-hero__tiles--n${products.length}" role="list" aria-label="Productos del catálogo">
        ${products.map(tile)}
      </ul>`);
    layers = U.$$("[data-ms-depth]", stage);
    bindParallax();
  }

  /* Sin catálogo o con error: la columna de texto queda sola, sin huecos. */
  function collapse() {
    stage.removeAttribute("aria-busy");
    stage.innerHTML = "";
    layers = [];
    showStage(false);
  }

  function onStatus(detail) {
    var status = detail && detail.status;
    if (status === "ready") { renderEyebrow(); renderTiles(); }
    else if (status === "error") collapse();
    else renderSkeleton();
  }

  /* ---- Paralaje sutil con el puntero -------------------------------------------------
     Solo en punteros finos y sin movimiento reducido. Se interpola en cada
     fotograma y el bucle se detiene cuando las capas llegan a su destino.       */
  function bindParallax() {
    if (parallaxBound || U.reducedMotion() || !w.matchMedia) return;
    if (!w.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    parallaxBound = true;

    var targetX = 0, targetY = 0, x = 0, y = 0, frame = 0;

    function tick() {
      x += (targetX - x) * 0.08;
      y += (targetY - y) * 0.08;
      for (var i = 0; i < layers.length; i++) {
        var k = parseFloat(layers[i].getAttribute("data-ms-depth")) || 0;
        layers[i].style.transform = "translate3d(" + (x * k * PARALLAX_PX).toFixed(2) + "px, " + (y * k * PARALLAX_PX).toFixed(2) + "px, 0)";
      }
      var moving = Math.abs(targetX - x) > 0.002 || Math.abs(targetY - y) > 0.002;
      frame = moving ? w.requestAnimationFrame(tick) : 0;
    }
    function kick() { if (!frame) frame = w.requestAnimationFrame(tick); }

    hero.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch" || stage.hidden || !layers.length) return;
      var r = hero.getBoundingClientRect();
      if (!r.width || !r.height) return;
      targetX = U.clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
      targetY = U.clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
      kick();
    }, { passive: true });

    hero.addEventListener("pointerleave", function () { targetX = 0; targetY = 0; kick(); });
  }

  function onClick(e) {
    var btn = e.target.closest ? e.target.closest("[data-ms-hero-open]") : null;
    if (!btn || !stage.contains(btn)) return;
    var id = btn.getAttribute("data-ms-hero-open");
    if (MS.productSheet && typeof MS.productSheet.open === "function") {
      MS.productSheet.open(id, { trigger: btn });
      return;
    }
    /* Sin la ficha cargada en esta página, la pieza lleva al catálogo. */
    var target = d.getElementById("catalogo");
    if (target) target.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
  }

  function init() {
    if (started) return;
    hero = U.$("[data-ms-hero]");
    if (!hero) return;
    started = true;
    stage = d.getElementById("ms-hero-stage");

    renderFacts();
    if (!stage || !MS.catalog) {
      if (stage) collapse();
      return;
    }
    stage.addEventListener("click", onClick);
    MS.bus.on("catalog:status", onStatus);
    onStatus({ status: MS.catalog.status });
  }

  MS.register("hero", { init: init });
})(window, document);
