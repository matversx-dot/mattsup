/* ==========================================================================
   MattSUP · Catálogo (almacén de datos + adaptador)
   --------------------------------------------------------------------------
   PUNTO DE INTEGRACIÓN — catálogo dinámico:
     MattSUP.catalog.setAdapter(async function () {
       // devolver el array de productos del sistema (Supabase, API…)
       return productos;
     });
   El adaptador puede devolver el modelo nuevo o el formato heredado de la
   tienda publicada ({ n, sh, c, p, img, d, s, inc, hook }): normalize() acepta
   ambos, así no hay que tocar la conexión existente del catálogo.

   Modelo normalizado de producto:
     {
       id, name, shortName, category, price,
       summary,                 // frase breve para tarjetas
       description,             // texto completo de la ficha
       specs: [{ label, value }],
       boxContents: [string],
       infoBlocks: [{ title, text }],   // textos informativos editables (opcional)
       reviews: [],                     // reseñas reales cuando existan (hoy vacío)
       media: [{ type: "image"|"video", src, alt, angle, poster, title }],
       availability: null | { status: "in_stock"|"low_stock"|"out_of_stock"|"preorder",
                              quantity?: number, label?: string }
     }
   availability:null significa «el sistema no entrega ese dato»: la interfaz
   no muestra ningún sello de disponibilidad.

   Estados (evento "catalog:status"): idle → loading → ready | error

   Solo para revisar el diseño con la semilla (sin backend):
     ?catalogo=cargando | vacio | error     fuerza ese estado
     ?disponibilidad=demo                   añade sellos de ejemplo
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;

  var products = [];
  var index = {};
  var adapter = null;
  var pending = null;

  var AVAILABILITY = {
    in_stock: { label: "Disponible", tone: "success", purchasable: true },
    low_stock: { label: "Últimas unidades", tone: "warning", purchasable: true },
    out_of_stock: { label: "Agotado", tone: "danger", purchasable: false },
    preorder: { label: "Bajo pedido", tone: "info", purchasable: true }
  };

  function text(v) { return v == null ? "" : String(v).trim(); }

  function normalizeMedia(raw, name) {
    var list = [];
    var src = raw.media || raw.images || raw.gallery;
    if (Array.isArray(src)) {
      src.forEach(function (m) {
        if (!m) return;
        if (typeof m === "string") { list.push({ type: "image", src: m, alt: name, angle: "" }); return; }
        var url = m.src || m.url || m.path;
        if (!url) return;
        list.push({
          id: m.id != null ? String(m.id) : "",
          type: m.type === "video" ? "video" : "image",
          src: url,
          alt: text(m.alt) || name,
          angle: text(m.angle || m.label),
          poster: m.poster || "",
          title: text(m.title),
          width: m.width || null,
          height: m.height || null,
          primary: !!m.primary
        });
      });
    }
    var single = raw.img || raw.image || raw.image_url;
    if (!list.length && single) list.push({ type: "image", src: single, alt: name, angle: "" });
    if (Array.isArray(raw.videos)) {
      raw.videos.forEach(function (v) {
        var url = typeof v === "string" ? v : v && (v.src || v.url);
        if (url) list.push({ type: "video", src: url, alt: name, angle: "", poster: (v && v.poster) || "", title: text(v && v.title) });
      });
    }
    /* La imagen marcada como principal va primero. */
    list.sort(function (a, b) { return (b.primary ? 1 : 0) - (a.primary ? 1 : 0); });
    return list;
  }

  function normalizeSpecs(raw) {
    var src = raw.specs || raw.s || raw.features || [];
    if (!Array.isArray(src)) return [];
    return src.map(function (s) {
      if (s == null) return null;
      if (typeof s === "string") return { label: "", value: s };
      return { label: text(s.label || s.name), value: text(s.value || s.text) };
    }).filter(function (s) { return s && s.value; });
  }

  function normalizeAvailability(raw) {
    var a = raw.availability;
    if (a && typeof a === "object" && AVAILABILITY[a.status]) {
      return { status: a.status, quantity: typeof a.quantity === "number" ? a.quantity : null, label: text(a.label) };
    }
    /* Compatibilidad con un campo numérico de inventario. */
    var stock = raw.stock != null ? raw.stock : raw.quantity;
    if (typeof stock === "number" && isFinite(stock)) {
      return { status: stock <= 0 ? "out_of_stock" : "in_stock", quantity: Math.max(0, stock), label: "" };
    }
    return null;
  }

  function normalize(raw) {
    if (!raw || raw.id == null) return null;
    var name = text(raw.name || raw.n);
    var price = Number(raw.price != null ? raw.price : raw.p);
    if (!name || !isFinite(price)) return null;
    return {
      id: String(raw.id),
      name: name,
      shortName: text(raw.shortName || raw.sh) || name,
      category: text(raw.category || raw.c) || "Otros",
      price: price,
      summary: text(raw.summary || raw.hook),
      description: text(raw.description || raw.d),
      specs: normalizeSpecs(raw),
      boxContents: (raw.boxContents || raw.inc || []).map(text).filter(Boolean),
      infoBlocks: (Array.isArray(raw.infoBlocks) ? raw.infoBlocks : []).map(function (b) {
        return b ? { title: text(b.title), text: text(b.text) } : null;
      }).filter(function (b) { return b && b.text; }),
      reviews: Array.isArray(raw.reviews) ? raw.reviews : [],
      media: normalizeMedia(raw, name),
      availability: normalizeAvailability(raw)
    };
  }

  function setStatus(status, error) {
    catalog.status = status;
    catalog.error = error || null;
    MS.bus.emit("catalog:status", { status: status, error: catalog.error });
    if (status === "ready") MS.bus.emit("catalog:ready", { products: products });
  }

  /* Adaptador por defecto: la semilla, con los estados de revisión por URL. */
  function seedAdapter() {
    var mode = U.param("catalogo");
    var demoStock = U.param("disponibilidad") === "demo";
    return new Promise(function (resolve, reject) {
      if (mode === "cargando") return; // queda cargando para revisar el esqueleto
      w.setTimeout(function () {
        if (mode === "error") return reject(new Error("No pudimos cargar el catálogo. Revisa tu conexión e inténtalo de nuevo."));
        if (mode === "vacio") return resolve([]);
        var list = (MS.catalogSeed || []).map(function (p) { return Object.assign({}, p); });
        if (demoStock) {
          var sample = [
            { status: "in_stock" },
            { status: "low_stock", quantity: 3 },
            { status: "out_of_stock", quantity: 0 }
          ];
          list.forEach(function (p, i) { p.availability = sample[i % sample.length]; });
        }
        resolve(list);
      }, 450);
    });
  }

  var catalog = {
    status: "idle",
    error: null,

    setAdapter: function (fn) { adapter = fn; },
    usingSeed: function () { return !adapter; },

    load: function (opts) {
      if (pending && !(opts && opts.force)) return pending;
      setStatus("loading");
      var run;
      try { run = Promise.resolve((adapter || seedAdapter)()); } catch (e) { run = Promise.reject(e); }
      pending = run.then(function (list) {
        products = (Array.isArray(list) ? list : []).map(normalize).filter(Boolean);
        index = {};
        products.forEach(function (p) { index[p.id] = p; });
        setStatus("ready");
        return products;
      }, function (err) {
        products = [];
        index = {};
        pending = null;
        setStatus("error", (err && err.message) || "No pudimos cargar el catálogo.");
        return products;
      });
      return pending;
    },

    all: function () { return products.slice(); },
    byId: function (id) { return index[String(id)] || null; },
    normalize: normalize,

    /* [{ name, count, cover }] en el orden en que aparecen en el catálogo. */
    categories: function () {
      var map = {}, order = [];
      products.forEach(function (p) {
        if (!map[p.category]) { map[p.category] = { name: p.category, count: 0, cover: null, products: [] }; order.push(p.category); }
        map[p.category].count += 1;
        map[p.category].products.push(p);
        if (!map[p.category].cover) map[p.category].cover = catalog.primaryMedia(p);
      });
      return order.map(function (k) { return map[k]; });
    },

    /* Primera fotografía real del producto (o null si no tiene). */
    primaryMedia: function (p) {
      if (!p) return null;
      for (var i = 0; i < p.media.length; i++) if (p.media[i].type === "image") return p.media[i];
      return null;
    },

    /* Medios para la galería: los reales y, solo si features.mediaPlaceholders
       está activo y hay una única pieza, espacios provisionales identificados
       como tales (type:"placeholder"). Nunca se presentan como fotos reales.    */
    galleryMedia: function (p) {
      if (!p) return [];
      var list = p.media.slice();
      var on = MS.config && MS.config.features && MS.config.features.mediaPlaceholders;
      if (on && list.length <= 1) {
        list.push(
          { type: "placeholder", kind: "image", title: "Foto pendiente", angle: "Otro ángulo", note: "Se añade desde el panel administrativo." },
          { type: "placeholder", kind: "image", title: "Foto pendiente", angle: "Detalle", note: "Se añade desde el panel administrativo." },
          { type: "placeholder", kind: "video", title: "Vídeo pendiente", angle: "Vídeo", note: "Se añade desde el panel administrativo." }
        );
      }
      return list;
    },

    /* Presentación de la disponibilidad, o null si el sistema no la entrega. */
    availabilityInfo: function (p) {
      if (!p || !p.availability) return null;
      var base = AVAILABILITY[p.availability.status];
      if (!base) return null;
      return {
        status: p.availability.status,
        label: p.availability.label || base.label,
        tone: base.tone,
        purchasable: base.purchasable,
        quantity: p.availability.quantity
      };
    },

    /* false solo cuando el sistema indica expresamente que está agotado. */
    canBuy: function (p) {
      var info = catalog.availabilityInfo(p);
      return !!p && (!info || info.purchasable);
    }
  };

  MS.catalog = catalog;
})(window);
