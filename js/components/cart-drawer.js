/* ==========================================================================
   MattSUP · Carrito lateral
   --------------------------------------------------------------------------
   Crea una sola vez aside#ms-cart y lo abre con MattSUP.overlay (foco,
   Escape, bloqueo de scroll y devolución del foco se gestionan allí).

   API:  MattSUP.cartDrawer.open(trigger) · MattSUP.cartDrawer.close()

   Ganchos del DOM, delegados en document (sirven para nodos creados después):
     [data-ms-cart-open]    cualquier elemento que abre el carrito
     [data-ms-cart-count]   insignia con el número de unidades (oculta en 0)

   Se repinta con "cart:change" y "catalog:ready": las líneas del pedido solo
   se resuelven cuando el catálogo está cargado. Las filas se actualizan en
   su sitio (sin recrearlas) para que el foco no se pierda al cambiar cantidades.
   ========================================================================== */
(function (w, d) {
  "use strict";

  var MS = w.MattSUP;
  if (!MS || !MS.util) return;
  var U = MS.util;
  var html = U.html;

  var ID = "ms-cart";
  var TITLE_ID = "ms-cart-title";
  var CATALOG_ANCHOR = "catalogo";
  var SKELETON_ROWS = 2;
  var COUNT_CAP = 99;
  var POP_MS = 420;

  var el = null;
  var refs = {};
  var started = false;
  var mode = "";            // loading | error | empty | lines
  var lastCount = null;     // null hasta la primera sincronización de insignias
  var retrying = false;
  var openedBy = null;

  /* ---- Utilidades ---------------------------------------------------------- */

  function unitsLabel(n) {
    return n + (n === 1 ? " unidad" : " unidades");
  }

  function toast(message, opts) {
    if (typeof MS.toast === "function") MS.toast(message, opts);
  }

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function part(row, name) {
    return row.querySelector('[data-ms-cart-part="' + name + '"]');
  }

  function control(row, act) {
    return row ? row.querySelector('[data-ms-cart-act="' + act + '"]') : null;
  }

  function rows() {
    return U.$$(".ms-cart__row[data-ms-line]", refs.list);
  }

  function rowById(id) {
    return rows().filter(function (row) { return row.getAttribute("data-ms-line") === id; })[0] || null;
  }

  function scrollToNode(node) {
    try {
      node.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
    } catch (e) {
      node.scrollIntoView(true);
    }
  }

  /* ---- Plantillas ------------------------------------------------------------ */

  function shellTpl() {
    return html`
      <aside class="ms-drawer ms-cart" id="${ID}" role="dialog" aria-modal="true" aria-labelledby="${TITLE_ID}" hidden>
        <header class="ms-panel-head ms-cart__head">
          <div class="ms-cart__heading">
            <h2 class="ms-panel-title" id="${TITLE_ID}">Tu carrito</h2>
            <p class="ms-cart__units" data-ms-cart-ref="units" hidden></p>
          </div>
          <button type="button" class="ms-icon-btn ms-icon-btn--plain" data-ms-cart-act="close" aria-label="Cerrar carrito">${MS.icon("close")}</button>
        </header>
        <div class="ms-panel-body ms-cart__body">
          <ul class="ms-cart__list" role="list" aria-label="Productos en tu carrito" data-ms-cart-ref="list"></ul>
          <div class="ms-cart__state" data-ms-cart-ref="state" hidden></div>
        </div>
        <footer class="ms-panel-foot ms-cart__foot" data-ms-cart-ref="foot" hidden>
          <dl class="ms-totals" data-ms-cart-ref="totals"></dl>
          <div class="ms-cart__actions">
            <button type="button" class="ms-btn ms-btn--primary ms-btn--block ms-cart__cta" data-ms-cart-act="checkout"><span>Continuar con la compra</span>${MS.icon("arrow-right", { cls: "ms-icon--nudge" })}</button>
            <button type="button" class="ms-btn ms-btn--ghost ms-btn--block" data-ms-cart-act="continue">Seguir comprando</button>
          </div>
        </footer>
        <p class="ms-sr-only" role="status" aria-live="polite" data-ms-cart-ref="live"></p>
      </aside>`;
  }

  function thumbTpl(product) {
    var media = MS.catalog.primaryMedia(product);
    if (!media || !media.src) {
      return html`<span class="ms-photo ms-photo--placeholder ms-cart__photo">${MS.icon("image", { label: "Foto pendiente" })}</span>`;
    }
    return html`<span class="ms-photo ms-cart__photo"><img src="${U.asset(media.src)}" alt="${media.alt || product.name}" width="64" height="64" loading="lazy" decoding="async"></span>`;
  }

  /* Parte fija de la fila; cantidad, importes y límites los escribe patchRow(). */
  function rowTpl(line) {
    var product = line.product;
    /* Sello solo si el sistema indica que ya no se puede comprar (p. ej. agotado). */
    var stamp = MS.catalog.canBuy(product) ? null : MS.catalog.availabilityInfo(product);
    return html`
      <li class="ms-cart__row" data-ms-line="${line.id}">
        <button type="button" class="ms-cart__thumb" data-ms-cart-act="details" tabindex="-1" aria-label="Ver detalles de ${product.name}">${thumbTpl(product)}</button>
        <div class="ms-cart__info">
          <h3 class="ms-cart__name"><button type="button" class="ms-cart__name-btn" data-ms-cart-act="details"><span class="ms-cart__name-text">${product.name}</span></button></h3>
          <p class="ms-cart__unit" data-ms-cart-part="unit"></p>
          ${stamp ? html`<span class="ms-status ms-status--${stamp.tone} ms-cart__flag">${stamp.label}</span>` : ""}
        </div>
        <button type="button" class="ms-icon-btn ms-icon-btn--plain ms-cart__remove" data-ms-cart-act="remove" aria-label="Quitar ${product.name}">${MS.icon("trash")}</button>
        <div class="ms-cart__controls">
          <div class="ms-qty ms-cart__qty" role="group" aria-label="Cantidad de ${product.name}">
            <button type="button" data-ms-cart-act="dec" aria-label="Reducir cantidad de ${product.name}">${MS.icon("minus", { size: "sm" })}</button>
            <output data-ms-cart-part="qty"></output>
            <button type="button" data-ms-cart-act="inc" aria-label="Aumentar cantidad de ${product.name}">${MS.icon("plus", { size: "sm" })}</button>
          </div>
          <p class="ms-price ms-cart__line-total" data-ms-cart-part="total"></p>
          <p class="ms-cart__hint" data-ms-cart-part="hint" hidden>Alcanzaste la cantidad máxima de este producto.</p>
        </div>
      </li>`;
  }

  function skeletonRowTpl() {
    return html`
      <li class="ms-cart__row ms-cart__row--skeleton" aria-hidden="true">
        <div class="ms-skeleton ms-cart__sk ms-cart__sk--photo"></div>
        <div class="ms-cart__info">
          <div class="ms-skeleton ms-cart__sk ms-cart__sk--name"></div>
          <div class="ms-skeleton ms-cart__sk ms-cart__sk--unit"></div>
        </div>
        <div class="ms-cart__controls">
          <div class="ms-skeleton ms-cart__sk ms-cart__sk--qty"></div>
          <div class="ms-skeleton ms-cart__sk ms-cart__sk--total"></div>
        </div>
      </li>`;
  }

  function emptyTpl() {
    /* Con el catálogo en la página se desplaza hasta él; si no, enlaza a la tienda. */
    var action = d.getElementById(CATALOG_ANCHOR)
      ? html`<button type="button" class="ms-btn ms-btn--secondary" data-ms-cart-act="catalog">Ver catálogo</button>`
      : html`<a class="ms-btn ms-btn--secondary" href="${U.asset("index.html")}#${CATALOG_ANCHOR}">Ver catálogo</a>`;
    return html`
      <div class="ms-empty">
        <span class="ms-empty__icon">${MS.icon("bag", { size: "lg" })}</span>
        <h3 class="ms-empty__title">Tu carrito está vacío</h3>
        <p class="ms-empty__text">Agrega un producto del catálogo para empezar tu pedido.</p>
        ${action}
      </div>`;
  }

  function errorTpl() {
    return html`
      <div class="ms-empty ms-empty--error" role="alert">
        <span class="ms-empty__icon">${MS.icon("alert", { size: "lg" })}</span>
        <h3 class="ms-empty__title">No pudimos mostrar tu carrito</h3>
        <p class="ms-empty__text">Necesitamos cargar el catálogo para mostrar tus productos.</p>
        <button type="button" class="ms-btn ms-btn--secondary" data-ms-cart-act="retry">${MS.icon("refresh")}<span>Reintentar</span></button>
      </div>`;
  }

  /* PUNTO DE INTEGRACIÓN: los importes se calculan en el navegador con los
     precios del catálogo (MattSUP.cart). El total definitivo y el costo de
     envío los confirma el sistema de pedidos en el panel de compra.           */
  function totalsTpl() {
    var discount = MS.cart.discount();
    return html`
      <div class="ms-totals__row"><dt>Subtotal</dt><dd>${U.money(MS.cart.subtotal())}</dd></div>
      ${discount > 0 ? html`<div class="ms-totals__row"><dt>Ahorro por combo</dt><dd class="ms-cart__saving">− ${U.money(discount)}</dd></div>` : ""}
      <div class="ms-totals__row ms-totals__row--muted"><dt>Envío</dt><dd>Se confirma antes de pagar</dd></div>
      <div class="ms-totals__row ms-totals__row--total"><dt>Total de productos</dt><dd><span class="ms-price ms-cart__grand">${U.priceHtml(MS.cart.total())}</span></dd></div>`;
  }

  /* ---- Pintado ------------------------------------------------------------------ */

  function showState(tpl, next) {
    refs.list.hidden = true;
    refs.list.textContent = "";
    refs.list.removeAttribute("aria-busy");
    refs.state.innerHTML = String(tpl);
    refs.state.hidden = false;
    mode = next;
  }

  function renderLoading() {
    if (mode === "loading") return;
    var items = [];
    for (var i = 0; i < SKELETON_ROWS; i++) items.push(skeletonRowTpl());
    refs.state.hidden = true;
    refs.state.textContent = "";
    refs.list.innerHTML = String(html`${items}`);
    refs.list.setAttribute("aria-busy", "true");
    refs.list.hidden = false;
    mode = "loading";
  }

  function patchRow(row, line) {
    var max = MS.cart.maxQty(line.id);
    var canBuy = MS.catalog.canBuy(line.product);
    var atMax = line.qty >= max;
    var total = part(row, "total");
    var amount = U.amount(line.lineTotal);

    setText(part(row, "qty"), String(line.qty));
    setText(part(row, "unit"), U.money(line.unitPrice) + " por unidad");
    if (total.getAttribute("data-ms-amount") !== amount) {
      total.setAttribute("data-ms-amount", amount);
      total.innerHTML = String(html`<span class="ms-sr-only">Importe: </span>${U.priceHtml(line.lineTotal)}`);
    }
    control(row, "dec").disabled = line.qty <= 1;
    control(row, "inc").disabled = !canBuy || atMax;
    part(row, "hint").hidden = !(canBuy && atMax);
  }

  /* Actualiza por clave: conserva las filas que siguen en el pedido, crea las
     nuevas y retira las que ya no están. rebuild=true las recrea todas (cuando
     el catálogo vuelve a cargar pueden haber cambiado nombre, foto o precio). */
  function renderLines(lines, rebuild) {
    if (mode !== "lines" || rebuild) refs.list.textContent = "";
    refs.state.hidden = true;
    refs.state.textContent = "";
    refs.list.removeAttribute("aria-busy");
    refs.list.hidden = false;
    mode = "lines";

    var existing = Object.create(null);
    rows().forEach(function (row) { existing[row.getAttribute("data-ms-line")] = row; });

    var previous = null;
    lines.forEach(function (line) {
      var row = existing[line.id];
      if (row) delete existing[line.id];
      else row = U.el(rowTpl(line));
      patchRow(row, line);
      var expected = previous ? previous.nextElementSibling : refs.list.firstElementChild;
      if (row !== expected) refs.list.insertBefore(row, expected);
      previous = row;
    });

    Object.keys(existing).forEach(function (id) {
      var gone = existing[id];
      if (gone.parentNode) gone.parentNode.removeChild(gone);
    });
  }

  function renderSummary() {
    var hasLines = mode === "lines";
    setText(refs.units, hasLines ? unitsLabel(MS.cart.count()) : "");
    refs.units.hidden = !hasLines;
    refs.foot.hidden = !hasLines;
    if (hasLines) refs.totals.innerHTML = String(totalsTpl());
  }

  /* Corrige cantidades guardadas que ya no son válidas (más que el tope actual
     o valores extraños en el almacenamiento). Cada corrección emite
     "cart:change" y, con él, un repintado completo.                            */
  function enforceLimits() {
    var changed = false;
    MS.cart.lines().forEach(function (line) {
      var stored = MS.cart.qty(line.id);
      var qty = Math.round(Number(stored));
      if (!isFinite(qty) || qty < 1) {
        changed = true;
        MS.cart.remove(line.id);
        return;
      }
      var max = MS.cart.maxQty(line.id);
      if (qty !== stored || qty > max) {
        changed = true;
        MS.cart.setQty(line.id, Math.min(qty, max));
      }
    });
    return changed;
  }

  /* ---- Foco estable ---------------------------------------------------------------- */

  function captureFocus() {
    var active = d.activeElement;
    if (!active || active === d.body || !el.contains(active)) return null;
    var row = active.closest(".ms-cart__row");
    return {
      node: active,
      id: row ? row.getAttribute("data-ms-line") : null,
      act: active.getAttribute("data-ms-cart-act"),
      index: row ? rows().indexOf(row) : -1
    };
  }

  function usable(node) {
    return node && !node.disabled && !node.closest("[hidden]") ? node : null;
  }

  /* Tras repintar, el control enfocado puede haber quedado deshabilitado (− en 1,
     + en el tope) o haber desaparecido (línea quitada): se pasa al más cercano. */
  function restoreFocus(snapshot) {
    if (!snapshot || !MS.overlay.isOpen(el) || MS.overlay.top() !== el) return;
    if (d.activeElement === snapshot.node && el.contains(snapshot.node) && usable(snapshot.node)) return;

    var target = null;
    var row = snapshot.id == null ? null : rowById(snapshot.id);
    if (row) {
      target = usable(control(row, snapshot.act));
      if (!target && snapshot.act === "dec") target = usable(control(row, "inc"));
      if (!target && snapshot.act === "inc") target = usable(control(row, "dec"));
      if (!target) target = usable(control(row, "remove"));
    } else if (snapshot.index > -1) {
      var list = rows();
      if (list.length) target = usable(control(list[Math.min(snapshot.index, list.length - 1)], "remove"));
    }
    if (!target) target = usable(U.$(".ms-btn", refs.state)) || control(el, "close");
    if (target) {
      try { target.focus(); } catch (e) { /* sin foco */ }
    }
  }

  function render(rebuild) {
    if (!el) return;
    var status = MS.catalog.status;
    /* La corrección ya disparó su propio repintado con el estado final. */
    if (status === "ready" && enforceLimits()) return;

    var snapshot = captureFocus();
    var lines = MS.cart.lines();

    if (lines.length) {
      retrying = false;
      renderLines(lines, rebuild);
    } else if (status === "ready") {
      retrying = false;
      if (mode !== "empty") showState(emptyTpl(), "empty");
    } else if (status === "error") {
      retrying = false;
      showState(errorTpl(), "error");
    } else if (!(retrying && mode === "error")) {
      /* Sin catálogo no se sabe qué hay en el pedido: no se muestra como vacío. */
      renderLoading();
    }

    renderSummary();
    restoreFocus(snapshot);
  }

  /* ---- Insignias y disparadores ------------------------------------------------------ */

  function pop(node) {
    node.classList.remove("is-pop");
    void node.offsetWidth; // reinicia la animación aunque la clase ya estuviera
    node.classList.add("is-pop");
    w.clearTimeout(node._msPopTimer);
    node._msPopTimer = w.setTimeout(function () { node.classList.remove("is-pop"); }, POP_MS);
  }

  function syncBadges(animate) {
    var count = MS.cart.count();
    var text = count > COUNT_CAP ? COUNT_CAP + "+" : String(count);
    var grew = animate && lastCount !== null && count > lastCount;
    var label = count === 0
      ? "Abrir carrito: está vacío"
      : "Abrir carrito: " + count + (count === 1 ? " producto" : " productos") + " en el carrito";

    U.$$("[data-ms-cart-count]").forEach(function (badge) {
      setText(badge, text);
      badge.hidden = count === 0;
      if (grew) pop(badge);
    });

    U.$$("[data-ms-cart-open]").forEach(function (opener) {
      /* Solo se renombra el disparador que es un icono o lleva insignia; uno con
         texto propio («Ver carrito») conserva su nombre visible.               */
      if (opener.hasAttribute("aria-label") || opener.querySelector("[data-ms-cart-count]")) {
        opener.setAttribute("aria-label", label);
      }
      if (!opener.hasAttribute("aria-haspopup")) opener.setAttribute("aria-haspopup", "dialog");
    });

    lastCount = count;
  }

  /* ---- Acciones ------------------------------------------------------------------------ */

  function open(trigger) {
    if (!started) init();
    if (!el || MS.overlay.isOpen(el)) return;
    /* En una página sin catálogo visible nadie lo habrá cargado todavía. */
    if (MS.catalog.status === "idle") MS.catalog.load();
    render();
    openedBy = trigger && typeof trigger.focus === "function" ? trigger : d.activeElement;
    MS.overlay.open(el, { trigger: openedBy });
  }

  function close() {
    if (el) MS.overlay.close(el, "close");
  }

  function goToCheckout() {
    if (!MS.checkout || typeof MS.checkout.open !== "function") {
      toast("El panel de compra no está disponible en esta página.", { type: "error" });
      return;
    }
    /* El foco vuelve al control que abrió el carrito cuando se cierre el panel de compra. */
    var trigger = openedBy && d.contains(openedBy) ? openedBy : undefined;
    close();
    MS.checkout.open({ source: "cart", trigger: trigger });
  }

  function goToCatalog() {
    close();
    var target = d.getElementById(CATALOG_ANCHOR);
    if (target) scrollToNode(target);
  }

  function openDetails(id, trigger) {
    if (MS.productSheet && typeof MS.productSheet.open === "function") {
      MS.productSheet.open(id, { trigger: trigger });
    } else {
      toast("La ficha de este producto no está disponible en esta página.", { type: "error" });
    }
  }

  function changeQty(id, delta) {
    var qty = MS.cart.qty(id);
    var next = qty + delta;
    if (next < 1 || next > MS.cart.maxQty(id)) return;
    MS.cart.setQty(id, next);
  }

  function removeLine(id) {
    var product = MS.catalog.byId(id);
    MS.cart.remove(id);
    setText(refs.live, "");
    setText(refs.live, product ? "Quitaste " + product.name + " del carrito." : "Producto quitado del carrito.");
  }

  function retry(button) {
    if (retrying) return;
    retrying = true;
    button.classList.add("is-loading");
    button.setAttribute("aria-busy", "true");
    MS.catalog.load({ force: true });
  }

  /* ---- Eventos ---------------------------------------------------------------------------- */

  function onPanelClick(e) {
    var target = e.target && e.target.closest ? e.target.closest("[data-ms-cart-act]") : null;
    if (!target || !el.contains(target) || target.disabled) return;
    var row = target.closest(".ms-cart__row");
    var id = row ? row.getAttribute("data-ms-line") : "";
    switch (target.getAttribute("data-ms-cart-act")) {
      case "close":
      case "continue": close(); break;
      case "checkout": goToCheckout(); break;
      case "catalog": goToCatalog(); break;
      case "retry": retry(target); break;
      case "details": openDetails(id, target); break;
      case "inc": changeQty(id, 1); break;
      case "dec": changeQty(id, -1); break;
      case "remove": removeLine(id); break;
      default: break;
    }
  }

  function onDocumentClick(e) {
    var opener = e.target && e.target.closest ? e.target.closest("[data-ms-cart-open]") : null;
    if (!opener) return;
    e.preventDefault();
    open(opener);
  }

  /* Una miniatura que no carga pasa a ser un espacio «Foto pendiente». */
  function onImageError(e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG") return;
    var photo = img.closest(".ms-photo");
    if (!photo) return;
    photo.classList.add("ms-photo--placeholder");
    photo.innerHTML = String(MS.icon("image", { label: "Foto pendiente" }));
  }

  function init() {
    if (started || !d.body || !MS.catalog || !MS.cart || !MS.overlay) return;
    started = true;

    var stale = d.getElementById(ID);
    if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
    el = U.el(shellTpl());
    d.body.appendChild(el);
    U.$$("[data-ms-cart-ref]", el).forEach(function (node) {
      refs[node.getAttribute("data-ms-cart-ref")] = node;
    });

    el.addEventListener("click", onPanelClick);
    el.addEventListener("error", onImageError, true);
    d.addEventListener("click", onDocumentClick);

    MS.bus.on("cart:change", function () {
      render();
      syncBadges(true);
    });
    MS.bus.on("catalog:ready", function () {
      render(true);
      syncBadges(false);
    });
    /* "ready" ya llega por catalog:ready; aquí solo interesan carga y error. */
    MS.bus.on("catalog:status", function (detail) {
      if (!detail || detail.status !== "ready") render();
    });
    /* Insignias y disparadores que otros componentes pintan después de este init. */
    MS.bus.on("app:ready", function () { syncBadges(false); });
    MS.bus.on("overlay:open", function () { syncBadges(false); });

    render();
    syncBadges(false);
  }

  MS.cartDrawer = { open: open, close: close };

  MS.register("cartDrawer", { init: init });
})(window, document);
