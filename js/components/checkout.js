/* ==========================================================================
   MattSUP · Panel de confirmación de compra
   --------------------------------------------------------------------------
   Tres pasos sobre el mismo carrito (MattSUP.cart), sin un segundo sistema de
   pedidos:  1 Datos y entrega  →  2 Revisión  →  3 Confirmación.

   API:      MattSUP.checkout.open({ source, productId, trigger })
             MattSUP.checkout.close()
             MattSUP.checkout.setAdapter(adaptador)
   Eventos:  "checkout:open" { source } · "checkout:step" { step } ·
             "checkout:result" { status: "confirmed" | "handoff" | "error" }

   El pedido lo envía el adaptador activo (MattSUP.checkoutAdapter, definido en
   js/integration/checkout-adapter.js). El paso 3 muestra lo que el adaptador
   responde: este archivo nunca da un pedido por registrado por su cuenta.

   Modalidades de entrega, métodos de pago, distritos y contacto salen de
   MattSUP.config; productos y precios, de MattSUP.catalog / MattSUP.cart.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;
  var html = U.html;

  var DIALOG_ID = "ms-checkout";
  var FORM_ID = "ms-checkout-form";
  var DRAFT_KEY = "mattsup-checkout-draft";
  var STEPS = ["Datos y entrega", "Revisión", "Confirmación"];
  var FIELD_KEYS = ["agency", "district", "address", "reference", "location"];
  var FALLBACK_ERROR = "El sistema de pedidos no respondió. Inténtalo de nuevo.";
  var SHIPPING_PENDING = "Se confirma antes de pagar";
  var QUOTE_TIMEOUT = 12000;
  var LEAVE_MS = 140;

  var root = null;
  var refs = {};
  var inited = false;
  var swapToken = 0;
  var quoteToken = 0;
  var state = freshState();

  /* ---- Utilidades -------------------------------------------------------------- */
  function text(value) { return value == null ? "" : String(value).trim(); }
  function str(value) { return typeof value === "string" ? value : ""; }
  function isAmount(value) { return typeof value === "number" && isFinite(value) && value >= 0; }
  function round2(value) { return +Number(value).toFixed(2); }
  function slug(value) {
    return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
  }

  function cfg() { return MS.config || {}; }
  function adapter() { return MS.checkoutAdapter || null; }
  function adapterHas(name) { var a = adapter(); return !!a && typeof a[name] === "function"; }

  /* Solo se ofrece lo que la configuración marca expresamente como habilitado. */
  function enabled(list) {
    return (Array.isArray(list) ? list : []).filter(function (item) {
      return item && item.enabled === true && item.id != null;
    });
  }
  function deliveryModes() { return enabled(cfg().delivery); }
  function paymentMethods() { return enabled(cfg().payments); }
  function districts() { return Array.isArray(cfg().limaDistricts) ? cfg().limaDistricts : []; }

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return null;
  }
  function currentMode() { return state.draft.modeId ? findById(deliveryModes(), state.draft.modeId) : null; }
  function currentPayment() { return state.draft.paymentId ? findById(paymentMethods(), state.draft.paymentId) : null; }
  function modeFields(mode) {
    return mode && Array.isArray(mode.fields)
      ? mode.fields.filter(function (key) { return FIELD_KEYS.indexOf(key) > -1; })
      : [];
  }

  function isOpen() { return !!root && MS.overlay.isOpen(root); }
  function isWide() { return !!(w.matchMedia && w.matchMedia("(min-width: 900px)").matches); }
  function visible(node) { return !!node && (node.offsetWidth > 0 || node.offsetHeight > 0); }

  /* ---- Estado ------------------------------------------------------------------ */
  function freshQuote() { return { key: "", status: "idle", cost: null, note: "" }; }
  function freshAgency() { return { status: "idle", results: [], token: 0 }; }

  function emptyDraft() {
    return {
      name: "",
      phone: "",
      modeId: "",
      fields: { agency: "", agencyPick: null, district: "", address: "", reference: "", location: "" },
      paymentId: "",
      notes: ""
    };
  }

  function freshState() {
    return {
      step: 1,
      view: "flow",
      source: "store",
      draft: emptyDraft(),
      draftCleared: false,
      validated: false,
      summaryOpen: false,
      swapping: false,
      submitting: false,
      error: "",
      result: null,
      order: null,
      orderShipNote: "",
      quote: freshQuote(),
      agency: freshAgency(),
      pendingProductId: null
    };
  }

  /* ---- Borrador (sessionStorage) ----------------------------------------------- */
  function loadDraft() {
    var saved = U.session.get(DRAFT_KEY, null);
    var draft = emptyDraft();
    if (saved && typeof saved === "object") {
      var fields = saved.fields && typeof saved.fields === "object" ? saved.fields : {};
      draft.name = str(saved.name);
      draft.phone = str(saved.phone);
      draft.notes = str(saved.notes);
      draft.modeId = str(saved.modeId);
      draft.paymentId = str(saved.paymentId);
      FIELD_KEYS.forEach(function (key) { draft.fields[key] = str(fields[key]); });
      draft.fields.agencyPick = cleanAgency(fields.agencyPick);
    }
    /* La configuración puede haber cambiado desde que se guardó el borrador. */
    var modes = deliveryModes();
    var pays = paymentMethods();
    if (!findById(modes, draft.modeId)) draft.modeId = modes.length === 1 ? String(modes[0].id) : "";
    if (!findById(pays, draft.paymentId)) draft.paymentId = pays.length ? String(pays[0].id) : "";
    if (districts().indexOf(draft.fields.district) === -1) draft.fields.district = "";
    return draft;
  }

  function saveDraft() {
    if (state.draftCleared) return;
    var dr = state.draft;
    U.session.set(DRAFT_KEY, {
      name: dr.name,
      phone: dr.phone,
      modeId: dr.modeId,
      fields: {
        agency: dr.fields.agency,
        agencyPick: dr.fields.agencyPick,
        district: dr.fields.district,
        address: dr.fields.address,
        reference: dr.fields.reference,
        location: dr.fields.location
      },
      paymentId: dr.paymentId,
      notes: dr.notes
    });
  }
  var saveDraftSoon = U.debounce(saveDraft, 250);

  function clearDraft() {
    state.draftCleared = true;
    state.draft = emptyDraft();
    U.session.del(DRAFT_KEY);
  }

  /* ---- Teléfono ---------------------------------------------------------------- */
  function phoneDigits(value) {
    return String(value == null ? "" : value).replace(/[\s-]/g, "").replace(/^\+51/, "");
  }
  function validPhone(value) { return /^9\d{8}$/.test(phoneDigits(value)); }
  function prettyPhone(value) {
    var digits = phoneDigits(value);
    return /^\d{9}$/.test(digits) ? digits.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : text(value);
  }

  /* ---- Agencias ---------------------------------------------------------------- */
  function usesAgencySearch() { return adapterHas("getShalomAgencies"); }

  function cleanAgency(a) {
    if (!a || typeof a !== "object" || a.id == null || !text(a.name)) return null;
    return { id: String(a.id), name: text(a.name), address: text(a.address), city: text(a.city) };
  }
  function agencyMeta(a) { return [a.address, a.city].filter(Boolean).join(" · "); }
  function agencyLabel(a) {
    var meta = agencyMeta(a);
    return a.name + (meta ? " — " + meta : "");
  }

  /* Datos de entrega que aplican a la modalidad elegida (los demás van vacíos). */
  function deliveryValues() {
    var f = state.draft.fields;
    var keys = modeFields(currentMode());
    var values = { agency: "", district: "", address: "", reference: "", location: "" };
    var pick = null;
    keys.forEach(function (key) { values[key] = text(f[key]); });
    if (keys.indexOf("agency") > -1 && usesAgencySearch() && f.agencyPick) {
      pick = f.agencyPick;
      values.agency = agencyLabel(pick);
    }
    return { values: values, pick: pick };
  }

  /* ---- Envío y totales ------------------------------------------------------------
     El costo solo aparece cuando el sistema lo conoce: lo da la configuración
     (mode.cost numérico) o el adaptador (quoteDelivery). Nunca se inventa.        */
  function quoteKey() {
    var dv = deliveryValues();
    return JSON.stringify([
      state.draft.modeId,
      dv.values,
      dv.pick ? dv.pick.id : "",
      MS.cart.lines().map(function (line) { return [line.id, line.qty]; })
    ]);
  }

  function shipping() {
    var mode = currentMode();
    var base = mode && isAmount(mode.cost) ? mode.cost : null;
    var q = state.quote;
    if (mode && q.status !== "idle" && q.key === quoteKey()) {
      if (q.status === "loading") return { loading: true, cost: null, note: "" };
      if (q.status === "done") return { loading: false, cost: q.cost != null ? q.cost : base, note: q.note };
    }
    return { loading: false, cost: base, note: "" };
  }

  function liveTotals() {
    var subtotal = MS.cart.subtotal();
    var discount = MS.cart.discount();
    var products = MS.cart.total();
    var ship = shipping();
    var known = !ship.loading && isAmount(ship.cost);
    return {
      subtotal: subtotal,
      discount: discount,
      products: products,
      ship: ship,
      known: known,
      total: known ? round2(products + ship.cost) : products
    };
  }

  function orderTotals(order) {
    return {
      subtotal: order.subtotal,
      discount: order.discount,
      products: round2(order.subtotal - order.discount),
      ship: { loading: false, cost: order.deliveryCost, note: state.orderShipNote },
      known: isAmount(order.deliveryCost),
      total: order.total
    };
  }

  /* En el paso 3 el resumen es la copia del pedido enviado, no el carrito vivo. */
  function showsSnapshot() { return !!(state.result && state.order); }
  function activeTotals() { return showsSnapshot() ? orderTotals(state.order) : liveTotals(); }

  function liveLines() {
    return MS.cart.lines().map(function (line) {
      return {
        id: line.id,
        name: line.product.name,
        desc: line.product.summary,
        qty: line.qty,
        max: MS.cart.maxQty(line.id),
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        media: MS.catalog.primaryMedia(line.product),
        stamp: MS.catalog.availabilityInfo(line.product) // null si el sistema no da el dato
      };
    });
  }

  /* Líneas que el sistema marca expresamente como agotadas: bloquean el avance. */
  function blockedLines() {
    if (showsSnapshot()) return [];
    return MS.cart.lines().filter(function (line) { return !MS.catalog.canBuy(line.product); });
  }

  function orderLines(order) {
    return order.lines.map(function (line) {
      var product = MS.catalog.byId(line.id);
      return {
        id: line.id,
        name: line.name,
        desc: product ? product.summary : "",
        qty: line.qty,
        max: line.qty,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        media: product ? MS.catalog.primaryMedia(product) : null
      };
    });
  }
  function activeLines() { return showsSnapshot() ? orderLines(state.order) : liveLines(); }

  /* Pedido que recibe el adaptador (contrato en checkout-adapter.js). */
  function buildOrder() {
    var dr = state.draft;
    var mode = currentMode();
    var pay = currentPayment();
    var dv = deliveryValues();
    var totals = liveTotals();
    var delivery = {
      modeId: mode ? String(mode.id) : "",
      modeLabel: mode ? text(mode.label) : "",
      agency: dv.values.agency,
      district: dv.values.district,
      address: dv.values.address,
      reference: dv.values.reference,
      location: dv.values.location
    };
    if (dv.pick) delivery.agencyId = dv.pick.id;
    return {
      lines: MS.cart.lines().map(function (line) {
        return { id: line.id, name: line.product.name, qty: line.qty, unitPrice: line.unitPrice, lineTotal: line.lineTotal };
      }),
      subtotal: totals.subtotal,
      discount: totals.discount,
      deliveryCost: totals.known ? totals.ship.cost : null,
      total: totals.total,
      buyer: { name: text(dr.name), phone: phoneDigits(dr.phone) },
      delivery: delivery,
      payment: { methodId: pay ? String(pay.id) : "", label: pay ? text(pay.label) : "" },
      notes: text(dr.notes),
      source: state.source,
      createdAt: new Date().toISOString()
    };
  }

  /* ---- Validación -------------------------------------------------------------- */
  function activeKeys() {
    var keys = ["name", "phone"];
    if (deliveryModes().length) keys.push("mode");
    modeFields(currentMode()).forEach(function (key) { keys.push(key); });
    if (paymentMethods().length) keys.push("payment");
    return keys;
  }

  function check(key) {
    var dr = state.draft;
    var f = dr.fields;
    switch (key) {
      case "name":
        return text(dr.name).length >= 3 ? "" : "Escribe tu nombre completo.";
      case "phone":
        if (!text(dr.phone)) return "Escribe tu número de celular.";
        return validPhone(dr.phone) ? "" : "Ingresa un celular de 9 dígitos que empiece con 9.";
      case "mode":
        return currentMode() ? "" : "Elige una modalidad de entrega.";
      case "payment":
        return currentPayment() ? "" : "Elige un método de pago.";
      case "agency":
        if (usesAgencySearch()) {
          if (f.agencyPick) return "";
          /* Si el buscador falla, se acepta el texto: MattSUP valida la agencia después. */
          if (state.agency.status === "error" && text(f.agency)) return "";
          return text(f.agency) ? "Elige una agencia de la lista." : "Busca y elige tu agencia Shalom de destino.";
        }
        return text(f.agency) ? "" : "Escribe la agencia Shalom de destino.";
      case "district":
        return text(f.district) ? "" : "Elige tu distrito.";
      case "address":
        return text(f.address) ? "" : "Escribe la dirección de entrega.";
      case "location":
        return text(f.location) ? "" : "Escribe el punto de entrega que propones.";
      default:
        return "";
    }
  }

  function invalidKeys() {
    return activeKeys().filter(function (key) { return !!check(key); });
  }

  function openPanel() { return U.$(".ms-checkout__reveal.is-open", refs.stage); }

  function fieldWrap(key) {
    var scope = FIELD_KEYS.indexOf(key) > -1 ? openPanel() : refs.stage;
    if (!scope) return null;
    var wraps = U.$$("[data-co-field]", scope);
    for (var i = 0; i < wraps.length; i++) if (wraps[i].getAttribute("data-co-field") === key) return wraps[i];
    return null;
  }

  /* El grupo de modalidades contiene los campos de cada opción: su mensaje de
     error es el que le pertenece a él, no el primero que aparece dentro. */
  function ownError(wrap) {
    var list = U.$$(".ms-field__error", wrap);
    for (var i = 0; i < list.length; i++) if (list[i].closest("[data-co-field]") === wrap) return list[i];
    return null;
  }

  function setFieldError(key, message) {
    var wrap = fieldWrap(key);
    if (!wrap) return;
    var error = ownError(wrap);
    var targets = wrap.hasAttribute("role") ? [wrap] : U.$$("input, select, textarea", wrap);
    wrap.classList.toggle("is-invalid", !!message);
    if (error) error.textContent = message || "";
    targets.forEach(function (control) {
      var hint = control.id ? d.getElementById(control.id + "-hint") : null;
      if (message && error) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", error.id);
      } else {
        control.removeAttribute("aria-invalid");
        if (hint) control.setAttribute("aria-describedby", hint.id);
        else control.removeAttribute("aria-describedby");
      }
    });
  }

  function applyErrors() {
    activeKeys().forEach(function (key) { setFieldError(key, check(key)); });
  }

  /* ---- Foco y avisos para lectores de pantalla --------------------------------- */
  function announce(message) {
    if (!refs.live) return;
    refs.live.textContent = "";
    w.setTimeout(function () { if (refs.live) refs.live.textContent = message; }, 60);
  }

  function focusNode(node, reveal) {
    if (!node) return;
    try { node.focus({ preventScroll: true }); } catch (e) { /* nodo no enfocable */ }
    if (!reveal || !node.scrollIntoView) return;
    try {
      node.scrollIntoView({ block: "center", behavior: U.reducedMotion() ? "auto" : "smooth" });
    } catch (e) {
      node.scrollIntoView();
    }
  }

  function focusField(key) {
    var wrap = fieldWrap(key);
    if (!wrap) return;
    var target = U.$("input:checked:not([disabled])", wrap) ||
      U.$("input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])", wrap);
    focusNode(target || wrap, true);
  }

  function focusAfterStep(opts) {
    var node = null;
    if (opts.focusKey) { focusField(opts.focusKey); return; }
    if (opts.focus === "name") node = d.getElementById("ms-checkout-name");
    if (opts.focus === "delivery" || opts.focus === "payment") {
      var wrap = fieldWrap(opts.focus === "delivery" ? "mode" : "payment");
      node = wrap ? (U.$("input:checked", wrap) || U.$("input", wrap)) : null;
    }
    if (node) { focusNode(node, true); return; }
    focusNode(U.$("[data-co-heading]", refs.stage) || refs.title, false);
  }

  /* Repinta un bloque sin que el teclado pierda su sitio. */
  function keepFocus(scope, paint) {
    var active = d.activeElement;
    var inside = !!(active && scope.contains(active));
    var key = inside && active.getAttribute ? active.getAttribute("data-co-key") : null;
    paint();
    if (!inside) return;
    var target = null;
    var nodes = U.$$("[data-co-key]", scope);
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute("data-co-key") === key) { target = nodes[i]; break; }
    }
    if (target && target.disabled) {
      /* Al llegar al límite, el foco pasa al otro botón de la misma cantidad
         (nunca a «Quitar», para que un Enter repetido no borre la línea). */
      var group = target.closest(".ms-qty");
      target = group ? U.$("button:not([disabled])", group) : null;
    }
    if (!target) target = U.$$("button:not([disabled])", scope).filter(visible)[0] || refs.title;
    focusNode(target, false);
  }

  /* ---- Plantillas: estructura fija --------------------------------------------- */
  function stepsHtml() {
    return STEPS.map(function (label, i) {
      return html`<li class="ms-checkout__step">
        <span class="ms-checkout__step-dot"><span class="ms-checkout__step-num">${i + 1}</span>${MS.icon("check", { size: "sm", cls: "ms-checkout__step-check" })}</span>
        <span class="ms-checkout__step-label">${label}<span class="ms-sr-only" data-co-step-state></span></span>
        ${i < STEPS.length - 1 ? html`<span class="ms-checkout__step-line" aria-hidden="true"><span class="ms-checkout__step-fill"></span></span>` : ""}
      </li>`;
    });
  }

  function shellHtml() {
    var brand = cfg().brand || {};
    var name = brand.name || "MattSUP";
    return html`<div class="ms-dialog ms-checkout" id="${DIALOG_ID}" role="dialog" aria-modal="true" aria-labelledby="ms-checkout-title" hidden>
      <div class="ms-dialog__panel ms-checkout__panel" data-co-ref="panel">
        <header class="ms-checkout__head">
          <div class="ms-checkout__brand">${brand.logo
            ? html`<img class="ms-checkout__logo" src="${U.asset(brand.logo)}" alt="${name}" width="264" height="76" decoding="async">`
            : html`<span class="ms-checkout__wordmark">${name}</span>`}</div>
          <h2 class="ms-checkout__title" id="ms-checkout-title" tabindex="-1" data-co-ref="title">Confirmar compra</h2>
          <button type="button" class="ms-icon-btn ms-checkout__close" data-co-ref="close" data-co-action="close" aria-label="Cerrar la confirmación de compra">${MS.icon("close")}</button>
          <ol class="ms-checkout__steps" data-co-ref="steps" aria-label="Pasos de la compra">${stepsHtml()}</ol>
        </header>
        <div class="ms-panel-body ms-checkout__body" data-co-ref="body">
          <div class="ms-checkout__layout">
            <section class="ms-checkout__summary" data-co-ref="summary" aria-label="Resumen del pedido"></section>
            <div class="ms-checkout__main" data-co-ref="main">
              <div class="ms-checkout__stage" data-co-ref="stage"></div>
            </div>
          </div>
        </div>
        <footer class="ms-panel-foot ms-checkout__foot" data-co-ref="foot"></footer>
        <p class="ms-sr-only" role="status" aria-live="polite" data-co-ref="live"></p>
      </div>
    </div>`;
  }

  /* ---- Plantillas: resumen del pedido ------------------------------------------ */
  function toggleText() {
    return state.summaryOpen ? "Ocultar resumen del pedido" : "Ver resumen del pedido";
  }

  function lineHtml(line, readonly) {
    var thumb = line.media
      ? html`<div class="ms-photo ms-checkout__thumb"><img class="ms-checkout__thumb-img" src="${U.asset(line.media.src)}" alt="${line.media.alt || line.name}" width="72" height="72" loading="lazy" decoding="async"></div>`
      : html`<div class="ms-photo ms-photo--placeholder ms-checkout__thumb" role="img" aria-label="${"Sin fotografía de " + line.name}">${MS.icon("image")}</div>`;
    var controls = readonly
      ? html`<span class="ms-checkout__line-qty">Cantidad: <span class="ms-checkout__line-qty-value">${line.qty}</span></span>`
      : html`<div class="ms-qty ms-checkout__qty" role="group" aria-label="${"Cantidad de " + line.name}">
          <button type="button" data-co-action="dec" data-co-id="${line.id}" data-co-key="${"dec:" + line.id}" aria-label="Quitar una unidad" ${line.qty <= 1 ? "disabled" : ""}>${MS.icon("minus", { size: "sm" })}</button>
          <span class="ms-qty__value">${line.qty}</span>
          <button type="button" data-co-action="inc" data-co-id="${line.id}" data-co-key="${"inc:" + line.id}" aria-label="Agregar una unidad" ${line.qty >= line.max ? "disabled" : ""}>${MS.icon("plus", { size: "sm" })}</button>
        </div>`;
    return html`<li class="ms-checkout__line" data-co-line="${line.id}">
      ${thumb}
      <div class="ms-checkout__line-info">
        <p class="ms-checkout__line-name">${line.name}</p>
        ${line.stamp ? html`<span class="ms-status ms-status--${line.stamp.tone} ms-checkout__line-stamp">${line.stamp.label}</span>` : ""}
        ${line.desc ? html`<p class="ms-checkout__line-desc">${line.desc}</p>` : ""}
        <p class="ms-checkout__line-unit">${U.money(line.unitPrice)} c/u</p>
      </div>
      ${readonly ? "" : html`<button type="button" class="ms-icon-btn ms-icon-btn--plain ms-checkout__remove" data-co-action="remove" data-co-id="${line.id}" data-co-key="${"remove:" + line.id}" aria-label="${"Quitar " + line.name + " del pedido"}">${MS.icon("trash")}</button>`}
      <div class="ms-checkout__line-foot">
        ${controls}
        <span class="ms-price ms-checkout__line-total">${U.priceHtml(line.lineTotal)}</span>
      </div>
    </li>`;
  }

  function totalsHtml(t) {
    var ship;
    if (t.ship.loading) {
      ship = html`<div class="ms-totals__row ms-totals__row--muted"><dt class="ms-checkout__quoting">Envío<span class="ms-spinner ms-checkout__spinner" aria-hidden="true"></span></dt><dd>Calculando…</dd></div>`;
    } else if (t.known) {
      ship = html`<div class="ms-totals__row"><dt>Envío</dt><dd>${U.money(t.ship.cost)}</dd></div>`;
    } else {
      ship = html`<div class="ms-totals__row ms-totals__row--muted"><dt>Envío</dt><dd>${t.ship.note || SHIPPING_PENDING}</dd></div>`;
    }
    var note = t.known ? t.ship.note : "El envío se suma al confirmarse.";
    return html`<dl class="ms-totals">
        <div class="ms-totals__row"><dt>Subtotal</dt><dd>${U.money(t.subtotal)}</dd></div>
        ${t.discount > 0 ? html`<div class="ms-totals__row"><dt>Ahorro por combo</dt><dd>− ${U.money(t.discount)}</dd></div>` : ""}
        ${ship}
        <div class="ms-totals__row ms-totals__row--total"><dt>${t.known ? "Total" : "Total de productos"}</dt><dd>${U.money(t.total)}</dd></div>
      </dl>
      ${note ? html`<p class="ms-muted ms-checkout__totals-note">${note}</p>` : ""}`;
  }

  function summaryHtml() {
    var lines = activeLines();
    var totals = activeTotals();
    var readonly = showsSnapshot();
    var units = lines.reduce(function (n, line) { return n + line.qty; }, 0);
    return html`<button type="button" class="ms-checkout__summary-toggle" data-co-action="toggle-summary" data-co-key="summary-toggle" aria-expanded="${state.summaryOpen ? "true" : "false"}" aria-controls="ms-checkout-summary-body">
        <span class="ms-checkout__summary-toggle-label">${MS.icon("bag")}<span data-co-toggle-text>${toggleText()}</span></span>
        <span class="ms-price ms-checkout__summary-toggle-total" data-co-grand>${U.priceHtml(totals.total)}</span>
        ${MS.icon("chevron-down", { cls: "ms-checkout__summary-chevron" })}
      </button>
      <div class="ms-checkout__summary-body" id="ms-checkout-summary-body">
        <div class="ms-checkout__summary-inner">
          <div class="ms-checkout__summary-pad">
            <div class="ms-checkout__summary-head">
              <h3 class="ms-checkout__summary-title">Resumen del pedido</h3>
              <span class="ms-checkout__summary-count">${units} ${units === 1 ? "unidad" : "unidades"}</span>
            </div>
            <ul class="ms-checkout__lines" data-co-lines>${lines.map(function (line) { return lineHtml(line, readonly); })}</ul>
            <div class="ms-checkout__summary-totals" data-co-totals>${totalsHtml(totals)}</div>
          </div>
        </div>
      </div>`;
  }

  /* ---- Plantillas: paso 1, datos y entrega ------------------------------------- */
  function requiredMark(required) {
    return required
      ? html` <span class="ms-field__req" aria-hidden="true">*</span>`
      : html` <span class="ms-checkout__optional">(opcional)</span>`;
  }

  function legendInner(iconName, label, optional) {
    return html`<span class="ms-checkout__legend-inner"><span class="ms-checkout__legend-icon">${MS.icon(iconName, { size: "sm" })}</span><span>${label}${optional ? requiredMark(false) : ""}</span></span>`;
  }

  function inputField(o) {
    var hintId = o.id + "-hint";
    return html`<div class="ms-field${o.wide ? " ms-checkout__field--wide" : ""}" data-co-field="${o.key}">
      <label class="ms-field__label" for="${o.id}">${o.label}${requiredMark(o.required)}</label>
      <input class="ms-input" id="${o.id}" name="${o.name}" type="${o.type || "text"}" value="${o.value || ""}" data-co-bind="${o.key}" autocomplete="${o.autocomplete || "off"}" maxlength="${o.maxlength || 120}" ${o.inputmode ? html`inputmode="${o.inputmode}"` : ""} ${o.placeholder ? html`placeholder="${o.placeholder}"` : ""} ${o.hint ? html`aria-describedby="${hintId}"` : ""} ${o.required ? "required" : ""} ${o.disabled ? "disabled" : ""}>
      ${o.hint ? html`<p class="ms-field__hint" id="${hintId}">${o.hint}</p>` : ""}
      <p class="ms-field__error" id="${o.id + "-error"}"></p>
    </div>`;
  }

  function districtFieldHtml(id, open, wide) {
    var value = state.draft.fields.district;
    return html`<div class="ms-field${wide ? " ms-checkout__field--wide" : ""}" data-co-field="district">
      <label class="ms-field__label" for="${id}">Distrito${requiredMark(true)}</label>
      <select class="ms-select" id="${id}" name="district" data-co-bind="district" required ${open ? "" : "disabled"}>
        <option value="">Elige tu distrito</option>
        ${districts().map(function (name) {
          return html`<option value="${name}" ${name === value ? "selected" : ""}>${name}</option>`;
        })}
      </select>
      <p class="ms-field__error" id="${id + "-error"}"></p>
    </div>`;
  }

  /* Resultados del buscador: salen siempre del adaptador, nunca de una lista propia. */
  function agencyResultsHtml() {
    var a = state.agency;
    if (a.status === "loading") {
      return html`<p class="ms-checkout__agency-status"><span class="ms-spinner ms-checkout__spinner" aria-hidden="true"></span><span>Buscando agencias…</span></p>`;
    }
    if (a.status === "error") {
      return html`<div class="ms-note ms-note--warning">${MS.icon("alert")}<p>No pudimos consultar las agencias. Deja escrita la ciudad y el nombre de la agencia: MattSUP la valida contigo antes del envío.</p></div>`;
    }
    if (a.status === "done" && !a.results.length) {
      return html`<p class="ms-checkout__agency-status">No encontramos agencias con esa búsqueda. Prueba con otra ciudad o con otro nombre.</p>`;
    }
    if (a.status === "done") {
      return html`<ul class="ms-checkout__agencies" aria-label="Agencias encontradas">${a.results.map(function (agency, i) {
        var meta = agencyMeta(agency);
        return html`<li><button type="button" class="ms-checkout__agency" data-co-action="pick-agency" data-co-index="${i}"><span class="ms-checkout__agency-name">${agency.name}</span>${meta ? html`<span class="ms-checkout__agency-meta">${meta}</span>` : ""}</button></li>`;
      })}</ul>`;
    }
    return "";
  }

  function agencyInnerHtml(id, open) {
    var f = state.draft.fields;
    var pick = f.agencyPick;
    if (pick) {
      var meta = agencyMeta(pick);
      return html`<span class="ms-field__label" id="${id + "-label"}">Agencia Shalom de destino</span>
        <div class="ms-checkout__agency-picked" role="group" aria-labelledby="${id + "-label"}">
          <span class="ms-checkout__agency-picked-icon">${MS.icon("check", { size: "sm" })}</span>
          <span class="ms-checkout__agency-copy"><span class="ms-checkout__agency-name">${pick.name}</span>${meta ? html`<span class="ms-checkout__agency-meta">${meta}</span>` : ""}</span>
          <button type="button" class="ms-btn ms-btn--ghost" data-co-action="clear-agency" aria-label="Cambiar la agencia elegida" ${open ? "" : "disabled"}>Cambiar</button>
        </div>
        <p class="ms-field__error" id="${id + "-error"}"></p>`;
    }
    return html`<label class="ms-field__label" for="${id}">Agencia Shalom de destino${requiredMark(true)}</label>
      <span class="ms-input-wrap">${MS.icon("search")}<input class="ms-input" id="${id}" name="agency" type="text" value="${f.agency}" data-co-bind="agency" data-co-agency-search autocomplete="off" maxlength="80" aria-describedby="${id + "-hint"}" aria-controls="${id + "-results"}" required ${open ? "" : "disabled"}></span>
      <p class="ms-field__hint" id="${id + "-hint"}">Escribe la ciudad o el nombre de la agencia y elige una de la lista.</p>
      <p class="ms-field__error" id="${id + "-error"}"></p>
      <div class="ms-checkout__agency-results" id="${id + "-results"}" data-co-agency-results>${agencyResultsHtml()}</div>`;
  }

  function agencyFieldHtml(id, open) {
    if (!usesAgencySearch()) {
      return inputField({
        key: "agency", id: id, name: "agency", label: "Agencia Shalom de destino", required: true,
        value: state.draft.fields.agency, maxlength: 120, wide: true, disabled: !open,
        hint: "Escribe la ciudad y el nombre de la agencia. MattSUP la valida contigo antes del envío."
      });
    }
    return html`<div class="ms-field ms-checkout__field--wide" data-co-field="agency" data-co-agency="${id}">${agencyInnerHtml(id, open)}</div>`;
  }

  function modeFieldsHtml(mode, open) {
    var keys = modeFields(mode);
    if (!keys.length) return "";
    var f = state.draft.fields;
    var suffix = slug(mode.id);
    var paired = keys.indexOf("district") > -1 && keys.indexOf("address") > -1;
    return html`<div class="ms-checkout__grid">${keys.map(function (key) {
      var id = "ms-checkout-" + key + "-" + suffix;
      if (key === "agency") return agencyFieldHtml(id, open);
      if (key === "district") return districtFieldHtml(id, open, !paired);
      if (key === "address") {
        return inputField({ key: key, id: id, name: "address", label: "Dirección", required: true, value: f.address, autocomplete: "street-address", maxlength: 160, wide: !paired, disabled: !open });
      }
      if (key === "reference") {
        return inputField({ key: key, id: id, name: "reference", label: "Referencia", required: false, value: f.reference, maxlength: 160, wide: true, disabled: !open });
      }
      return inputField({ key: key, id: id, name: "location", label: "Punto de entrega que propones", required: true, value: f.location, maxlength: 160, wide: true, disabled: !open, hint: "Lo confirmamos contigo por WhatsApp." });
    })}</div>`;
  }

  function modeOptionHtml(mode) {
    var id = "ms-checkout-mode-" + slug(mode.id);
    var open = String(mode.id) === state.draft.modeId;
    var known = isAmount(mode.cost);
    var note = !known ? text(mode.costNote) : "";
    var fields = modeFieldsHtml(mode, open);
    var hasPanel = !!note || !!fields;
    return html`<div class="ms-checkout__option">
      <label class="ms-choice ms-checkout__choice${open ? " is-selected" : ""}" for="${id}">
        <input type="radio" id="${id}" name="ms-checkout-mode" value="${mode.id}" ${hasPanel ? html`aria-controls="${id + "-panel"}"` : ""} ${open ? "checked" : ""}>
        <span class="ms-checkout__choice-main">
          <span class="ms-checkout__choice-icon">${MS.icon(mode.icon || "truck")}</span>
          <span class="ms-checkout__choice-copy">
            <span class="ms-choice__title">${mode.label}</span>
            ${mode.summary ? html`<span class="ms-choice__text">${mode.summary}</span>` : ""}
          </span>
        </span>
        <span class="ms-choice__aside ms-checkout__choice-cost${known ? "" : " ms-checkout__choice-cost--pending"}">${known ? U.money(mode.cost) : "Por confirmar"}</span>
      </label>
      ${hasPanel ? html`<div class="ms-checkout__reveal${open ? " is-open" : ""}" id="${id + "-panel"}" data-co-panel="${mode.id}">
        <div class="ms-checkout__reveal-inner">
          <div class="ms-checkout__reveal-pad">
            ${note ? html`<p class="ms-checkout__cost-note">${MS.icon("info", { size: "sm", cls: "ms-checkout__cost-icon" })}<span>${note}</span></p>` : ""}
            ${fields}
          </div>
        </div>
      </div>` : ""}
    </div>`;
  }

  function deliveryGroupHtml() {
    var modes = deliveryModes();
    return html`<fieldset class="ms-checkout__group" id="ms-checkout-delivery">
      <legend class="ms-checkout__legend" id="ms-checkout-delivery-title">${legendInner("truck", "Modalidad de entrega")}</legend>
      ${modes.length
        ? html`<div class="ms-field ms-checkout__choices" data-co-field="mode" role="radiogroup" aria-labelledby="ms-checkout-delivery-title" aria-required="true">
            ${modes.map(modeOptionHtml)}
            <p class="ms-field__error" id="ms-checkout-mode-error"></p>
          </div>`
        : html`<div class="ms-note ms-note--warning">${MS.icon("alert")}<p>Por ahora no hay modalidades de entrega habilitadas. La entrega se coordina directamente con MattSUP.</p></div>`}
    </fieldset>`;
  }

  function paymentGroupHtml() {
    var methods = paymentMethods();
    var selected = state.draft.paymentId;
    return html`<fieldset class="ms-checkout__group" id="ms-checkout-payment">
      <legend class="ms-checkout__legend" id="ms-checkout-payment-title">${legendInner("wallet", "Método de pago")}</legend>
      ${methods.length
        ? html`<div class="ms-field ms-checkout__choices" data-co-field="payment" role="radiogroup" aria-labelledby="ms-checkout-payment-title" aria-required="true">
            ${methods.map(function (method) {
              var id = "ms-checkout-pay-" + slug(method.id);
              var on = String(method.id) === selected;
              return html`<label class="ms-choice ms-checkout__choice${on ? " is-selected" : ""}" for="${id}">
                <input type="radio" id="${id}" name="ms-checkout-payment" value="${method.id}" ${on ? "checked" : ""}>
                <span class="ms-checkout__choice-main">
                  <span class="ms-checkout__choice-icon">${MS.icon(method.icon || "wallet")}</span>
                  <span class="ms-checkout__choice-copy">
                    <span class="ms-choice__title">${method.label}</span>
                    ${method.detail ? html`<span class="ms-choice__text">${method.detail}</span>` : ""}
                  </span>
                </span>
              </label>`;
            })}
            <p class="ms-field__error" id="ms-checkout-payment-error"></p>
          </div>`
        : html`<div class="ms-note ms-note--warning">${MS.icon("alert")}<p>Por ahora no hay métodos de pago habilitados. El pago se coordina directamente con MattSUP.</p></div>`}
      ${methods.length === 1 ? html`<p class="ms-muted ms-checkout__only-note">Por ahora es el único método de pago habilitado.</p>` : ""}
    </fieldset>`;
  }

  function secondaryHtml(block) {
    var cls = "ms-btn ms-btn--secondary ms-checkout__btn" + (block ? " ms-btn--block" : "");
    if (state.source === "sheet") {
      return html`<button type="button" class="${cls}" data-co-action="back-to-sheet">${MS.icon("arrow-left")}<span>Regresar a la ficha</span></button>`;
    }
    return html`<button type="button" class="${cls}" data-co-action="keep-shopping"><span>Seguir comprando</span></button>`;
  }

  function backToDataHtml(block) {
    return html`<button type="button" class="ms-btn ms-btn--ghost ms-checkout__btn${block ? " ms-btn--block" : ""}" data-co-action="back-to-data">${MS.icon("arrow-left")}<span>Volver a los datos</span></button>`;
  }

  function stepDataHtml() {
    var dr = state.draft;
    return html`<form class="ms-checkout__form" id="${FORM_ID}" novalidate>
      <header class="ms-checkout__step-head">
        <p class="ms-eyebrow">Paso 1 de 3</p>
        <h3 class="ms-checkout__step-title" tabindex="-1" data-co-heading>Datos y entrega</h3>
        <p class="ms-muted">Los campos marcados con <span class="ms-field__req">*</span> son obligatorios.</p>
      </header>
      <fieldset class="ms-checkout__group" id="ms-checkout-buyer">
        <legend class="ms-checkout__legend">${legendInner("user", "Datos del comprador")}</legend>
        <div class="ms-checkout__grid">
          ${inputField({ key: "name", id: "ms-checkout-name", name: "name", label: "Nombre completo", required: true, value: dr.name, autocomplete: "name", maxlength: 80 })}
          ${inputField({ key: "phone", id: "ms-checkout-phone", name: "tel", label: "Teléfono / celular", required: true, type: "tel", inputmode: "tel", value: dr.phone, autocomplete: "tel", placeholder: "9XX XXX XXX", maxlength: 20, hint: "Celular de 9 dígitos que empieza con 9." })}
        </div>
      </fieldset>
      ${deliveryGroupHtml()}
      ${paymentGroupHtml()}
      <div class="ms-checkout__group" id="ms-checkout-notes-group">
        <label class="ms-checkout__legend" for="ms-checkout-notes">${legendInner("text", "Notas del pedido", true)}</label>
        <div class="ms-field" data-co-field="notes">
          <textarea class="ms-textarea" id="ms-checkout-notes" name="notes" rows="3" maxlength="500" data-co-bind="notes" aria-describedby="ms-checkout-notes-hint">${"\n"}${dr.notes}</textarea>
          <p class="ms-field__hint" id="ms-checkout-notes-hint">Indicaciones para la entrega o cualquier detalle de tu pedido.</p>
        </div>
      </div>
      <div class="ms-checkout__inline-actions">${secondaryHtml(true)}</div>
    </form>`;
  }

  /* ---- Plantillas: paso 2, revisión -------------------------------------------- */
  function dataRow(label, value) {
    if (!value) return "";
    return html`<div class="ms-checkout__data-row"><dt class="ms-checkout__data-label">${label}</dt><dd class="ms-checkout__data-value">${value}</dd></div>`;
  }

  /* Texto del costo de envío en la tarjeta «Entrega». */
  function shipTextHtml(t) {
    var mode = currentMode();
    if (t.ship.loading) {
      return html`<span class="ms-checkout__quoting"><span class="ms-spinner ms-checkout__spinner" aria-hidden="true"></span><span>Calculando…</span></span>`;
    }
    if (t.known) {
      return html`${U.money(t.ship.cost)}${t.ship.note ? html`<span class="ms-checkout__data-note">${t.ship.note}</span>` : ""}`;
    }
    return html`${t.ship.note || (mode && text(mode.costNote)) || SHIPPING_PENDING + "."}`;
  }

  function errorHtml() {
    if (!state.error) return "";
    return html`<div class="ms-note ms-note--danger" role="alert">${MS.icon("alert")}<p><strong>Tu pedido no se envió.</strong> ${state.error}</p></div>`;
  }

  function reviewLineHtml(line) {
    return html`<li class="ms-checkout__review-line">
      <span class="ms-checkout__review-qty">${line.qty} ×</span>
      <span class="ms-checkout__review-copy">
        <span class="ms-checkout__review-name">${line.name}</span>
        <span class="ms-checkout__review-unit">${U.money(line.unitPrice)} c/u</span>
      </span>
      <span class="ms-checkout__review-total">${U.money(line.lineTotal)}</span>
    </li>`;
  }

  function stepReviewHtml() {
    var dr = state.draft;
    var mode = currentMode();
    var pay = currentPayment();
    var dv = deliveryValues().values;
    var totals = liveTotals();
    var notes = text(dr.notes);
    return html`<div class="ms-checkout__review">
      <header class="ms-checkout__step-head">
        <p class="ms-eyebrow">Paso 2 de 3</p>
        <h3 class="ms-checkout__step-title" tabindex="-1" data-co-heading>Revisión</h3>
        <p class="ms-muted">Comprueba tu pedido y tus datos antes de confirmar.</p>
      </header>
      <div class="ms-checkout__error-slot" data-co-error>${errorHtml()}</div>
      <section class="ms-surface ms-checkout__card" aria-labelledby="ms-checkout-review-products">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-products">Productos</h4>
        </div>
        <ul class="ms-checkout__review-lines">${liveLines().map(reviewLineHtml)}</ul>
      </section>
      <section class="ms-surface ms-checkout__card" aria-labelledby="ms-checkout-review-buyer">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-buyer">Datos del comprador</h4>
          <button type="button" class="ms-checkout__link" data-co-action="edit-buyer" data-co-key="edit-buyer">Modificar datos</button>
        </div>
        <dl class="ms-checkout__data">
          ${dataRow("Nombre", text(dr.name))}
          ${dataRow("Celular", prettyPhone(dr.phone))}
        </dl>
      </section>
      <section class="ms-surface ms-checkout__card" aria-labelledby="ms-checkout-review-delivery">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-delivery">Entrega</h4>
          ${deliveryModes().length ? html`<button type="button" class="ms-checkout__link" data-co-action="edit-delivery" data-co-key="edit-delivery">Cambiar modalidad</button>` : ""}
        </div>
        <dl class="ms-checkout__data">
          ${dataRow("Modalidad", mode ? text(mode.label) : "Por coordinar con MattSUP")}
          ${dataRow("Agencia Shalom", dv.agency)}
          ${dataRow("Distrito", dv.district)}
          ${dataRow("Dirección", dv.address)}
          ${dataRow("Referencia", dv.reference)}
          ${dataRow("Punto de entrega", dv.location)}
          <div class="ms-checkout__data-row"><dt class="ms-checkout__data-label">Costo de envío</dt><dd class="ms-checkout__data-value" data-co-ship>${shipTextHtml(totals)}</dd></div>
        </dl>
      </section>
      <section class="ms-surface ms-checkout__card" aria-labelledby="ms-checkout-review-payment">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-payment">Pago</h4>
          ${paymentMethods().length ? html`<button type="button" class="ms-checkout__link" data-co-action="edit-payment" data-co-key="edit-payment" aria-label="Cambiar el método de pago">Cambiar</button>` : ""}
        </div>
        ${pay
          ? html`<p class="ms-checkout__pay-label">${MS.icon(pay.icon || "wallet", { cls: "ms-checkout__pay-icon" })}<span>${pay.label}</span></p>
              ${pay.detail ? html`<p class="ms-checkout__pay-detail">${pay.detail}</p>` : ""}`
          : html`<p class="ms-checkout__pay-detail">Por coordinar con MattSUP.</p>`}
      </section>
      ${notes ? html`<section class="ms-surface ms-checkout__card" aria-labelledby="ms-checkout-review-notes">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-notes">Notas</h4>
        </div>
        <p class="ms-checkout__notes-text">${notes}</p>
      </section>` : ""}
      <section class="ms-surface ms-surface--lit ms-checkout__card" aria-labelledby="ms-checkout-review-totals">
        <div class="ms-checkout__card-head">
          <h4 class="ms-checkout__card-title" id="ms-checkout-review-totals">Totales</h4>
        </div>
        <div data-co-totals>${totalsHtml(totals)}</div>
      </section>
      <div class="ms-checkout__inline-actions">${backToDataHtml(true)}</div>
    </div>`;
  }

  /* ---- Plantillas: paso 3, lo que respondió el adaptador ----------------------- */
  function isWhatsApp(result) { return result.channel === "whatsapp"; }

  function stepResultHtml() {
    var res = state.result;
    if (!res) return "";

    if (res.status === "confirmed") {
      return html`<section class="ms-checkout__result ms-checkout__result--success" aria-labelledby="ms-checkout-result-title">
        <div class="ms-checkout__result-intro">
          <span class="ms-checkout__result-icon">${MS.icon("check-circle", { size: "xl" })}</span>
          <div class="ms-checkout__result-copy">
            <h3 class="ms-checkout__result-title" id="ms-checkout-result-title" tabindex="-1" data-co-heading>Pedido registrado</h3>
            ${res.orderId ? html`<p class="ms-checkout__order-id"><span class="ms-tag">Código de pedido</span><span class="ms-checkout__order-code">${res.orderId}</span></p>` : ""}
            ${res.message ? html`<p class="ms-checkout__result-text">${res.message}</p>` : ""}
          </div>
        </div>
      </section>`;
    }

    var wa = isWhatsApp(res);
    var contact = cfg().contact || {};
    var display = wa ? text(contact.whatsappDisplay) : "";
    return html`<section class="ms-checkout__result ms-checkout__result--pending" aria-labelledby="ms-checkout-result-title">
      <div class="ms-checkout__result-intro">
        <span class="ms-checkout__result-icon">${MS.icon(wa ? "whatsapp" : "send", { size: "xl" })}</span>
        <div class="ms-checkout__result-copy">
          <span class="ms-status ms-status--warning">Pedido pendiente de envío</span>
          <h3 class="ms-checkout__result-title" id="ms-checkout-result-title" tabindex="-1" data-co-heading>${wa ? "Falta un paso: envía tu pedido por WhatsApp" : "Falta un paso: envía tu pedido"}</h3>
          <p class="ms-checkout__result-text">${wa
            ? "MattSUP confirma por ese chat la disponibilidad, el costo de envío y el pago. Tu compra queda confirmada cuando recibes su respuesta."
            : "MattSUP confirma por ese canal la disponibilidad, el costo de envío y el pago. Tu compra queda confirmada cuando recibes su respuesta."}</p>
          ${display ? html`<p class="ms-checkout__contact">${MS.icon("phone", { size: "sm", cls: "ms-checkout__contact-icon" })}<span>WhatsApp de MattSUP:</span><span class="ms-checkout__contact-number">${display}</span></p>` : ""}
        </div>
      </div>
      ${res.message ? html`<div class="ms-surface ms-checkout__message-box">
        <div class="ms-checkout__message-head">
          <label class="ms-field__label" for="ms-checkout-message">Mensaje con tu pedido</label>
          <button type="button" class="ms-btn ms-btn--secondary" data-co-action="copy">${MS.icon("copy")}<span>Copiar pedido</span></button>
        </div>
        <textarea class="ms-textarea ms-checkout__message" id="ms-checkout-message" rows="9" readonly aria-describedby="ms-checkout-copy-hint">${"\n"}${res.message}</textarea>
        <p class="ms-field__hint" id="ms-checkout-copy-hint" hidden>No pudimos copiarlo automáticamente. El texto quedó seleccionado: cópialo desde el menú de tu dispositivo.</p>
      </div>` : ""}
      <div class="ms-checkout__result-actions">
        <button type="button" class="ms-btn ms-btn--secondary ms-checkout__btn" data-co-action="sent">${MS.icon("check")}<span>Ya lo envié, vaciar carrito</span></button>
        <button type="button" class="ms-btn ms-btn--ghost ms-checkout__btn" data-co-action="back-to-review">${MS.icon("arrow-left")}<span>Volver a revisar</span></button>
      </div>
    </section>`;
  }

  /* ---- Plantillas: pie y estados sin pedido ------------------------------------ */
  function footShell(side, main) {
    var blocked = blockedLines().length;
    return html`${blocked ? html`<p class="ms-checkout__foot-alert" role="status">${MS.icon("alert", { size: "sm" })}<span>${blocked === 1
        ? "Hay un producto agotado en tu pedido. Quítalo desde el resumen para continuar."
        : "Hay productos agotados en tu pedido. Quítalos desde el resumen para continuar."}</span></p>` : ""}<div class="ms-checkout__foot-inner"><div class="ms-checkout__foot-side">${side}</div><div class="ms-checkout__foot-main">${main}</div></div>`;
  }

  function footHtml() {
    var res = state.result;
    if (state.step === 1) {
      return footShell(
        secondaryHtml(false),
        html`<button type="submit" form="${FORM_ID}" class="ms-btn ms-btn--primary ms-btn--lg ms-checkout__primary" data-co-key="primary"><span>Revisar pedido</span>${MS.icon("arrow-right", { cls: "ms-icon--nudge" })}</button>`
      );
    }
    if (state.step === 2) {
      return footShell(
        backToDataHtml(false),
        html`<button type="button" class="ms-btn ms-btn--primary ms-btn--lg ms-checkout__primary" data-co-action="confirm" data-co-key="primary"><span>Confirmar compra</span></button>`
      );
    }
    if (res && res.status === "handoff") {
      var wa = isWhatsApp(res);
      return footShell(
        html`<p class="ms-checkout__foot-hint">${MS.icon("external", { size: "sm" })}<span>Se abre en una pestaña nueva.</span></p>`,
        html`<a class="ms-btn ms-btn--primary ms-btn--lg ms-checkout__primary ms-checkout__primary--long" href="${res.url}" target="_blank" rel="noopener noreferrer" data-co-key="primary">${MS.icon(wa ? "whatsapp" : "send")}<span>${wa ? "Enviar pedido por WhatsApp" : "Enviar pedido"}</span></a>`
      );
    }
    return footShell(
      "",
      html`<button type="button" class="ms-btn ms-btn--primary ms-btn--lg ms-checkout__primary" data-co-action="finish" data-co-key="primary"><span>Volver a la tienda</span></button>`
    );
  }

  function blankHtml(view) {
    if (view === "loading") {
      return html`<div class="ms-checkout__blank" aria-busy="true">
        <p class="ms-sr-only">Cargando tu pedido…</p>
        <div class="ms-skeleton ms-checkout__skeleton ms-checkout__skeleton--title"></div>
        <div class="ms-skeleton ms-checkout__skeleton ms-checkout__skeleton--tall"></div>
        <div class="ms-skeleton ms-checkout__skeleton"></div>
        <div class="ms-skeleton ms-checkout__skeleton"></div>
      </div>`;
    }
    if (view === "error") {
      return html`<div class="ms-checkout__blank">
        <div class="ms-empty ms-empty--error">
          <span class="ms-empty__icon">${MS.icon("alert", { size: "lg" })}</span>
          <h3 class="ms-empty__title" tabindex="-1" data-co-heading>No pudimos cargar tu pedido</h3>
          <p class="ms-empty__text">${MS.catalog.error || "Revisa tu conexión e inténtalo de nuevo."}</p>
          <button type="button" class="ms-btn ms-btn--secondary" data-co-action="retry-catalog">${MS.icon("refresh")}<span>Reintentar</span></button>
        </div>
      </div>`;
    }
    return html`<div class="ms-checkout__blank">
      <div class="ms-empty">
        <span class="ms-empty__icon">${MS.icon("bag", { size: "lg" })}</span>
        <h3 class="ms-empty__title" tabindex="-1" data-co-heading>Tu pedido está vacío</h3>
        <p class="ms-empty__text">Agrega un producto del catálogo para continuar con tu compra.</p>
        <button type="button" class="ms-btn ms-btn--primary" data-co-action="catalog"><span>Ver catálogo</span>${MS.icon("arrow-right", { cls: "ms-icon--nudge" })}</button>
      </div>
    </div>`;
  }

  /* ---- Pintado ----------------------------------------------------------------- */
  function currentView() {
    if (state.result) return "flow"; // el resultado ya no depende del carrito
    var status = MS.catalog.status;
    if (status === "error") return "error";
    if (status !== "ready") return "loading";
    return MS.cart.isEmpty() ? "empty" : "flow";
  }

  function paintSteps() {
    var confirmed = !!state.result && state.result.status === "confirmed";
    U.$$(".ms-checkout__step", refs.steps).forEach(function (item, i) {
      var n = i + 1;
      var current = n === state.step;
      var done = n < state.step || (confirmed && current);
      var note = U.$("[data-co-step-state]", item);
      item.classList.toggle("is-current", current);
      item.classList.toggle("is-done", done);
      if (current) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
      if (note) note.textContent = done ? " (completado)" : "";
    });
  }

  function renderSummary() {
    var list = U.$("[data-co-lines]", refs.summary);
    var scroll = list ? list.scrollTop : 0;
    keepFocus(refs.summary, function () {
      refs.summary.classList.toggle("is-open", state.summaryOpen);
      refs.summary.innerHTML = String(summaryHtml());
    });
    list = U.$("[data-co-lines]", refs.summary);
    if (list && scroll) list.scrollTop = scroll;
  }

  function renderStage() {
    var markup = state.step === 1 ? stepDataHtml() : state.step === 2 ? stepReviewHtml() : stepResultHtml();
    refs.stage.innerHTML = String(markup);
    if (state.step !== 1) return;
    if (state.validated) applyErrors();
    /* Borrador con texto de agencia pero sin elección: se repite la búsqueda. */
    var f = state.draft.fields;
    if (usesAgencySearch() && !f.agencyPick && state.agency.status === "idle" && text(f.agency).length >= 2 &&
        modeFields(currentMode()).indexOf("agency") > -1) {
      runAgencySearch();
    }
  }

  function renderFoot() {
    refs.foot.innerHTML = String(footHtml());
    paintPrimaryLock();
  }

  /* La acción principal espera a que el sistema diga cuánto cuesta el envío
     y no avanza con productos que el sistema da por agotados. */
  function paintPrimaryLock() {
    if (state.submitting || state.step > 2) return;
    var btn = U.$('[data-co-key="primary"]', refs.foot);
    if (btn) btn.disabled = blockedLines().length > 0 || (state.step === 2 && shipping().loading);
  }

  function renderAll() {
    var view = currentView();
    var blank = view !== "flow";
    state.view = view;
    if (blank) state.step = 1;
    root.classList.toggle("ms-checkout--blank", blank);
    refs.summary.hidden = blank;
    refs.foot.hidden = blank;
    paintSteps();
    if (blank) {
      refs.summary.innerHTML = "";
      refs.foot.innerHTML = "";
      refs.stage.innerHTML = String(blankHtml(view));
      return;
    }
    renderSummary();
    renderStage();
    renderFoot();
  }

  /* Actualiza importes sin repintar el formulario ni las tarjetas. */
  function paintTotals() {
    if (!root || state.view !== "flow") return;
    var totals = activeTotals();
    U.$$("[data-co-totals]", root).forEach(function (node) { node.innerHTML = String(totalsHtml(totals)); });
    U.$$("[data-co-grand]", root).forEach(function (node) { node.innerHTML = String(U.priceHtml(totals.total)); });
    U.$$("[data-co-ship]", root).forEach(function (node) { node.innerHTML = String(shipTextHtml(totals)); });
    paintPrimaryLock();
  }

  /* ---- Cambio de paso (salida y entrada en horizontal) ------------------------- */
  function swapStage(dir, paint) {
    var stage = refs.stage;
    var token = ++swapToken;
    function enter() {
      if (token !== swapToken) return;
      state.swapping = false;
      stage.classList.remove("is-leaving-next", "is-leaving-prev");
      /* Primero arriba; después paint() puede llevar la vista al campo pedido. */
      refs.body.scrollTop = 0;
      refs.main.scrollTop = 0;
      paint();
      if (!U.reducedMotion()) stage.classList.add("is-entering-" + dir);
    }
    stage.classList.remove("is-entering-next", "is-entering-prev");
    if (U.reducedMotion() || !isOpen()) { enter(); return; }
    state.swapping = true;
    stage.classList.add("is-leaving-" + dir);
    w.setTimeout(enter, LEAVE_MS);
  }

  function goTo(step, opts) {
    opts = opts || {};
    var dir = step < state.step ? "prev" : "next";
    state.step = step;
    if (step !== 2) state.error = "";
    saveDraft();
    paintSteps(); // el indicador avanza mientras la etapa anterior sale
    MS.bus.emit("checkout:step", { step: step });
    swapStage(dir, function () {
      renderAll();
      if (state.view !== "flow") return;
      if (step === 2) requestQuote();
      focusAfterStep(opts);
      announce("Paso " + step + " de 3: " + STEPS[step - 1] + ".");
    });
  }

  /* ---- Costo de envío (adaptador opcional) ------------------------------------- */
  function requestQuote() {
    var a = adapter();
    if (!a || typeof a.quoteDelivery !== "function" || !currentMode() || MS.cart.isEmpty()) return;
    var key = quoteKey();
    if (state.quote.key === key && (state.quote.status === "loading" || state.quote.status === "done")) return;

    var token = ++quoteToken;
    var order = buildOrder();
    state.quote = { key: key, status: "loading", cost: null, note: "" };
    paintTotals();

    function settle(next) {
      if (token !== quoteToken) return;
      quoteToken += 1; // la respuesta tardía de esta misma consulta ya no cuenta
      state.quote = next;
      paintTotals();
      if (!isOpen() || state.step !== 2) return;
      var ship = shipping();
      announce(isAmount(ship.cost)
        ? "Costo de envío: " + U.money(ship.cost) + "."
        : "El costo de envío se confirma antes de pagar.");
    }

    /* PUNTO DE INTEGRACIÓN: costo de envío del sistema → adaptador.quoteDelivery(order). */
    var run;
    try { run = Promise.resolve(a.quoteDelivery(order)); } catch (e) { run = Promise.reject(e); }
    run.then(function (res) {
      settle({
        key: key,
        status: "done",
        cost: res && isAmount(res.cost) ? round2(res.cost) : null,
        note: res ? text(res.note) : ""
      });
    }, function () {
      settle({ key: key, status: "error", cost: null, note: "" });
    });
    w.setTimeout(function () { settle({ key: key, status: "error", cost: null, note: "" }); }, QUOTE_TIMEOUT);
  }

  /* ---- Buscador de agencias (adaptador opcional) ------------------------------- */
  function paintAgencyResults() {
    var box = U.$("[data-co-agency-results]", refs.stage);
    if (box) box.innerHTML = String(agencyResultsHtml());
  }

  function repaintAgencyField() {
    var wrap = U.$("[data-co-agency]", refs.stage);
    if (!wrap) return null;
    var panel = wrap.closest("[data-co-panel]");
    var open = !panel || panel.classList.contains("is-open");
    wrap.classList.remove("is-invalid");
    wrap.innerHTML = String(agencyInnerHtml(wrap.getAttribute("data-co-agency"), open));
    return wrap;
  }

  function runAgencySearch() {
    var a = adapter();
    if (!a || typeof a.getShalomAgencies !== "function") return;
    var query = text(state.draft.fields.agency);
    var token = ++state.agency.token;
    if (query.length < 2) {
      state.agency.status = "idle";
      state.agency.results = [];
      paintAgencyResults();
      return;
    }
    state.agency.status = "loading";
    state.agency.results = [];
    paintAgencyResults();

    /* PUNTO DE INTEGRACIÓN: agencias Shalom del sistema → adaptador.getShalomAgencies(query). */
    var run;
    try { run = Promise.resolve(a.getShalomAgencies(query)); } catch (e) { run = Promise.reject(e); }
    run.then(function (list) {
      if (token !== state.agency.token) return;
      state.agency.results = (Array.isArray(list) ? list : []).map(cleanAgency).filter(Boolean).slice(0, 40);
      state.agency.status = "done";
      paintAgencyResults();
      var n = state.agency.results.length;
      announce(n === 0 ? "No encontramos agencias con esa búsqueda." : n === 1 ? "1 agencia encontrada." : n + " agencias encontradas.");
    }, function () {
      if (token !== state.agency.token) return;
      state.agency.results = [];
      state.agency.status = "error";
      paintAgencyResults();
      announce("No pudimos consultar las agencias.");
      if (state.validated) setFieldError("agency", check("agency"));
    });
  }
  var queueAgencySearch = U.debounce(runAgencySearch, 320);

  function pickAgency(index) {
    var agency = state.agency.results[index];
    if (!agency) return;
    state.draft.fields.agencyPick = agency;
    var wrap = repaintAgencyField();
    if (wrap) focusNode(U.$("button", wrap), false);
    saveDraft();
    paintTotals();
    announce("Agencia elegida: " + agency.name + ".");
  }

  function clearAgency() {
    state.draft.fields.agencyPick = null;
    var wrap = repaintAgencyField();
    if (wrap) focusNode(U.$("input", wrap), false);
    saveDraft();
    paintTotals();
  }

  /* ---- Formulario del paso 1 --------------------------------------------------- */
  function bindControl(control) {
    var key = control && control.getAttribute ? control.getAttribute("data-co-bind") : null;
    if (!key || control.disabled) return "";
    var dr = state.draft;
    var target = FIELD_KEYS.indexOf(key) > -1 ? dr.fields : dr;
    if (target[key] === control.value) return "";
    target[key] = control.value;
    return key;
  }

  /* Recoge lo que el navegador haya autocompletado sin emitir eventos. */
  function readForm() {
    var form = d.getElementById(FORM_ID);
    if (!form) return;
    U.$$("[data-co-bind]", form).forEach(bindControl);
    U.$$('input[type="radio"]:checked', form).forEach(function (radio) {
      if (radio.name === "ms-checkout-mode") state.draft.modeId = radio.value;
      if (radio.name === "ms-checkout-payment") state.draft.paymentId = radio.value;
    });
  }

  function markSelected(key) {
    var wrap = fieldWrap(key);
    if (!wrap) return;
    U.$$(".ms-checkout__choice", wrap).forEach(function (label) {
      var input = U.$("input", label);
      label.classList.toggle("is-selected", !!(input && input.checked));
    });
  }

  function setMode(id) {
    var f = state.draft.fields;
    state.draft.modeId = String(id);
    U.$$("[data-co-panel]", refs.stage).forEach(function (panel) {
      var open = panel.getAttribute("data-co-panel") === state.draft.modeId;
      panel.classList.toggle("is-open", open);
      U.$$("input, select, textarea, button", panel).forEach(function (control) {
        var key = control.getAttribute("data-co-bind");
        control.disabled = !open;
        /* Un mismo dato (p. ej. la dirección) se conserva al cambiar de modalidad. */
        if (open && key && FIELD_KEYS.indexOf(key) > -1) control.value = f[key];
      });
      if (!open) {
        U.$$(".ms-field.is-invalid", panel).forEach(function (wrap) { wrap.classList.remove("is-invalid"); });
      }
    });
    markSelected("mode");
    /* Los campos que acaban de aparecer no se marcan en rojo hasta que la
       persona escribe en ellos o vuelve a enviar. */
    if (state.validated) setFieldError("mode", "");
    paintTotals();
    saveDraft();
  }

  function setPayment(id) {
    state.draft.paymentId = String(id);
    markSelected("payment");
    if (state.validated) setFieldError("payment", check("payment"));
    saveDraft();
  }

  function onInput(e) {
    var control = e.target;
    if (state.submitting) return;
    var key = bindControl(control);
    if (!key) return;
    if (control.hasAttribute("data-co-agency-search")) {
      state.agency.token += 1; // descarta respuestas de una búsqueda anterior
      queueAgencySearch();
    }
    if (state.validated) setFieldError(key, check(key));
    if (state.quote.status !== "idle") paintTotals();
    saveDraftSoon();
  }

  function onChange(e) {
    var control = e.target;
    if (state.submitting || !control) return;
    if (control.name === "ms-checkout-mode") { if (control.checked) setMode(control.value); return; }
    if (control.name === "ms-checkout-payment") { if (control.checked) setPayment(control.value); return; }
    onInput(e);
  }

  function onSubmit(e) {
    if (!e.target || e.target.id !== FORM_ID) return;
    e.preventDefault();
    if (state.submitting || state.swapping || state.step !== 1 || blockedLines().length) return;
    readForm();
    state.validated = true;
    applyErrors();
    var bad = invalidKeys();
    if (bad.length) {
      announce(bad.length === 1 ? "Hay 1 dato por corregir." : "Hay " + bad.length + " datos por corregir.");
      focusField(bad[0]);
      return;
    }
    goTo(2);
  }

  function onKeydown(e) {
    var control = e.target;
    if (e.key !== "Enter" || !control || !control.hasAttribute || !control.hasAttribute("data-co-agency-search")) return;
    /* En el buscador, Enter busca: no envía el formulario. */
    e.preventDefault();
    runAgencySearch();
  }

  /* ---- Resumen: cantidades y líneas -------------------------------------------- */
  function toggleSummary() {
    state.summaryOpen = !state.summaryOpen;
    refs.summary.classList.toggle("is-open", state.summaryOpen);
    var btn = U.$(".ms-checkout__summary-toggle", refs.summary);
    var label = U.$("[data-co-toggle-text]", refs.summary);
    if (btn) btn.setAttribute("aria-expanded", state.summaryOpen ? "true" : "false");
    if (label) label.textContent = toggleText();
  }

  function changeQty(btn, delta) {
    var id = btn.getAttribute("data-co-id");
    var now = MS.cart.qty(id);
    var next = U.clamp(now + delta, 1, MS.cart.maxQty(id));
    if (!now || next === now) return;
    MS.cart.setQty(id, next);
    var product = MS.catalog.byId(id);
    announce("Cantidad de " + (product ? product.shortName : "producto") + ": " + MS.cart.qty(id) + ".");
  }

  function removeLine(btn) {
    MS.cart.remove(btn.getAttribute("data-co-id"));
    if (MS.toast) MS.toast("Producto quitado del pedido", { icon: "trash" });
  }

  /* ---- Envío del pedido -------------------------------------------------------- */
  function setBusy(on) {
    state.submitting = on;
    root.classList.toggle("ms-checkout--busy", on);
    refs.close.disabled = on;
    if (!on) { refs.panel.removeAttribute("aria-busy"); return; }
    refs.panel.setAttribute("aria-busy", "true");
    U.$$("button, input, select, textarea", root).forEach(function (control) {
      if (control.getAttribute("data-co-action") === "confirm") {
        /* Conserva el foco: queda inerte por la guarda de state.submitting. */
        control.classList.add("is-loading");
        control.setAttribute("aria-busy", "true");
      } else {
        control.disabled = true;
      }
    });
  }

  function isHttpUrl(value) { return typeof value === "string" && /^https?:\/\//i.test(value); }

  function readResult(res) {
    if (!res || typeof res !== "object") return null;
    if (res.status === "confirmed") {
      return { status: "confirmed", orderId: text(res.orderId), message: text(res.message) };
    }
    if (res.status === "handoff" && isHttpUrl(res.url)) {
      return { status: "handoff", channel: text(res.channel) || "whatsapp", url: res.url, message: text(res.message) };
    }
    return null;
  }

  function fail(message) {
    state.error = text(message) || FALLBACK_ERROR;
    setBusy(false);
    MS.bus.emit("checkout:result", { status: "error" });
    if (!isOpen()) {
      if (MS.toast) MS.toast(state.error, { type: "error", duration: 5000 });
      return;
    }
    state.step = 2;
    renderAll();
    refs.body.scrollTop = 0;
    refs.main.scrollTop = 0;
    focusNode(U.$('[data-co-key="primary"]', refs.foot), false);
  }

  function succeed(order, result, shipNote) {
    state.order = order;
    state.orderShipNote = shipNote;
    state.result = result;
    state.error = "";
    setBusy(false);
    /* Pedido ya registrado: el carrito se vacía para que no pueda repetirse. */
    if (result.status === "confirmed") {
      MS.cart.clear();
      clearDraft();
    }
    MS.bus.emit("checkout:result", { status: result.status });
    if (!isOpen()) {
      if (result.status === "confirmed" && MS.toast) MS.toast("Pedido registrado");
      return;
    }
    goTo(3);
  }

  function confirmOrder() {
    if (state.submitting || state.step !== 2 || MS.cart.isEmpty() || blockedLines().length) return;
    var bad = invalidKeys();
    if (bad.length) {
      state.validated = true;
      goTo(1, { focusKey: bad[0] });
      return;
    }
    var a = adapter();
    if (!a || typeof a.submit !== "function") {
      fail("El sistema de pedidos no está disponible en este momento. Inténtalo de nuevo.");
      return;
    }

    var order = buildOrder();
    var shipNote = liveTotals().ship.note;
    var slot = U.$("[data-co-error]", refs.stage);
    state.error = "";
    if (slot) slot.innerHTML = "";
    setBusy(true);
    announce("Enviando tu pedido…");

    /* PUNTO DE INTEGRACIÓN: registro del pedido → adaptador.submit(order). Lo que
       responda (confirmado, entrega a un canal o error) es lo único que se muestra. */
    var run;
    try { run = Promise.resolve(a.submit(order)); } catch (e) { run = Promise.reject(e); }
    run.then(function (res) {
      var result = readResult(res);
      if (result) succeed(order, result, shipNote);
      else fail("");
    }, function (err) {
      fail(err && err.message);
    });
  }

  /* ---- Paso 3: acciones -------------------------------------------------------- */
  function copyMessage() {
    var box = d.getElementById("ms-checkout-message");
    var hint = d.getElementById("ms-checkout-copy-hint");
    var message = state.result ? state.result.message : "";
    if (!message) return;

    function done() {
      if (hint) hint.hidden = true;
      if (MS.toast) MS.toast("Pedido copiado", { icon: "copy" });
      else announce("Pedido copiado.");
    }
    /* Sin permiso de portapapeles: se selecciona el texto para copiarlo a mano. */
    function fallback() {
      var ok = false;
      if (box) {
        try {
          box.focus();
          box.select();
          box.setSelectionRange(0, box.value.length);
          ok = !!(d.execCommand && d.execCommand("copy"));
        } catch (e) { ok = false; }
      }
      if (ok) { done(); return; }
      if (hint) hint.hidden = false;
      announce("No pudimos copiarlo automáticamente. El texto quedó seleccionado.");
    }

    try {
      if (w.navigator && w.navigator.clipboard && w.navigator.clipboard.writeText) {
        w.navigator.clipboard.writeText(message).then(done, fallback);
      } else {
        fallback();
      }
    } catch (e) {
      fallback();
    }
  }

  function finishAndLeave() {
    if (!MS.cart.isEmpty()) MS.cart.clear();
    clearDraft();
    MS.overlay.closeAll("checkout-done");
  }

  function goToCatalog() {
    MS.overlay.closeAll("checkout-catalog");
    var target = d.getElementById("catalogo");
    if (!target || !target.scrollIntoView) return;
    w.requestAnimationFrame(function () {
      try { target.scrollIntoView({ block: "start", behavior: U.reducedMotion() ? "auto" : "smooth" }); }
      catch (e) { target.scrollIntoView(); }
    });
  }

  /* ---- Delegación de eventos --------------------------------------------------- */
  var actions = {
    "close": function () { close(); },
    "keep-shopping": function () { close(); },
    "back-to-sheet": function () { close(); },
    "toggle-summary": toggleSummary,
    "dec": function (btn) { changeQty(btn, -1); },
    "inc": function (btn) { changeQty(btn, 1); },
    "remove": removeLine,
    "catalog": goToCatalog,
    "retry-catalog": function () { MS.catalog.load({ force: true }); },
    "edit-buyer": function () { goTo(1, { focus: "name" }); },
    "edit-delivery": function () { goTo(1, { focus: "delivery" }); },
    "edit-payment": function () { goTo(1, { focus: "payment" }); },
    "back-to-data": function () { goTo(1); },
    "confirm": confirmOrder,
    "copy": copyMessage,
    "sent": finishAndLeave,
    "finish": finishAndLeave,
    "back-to-review": function () {
      state.result = null;
      state.order = null;
      goTo(2);
    },
    "pick-agency": function (btn) { pickAgency(Number(btn.getAttribute("data-co-index"))); },
    "clear-agency": clearAgency
  };

  function onClick(e) {
    var trigger = e.target && e.target.closest ? e.target.closest("[data-co-action]") : null;
    if (!trigger || !root.contains(trigger)) return;
    if (state.submitting || state.swapping || trigger.disabled) { e.preventDefault(); return; }
    var run = actions[trigger.getAttribute("data-co-action")];
    if (run) run(trigger, e);
  }

  /* ---- Cambios externos: carrito y catálogo ------------------------------------ */
  function onCartChange() {
    if (!isOpen() || state.submitting || state.result) return;
    if (currentView() !== state.view) {
      renderAll();
      focusNode(U.$("[data-co-heading]", refs.stage) || refs.title, false);
      return;
    }
    if (state.view !== "flow") return;
    renderSummary();
    keepFocus(refs.foot, renderFoot);
    if (state.step === 2) {
      keepFocus(refs.stage, renderStage);
      requestQuote();
      paintTotals();
    }
  }

  function onCatalogStatus(detail) {
    if (!isOpen() || state.submitting || state.result) return;
    if (detail && detail.status === "ready" && state.pendingProductId != null) {
      var id = state.pendingProductId;
      state.pendingProductId = null;
      MS.cart.ensure(id);
    }
    renderAll();
  }

  /* ---- Construcción y ciclo de vida -------------------------------------------- */
  function build() {
    if (root) return;
    var existing = d.getElementById(DIALOG_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    root = U.el(shellHtml());
    d.body.appendChild(root);
    U.$$("[data-co-ref]", root).forEach(function (node) { refs[node.getAttribute("data-co-ref")] = node; });

    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("submit", onSubmit);
    root.addEventListener("keydown", onKeydown);
    refs.stage.addEventListener("animationend", function (e) {
      if (e.target === refs.stage) refs.stage.classList.remove("is-entering-next", "is-entering-prev");
    });
  }

  function init() {
    if (inited) return;
    inited = true;
    MS.bus.on("cart:change", onCartChange);
    MS.bus.on("catalog:status", onCatalogStatus);
  }

  function onClosed() {
    swapToken += 1;
    quoteToken += 1;
    state.agency.token += 1;
    state.swapping = false;
    saveDraft();
  }

  function open(opts) {
    opts = opts || {};
    init();
    build();
    if (isOpen()) {
      if (opts.productId != null && MS.catalog.status === "ready") MS.cart.ensure(opts.productId);
      return;
    }

    swapToken += 1;
    quoteToken += 1;
    state = freshState();
    state.source = text(opts.source) || "store";
    state.draft = loadDraft();

    if (MS.catalog.status === "idle") MS.catalog.load();
    if (opts.productId != null) {
      if (MS.catalog.status === "ready") MS.cart.ensure(opts.productId);
      else state.pendingProductId = opts.productId;
    }

    root.classList.remove("ms-checkout--busy");
    refs.panel.removeAttribute("aria-busy");
    refs.close.disabled = false;
    refs.stage.classList.remove("is-leaving-next", "is-leaving-prev", "is-entering-next", "is-entering-prev");
    renderAll();

    /* En escritorio el cursor entra directo al primer dato; en táctil no se
       abre el teclado sin que la persona lo pida. */
    var startOnName = state.view === "flow" && isWide() && !text(state.draft.name);
    MS.overlay.open(root, {
      trigger: opts.trigger,
      initialFocus: startOnName ? "#ms-checkout-name" : "#ms-checkout-title",
      onClose: onClosed,
      beforeClose: function () { return !state.submitting; }
    });
    refs.body.scrollTop = 0;
    refs.main.scrollTop = 0;

    MS.bus.emit("checkout:open", { source: state.source });
    MS.bus.emit("checkout:step", { step: state.step });
  }

  function close() {
    if (!root || state.submitting) return;
    MS.overlay.close(root, "close");
  }

  function setAdapter(next) {
    if (!next || typeof next.submit !== "function") {
      if (w.console) console.warn("[MattSUP] checkout.setAdapter: el adaptador necesita un método submit(order).");
      return;
    }
    MS.checkoutAdapter = next;
    quoteToken += 1;
    state.quote = freshQuote();
    state.agency = freshAgency();
    if (!isOpen() || state.submitting || state.result) return;
    renderAll();
    if (state.view === "flow" && state.step === 2) requestQuote();
  }

  MS.checkout = { open: open, close: close, setAdapter: setAdapter };
  MS.register("checkout", { init: init });
})(window, document);
