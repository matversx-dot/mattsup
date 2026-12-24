/* ==========================================================================
   MattSUP · Núcleo
   Espacio de nombres global `window.MattSUP`, utilidades, bus de eventos y
   registro de módulos. Sin dependencias ni paso de compilación.
   ========================================================================== */
(function (w, d) {
  "use strict";

  var MS = (w.MattSUP = w.MattSUP || {});
  MS.version = "2.0.0";

  /* Ruta base para páginas en subcarpetas: <html data-ms-base="../">. */
  MS.basePath = d.documentElement.getAttribute("data-ms-base") || "";

  /* ---- Utilidades -------------------------------------------------------- */
  var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function esc(value) {
    return value == null ? "" : String(value).replace(/[&<>"']/g, function (c) { return ESC[c]; });
  }

  /* HTML ya seguro. `html` devuelve SafeHtml para poder anidar plantillas. */
  function SafeHtml(s) { this.s = s; }
  SafeHtml.prototype.toString = function () { return this.s; };

  function raw(s) { return new SafeHtml(s == null ? "" : String(s)); }

  function toHtml(v) {
    if (v == null || v === false || v === true) return "";
    if (v instanceof SafeHtml) return v.s;
    if (Array.isArray(v)) return v.map(toHtml).join("");
    return esc(v);
  }

  /**
   * Plantilla etiquetada que escapa cada valor interpolado.
   *   el.innerHTML = html`<b>${producto.name}</b>`;
   * - Los arrays se concatenan: pasa `lista.map(x => html`...`)` SIN .join("").
   * - Para insertar HTML de confianza usa raw("...") o MattSUP.icon(...).
   */
  function html(strings) {
    var out = strings[0];
    for (var i = 1; i < arguments.length; i++) out += toHtml(arguments[i]) + strings[i];
    return new SafeHtml(out);
  }

  function el(markup) {
    var t = d.createElement("template");
    t.innerHTML = String(markup).trim();
    return t.content.firstElementChild;
  }

  function $(sel, root) { return (root || d).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || d).querySelectorAll(sel)); }

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function debounce(fn, ms) {
    var t;
    return function () {
      var ctx = this, args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, ms == null ? 160 : ms);
    };
  }

  var uidN = 0;
  function uid(prefix) { uidN += 1; return (prefix || "ms") + "-" + uidN; }

  function reducedMotion() {
    return !!(w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function ready(fn) {
    if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", fn, { once: true });
    else fn();
  }

  /* Resuelve rutas de recursos respecto a la raíz de la tienda. */
  function asset(src) {
    if (!src) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(src)) return src; // http:, data:, blob:, //cdn, /abs
    return MS.basePath + src;
  }

  /* Dinero: siempre dos decimales, con el símbolo de la configuración. */
  function amount(n) {
    var v = Number(n);
    return (isFinite(v) ? v : 0).toFixed(2);
  }
  function currencySymbol() {
    return (MS.config && MS.config.currency && MS.config.currency.symbol) || "S/";
  }
  function money(n) { return currencySymbol() + " " + amount(n); }
  /* Precio con el símbolo estilizado: usar dentro de un elemento .ms-price */
  function priceHtml(n) {
    return raw('<span class="ms-price__cur">' + esc(currencySymbol()) + "</span>" + amount(n));
  }

  /* Almacenamiento con tolerancia a fallos (modo privado, cuota, sandbox). */
  function makeStore(getArea) {
    return {
      get: function (key, fallback) {
        try {
          var v = getArea().getItem(key);
          return v == null ? fallback : JSON.parse(v);
        } catch (e) { return fallback; }
      },
      set: function (key, value) {
        try { getArea().setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
      },
      del: function (key) {
        try { getArea().removeItem(key); } catch (e) { /* sin almacenamiento */ }
      }
    };
  }

  /* Parámetros de URL usados solo para revisar estados de diseño. */
  function param(name) {
    try { return new URLSearchParams(w.location.search).get(name); } catch (e) { return null; }
  }

  function waLink(text) {
    var num = (MS.config && MS.config.contact && MS.config.contact.whatsapp) || "";
    return "https://wa.me/" + num + (text ? "?text=" + encodeURIComponent(text) : "");
  }

  MS.util = {
    esc: esc, raw: raw, html: html, el: el, $: $, $$: $$,
    clamp: clamp, debounce: debounce, uid: uid, reducedMotion: reducedMotion, ready: ready,
    asset: asset, money: money, amount: amount, priceHtml: priceHtml,
    store: makeStore(function () { return w.localStorage; }),
    session: makeStore(function () { return w.sessionStorage; }),
    param: param, waLink: waLink
  };

  /* ---- Bus de eventos ------------------------------------------------------ */
  var listeners = {};
  MS.bus = {
    on: function (type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
      return function off() { MS.bus.off(type, fn); };
    },
    off: function (type, fn) {
      var l = listeners[type];
      if (!l) return;
      var i = l.indexOf(fn);
      if (i > -1) l.splice(i, 1);
    },
    emit: function (type, detail) {
      (listeners[type] || []).slice().forEach(function (fn) {
        try { fn(detail); } catch (e) { if (w.console) console.error("[MattSUP] " + type, e); }
      });
    }
  };

  /* ---- Registro de módulos --------------------------------------------------
     Cada componente se registra una sola vez; `boot()` los inicia en orden.
     Un módulo que falla no impide que arranquen los demás.                     */
  var modules = [];
  var booted = false;

  MS.register = function (name, mod) {
    if (modules.some(function (m) { return m.name === name; })) {
      if (w.console) console.warn("[MattSUP] módulo duplicado ignorado: " + name);
      return;
    }
    modules.push({ name: name, mod: mod });
    if (booted) initOne({ name: name, mod: mod });
  };

  function initOne(entry) {
    try {
      if (entry.mod && typeof entry.mod.init === "function") entry.mod.init();
    } catch (e) {
      if (w.console) console.error("[MattSUP] no se pudo iniciar «" + entry.name + "»", e);
    }
  }

  MS.boot = function () {
    if (booted) return;
    booted = true;
    modules.forEach(initOne);
    MS.bus.emit("app:ready");
  };
})(window, document);
