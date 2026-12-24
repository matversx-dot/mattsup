/* ==========================================================================
   MattSUP · Panel administrativo de contenido
   --------------------------------------------------------------------------
   Edición de fotografías, vídeos y textos de cada producto con vista previa
   en vivo de la ficha pública. Solo se carga en admin/index.html: la tienda
   no contiene ningún control de edición.

   Modos
     · Diseño (sin adaptador): trabaja con el catálogo de referencia. Lo que se
       edita vive en la memoria de esta pestaña; guardar y subir no existen.
     · Conectado: sesión, listado, guardado y subida pasan por el adaptador
       descrito en js/integration/admin-adapter.js.

   Este archivo no implementa ni simula autenticación y no escribe nada en
   localStorage. Los borradores se guardan en memoria, uno por producto.

   API pública: MattSUP.admin.setAdapter(adaptador)
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;
  var html = U.html;

  var MB = 1024 * 1024;
  var SUMMARY_LIMIT = 120;
  var PREVIEW_DELAY = 250;

  /* Mismo criterio que la ficha pública: solo un archivo de vídeo se reproduce
     incrustado; cualquier otro enlace se ofrece como enlace externo. */
  var VIDEO_FILE_RE = /\.(?:mp4|m4v|webm|ogg|ogv)(?:[?#]|$)/i;

  var ANGLES = ["Frontal", "Lateral", "Posterior", "Superior", "Detalle", "En uso", "Contenido de la caja", "Empaque", "Otro"];

  var FILE_RULES = {
    image: {
      list: "images",
      max: 5 * MB,
      maxLabel: "5 MB",
      types: ["image/jpeg", "image/png", "image/webp"],
      ext: /\.(jpe?g|png|webp)$/i,
      accept: "image/jpeg,image/png,image/webp",
      wrong: "no es una imagen JPG, PNG o WebP"
    },
    video: {
      list: "videos",
      max: 50 * MB,
      maxLabel: "50 MB",
      types: ["video/mp4", "video/webm"],
      ext: /\.(mp4|webm)$/i,
      accept: "video/mp4,video/webm",
      wrong: "no es un vídeo MP4 o WebM"
    }
  };

  var TABS = [
    { id: "media", label: "Multimedia", icon: "image" },
    { id: "text", label: "Descripción", icon: "text" },
    { id: "specs", label: "Características", icon: "list" },
    { id: "info", label: "Textos informativos", icon: "info" },
    { id: "preview", label: "Vista previa", icon: "eye" }
  ];

  /* Listas editables por filas: cómo nace una fila y cómo se nombra. */
  var ROWS = {
    specs: {
      first: "label",
      label: function (n) { return "la característica " + n; },
      removed: "Característica eliminada.",
      moved: "Característica movida a la posición ",
      make: function () { return { k: U.uid("r"), label: "", value: "" }; }
    },
    box: {
      first: "value",
      label: function (n) { return "el elemento " + n; },
      removed: "Elemento eliminado.",
      moved: "Elemento movido a la posición ",
      make: function () { return { k: U.uid("r"), value: "" }; }
    },
    blocks: {
      first: "title",
      label: function (n) { return "el bloque " + n; },
      removed: "Bloque eliminado.",
      moved: "Bloque movido a la posición ",
      make: function () { return { k: U.uid("r"), title: "", text: "" }; }
    }
  };

  /* ---- Estado ---------------------------------------------------------------- */
  var adapter = null;
  var started = false;
  var run = 0;            // invalida las respuestas de un arranque anterior
  var root = null;
  var refs = {};
  var wide = null;        // a partir de 1200 px la vista previa es una columna
  var pageDrag = false;   // el arrastre nació en esta página (no son archivos del sistema)
  var drag = null;        // pieza de la galería que se está arrastrando
  var dropMark = null;
  var hoverZone = null;
  var jsonDialog = null;
  var state = blankState();

  function blankState() {
    return {
      view: "loading",          // loading · restricted · error · empty · ready
      viewText: "",
      session: null,
      entries: [],
      currentId: null,
      tab: "media",
      query: "",
      previewWidth: "mobile",
      previewStale: true,
      confirm: null,            // { type: "media", key } | { type: "discard" }
      saving: false,
      fileErrors: { images: [], videos: [] },
      videoForm: { title: "", url: "", error: "" }
    };
  }

  /* ---- Utilidades -------------------------------------------------------------- */
  function current() {
    for (var i = 0; i < state.entries.length; i++) {
      if (state.entries[i].id === state.currentId) return state.entries[i];
    }
    return null;
  }

  function errorText(err, fallback) {
    var message = err && (typeof err === "string" ? err : err.message);
    return message ? String(message) : fallback;
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  function sizeLabel(bytes) { return (bytes / MB).toFixed(1) + " MB"; }

  function clock(date) {
    try { return date.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return date.getHours() + ":" + ("0" + date.getMinutes()).slice(-2); }
  }

  /* Comparación de textos sin mayúsculas ni tildes (buscador de productos). */
  function fold(value) {
    var s = String(value || "").toLowerCase();
    return s.normalize ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s;
  }

  function flag(on, name) { return U.raw(on ? " " + name : ""); }

  function allMedia(entry) { return entry.draft.images.concat(entry.draft.videos); }

  function isHttpUrl(value) {
    try {
      var url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
    } catch (e) { return false; }
  }

  function isVideoFile(src) { return /^blob:/i.test(src) || VIDEO_FILE_RE.test(src); }

  function announce(text) {
    if (!refs.live) return;
    refs.live.textContent = "";
    w.setTimeout(function () { refs.live.textContent = text; }, 40);
  }

  function callAdapter(name, args) {
    try {
      if (!adapter || typeof adapter[name] !== "function") {
        throw new Error("El adaptador administrativo no implementa «" + name + "».");
      }
      return Promise.resolve(adapter[name].apply(adapter, args || []));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /* La vista previa puede seguir mostrando la imagen unos instantes: se libera después. */
  function revokeLater(url) {
    if (!url) return;
    w.setTimeout(function () {
      try { w.URL.revokeObjectURL(url); } catch (e) { /* ya liberada */ }
    }, 2000);
  }

  /* ---- Foco: se conserva al volver a pintar un bloque --------------------------- */
  function captureFocus(container) {
    var active = d.activeElement;
    if (!container || !active || !container.contains(active)) return null;
    var key = active.getAttribute("data-focus");
    if (!key) return null;
    var sel = null;
    try {
      if (typeof active.selectionStart === "number") sel = [active.selectionStart, active.selectionEnd];
    } catch (e) { /* el tipo de campo no admite selección */ }
    return { key: key, sel: sel };
  }

  function focusKey(container, key, sel) {
    if (!container || !key) return false;
    var nodes = container.querySelectorAll("[data-focus]");
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute("data-focus") !== key || nodes[i].disabled) continue;
      nodes[i].focus();
      if (sel) {
        try { nodes[i].setSelectionRange(sel[0], sel[1]); } catch (e) { /* sin selección */ }
      }
      return true;
    }
    return false;
  }

  function paint(container, markup, focus) {
    if (!container) return;
    var kept = focus ? { key: focus, sel: null } : captureFocus(container);
    container.innerHTML = String(markup);
    if (kept) focusKey(container, kept.key, kept.sel);
  }

  /* ---- Modelo: borradores en memoria ------------------------------------------- */
  function mediaItem(data) {
    return {
      k: U.uid("m"),
      id: data.id ? String(data.id) : "",
      type: data.type === "video" ? "video" : "image",
      src: data.src || "",
      alt: data.alt || "",
      angle: data.angle || "",
      title: data.title || "",
      poster: data.poster || "",
      width: data.width || null,
      height: data.height || null,
      status: data.status || "ready",   // ready · local · uploading · error
      file: data.file || null,
      fileName: data.fileName || "",
      objectUrl: data.objectUrl || "",
      progress: null,
      error: "",
      notice: "",
      fresh: !!data.fresh,
      session: false,                   // subido en esta sesión y aún sin guardar
      ticket: 0,
      stamp: "",
      gone: false
    };
  }

  function draftFrom(product) {
    var images = [];
    var videos = [];
    product.media.forEach(function (m) {
      (m.type === "video" ? videos : images).push(mediaItem(m));
    });
    return {
      summary: product.summary,
      description: product.description,
      specs: product.specs.map(function (s) { return { k: U.uid("r"), label: s.label, value: s.value }; }),
      box: product.boxContents.map(function (v) { return { k: U.uid("r"), value: v }; }),
      blocks: product.infoBlocks.map(function (b) { return { k: U.uid("r"), title: b.title, text: b.text }; }),
      images: images,
      videos: videos
    };
  }

  /* Producto en el modelo del catálogo. Para la vista previa los archivos locales
     conservan su dirección temporal; para exportar o guardar figuran como
     pendientes de subir, porque esa dirección no existe fuera de esta pestaña. */
  function toModel(entry, forPreview) {
    var base = entry.base;
    var draft = entry.draft;
    var media = allMedia(entry).map(function (m, i) {
      var pending = m.status !== "ready";
      var out = {};
      if (m.id) out.id = m.id;
      out.type = m.type;
      out.src = pending && !forPreview ? "" : m.src;
      out.alt = m.alt.trim();
      if (m.type === "image") out.angle = m.angle;
      else {
        out.title = m.title.trim();
        if (m.poster) out.poster = m.poster;
      }
      if (m.width && m.height) { out.width = m.width; out.height = m.height; }
      if (m.type === "image" && i === 0) out.primary = true;
      if (pending && !forPreview) { out.pendingUpload = true; out.fileName = m.fileName; }
      return out;
    });
    return {
      id: base.id,
      name: base.name,
      shortName: base.shortName,
      category: base.category,
      price: base.price,
      summary: draft.summary.trim(),
      description: draft.description.trim(),
      specs: draft.specs.map(function (s) {
        return { label: s.label.trim(), value: s.value.trim() };
      }).filter(function (s) { return s.value; }),
      boxContents: draft.box.map(function (b) { return b.value.trim(); }).filter(Boolean),
      infoBlocks: draft.blocks.map(function (b) {
        return { title: b.title.trim(), text: b.text.trim() };
      }).filter(function (b) { return b.text; }),
      media: media,
      availability: base.availability,
      reviews: base.reviews
    };
  }

  function signature(entry) { return JSON.stringify(toModel(entry, false)); }

  function resetDraft(entry) {
    entry.draft = draftFrom(entry.base);
    entry.baseSig = signature(entry);
    entry.dirty = false;
  }

  function makeEntry(product) {
    var entry = { id: product.id, base: product, draft: null, baseSig: "", dirty: false, savedAt: null, saveError: "" };
    resetDraft(entry);
    return entry;
  }

  /* Devuelve true si el estado «con cambios» acaba de cambiar. */
  function updateDirty(entry) {
    var before = entry.dirty;
    entry.dirty = signature(entry) !== entry.baseSig;
    return before !== entry.dirty;
  }

  /* Un archivo subido en esta sesión que nunca llegó a guardarse no debe quedar
     huérfano en el almacenamiento: se pide su eliminación sin bloquear la edición. */
  function dropOrphan(entry, mediaId) {
    if (!adapter || !mediaId) return;
    callAdapter("deleteMedia", [mediaId, { productId: entry.id }]).catch(function (err) {
      if (w.console) console.warn("[MattSUP] no se pudo eliminar el archivo " + mediaId, err);
    });
  }

  function releaseItem(entry, item) {
    item.gone = true;
    if (item.objectUrl) { revokeLater(item.objectUrl); item.objectUrl = ""; }
    if (item.session && item.id) dropOrphan(entry, item.id);
  }

  function disposeEntries() {
    state.entries.forEach(function (entry) {
      allMedia(entry).forEach(function (item) {
        item.gone = true;
        if (item.objectUrl) revokeLater(item.objectUrl);
      });
    });
  }

  function findMedia(entry, key) {
    var lists = [entry.draft.images, entry.draft.videos];
    for (var l = 0; l < lists.length; l++) {
      for (var i = 0; i < lists[l].length; i++) {
        if (lists[l][i].k === key) return { item: lists[l][i], list: lists[l], index: i, images: l === 0 };
      }
    }
    return null;
  }

  function findRow(list, key) {
    for (var i = 0; i < list.length; i++) if (list[i].k === key) return i;
    return -1;
  }

  /* ---- Archivos ------------------------------------------------------------------ */
  function validateFile(file, kind) {
    var rule = FILE_RULES[kind];
    var name = file.name || "archivo";
    var okType = file.type ? rule.types.indexOf(file.type) > -1 : rule.ext.test(name);
    if (!okType) return "«" + name + "» " + rule.wrong + ".";
    if (!file.size) return "«" + name + "» está vacío.";
    if (file.size > rule.max) return "«" + name + "» pesa " + sizeLabel(file.size) + " y el máximo es " + rule.maxLabel + " por archivo.";
    return "";
  }

  function attachFile(entry, item, file) {
    var url;
    try { url = w.URL.createObjectURL(file); } catch (e) { return false; }
    if (item.objectUrl) revokeLater(item.objectUrl);
    if (item.session && item.id) dropOrphan(entry, item.id);
    item.objectUrl = url;
    item.src = url;
    item.file = file;
    item.fileName = file.name || "";
    item.id = "";
    item.session = false;
    item.poster = "";
    item.width = null;
    item.height = null;
    item.error = "";
    item.notice = "";
    item.progress = null;
    item.stamp = U.uid("f");
    item.status = adapter ? "uploading" : "local";
    if (item.type === "image") measure(item);
    return true;
  }

  /* Dimensiones reales de la imagen: la ficha las usa para reservar su espacio. */
  function measure(item) {
    var stamp = item.stamp;
    var probe = new w.Image();
    probe.onload = function () {
      if (item.gone || item.stamp !== stamp) return;
      item.width = probe.naturalWidth || null;
      item.height = probe.naturalHeight || null;
      var node = tileNode(item.k);
      var meta = node ? U.$(".ms-admin-tile__meta", node) : null;
      if (meta) meta.textContent = tileMeta(item);
      schedulePreview();
    };
    probe.src = item.src;
  }

  function addFiles(entry, kind, files) {
    var rule = FILE_RULES[kind];
    var errors = [];
    var added = [];
    files.forEach(function (file) {
      var problem = validateFile(file, kind);
      if (problem) { errors.push(problem); return; }
      var item = mediaItem({ type: kind, fresh: true });
      if (!attachFile(entry, item, file)) {
        errors.push("No se pudo leer «" + (file.name || "archivo") + "».");
        return;
      }
      if (kind === "video" && !added.length) item.title = state.videoForm.title.trim();
      entry.draft[rule.list].push(item);
      added.push(item);
    });
    state.fileErrors[rule.list] = errors;
    if (!added.length) { renderPanel(); return; }
    if (kind === "video") state.videoForm.title = "";
    added.forEach(function (item) { upload(entry, item); });
    state.confirm = null;
    renderPanel();
    structureChanged(entry);
    announce(kind === "image"
      ? (added.length === 1 ? "1 fotografía añadida." : added.length + " fotografías añadidas.")
      : (added.length === 1 ? "1 vídeo añadido." : added.length + " vídeos añadidos."));
  }

  function replaceMedia(entry, key, file) {
    var hit = findMedia(entry, key);
    if (!hit || !file) return;
    var problem = validateFile(file, hit.item.type);
    if (!problem && !attachFile(entry, hit.item, file)) problem = "No se pudo leer «" + (file.name || "archivo") + "».";
    if (problem) {
      hit.item.notice = problem;
      refreshTile(key);
      return;
    }
    upload(entry, hit.item);
    refreshTile(key);
    structureChanged(entry);
    announce(hit.images ? "Fotografía sustituida." : "Vídeo sustituido.");
  }

  /* PUNTO DE INTEGRACIÓN: la subida real la hace adapter.uploadMedia. Sin
     adaptador el archivo se queda como vista previa local y no sale de la pestaña. */
  function upload(entry, item) {
    if (!adapter || !item.file) return;
    var ticket = ++item.ticket;
    item.status = "uploading";
    item.progress = null;
    item.error = "";

    function stale() { return item.ticket !== ticket || item.gone; }

    var options = {
      productId: entry.id,
      onProgress: function (ratio) {
        if (stale()) return;
        item.progress = U.clamp(Number(ratio) || 0, 0, 1);
        paintProgress(item);
      }
    };

    function failed(err) {
      if (stale()) return;
      item.status = "error";
      item.progress = null;
      item.error = errorText(err, "Revisa tu conexión e inténtalo de nuevo.");
      mediaSettled(entry, item);
      announce("No se pudo subir " + (item.fileName || "el archivo") + ".");
    }

    callAdapter("uploadMedia", [item.file, options]).then(function (result) {
      if (stale()) {
        if (result && result.id != null) dropOrphan(entry, String(result.id));
        return;
      }
      if (!result || !result.src) {
        failed(new Error("El almacenamiento no devolvió la dirección del archivo."));
        return;
      }
      revokeLater(item.objectUrl);
      item.objectUrl = "";
      item.id = result.id != null ? String(result.id) : "";
      item.src = result.src;
      if (result.poster) item.poster = result.poster;
      item.status = "ready";
      item.session = true;
      item.file = null;
      item.progress = null;
      mediaSettled(entry, item);
      announce("Archivo subido: " + (item.fileName || "sin nombre") + ".");
    }, failed);
  }

  function mediaSettled(entry, item) {
    if (state.view !== "ready") return;
    updateDirty(entry);
    if (entry === current()) {
      refreshTile(item.k);
      schedulePreview();
    }
    refreshChrome(entry);
  }

  function paintProgress(item) {
    var node = tileNode(item.k);
    if (!node) return;
    var track = U.$(".ms-admin-tile__progress", node);
    var bar = U.$(".ms-admin-tile__progress-bar", node);
    var text = U.$(".ms-admin-tile__veil-text", node);
    if (!track || !bar) return;
    track.classList.remove("is-indeterminate");
    bar.style.setProperty("--ms-admin-progress", String(item.progress));
    if (text) text.textContent = "Subiendo… " + Math.round(item.progress * 100) + " %";
  }

  /* ---- Arranque y modos ---------------------------------------------------------- */
  function start(force) {
    var token = ++run;
    disposeEntries();
    state = blankState();

    if (adapter) {
      showState("loading", "Comprobando la sesión…");
      callAdapter("getSession").then(function (session) {
        if (token !== run) return null;
        if (!session) { showState("restricted"); return null; }
        state.session = session;
        showState("loading", "Cargando productos…");
        return callAdapter("listProducts").then(function (list) {
          if (token === run) openWorkspace(list);
        });
      }).catch(function (err) {
        if (token !== run) return;
        showState("error", errorText(err, "No pudimos conectar con el panel administrativo. Inténtalo de nuevo."));
      });
      return;
    }

    /* PUNTO DE INTEGRACIÓN: sin adaptador no hay sesión ni backend. El panel abre
       en modo diseño con el catálogo de referencia y no guarda ni publica nada. */
    showState("loading", "Cargando productos…");
    if (!MS.catalog) { showState("error", "El catálogo no está cargado en esta página."); return; }
    MS.catalog.load(force ? { force: true } : undefined).then(function (list) {
      if (token !== run) return;
      if (MS.catalog.status === "error") showState("error", MS.catalog.error || "No pudimos cargar el catálogo.");
      else openWorkspace(list);
    });
  }

  function showState(view, text) {
    state.view = view;
    state.viewText = text || "";
    renderApp();
  }

  function openWorkspace(list) {
    var products = (Array.isArray(list) ? list : []).map(function (p) {
      return MS.catalog.normalize(p);
    }).filter(Boolean);
    if (!products.length) { showState("empty"); return; }
    state.entries = products.map(makeEntry);
    state.currentId = state.entries[0].id;
    showState("ready");
  }

  /* ---- Plantillas: sesión y pantallas de estado ---------------------------------- */
  function tplSession() {
    if (!adapter) return html`<span class="ms-status ms-status--info">Modo diseño</span>`;
    if (state.view === "restricted") return html`<span class="ms-status ms-status--warning">Sin sesión</span>`;
    if (!state.session) return "";
    var name = state.session.user && state.session.user.name;
    if (!name) return html`<span class="ms-status ms-status--success">Sesión activa</span>`;
    return html`<span class="ms-admin-user">${MS.icon("user", { size: "sm" })}<span class="ms-admin-user__name">${name}</span></span>`;
  }

  function tplState() {
    if (state.view === "loading") {
      return html`
        <div class="ms-admin__state">
          <div class="ms-empty" role="status">
            <span class="ms-empty__icon"><span class="ms-spinner" aria-hidden="true"></span></span>
            <p class="ms-empty__title">${state.viewText || "Cargando…"}</p>
          </div>
        </div>`;
    }
    if (state.view === "restricted") {
      return html`
        <div class="ms-admin__state">
          <div class="ms-empty">
            <span class="ms-empty__icon">${MS.icon("lock", { size: "lg" })}</span>
            <h2 class="ms-empty__title">Acceso restringido</h2>
            <p class="ms-empty__text">Inicia sesión en el panel administrativo de MattSUP para editar el contenido.</p>
            <button type="button" class="ms-btn ms-btn--secondary" data-admin="restart">${MS.icon("refresh")}Volver a comprobar</button>
          </div>
        </div>`;
    }
    if (state.view === "error") {
      return html`
        <div class="ms-admin__state">
          <div class="ms-empty ms-empty--error" role="alert">
            <span class="ms-empty__icon">${MS.icon("alert", { size: "lg" })}</span>
            <h2 class="ms-empty__title">No pudimos abrir el panel</h2>
            <p class="ms-empty__text">${state.viewText}</p>
            <button type="button" class="ms-btn ms-btn--secondary" data-admin="restart">${MS.icon("refresh")}Reintentar</button>
          </div>
        </div>`;
    }
    return html`
      <div class="ms-admin__state">
        <div class="ms-empty">
          <span class="ms-empty__icon">${MS.icon("box", { size: "lg" })}</span>
          <h2 class="ms-empty__title">No hay productos para editar</h2>
          <p class="ms-empty__text">El catálogo no devolvió ningún producto. Cuando exista al menos uno, su contenido se edita desde aquí.</p>
          <button type="button" class="ms-btn ms-btn--secondary" data-admin="restart">${MS.icon("refresh")}Volver a cargar</button>
        </div>
      </div>`;
  }

  /* ---- Plantillas: espacio de trabajo -------------------------------------------- */
  function tplWorkspace() {
    return html`
      ${adapter ? html`<p class="ms-admin__who">${tplSession()}</p>` : html`
      <div class="ms-note ms-note--integration ms-admin__note ms-enter" role="note">
        ${MS.icon("info")}
        <p><strong>Vista de diseño:</strong> no hay una sesión administrativa conectada. Lo que edites se queda en esta pestaña para previsualizar y no se publica en la tienda.</p>
      </div>`}

      <div class="ms-admin__layout" data-tab="${state.tab}" data-preview-width="${state.previewWidth}">
        <aside class="ms-surface ms-admin-side ms-enter" aria-labelledby="ms-admin-side-title">
          <div class="ms-admin-side__head">
            <h2 class="ms-admin-side__title" id="ms-admin-side-title">Productos</h2>
            <span class="ms-admin-side__count ms-num" aria-hidden="true">${state.entries.length}</span>
          </div>
          <label class="ms-sr-only" for="ms-admin-search">Buscar producto</label>
          <span class="ms-input-wrap">
            ${MS.icon("search")}
            <input class="ms-input" type="search" id="ms-admin-search" placeholder="Buscar producto" autocomplete="off" data-field="search">
          </span>
          <div class="ms-admin-side__scroll" data-slot="products"></div>
        </aside>

        <section class="ms-admin-editor ms-enter" style="--ms-i: 1" aria-labelledby="ms-admin-product-name">
          <div class="ms-field ms-admin-picker">
            <label class="ms-field__label" for="ms-admin-picker">Producto</label>
            <select class="ms-select" id="ms-admin-picker" data-field="picker"></select>
          </div>
          <header class="ms-surface ms-admin-head" data-slot="head"></header>
          <div class="ms-tabs ms-admin-editor__tabs" role="tablist" aria-label="Secciones del contenido" data-slot="tabs">${tplTabs()}</div>
          <div class="ms-admin-editor__panel" id="ms-admin-panel" role="tabpanel" data-slot="panel"></div>
        </section>

        <section class="ms-surface ms-admin-preview ms-enter" style="--ms-i: 2" id="ms-admin-preview" aria-labelledby="ms-admin-preview-title">
          <div class="ms-admin-preview__head">
            <h2 class="ms-admin-preview__title" id="ms-admin-preview-title">Vista previa de la ficha pública</h2>
            <div class="ms-admin-preview__widths" role="group" aria-label="Ancho de la vista previa">
              <button type="button" class="ms-chip" data-admin="preview-width" data-width="mobile" aria-pressed="${state.previewWidth === "mobile" ? "true" : "false"}">${MS.icon("smartphone", { size: "sm" })}Móvil</button>
              <button type="button" class="ms-chip" data-admin="preview-width" data-width="desktop" aria-pressed="${state.previewWidth === "desktop" ? "true" : "false"}">${MS.icon("monitor", { size: "sm" })}Escritorio</button>
            </div>
          </div>
          <div class="ms-admin-preview__viewport">
            <div class="ms-admin-preview__frame">
              <div class="ms-admin-preview__mount" data-slot="preview"></div>
            </div>
          </div>
          <p class="ms-admin-preview__hint">${adapter
            ? "Refleja tu borrador. La tienda no cambia hasta que guardes."
            : "Refleja tu borrador tal como se vería en la tienda. Nada de esto se publica."}</p>
        </section>
      </div>

      <div class="ms-admin-actions" data-slot="actions"></div>`;
  }

  function tplTabs() {
    return TABS.map(function (tab) {
      var on = tab.id === state.tab;
      return html`<button type="button" class="ms-tab${tab.id === "preview" ? " ms-admin-editor__tab--preview" : ""}" role="tab" id="ms-admin-tab-${tab.id}" aria-selected="${on ? "true" : "false"}" aria-controls="${tab.id === "preview" ? "ms-admin-preview" : "ms-admin-panel"}" tabindex="${on ? "0" : "-1"}" data-admin="tab" data-tab="${tab.id}">${MS.icon(tab.icon, { size: "sm" })}${tab.label}</button>`;
    });
  }

  function tplThumb(entry, cls, size) {
    var first = entry.draft.images[0];
    if (!first) {
      return html`<span class="ms-photo ms-photo--placeholder ${cls}" aria-hidden="true">${MS.icon("image", { size: "sm" })}</span>`;
    }
    /* Miniatura decorativa: el nombre del producto va escrito justo al lado. */
    return html`<span class="ms-photo ${cls}"><img src="${U.asset(first.src)}" alt="" width="${size}" height="${size}" decoding="async" draggable="false"></span>`;
  }

  function countsText(entry) {
    return plural(entry.draft.images.length, "foto", "fotos") + " · " + plural(entry.draft.videos.length, "vídeo", "vídeos");
  }

  function tplProducts() {
    var query = fold(state.query).trim();
    var list = state.entries.filter(function (entry) {
      return !query || fold(entry.base.name + " " + entry.base.shortName + " " + entry.base.category).indexOf(query) > -1;
    });
    if (!list.length) {
      return html`<p class="ms-admin-side__none" role="status">Ningún producto coincide con «${state.query.trim()}».</p>`;
    }
    return html`
      <ul class="ms-admin-side__list">
        ${list.map(function (entry) {
          var on = entry.id === state.currentId;
          return html`
            <li>
              <button type="button" class="ms-admin-product ms-spot" data-admin="select-product" data-id="${entry.id}" data-focus="product:${entry.id}" aria-current="${on ? "true" : "false"}">
                ${tplThumb(entry, "ms-admin-product__photo", 48)}
                <span class="ms-admin-product__body">
                  <span class="ms-admin-product__name">${entry.base.name}</span>
                  <span class="ms-tag">${entry.base.category}</span>
                  <span class="ms-admin-product__counts">${countsText(entry)}</span>
                </span>
                ${entry.dirty ? html`<span class="ms-admin-product__dot" title="Cambios sin guardar"><span class="ms-sr-only">Cambios sin guardar</span></span>` : ""}
              </button>
            </li>`;
        })}
      </ul>`;
  }

  function tplPickerOptions() {
    return state.entries.map(function (entry) {
      return html`<option value="${entry.id}"${flag(entry.id === state.currentId, "selected")}>${entry.base.name}${entry.dirty ? " · cambios sin guardar" : ""}</option>`;
    });
  }

  function tplHead(entry) {
    var p = entry.base;
    return html`
      ${tplThumb(entry, "ms-admin-head__photo", 88)}
      <div class="ms-admin-head__body">
        <div class="ms-admin-head__top">
          <span class="ms-tag">${p.category}</span>
          ${entry.dirty ? html`<span class="ms-status ms-status--warning">Cambios sin guardar</span>` : ""}
        </div>
        <h2 class="ms-h3 ms-admin-head__name" id="ms-admin-product-name">${p.name}</h2>
        <p class="ms-price">${U.priceHtml(p.price)}</p>
        <p class="ms-muted">Nombre, categoría y precio se gestionan en el catálogo.</p>
      </div>`;
  }

  function tplSectionHead(id, title, count, hint) {
    return html`
      <div class="ms-admin-section__head">
        <div class="ms-admin-section__title-row">
          <h3 class="ms-admin-section__title" id="${id}">${title}</h3>
          ${count == null ? "" : html`<span class="ms-admin-section__count ms-num" aria-hidden="true">${count}</span>`}
        </div>
        ${hint ? html`<p class="ms-admin-section__hint">${hint}</p>` : ""}
      </div>`;
  }

  /* ---- Plantillas: pestaña Multimedia -------------------------------------------- */
  function tplFileErrors(listName) {
    var errors = state.fileErrors[listName];
    if (!errors.length) return "";
    return html`
      <div class="ms-note ms-note--danger ms-admin-errors" role="alert">
        ${MS.icon("alert")}
        <div class="ms-admin-errors__body">
          <strong>${errors.length === 1 ? "No se añadió 1 archivo" : "No se añadieron " + errors.length + " archivos"}</strong>
          <ul class="ms-admin-errors__list">${errors.map(function (text) { return html`<li>${text}</li>`; })}</ul>
          <button type="button" class="ms-btn ms-btn--ghost ms-admin-errors__close" data-admin="errors-dismiss" data-list="${listName}">Entendido</button>
        </div>
      </div>`;
  }

  function angleOptions(value) {
    var options = ANGLES.slice();
    /* Un ángulo que no está en la lista (dato existente) se conserva tal cual. */
    if (value && options.indexOf(value) === -1) options.unshift(value);
    return [html`<option value=""${flag(!value, "selected")}>Sin especificar</option>`].concat(options.map(function (angle) {
      return html`<option value="${angle}"${flag(angle === value, "selected")}>${angle}</option>`;
    }));
  }

  function tileMeta(item) {
    var parts = [];
    if (item.fileName) parts.push(item.fileName);
    else if (item.type === "video" && isHttpUrl(item.src)) parts.push(item.src);
    if (item.type === "image" && item.width && item.height) parts.push(item.width + " × " + item.height + " px");
    return parts.join(" · ");
  }

  function tplStage(item, label) {
    if (item.type === "image") {
      var size = item.width && item.height ? html` width="${item.width}" height="${item.height}"` : "";
      return html`<div class="ms-photo"><img src="${U.asset(item.src)}" alt="${label}"${size} loading="lazy" decoding="async" draggable="false"></div>`;
    }
    if (item.poster) {
      return html`<div class="ms-photo ms-photo--wide"><img src="${U.asset(item.poster)}" alt="${label}" loading="lazy" decoding="async" draggable="false"></div><span class="ms-admin-tile__play" aria-hidden="true">${MS.icon("play")}</span>`;
    }
    if (isVideoFile(item.src)) {
      return html`<div class="ms-admin-tile__video"><video src="${U.asset(item.src)}" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true"></video></div><span class="ms-admin-tile__play" aria-hidden="true">${MS.icon("play")}</span>`;
    }
    return html`<div class="ms-admin-tile__video"></div><span class="ms-admin-tile__play" aria-hidden="true">${MS.icon("external")}</span>`;
  }

  function tplVeil(item) {
    if (item.status === "uploading") {
      var known = item.progress != null;
      return html`
        <div class="ms-admin-tile__veil">
          <span class="ms-spinner" aria-hidden="true"></span>
          <span class="ms-admin-tile__veil-text">${known ? "Subiendo… " + Math.round(item.progress * 100) + " %" : "Subiendo…"}</span>
          <span class="ms-admin-tile__progress${known ? "" : " is-indeterminate"}" aria-hidden="true"><span class="ms-admin-tile__progress-bar" style="--ms-admin-progress: ${known ? item.progress : 0}"></span></span>
        </div>`;
    }
    if (item.status === "error") {
      return html`
        <div class="ms-admin-tile__veil ms-admin-tile__veil--error">
          ${MS.icon("alert", { size: "lg" })}
          <span class="ms-admin-tile__veil-text">No se pudo subir</span>
          <button type="button" class="ms-btn ms-btn--secondary" data-admin="media-retry" data-key="${item.k}" data-focus="media:${item.k}:retry">${MS.icon("refresh")}Reintentar</button>
        </div>`;
    }
    return "";
  }

  function tplTile(entry, item, index, list) {
    var isImage = item.type === "image";
    var pos = index + 1;
    var count = list.length;
    var fk = "media:" + item.k + ":";
    var id = "ms-admin-" + item.k;
    var label = isImage ? (item.angle || "Fotografía " + pos) : (item.title.trim() || "Vídeo " + pos);
    var stageLabel = isImage ? (item.alt.trim() || "Fotografía " + pos + " de " + entry.base.name) : label;
    var confirming = !!state.confirm && state.confirm.type === "media" && state.confirm.key === item.k;
    var lastImage = isImage && count === 1;
    var notice = item.status === "error" ? item.error : item.notice;

    return html`
      <li class="ms-admin-tile ms-spot${item.fresh ? " is-new" : ""}" data-key="${item.k}">
        <div class="ms-admin-tile__head">
          ${count > 1 ? html`<span class="ms-admin-tile__grip" draggable="true" data-admin-grip aria-hidden="true" title="Arrastra para reordenar">${MS.icon("grip")}</span>` : ""}
          <span class="ms-admin-tile__pos ms-num"><span class="ms-sr-only">Posición </span>${pos}<span class="ms-sr-only"> de ${count}</span></span>
          <span class="ms-admin-tile__badges">
            ${isImage && index === 0 ? html`<span class="ms-status ms-status--accent">Principal</span>` : ""}
            ${item.status === "local" ? html`<span class="ms-status ms-status--info">Solo vista previa</span>` : ""}
            ${!isImage && !isVideoFile(item.src) ? html`<span class="ms-status ms-status--plain">Enlace externo</span>` : ""}
          </span>
        </div>
        <div class="ms-admin-tile__stage">${tplStage(item, stageLabel)}${tplVeil(item)}</div>
        <p class="ms-admin-tile__meta">${tileMeta(item)}</p>
        <div class="ms-admin-tile__body">
          ${isImage ? html`
          <div class="ms-field">
            <label class="ms-field__label" for="${id}-angle">Ángulo</label>
            <select class="ms-select" id="${id}-angle" data-field="media-angle" data-key="${item.k}" data-focus="${fk}angle">${angleOptions(item.angle)}</select>
          </div>
          <div class="ms-field">
            <label class="ms-field__label" for="${id}-alt">Texto alternativo</label>
            <input class="ms-input" type="text" id="${id}-alt" value="${item.alt}" placeholder="Describe lo que se ve en la foto" autocomplete="off" data-field="media-alt" data-key="${item.k}" data-focus="${fk}alt">
          </div>` : html`
          <div class="ms-field">
            <label class="ms-field__label" for="${id}-title">Título</label>
            <input class="ms-input" type="text" id="${id}-title" value="${item.title}" autocomplete="off" data-field="media-title" data-key="${item.k}" data-focus="${fk}title">
          </div>`}
          ${notice ? html`<p class="ms-admin-tile__notice" role="alert">${notice}</p>` : ""}
          ${confirming ? html`
          <div class="ms-admin-confirm" role="group" aria-label="Confirmar eliminación">
            <p class="ms-admin-confirm__text">¿Eliminar?</p>
            <button type="button" class="ms-btn ms-btn--danger" data-admin="media-remove-yes" data-key="${item.k}" data-focus="${fk}yes">Sí, eliminar</button>
            <button type="button" class="ms-btn ms-btn--ghost" data-admin="confirm-cancel" data-focus="${fk}cancel">Cancelar</button>
          </div>` : html`
          <div class="ms-admin-tile__actions ms-admin-dense">
            ${count > 1 ? html`
            <div class="ms-admin-tile__order">
              <button type="button" class="ms-icon-btn" data-admin="media-move" data-dir="-1" data-key="${item.k}" data-focus="${fk}prev" aria-label="Mover «${label}» una posición antes" title="Mover antes"${flag(index === 0, "disabled")}>${MS.icon("arrow-left")}</button>
              <button type="button" class="ms-icon-btn" data-admin="media-move" data-dir="1" data-key="${item.k}" data-focus="${fk}next" aria-label="Mover «${label}» una posición después" title="Mover después"${flag(index === count - 1, "disabled")}>${MS.icon("arrow-right")}</button>
              ${isImage && index > 0 ? html`<button type="button" class="ms-btn" data-admin="media-primary" data-key="${item.k}" data-focus="${fk}primary">Hacer principal</button>` : ""}
            </div>` : ""}
            <div class="ms-admin-tile__manage">
              <label class="ms-btn ms-admin-file">
                <input class="ms-sr-only" type="file" accept="${FILE_RULES[item.type].accept}" data-field="media-replace" data-key="${item.k}" data-focus="${fk}replace" aria-label="Sustituir «${label}»">
                ${MS.icon("refresh", { size: "sm" })}Sustituir
              </label>
              <button type="button" class="ms-btn" data-admin="media-remove" data-key="${item.k}" data-focus="${fk}remove"${lastImage ? html` disabled aria-describedby="${id}-rule"` : ""}>${MS.icon("trash", { size: "sm" })}Eliminar</button>
            </div>
            ${lastImage ? html`<p class="ms-admin-tile__rule" id="${id}-rule">El producto necesita al menos una fotografía. Añade otra para poder eliminar esta.</p>` : ""}
          </div>`}
        </div>
        <span class="ms-admin-tile__drop" aria-hidden="true"></span>
      </li>`;
  }

  function tplMediaTab(entry) {
    var draft = entry.draft;
    var form = state.videoForm;
    return html`
      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-photos-title">
        ${tplSectionHead("ms-admin-photos-title", "Fotografías", draft.images.length, "La primera fotografía es la principal: representa al producto en el catálogo. El orden de esta lista es el de la galería.")}
        <div class="ms-admin-drop" data-drop="image">
          <input class="ms-sr-only ms-admin-drop__input" type="file" id="ms-admin-add-images" multiple accept="${FILE_RULES.image.accept}" data-field="add-images" data-focus="add-images" aria-describedby="ms-admin-add-images-hint">
          <label class="ms-admin-drop__zone" for="ms-admin-add-images">
            <span class="ms-admin-drop__icon">${MS.icon("upload", { size: "lg" })}</span>
            <span class="ms-admin-drop__title">Añadir fotografías</span>
            <span class="ms-admin-drop__hint" id="ms-admin-add-images-hint">Arrastra las imágenes hasta aquí o pulsa para elegirlas. JPG, PNG o WebP, de hasta 5 MB cada una. Se ven más nítidas con 1200 px o más por lado.</span>
          </label>
        </div>
        ${tplFileErrors("images")}
        ${draft.images.length ? html`
        <ol class="ms-admin-media" data-list="images" aria-label="Fotografías en el orden de la galería">
          ${draft.images.map(function (item, i) { return tplTile(entry, item, i, draft.images); })}
        </ol>` : html`<p class="ms-admin-section__none">Este producto todavía no tiene fotografías.</p>`}
      </section>

      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-videos-title">
        ${tplSectionHead("ms-admin-videos-title", "Vídeos", draft.videos.length, "Se muestran en la galería después de las fotografías.")}
        <div class="ms-admin-video-form" data-drop="video">
          <h4 class="ms-admin-video-form__title">Añadir vídeo</h4>
          <div class="ms-field">
            <label class="ms-field__label" for="ms-admin-video-title">Título <span class="ms-admin-optional">(opcional)</span></label>
            <input class="ms-input" type="text" id="ms-admin-video-title" value="${form.title}" autocomplete="off" data-field="video-title" data-focus="video-title">
          </div>
          <div class="ms-admin-video-form__sources">
            <div class="ms-field ms-admin-video-form__source">
              <span class="ms-field__label">Desde un archivo</span>
              <label class="ms-btn ms-btn--secondary ms-admin-file">
                <input class="ms-sr-only" type="file" accept="${FILE_RULES.video.accept}" data-field="add-video" data-focus="add-video" aria-label="Elegir un archivo de vídeo" aria-describedby="ms-admin-video-file-hint">
                ${MS.icon("upload")}Elegir archivo
              </label>
              <span class="ms-field__hint" id="ms-admin-video-file-hint">MP4 o WebM, de hasta 50 MB.</span>
            </div>
            <form class="ms-admin-video-form__source" data-admin-form="video-url" novalidate>
              <div class="ms-field${form.error ? " is-invalid" : ""}">
                <label class="ms-field__label" for="ms-admin-video-url">Desde un enlace</label>
                <div class="ms-admin-video-form__url">
                  <input class="ms-input" type="url" inputmode="url" id="ms-admin-video-url" value="${form.url}" placeholder="https://" autocomplete="off" spellcheck="false" data-field="video-url" data-focus="video-url" aria-describedby="ms-admin-video-url-help"${flag(!!form.error, 'aria-invalid="true"')}>
                  <button type="submit" class="ms-btn" data-focus="video-add">Añadir</button>
                </div>
                <div id="ms-admin-video-url-help">
                  <span class="ms-field__hint">Un enlace directo a un archivo MP4 o WebM se reproduce dentro de la ficha. Cualquier otro enlace se abre en una pestaña nueva.</span>
                  <span class="ms-field__error" role="alert">${form.error}</span>
                </div>
              </div>
            </form>
          </div>
          ${tplFileErrors("videos")}
        </div>
        ${draft.videos.length ? html`
        <ol class="ms-admin-media ms-admin-media--videos" data-list="videos" aria-label="Vídeos en el orden de la galería">
          ${draft.videos.map(function (item, i) { return tplTile(entry, item, i, draft.videos); })}
        </ol>` : html`<p class="ms-admin-section__none">Este producto todavía no tiene vídeos.</p>`}
      </section>`;
  }

  /* ---- Plantillas: pestañas de texto ---------------------------------------------- */
  function counterMarkup(name, length) {
    if (name === "summary") {
      return html`${length} / ${SUMMARY_LIMIT}<span class="ms-sr-only"> caracteres</span>${length > SUMMARY_LIMIT ? " · supera lo recomendado" : ""}`;
    }
    return html`${length === 1 ? "1 carácter" : length + " caracteres"}`;
  }

  function tplTextTab(entry) {
    var draft = entry.draft;
    var summaryLength = draft.summary.trim().length;
    return html`
      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-text-title">
        ${tplSectionHead("ms-admin-text-title", "Descripción", null, "El resumen acompaña al producto en las tarjetas del catálogo; la descripción completa se lee en la ficha.")}
        <div class="ms-field">
          <label class="ms-field__label" for="ms-admin-summary">Resumen para tarjetas</label>
          <textarea class="ms-textarea" id="ms-admin-summary" rows="3" data-field="summary" data-focus="summary" aria-describedby="ms-admin-summary-hint ms-admin-summary-count">${draft.summary}</textarea>
          <div class="ms-admin-field-foot">
            <span class="ms-field__hint" id="ms-admin-summary-hint">Una frase breve, de hasta ${SUMMARY_LIMIT} caracteres recomendados.</span>
            <span class="ms-admin-counter ms-num${summaryLength > SUMMARY_LIMIT ? " is-over" : ""}" id="ms-admin-summary-count" data-counter="summary">${counterMarkup("summary", summaryLength)}</span>
          </div>
        </div>
        <div class="ms-field">
          <label class="ms-field__label" for="ms-admin-description">Descripción completa</label>
          <textarea class="ms-textarea ms-admin-textarea--long" id="ms-admin-description" rows="10" data-field="description" data-focus="description" aria-describedby="ms-admin-description-hint ms-admin-description-count">${draft.description}</textarea>
          <div class="ms-admin-field-foot">
            <span class="ms-field__hint" id="ms-admin-description-hint">Separa los párrafos con una línea en blanco.</span>
            <span class="ms-admin-counter ms-num" id="ms-admin-description-count" data-counter="description">${counterMarkup("description", draft.description.trim().length)}</span>
          </div>
        </div>
      </section>`;
  }

  function tplRowTools(listName, row, index, count) {
    var fk = listName + ":" + row.k + ":";
    var label = ROWS[listName].label(index + 1);
    return html`
      <div class="ms-admin-row__tools ms-admin-dense">
        <button type="button" class="ms-icon-btn" data-admin="row-move" data-list="${listName}" data-key="${row.k}" data-dir="-1" data-focus="${fk}up" aria-label="Subir ${label}" title="Subir"${flag(index === 0, "disabled")}>${MS.icon("chevron-up")}</button>
        <button type="button" class="ms-icon-btn" data-admin="row-move" data-list="${listName}" data-key="${row.k}" data-dir="1" data-focus="${fk}down" aria-label="Bajar ${label}" title="Bajar"${flag(index === count - 1, "disabled")}>${MS.icon("chevron-down")}</button>
        <button type="button" class="ms-icon-btn" data-admin="row-remove" data-list="${listName}" data-key="${row.k}" data-focus="${fk}remove" aria-label="Eliminar ${label}" title="Eliminar">${MS.icon("trash")}</button>
      </div>`;
  }

  function tplSpecsTab(entry) {
    var draft = entry.draft;
    return html`
      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-specs-title">
        ${tplSectionHead("ms-admin-specs-title", "Características", draft.specs.length, "Cada fila es un dato de la ficha: una etiqueta y su valor. Las filas sin valor no se guardan.")}
        ${draft.specs.length ? html`
        <ol class="ms-admin-rows">
          ${draft.specs.map(function (row, i) {
            var id = "ms-admin-" + row.k;
            return html`
              <li class="ms-admin-row ms-admin-row--pair">
                <span class="ms-admin-row__index ms-num" aria-hidden="true">${i + 1}</span>
                <div class="ms-admin-row__fields">
                  <div class="ms-field">
                    <label class="ms-field__label" for="${id}-label">Etiqueta<span class="ms-sr-only"> de la característica ${i + 1}</span></label>
                    <input class="ms-input" type="text" id="${id}-label" value="${row.label}" autocomplete="off" data-field="spec-label" data-key="${row.k}" data-focus="specs:${row.k}:label">
                  </div>
                  <div class="ms-field">
                    <label class="ms-field__label" for="${id}-value">Valor<span class="ms-sr-only"> de la característica ${i + 1}</span></label>
                    <input class="ms-input" type="text" id="${id}-value" value="${row.value}" autocomplete="off" data-field="spec-value" data-key="${row.k}" data-focus="specs:${row.k}:value">
                  </div>
                </div>
                ${tplRowTools("specs", row, i, draft.specs.length)}
              </li>`;
          })}
        </ol>` : html`<p class="ms-admin-section__none">Este producto todavía no tiene características.</p>`}
        <div class="ms-admin-section__foot">
          <button type="button" class="ms-btn ms-btn--secondary" data-admin="row-add" data-list="specs" data-focus="add:specs">${MS.icon("plus")}Añadir característica</button>
        </div>
      </section>

      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-box-title">
        ${tplSectionHead("ms-admin-box-title", "Qué incluye la caja", draft.box.length, "Un elemento por fila, en el orden en que quieres que se lean.")}
        ${draft.box.length ? html`
        <ol class="ms-admin-rows">
          ${draft.box.map(function (row, i) {
            var id = "ms-admin-" + row.k;
            return html`
              <li class="ms-admin-row">
                <span class="ms-admin-row__index ms-num" aria-hidden="true">${i + 1}</span>
                <div class="ms-admin-row__fields">
                  <label class="ms-sr-only" for="${id}-value">Elemento ${i + 1} de la caja</label>
                  <input class="ms-input" type="text" id="${id}-value" value="${row.value}" autocomplete="off" data-field="box-value" data-key="${row.k}" data-focus="box:${row.k}:value">
                </div>
                ${tplRowTools("box", row, i, draft.box.length)}
              </li>`;
          })}
        </ol>` : html`<p class="ms-admin-section__none">Todavía no has indicado qué incluye la caja.</p>`}
        <div class="ms-admin-section__foot">
          <button type="button" class="ms-btn ms-btn--secondary" data-admin="row-add" data-list="box" data-focus="add:box">${MS.icon("plus")}Añadir elemento</button>
        </div>
      </section>`;
  }

  function tplInfoTab(entry) {
    var blocks = entry.draft.blocks;
    return html`
      <section class="ms-surface ms-admin-section" aria-labelledby="ms-admin-info-title">
        ${tplSectionHead("ms-admin-info-title", "Textos informativos", blocks.length, "Bloques de título y texto que la ficha pública muestra bajo «Información adicional». Los bloques sin texto no se guardan.")}
        ${blocks.length ? html`
        <ol class="ms-admin-blocks">
          ${blocks.map(function (row, i) {
            var id = "ms-admin-" + row.k;
            return html`
              <li class="ms-admin-block">
                <div class="ms-admin-block__head">
                  <span class="ms-tag">Bloque ${i + 1}</span>
                  ${tplRowTools("blocks", row, i, blocks.length)}
                </div>
                <div class="ms-field">
                  <label class="ms-field__label" for="${id}-title">Título<span class="ms-sr-only"> del bloque ${i + 1}</span></label>
                  <input class="ms-input" type="text" id="${id}-title" value="${row.title}" autocomplete="off" data-field="block-title" data-key="${row.k}" data-focus="blocks:${row.k}:title">
                </div>
                <div class="ms-field">
                  <label class="ms-field__label" for="${id}-text">Texto<span class="ms-sr-only"> del bloque ${i + 1}</span></label>
                  <textarea class="ms-textarea" id="${id}-text" rows="4" data-field="block-text" data-key="${row.k}" data-focus="blocks:${row.k}:text">${row.text}</textarea>
                </div>
              </li>`;
          })}
        </ol>` : html`<p class="ms-admin-section__none">Este producto todavía no tiene textos informativos.</p>`}
        <div class="ms-admin-section__foot">
          <button type="button" class="ms-btn ms-btn--secondary" data-admin="row-add" data-list="blocks" data-focus="add:blocks">${MS.icon("plus")}Añadir bloque</button>
        </div>
      </section>`;
  }

  var PANELS = { media: tplMediaTab, text: tplTextTab, specs: tplSpecsTab, info: tplInfoTab };

  /* ---- Plantillas: barra de acciones ------------------------------------------------ */
  function saveNote(entry) {
    if (!adapter) return "Se habilita al conectar el backend administrativo.";
    var media = allMedia(entry);
    if (media.some(function (m) { return m.status === "uploading"; })) return "Espera a que terminen las subidas.";
    if (media.some(function (m) { return m.status === "error"; })) return "Hay archivos sin subir: reinténtalos o elimínalos.";
    return "";
  }

  function tplActions(entry) {
    var note = saveNote(entry);
    var canSave = !!adapter && entry.dirty && !note && !state.saving;
    var confirming = !!state.confirm && state.confirm.type === "discard";
    var status = state.saving ? "Guardando…"
      : entry.dirty ? "Cambios sin guardar"
      : entry.savedAt ? "Guardado a las " + clock(entry.savedAt)
      : "Sin cambios pendientes";

    return html`
      ${entry.saveError ? html`
      <div class="ms-note ms-note--danger ms-admin-actions__error" role="alert">
        ${MS.icon("alert")}
        <p><strong>No se pudieron guardar los cambios.</strong> ${entry.saveError}</p>
      </div>` : ""}
      <div class="ms-admin-actions__inner">
        <p class="ms-admin-actions__status">
          <span class="ms-admin-actions__dot" aria-hidden="true"></span>
          <span class="ms-admin-actions__state">${status}</span>
          <span class="ms-admin-actions__product">${entry.base.shortName}</span>
        </p>
        <div class="ms-admin-actions__buttons">
          ${confirming ? html`
          <div class="ms-admin-confirm ms-admin-confirm--inline" role="group" aria-label="Confirmar descarte">
            <p class="ms-admin-confirm__text">¿Descartar los cambios de este producto?</p>
            <button type="button" class="ms-btn ms-btn--danger" data-admin="discard-yes" data-focus="discard-yes">Sí, descartar</button>
            <button type="button" class="ms-btn ms-btn--ghost" data-admin="confirm-cancel" data-focus="discard-cancel">Cancelar</button>
          </div>` : html`
          <button type="button" class="ms-btn ms-btn--ghost ms-admin-actions__tool" data-admin="discard" data-focus="discard" title="Descartar cambios"${flag(!entry.dirty || state.saving, "disabled")}>${MS.icon("undo")}<span class="ms-admin-actions__label">Descartar cambios</span></button>
          <button type="button" class="ms-btn ms-btn--ghost ms-admin-actions__tool" data-admin="copy-json" data-focus="copy-json" title="Copiar datos (JSON)">${MS.icon("copy")}<span class="ms-admin-actions__label">Copiar datos (JSON)</span></button>
          <div class="ms-admin-actions__save">
            <button type="button" class="ms-btn ms-btn--primary${state.saving ? " is-loading" : ""}" data-admin="save" data-focus="save"${flag(!canSave && !state.saving, "disabled")}${flag(state.saving, 'aria-busy="true"')}${flag(!!note, 'aria-describedby="ms-admin-save-note"')}>${MS.icon("save")}<span>Guardar cambios</span></button>
            ${note ? html`<span class="ms-admin-actions__note" id="ms-admin-save-note">${note}</span>` : ""}
          </div>`}
        </div>
      </div>`;
  }

  /* ---- Pintado ------------------------------------------------------------------------- */
  function renderSession() {
    if (refs.session) refs.session.innerHTML = String(tplSession());
  }

  function clearRefs() {
    ["layout", "products", "picker", "head", "tabs", "panel", "previewPane", "preview", "actions"].forEach(function (name) {
      refs[name] = null;
    });
  }

  function renderApp() {
    renderSession();
    releasePreview();
    root.setAttribute("aria-busy", state.view === "loading" ? "true" : "false");
    if (state.view !== "ready") {
      /* Fuera del espacio de trabajo no queda ningún control de edición en el DOM. */
      removeJsonDialog();
      clearRefs();
      root.innerHTML = String(tplState());
      return;
    }
    root.innerHTML = String(tplWorkspace());
    refs.layout = U.$(".ms-admin__layout", root);
    refs.products = U.$('[data-slot="products"]', root);
    refs.picker = U.$('[data-field="picker"]', root);
    refs.head = U.$('[data-slot="head"]', root);
    refs.tabs = U.$('[data-slot="tabs"]', root);
    refs.panel = U.$('[data-slot="panel"]', root);
    refs.previewPane = U.$(".ms-admin-preview", root);
    refs.preview = U.$('[data-slot="preview"]', root);
    refs.actions = U.$('[data-slot="actions"]', root);
    renderProducts();
    renderPicker();
    renderHead();
    renderPanel();
    renderActions();
    syncPreviewMode();
  }

  function renderProducts() { paint(refs.products, tplProducts()); }

  function renderPicker() {
    if (refs.picker) refs.picker.innerHTML = String(html`${tplPickerOptions()}`);
  }

  function renderHead() {
    var entry = current();
    if (entry && refs.head) refs.head.innerHTML = String(tplHead(entry));
  }

  function renderTabs() {
    if (!refs.tabs) return;
    U.$$('[role="tab"]', refs.tabs).forEach(function (tab) {
      var on = tab.getAttribute("data-tab") === state.tab;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
    });
  }

  function renderPanel(focus) {
    var entry = current();
    if (!entry || !refs.panel) return;
    var view = PANELS[state.tab];
    refs.layout.setAttribute("data-tab", state.tab);
    refs.panel.setAttribute("aria-labelledby", "ms-admin-tab-" + (view ? state.tab : "media"));
    paint(refs.panel, view ? view(entry) : "", focus);
    allMedia(entry).forEach(function (item) { item.fresh = false; });
  }

  function renderActions(focus) {
    var entry = current();
    if (!entry || !refs.actions) return;
    refs.actions.classList.toggle("is-dirty", entry.dirty);
    paint(refs.actions, tplActions(entry), focus);
  }

  /* Lista, selector, cabecera y barra de acciones: todo lo que resume el borrador. */
  function refreshChrome(entry) {
    renderProducts();
    renderPicker();
    if (entry === current()) {
      renderHead();
      renderActions();
    }
  }

  function tileNode(key) {
    if (!refs.panel) return null;
    var tiles = refs.panel.querySelectorAll(".ms-admin-tile");
    for (var i = 0; i < tiles.length; i++) if (tiles[i].getAttribute("data-key") === key) return tiles[i];
    return null;
  }

  /* Vuelve a pintar una sola pieza para no interrumpir lo que se escribe en las demás. */
  function refreshTile(key) {
    var entry = current();
    var node = tileNode(key);
    var hit = entry ? findMedia(entry, key) : null;
    if (!node || !hit) return;
    var kept = captureFocus(node);
    var next = U.el(tplTile(entry, hit.item, hit.index, hit.list));
    node.parentNode.replaceChild(next, node);
    if (kept) focusKey(next, kept.key, kept.sel);
  }

  function structureChanged(entry) {
    updateDirty(entry);
    entry.saveError = "";
    refreshChrome(entry);
    schedulePreview();
  }

  function textChanged(entry) {
    var flipped = updateDirty(entry);
    if (flipped || entry.saveError) {
      entry.saveError = "";
      refreshChrome(entry);
    }
    schedulePreview();
  }

  function paintCounter(name, value) {
    var node = refs.panel ? U.$('[data-counter="' + name + '"]', refs.panel) : null;
    if (!node) return;
    var length = value.trim().length;
    var wasOver = node.classList.contains("is-over");
    var over = name === "summary" && length > SUMMARY_LIMIT;
    node.innerHTML = String(counterMarkup(name, length));
    node.classList.toggle("is-over", over);
    if (over && !wasOver) announce("El resumen supera los " + SUMMARY_LIMIT + " caracteres recomendados.");
  }

  /* ---- Vista previa en vivo -------------------------------------------------------------- */
  function previewVisible() {
    return !!(wide && wide.matches) || state.tab === "preview";
  }

  function previewNote(text, tone) {
    return String(html`<div class="ms-note${tone ? " ms-note--" + tone : ""} ms-admin-preview__note">${MS.icon(tone ? "alert" : "info")}<p>${text}</p></div>`);
  }

  /* La ficha montada tiene observadores y vídeos propios: se liberan antes de sustituirla. */
  function releasePreview() {
    var sheet = refs.preview ? refs.preview.firstElementChild : null;
    if (!sheet || typeof sheet._msDestroy !== "function") return;
    try { sheet._msDestroy(); } catch (e) { /* ya estaba liberada */ }
  }

  function renderPreview() {
    var entry = current();
    var mount = refs.preview;
    if (!entry || !mount) return;
    if (!previewVisible()) { state.previewStale = true; return; }
    state.previewStale = false;

    var sheet = MS.productSheet;
    if (!sheet || typeof sheet.render !== "function") {
      mount.innerHTML = previewNote("La vista previa no está disponible: el módulo de la ficha pública (js/components/product-sheet.js) no está cargado en esta página.");
      return;
    }

    var out;
    try {
      out = sheet.render(MS.catalog.normalize(toModel(entry, true)), { preview: true });
    } catch (err) {
      if (w.console) console.error("[MattSUP] no se pudo generar la vista previa", err);
      releasePreview();
      mount.innerHTML = previewNote("No se pudo generar la vista previa de la ficha.", "danger");
      return;
    }

    /* Se conserva la altura durante el cambio para que la página no dé un salto. */
    mount.style.minHeight = mount.offsetHeight + "px";
    releasePreview();
    if (out && typeof out === "object" && out.nodeType) {
      mount.textContent = "";
      mount.appendChild(out);
    } else {
      mount.innerHTML = out == null ? "" : String(out);
    }
    if (!mount.firstChild) mount.innerHTML = previewNote("La ficha no devolvió contenido para la vista previa.");
    if (MS.icon && MS.icon.hydrate) MS.icon.hydrate(mount);
    w.requestAnimationFrame(function () { mount.style.minHeight = ""; });
  }

  var schedulePreview = U.debounce(renderPreview, PREVIEW_DELAY);

  function setPreviewWidth(width) {
    if (!refs.layout || (width !== "mobile" && width !== "desktop")) return;
    state.previewWidth = width;
    refs.layout.setAttribute("data-preview-width", width);
    U.$$('[data-admin="preview-width"]', refs.previewPane).forEach(function (chip) {
      chip.setAttribute("aria-pressed", chip.getAttribute("data-width") === width ? "true" : "false");
    });
  }

  /* Por debajo de 1200 px la vista previa es una pestaña más; desde ahí, una columna. */
  function syncPreviewMode() {
    if (!refs.previewPane) return;
    var column = !!(wide && wide.matches);
    if (column) refs.previewPane.removeAttribute("role");
    else refs.previewPane.setAttribute("role", "tabpanel");
    if (column && state.tab === "preview") setTab("media");
    else if (state.previewStale) renderPreview();
  }

  /* ---- Acciones: navegación ---------------------------------------------------------------- */
  function setTab(id) {
    if (!PANELS[id] && id !== "preview") return;
    if (id === "preview" && wide && wide.matches) id = "media";
    if (state.confirm && state.confirm.type === "media") state.confirm = null;
    state.tab = id;
    renderTabs();
    renderPanel();
    if (refs.panel && id !== "preview") {
      refs.panel.classList.remove("is-entering");
      void refs.panel.offsetWidth; // reinicia la animación de entrada del panel
      refs.panel.classList.add("is-entering");
    }
    if (previewVisible() && state.previewStale) renderPreview();
  }

  function onTabKey(e, tab) {
    var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    var tabs = U.$$('[role="tab"]', refs.tabs).filter(function (t) { return t.offsetParent !== null; });
    var index = tabs.indexOf(tab);
    var next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (index + step + tabs.length) % tabs.length;
    e.preventDefault();
    setTab(tabs[next].getAttribute("data-tab"));
    tabs[next].focus();
    if (tabs[next].scrollIntoView) tabs[next].scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function selectProduct(id) {
    if (id === state.currentId) return;
    var exists = state.entries.some(function (entry) { return entry.id === id; });
    if (!exists) return;
    state.currentId = id;
    state.confirm = null;
    state.fileErrors = { images: [], videos: [] };
    state.videoForm = { title: "", url: "", error: "" };
    renderProducts();
    renderPicker();
    renderHead();
    renderPanel();
    renderActions();
    renderPreview();
    /* Si la página estaba desplazada, el editor vuelve a quedar a la vista. */
    var editor = refs.head ? refs.head.parentNode : null;
    if (editor && editor.getBoundingClientRect().top < 0 && editor.scrollIntoView) editor.scrollIntoView({ block: "start" });
    announce("Editando " + current().base.name + ".");
  }

  /* ---- Acciones: confirmaciones en línea ---------------------------------------------------- */
  function setConfirm(next, focus) {
    var previous = state.confirm;
    state.confirm = next;
    [previous, next].forEach(function (c) {
      if (!c) return;
      if (c.type === "media") refreshTile(c.key);
      else renderActions();
    });
    if (focus) focusKey(root, focus);
  }

  function cancelConfirm() {
    var c = state.confirm;
    if (!c) return;
    setConfirm(null, c.type === "media" ? "media:" + c.key + ":remove" : "discard");
  }

  /* ---- Acciones: multimedia ------------------------------------------------------------------ */
  function mediaLabel(hit) { return hit.images ? "Fotografía" : "Vídeo"; }

  function moveMedia(entry, key, dir) {
    var hit = findMedia(entry, key);
    if (!hit) return;
    var to = hit.index + dir;
    if (to < 0 || to >= hit.list.length) return;
    hit.list.splice(hit.index, 1);
    hit.list.splice(to, 0, hit.item);
    state.confirm = null;
    /* En un extremo el botón pulsado queda deshabilitado: el foco pasa al contrario. */
    var atEdge = to === 0 || to === hit.list.length - 1;
    var keep = (dir < 0) !== atEdge ? "prev" : "next";
    renderPanel("media:" + key + ":" + keep);
    structureChanged(entry);
    announce(mediaLabel(hit) + " en la posición " + (to + 1) + " de " + hit.list.length + ".");
  }

  function makePrimary(entry, key) {
    var hit = findMedia(entry, key);
    if (!hit || !hit.images || hit.index === 0) return;
    hit.list.splice(hit.index, 1);
    hit.list.unshift(hit.item);
    state.confirm = null;
    renderPanel("media:" + key + ":angle");
    structureChanged(entry);
    announce("Ahora es la fotografía principal.");
  }

  function dropMedia(entry, fromKey, toKey, after) {
    var from = findMedia(entry, fromKey);
    var target = findMedia(entry, toKey);
    if (!from || !target || from.list !== target.list) return;
    var to = target.index + (after ? 1 : 0);
    if (from.index < to) to -= 1;
    if (to === from.index) return;
    from.list.splice(from.index, 1);
    from.list.splice(to, 0, from.item);
    state.confirm = null;
    renderPanel();
    structureChanged(entry);
    announce(mediaLabel(from) + " en la posición " + (to + 1) + " de " + from.list.length + ".");
  }

  function removeMedia(entry, key) {
    var hit = findMedia(entry, key);
    if (!hit) return;
    /* Regla: un producto conserva siempre al menos una fotografía. */
    if (hit.images && hit.list.length <= 1) return;
    hit.list.splice(hit.index, 1);
    releaseItem(entry, hit.item);
    state.confirm = null;
    var neighbour = hit.list[Math.min(hit.index, hit.list.length - 1)];
    renderPanel(neighbour ? "media:" + neighbour.k + ":" + (hit.images ? "angle" : "title") : "add-video");
    structureChanged(entry);
    announce(hit.images ? "Fotografía eliminada." : "Vídeo eliminado.");
  }

  function retryUpload(entry, key) {
    var hit = findMedia(entry, key);
    if (!hit || hit.item.status !== "error") return;
    upload(entry, hit.item);
    refreshTile(key);
    refreshChrome(entry);
  }

  function addVideoUrl(entry) {
    var form = state.videoForm;
    var url = form.url.trim();
    form.error = "";
    if (!isHttpUrl(url)) form.error = "Escribe un enlace completo que empiece por http:// o https://.";
    else if (entry.draft.videos.some(function (v) { return v.src === url; })) form.error = "Ese enlace ya está en la lista de vídeos.";
    if (form.error) { renderPanel("video-url"); return; }
    entry.draft.videos.push(mediaItem({ type: "video", src: url, title: form.title.trim(), fresh: true }));
    state.videoForm = { title: "", url: "", error: "" };
    state.confirm = null;
    renderPanel("video-url");
    structureChanged(entry);
    announce("1 vídeo añadido.");
  }

  /* ---- Acciones: filas editables --------------------------------------------------------------- */
  function addRow(entry, listName) {
    var config = ROWS[listName];
    if (!config) return;
    var row = config.make();
    entry.draft[listName].push(row);
    renderPanel(listName + ":" + row.k + ":" + config.first);
    structureChanged(entry);
  }

  function moveRow(entry, listName, key, dir) {
    var config = ROWS[listName];
    var list = config ? entry.draft[listName] : null;
    var index = list ? findRow(list, key) : -1;
    var to = index + dir;
    if (index < 0 || to < 0 || to >= list.length) return;
    list.splice(to, 0, list.splice(index, 1)[0]);
    var atEdge = to === 0 || to === list.length - 1;
    var keep = (dir < 0) !== atEdge ? "up" : "down";
    renderPanel(listName + ":" + key + ":" + keep);
    structureChanged(entry);
    announce(config.moved + (to + 1) + ".");
  }

  function removeRow(entry, listName, key) {
    var config = ROWS[listName];
    var list = config ? entry.draft[listName] : null;
    var index = list ? findRow(list, key) : -1;
    if (index < 0) return;
    list.splice(index, 1);
    var neighbour = list[Math.min(index, list.length - 1)];
    renderPanel(neighbour ? listName + ":" + neighbour.k + ":" + config.first : "add:" + listName);
    structureChanged(entry);
    announce(config.removed);
  }

  /* ---- Acciones: descartar, copiar y guardar ----------------------------------------------------- */
  function discard(entry) {
    allMedia(entry).forEach(function (item) { releaseItem(entry, item); });
    resetDraft(entry);
    entry.saveError = "";
    state.confirm = null;
    state.fileErrors = { images: [], videos: [] };
    state.videoForm = { title: "", url: "", error: "" };
    renderPanel();
    refreshChrome(entry);
    renderPreview();
    focusKey(root, "copy-json");
    MS.toast("Cambios descartados", { icon: "undo" });
    announce("Cambios descartados. Se restauró el contenido cargado.");
  }

  function copyJson(entry, trigger) {
    var json = JSON.stringify(toModel(entry, false), null, 2);
    var pending = allMedia(entry).some(function (m) { return m.status !== "ready"; });

    function copied() {
      MS.toast(pending ? "Datos copiados. Los archivos sin subir figuran como pendientes." : "Datos copiados al portapapeles", { icon: "copy", duration: pending ? 4200 : 2600 });
    }
    function manual() { openJsonDialog(json, trigger); }

    /* La escritura en el portapapeles ocurre dentro del clic; si el navegador la
       rechaza (permisos, marco aislado) se ofrece el texto para copiarlo a mano. */
    try {
      if (w.navigator.clipboard && w.navigator.clipboard.writeText) w.navigator.clipboard.writeText(json).then(copied, manual);
      else manual();
    } catch (err) {
      manual();
    }
  }

  function openJsonDialog(json, trigger) {
    if (!jsonDialog) {
      jsonDialog = U.el(html`
        <div class="ms-dialog ms-admin-json" id="ms-admin-json" role="dialog" aria-modal="true" aria-labelledby="ms-admin-json-title" hidden>
          <div class="ms-dialog__panel">
            <div class="ms-panel-head">
              <h2 class="ms-panel-title" id="ms-admin-json-title">Datos del producto (JSON)</h2>
              <button type="button" class="ms-icon-btn ms-icon-btn--plain" data-json="close" aria-label="Cerrar">${MS.icon("close")}</button>
            </div>
            <div class="ms-panel-body ms-admin-json__body">
              <div class="ms-note ms-note--warning">${MS.icon("alert")}<p>El navegador no permitió copiar automáticamente. Pulsa «Copiar» o selecciona el texto y cópialo a mano.</p></div>
              <div class="ms-field">
                <label class="ms-field__label" for="ms-admin-json-text">Borrador del producto</label>
                <textarea class="ms-textarea ms-admin-json__text" id="ms-admin-json-text" rows="14" readonly spellcheck="false"></textarea>
              </div>
              <p class="ms-admin-json__status" role="status" aria-live="polite"></p>
            </div>
            <div class="ms-panel-foot ms-admin-json__foot">
              <button type="button" class="ms-btn ms-btn--ghost" data-json="close">Cerrar</button>
              <button type="button" class="ms-btn ms-btn--secondary" data-json="copy">${MS.icon("copy")}Copiar</button>
            </div>
          </div>
        </div>`);
      d.body.appendChild(jsonDialog);
      jsonDialog.addEventListener("click", onJsonClick);
    }
    var area = U.$("textarea", jsonDialog);
    area.value = json;
    U.$(".ms-admin-json__status", jsonDialog).textContent = "";
    MS.overlay.open(jsonDialog, { trigger: trigger, initialFocus: area });
    w.setTimeout(function () {
      if (jsonDialog && MS.overlay.isOpen(jsonDialog)) area.select();
    }, 80);
  }

  function onJsonClick(e) {
    var target = e.target.closest ? e.target.closest("[data-json]") : null;
    if (!target) return;
    if (target.getAttribute("data-json") === "close") { MS.overlay.close(jsonDialog, "close"); return; }
    var area = U.$("textarea", jsonDialog);
    var status = U.$(".ms-admin-json__status", jsonDialog);
    var ok = false;
    area.focus();
    area.select();
    try { ok = d.execCommand("copy"); } catch (err) { ok = false; }
    status.textContent = ok
      ? "Copiado al portapapeles."
      : "No se pudo copiar. El texto está seleccionado: usa Ctrl + C (o ⌘ + C) para copiarlo.";
  }

  function removeJsonDialog() {
    if (!jsonDialog) return;
    if (MS.overlay && MS.overlay.isOpen(jsonDialog)) MS.overlay.close(jsonDialog, "reset");
    if (jsonDialog.parentNode) jsonDialog.parentNode.removeChild(jsonDialog);
    jsonDialog = null;
  }

  function setLocked(on) {
    if (!refs.layout) return;
    refs.layout.classList.toggle("is-locked", on);
    if (on) refs.layout.setAttribute("inert", "");
    else refs.layout.removeAttribute("inert");
  }

  /* PUNTO DE INTEGRACIÓN: el guardado real lo hace adapter.saveProduct. Sin
     adaptador el botón está deshabilitado y esta función no llega a ejecutarse. */
  function save(entry) {
    if (!adapter || state.saving || !entry.dirty || saveNote(entry)) return;
    var token = run;
    var model = toModel(entry, false);
    state.saving = true;
    state.confirm = null;
    entry.saveError = "";
    setLocked(true);
    renderActions("save");
    announce("Guardando los cambios…");

    callAdapter("saveProduct", [model]).then(function (saved) {
      if (token !== run) return;
      var next = MS.catalog.normalize(saved || model) || MS.catalog.normalize(model);
      var kept = next.media.map(function (m) { return m.id; });
      var removed = entry.base.media.map(function (m) { return m.id; }).filter(function (id) {
        return id && kept.indexOf(id) === -1;
      });
      entry.base = next;
      resetDraft(entry);
      entry.savedAt = new Date();
      state.saving = false;
      setLocked(false);
      renderPanel();
      refreshChrome(entry);
      renderPreview();
      focusKey(root, "copy-json");
      MS.toast("Cambios guardados");
      announce("Cambios guardados.");
      cleanRemoved(entry, removed);
    }, function (err) {
      if (token !== run) return;
      state.saving = false;
      setLocked(false);
      entry.saveError = errorText(err, "Revisa tu conexión e inténtalo de nuevo.");
      renderActions("save");
      MS.toast("No se pudieron guardar los cambios", { type: "error", duration: 4200 });
    });
  }

  /* Tras guardar, los archivos que el producto ya no usa se retiran del almacenamiento. */
  function cleanRemoved(entry, ids) {
    if (!ids.length) return;
    var failed = 0;
    Promise.all(ids.map(function (id) {
      return callAdapter("deleteMedia", [id, { productId: entry.id }]).catch(function (err) {
        failed += 1;
        if (w.console) console.warn("[MattSUP] no se pudo eliminar el archivo " + id, err);
      });
    })).then(function () {
      if (!failed) return;
      MS.toast(failed === 1
        ? "Se guardó, pero 1 archivo retirado sigue en el almacenamiento."
        : "Se guardó, pero " + failed + " archivos retirados siguen en el almacenamiento.", { type: "error", duration: 5200 });
    });
  }

  /* ---- Eventos ------------------------------------------------------------------------------------ */
  /* La vista previa contiene la ficha real, con sus propios controles: no son del editor. */
  function inPreview(node) { return !!refs.preview && refs.preview.contains(node); }

  function onClick(e) {
    var target = e.target.closest ? e.target.closest("[data-admin]") : null;
    if (!target || target.disabled || inPreview(target)) return;
    var entry = current();
    var key = target.getAttribute("data-key");
    var list = target.getAttribute("data-list");
    var action = target.getAttribute("data-admin");

    if (action === "restart") { start(true); return; }
    if (!entry) return;

    switch (action) {
      case "select-product": selectProduct(target.getAttribute("data-id")); break;
      case "tab": setTab(target.getAttribute("data-tab")); break;
      case "preview-width": setPreviewWidth(target.getAttribute("data-width")); break;
      case "errors-dismiss":
        if (state.fileErrors[list]) state.fileErrors[list] = [];
        renderPanel(list === "videos" ? "add-video" : "add-images");
        break;
      case "media-move": moveMedia(entry, key, Number(target.getAttribute("data-dir")) < 0 ? -1 : 1); break;
      case "media-primary": makePrimary(entry, key); break;
      case "media-remove": setConfirm({ type: "media", key: key }, "media:" + key + ":cancel"); break;
      case "media-remove-yes": removeMedia(entry, key); break;
      case "media-retry": retryUpload(entry, key); break;
      case "confirm-cancel": cancelConfirm(); break;
      case "row-add": addRow(entry, list); break;
      case "row-move": moveRow(entry, list, key, Number(target.getAttribute("data-dir")) < 0 ? -1 : 1); break;
      case "row-remove": removeRow(entry, list, key); break;
      case "discard": setConfirm({ type: "discard" }, "discard-cancel"); break;
      case "discard-yes": discard(entry); break;
      case "copy-json": copyJson(entry, target); break;
      case "save": save(entry); break;
      default: break;
    }
  }

  function onInput(e) {
    var target = e.target;
    var field = target.getAttribute ? target.getAttribute("data-field") : null;
    if (!field || inPreview(target)) return;
    if (field === "search") { state.query = target.value; renderProducts(); return; }

    var entry = current();
    if (!entry) return;
    var draft = entry.draft;
    var key = target.getAttribute("data-key");
    var value = target.value;
    var hit, index;

    switch (field) {
      case "video-title": state.videoForm.title = value; return;
      case "video-url":
        state.videoForm.url = value;
        if (state.videoForm.error) clearVideoError(target);
        return;
      case "summary": draft.summary = value; paintCounter("summary", value); break;
      case "description": draft.description = value; paintCounter("description", value); break;
      case "media-alt": hit = findMedia(entry, key); if (!hit) return; hit.item.alt = value; break;
      case "media-title": hit = findMedia(entry, key); if (!hit) return; hit.item.title = value; break;
      case "spec-label": index = findRow(draft.specs, key); if (index < 0) return; draft.specs[index].label = value; break;
      case "spec-value": index = findRow(draft.specs, key); if (index < 0) return; draft.specs[index].value = value; break;
      case "box-value": index = findRow(draft.box, key); if (index < 0) return; draft.box[index].value = value; break;
      case "block-title": index = findRow(draft.blocks, key); if (index < 0) return; draft.blocks[index].title = value; break;
      case "block-text": index = findRow(draft.blocks, key); if (index < 0) return; draft.blocks[index].text = value; break;
      default: return;
    }
    textChanged(entry);
  }

  function clearVideoError(input) {
    state.videoForm.error = "";
    input.removeAttribute("aria-invalid");
    var field = input.closest(".ms-field");
    if (!field) return;
    field.classList.remove("is-invalid");
    var message = U.$(".ms-field__error", field);
    if (message) message.textContent = "";
  }

  function onChange(e) {
    var target = e.target;
    var field = target.getAttribute ? target.getAttribute("data-field") : null;
    if (!field || inPreview(target)) return;
    if (field === "picker") { selectProduct(target.value); return; }

    var entry = current();
    if (!entry) return;
    var key = target.getAttribute("data-key");

    if (field === "media-angle") {
      var hit = findMedia(entry, key);
      if (!hit) return;
      hit.item.angle = target.value;
      refreshTile(key);
      textChanged(entry);
      return;
    }

    if (target.type !== "file") return;
    /* Se copia la lista antes de vaciar el campo: así se puede elegir de nuevo el mismo archivo. */
    var files = Array.prototype.slice.call(target.files || []);
    target.value = "";
    if (!files.length) return;
    if (field === "add-images") addFiles(entry, "image", files);
    else if (field === "add-video") addFiles(entry, "video", files.slice(0, 1));
    else if (field === "media-replace") replaceMedia(entry, key, files[0]);
  }

  function onSubmit(e) {
    var form = e.target;
    if (!form.getAttribute || inPreview(form)) return;
    if (form.getAttribute("data-admin-form") !== "video-url") return;
    e.preventDefault();
    var entry = current();
    if (entry) addVideoUrl(entry);
  }

  function onKeydown(e) {
    var target = e.target;
    if (!target.closest || inPreview(target)) return;
    var tab = target.closest('[role="tab"]');
    if (tab && refs.tabs && refs.tabs.contains(tab)) { onTabKey(e, tab); return; }
    if (e.key === "Escape" && state.confirm && target.closest(".ms-admin-confirm")) {
      e.preventDefault();
      cancelConfirm();
    }
  }

  /* ---- Arrastrar y soltar ---------------------------------------------------------------------------- */
  function externalFiles(e) {
    if (pageDrag || !e.dataTransfer) return false;
    var types = e.dataTransfer.types;
    if (!types) return false;
    for (var i = 0; i < types.length; i++) if (types[i] === "Files") return true;
    return false;
  }

  function setDropHover(zone) {
    if (hoverZone === zone) return;
    if (hoverZone) hoverZone.classList.remove("is-over");
    hoverZone = zone || null;
    if (hoverZone) hoverZone.classList.add("is-over");
  }

  function clearDropMark() {
    if (!dropMark) return;
    dropMark.tile.classList.remove("is-drop-before", "is-drop-after", "is-drop-stacked");
    dropMark = null;
  }

  function endDrag() {
    clearDropMark();
    setDropHover(null);
    if (drag) {
      var node = tileNode(drag.key);
      if (node) node.classList.remove("is-dragging");
    }
    drag = null;
  }

  /* Con una sola columna las piezas se apilan y el indicador pasa a ser horizontal. */
  function isStacked(listEl) {
    var tiles = listEl.children;
    return tiles.length < 2 || tiles[0].offsetTop !== tiles[1].offsetTop;
  }

  function elementOf(node) {
    if (node && node.nodeType === 3) node = node.parentNode;
    return node && node.closest ? node : null;
  }

  function onDragStart(e) {
    pageDrag = true;
    var origin = elementOf(e.target);
    var grip = origin ? origin.closest("[data-admin-grip]") : null;
    if (!grip || !root.contains(grip) || state.saving) return;
    var tile = grip.closest(".ms-admin-tile");
    var listEl = tile ? tile.parentNode : null;
    if (!tile || !listEl) return;
    drag = { key: tile.getAttribute("data-key"), list: listEl.getAttribute("data-list") };
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", drag.key); } catch (err) { /* algunos navegadores lo restringen */ }
    if (e.dataTransfer.setDragImage) {
      var rect = tile.getBoundingClientRect();
      e.dataTransfer.setDragImage(tile, e.clientX - rect.left, e.clientY - rect.top);
    }
    /* La clase se añade después de que el navegador capture la imagen del arrastre. */
    w.setTimeout(function () { if (drag) tile.classList.add("is-dragging"); }, 0);
  }

  function onDragOver(e) {
    var over = elementOf(e.target);

    if (drag) {
      var listEl = over ? over.closest(".ms-admin-media") : null;
      if (!listEl || listEl.getAttribute("data-list") !== drag.list) { clearDropMark(); return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      var tile = over.closest(".ms-admin-tile");
      if (!tile) return;
      if (tile.getAttribute("data-key") === drag.key) { clearDropMark(); return; }
      var rect = tile.getBoundingClientRect();
      var stacked = isStacked(listEl);
      var after = stacked ? e.clientY > rect.top + rect.height / 2 : e.clientX > rect.left + rect.width / 2;
      if (dropMark && dropMark.tile === tile && dropMark.after === after) return;
      clearDropMark();
      dropMark = { tile: tile, after: after };
      tile.classList.add(after ? "is-drop-after" : "is-drop-before");
      tile.classList.toggle("is-drop-stacked", stacked);
      return;
    }

    if (!externalFiles(e)) return;
    /* Fuera de una zona de carga el navegador abriría el archivo y se perdería el borrador. */
    e.preventDefault();
    var zone = over && state.view === "ready" && !state.saving ? over.closest("[data-drop]") : null;
    if (zone && inPreview(zone)) zone = null;
    e.dataTransfer.dropEffect = zone ? "copy" : "none";
    setDropHover(zone);
  }

  function onDrop(e) {
    var entry = current();
    if (drag) {
      e.preventDefault();
      var from = drag.key;
      var mark = dropMark;
      var to = mark ? mark.tile.getAttribute("data-key") : null;
      endDrag();
      pageDrag = false;
      if (entry && to) dropMedia(entry, from, to, mark.after);
      return;
    }
    if (!externalFiles(e)) { pageDrag = false; return; }
    e.preventDefault();
    var zone = hoverZone;
    setDropHover(null);
    if (!zone || !entry || !root.contains(zone)) return;
    var files = Array.prototype.slice.call(e.dataTransfer.files || []);
    if (files.length) addFiles(entry, zone.getAttribute("data-drop") === "video" ? "video" : "image", files);
  }

  function onDragEnd() {
    pageDrag = false;
    endDrag();
  }

  function onDragLeave(e) {
    /* Solo interesa cuando el cursor sale de la ventana con los archivos. */
    var out = e.clientX <= 0 || e.clientY <= 0 || e.clientX >= w.innerWidth || e.clientY >= w.innerHeight;
    if (out) setDropHover(null);
  }

  function onBeforeUnload(e) {
    if (state.view !== "ready") return;
    var dirty = state.entries.some(function (entry) { return entry.dirty; });
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = "";
  }

  /* ---- Inicio ----------------------------------------------------------------------------------------- */
  function init() {
    if (started) return;
    root = d.getElementById("ms-admin-root");
    if (!root) return;
    started = true;
    refs.live = d.getElementById("ms-admin-live");
    refs.session = d.getElementById("ms-admin-session");
    if (!adapter && MS.adminAdapter) adapter = MS.adminAdapter;

    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("submit", onSubmit);
    root.addEventListener("keydown", onKeydown);
    d.addEventListener("dragstart", onDragStart);
    d.addEventListener("dragover", onDragOver);
    d.addEventListener("dragleave", onDragLeave);
    d.addEventListener("drop", onDrop);
    d.addEventListener("dragend", onDragEnd);
    w.addEventListener("beforeunload", onBeforeUnload);

    if (w.matchMedia) {
      wide = w.matchMedia("(min-width: 1200px)");
      if (wide.addEventListener) wide.addEventListener("change", syncPreviewMode);
      else if (wide.addListener) wide.addListener(syncPreviewMode);
    }
    if (MS.motion && MS.motion.spotlight) MS.motion.spotlight(root, ".ms-spot");

    start(false);
  }

  MS.admin = {
    /* Conecta (o retira, con null) el sistema administrativo real y reinicia el panel. */
    setAdapter: function (next) {
      adapter = next || null;
      if (started) start(false);
    }
  };

  MS.register("admin", { init: init });
  U.ready(function () { MS.boot(); });
})(window, document);
