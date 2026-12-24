/* ==========================================================================
   MattSUP · Carrito / pedido en curso
   Un único estado para todo el flujo de compra: tarjetas, ficha, carrito y
   panel de confirmación leen y escriben aquí.

   Persistencia: localStorage["mattsup-cart"] con el mismo formato que la
   tienda publicada ({ idProducto: cantidad }), para no perder carritos.

   Evento del bus: "cart:change" { reason, id }
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;
  var KEY = "mattsup-cart";
  var MAX_QTY = 20;

  var state = MS.util.store.get(KEY, {}) || {};
  if (typeof state !== "object" || Array.isArray(state)) state = {};

  function persist(reason, id) {
    MS.util.store.set(KEY, state);
    MS.bus.emit("cart:change", { reason: reason, id: id });
  }

  /* Tope por producto: la cantidad disponible si el sistema la informa. */
  function maxFor(id) {
    var p = MS.catalog.byId(id);
    var info = p && MS.catalog.availabilityInfo(p);
    if (info && typeof info.quantity === "number" && info.quantity > 0) return Math.min(MAX_QTY, info.quantity);
    return MAX_QTY;
  }

  var cart = {
    /* Líneas del pedido; solo productos que existen en el catálogo cargado. */
    lines: function () {
      return Object.keys(state).map(function (id) {
        var p = MS.catalog.byId(id);
        if (!p) return null;
        var qty = state[id];
        return { id: id, product: p, qty: qty, unitPrice: p.price, lineTotal: +(p.price * qty).toFixed(2) };
      }).filter(Boolean);
    },

    has: function (id) { return !!state[String(id)]; },
    qty: function (id) { return state[String(id)] || 0; },
    maxQty: maxFor,

    add: function (id, qty) {
      id = String(id);
      var p = MS.catalog.byId(id);
      if (!p || !MS.catalog.canBuy(p)) return false;
      state[id] = MS.util.clamp((state[id] || 0) + (qty || 1), 1, maxFor(id));
      persist("add", id);
      return true;
    },

    /* Garantiza que el producto esté en el pedido (COMPRAR no duplica unidades). */
    ensure: function (id) {
      id = String(id);
      if (state[id]) return true;
      return cart.add(id, 1);
    },

    setQty: function (id, qty) {
      id = String(id);
      qty = Math.round(Number(qty));
      if (!isFinite(qty) || qty <= 0) return cart.remove(id);
      state[id] = MS.util.clamp(qty, 1, maxFor(id));
      persist("qty", id);
    },

    remove: function (id) {
      id = String(id);
      if (!(id in state)) return;
      delete state[id];
      persist("remove", id);
    },

    clear: function () { state = {}; persist("clear"); },

    count: function () { return cart.lines().reduce(function (n, l) { return n + l.qty; }, 0); },
    isEmpty: function () { return cart.lines().length === 0; },

    subtotal: function () {
      return +cart.lines().reduce(function (s, l) { return s + l.lineTotal; }, 0).toFixed(2);
    },

    /* Descuento por combo: solo si features.combo.enabled (desactivado por defecto). */
    discount: function () {
      var c = MS.config.features && MS.config.features.combo;
      if (!c || !c.enabled) return 0;
      var distinct = cart.lines().length;
      return distinct >= 3 ? c.three : distinct === 2 ? c.two : 0;
    },

    /* Total de productos. El envío lo añade el panel de compra cuando se conoce. */
    total: function () { return +(cart.subtotal() - cart.discount()).toFixed(2); }
  };

  MS.cart = cart;

  /* Sincroniza el carrito entre pestañas. */
  w.addEventListener("storage", function (e) {
    if (e.key !== KEY) return;
    state = MS.util.store.get(KEY, {}) || {};
    MS.bus.emit("cart:change", { reason: "sync" });
  });
})(window);
