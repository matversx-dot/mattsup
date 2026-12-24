/* ==========================================================================
   MattSUP · Ficha premium de producto, galería multimedia y ampliación

   API pública:
     MattSUP.productSheet.open(id, { trigger })      abre la ficha en un diálogo
     MattSUP.productSheet.close()                    cierra ampliación y ficha
     MattSUP.productSheet.render(producto, { preview })
        → HTMLElement (div.ms-sheet) autónomo, con sus listeners, para montarlo
          en cualquier contenedor (vista previa del panel administrativo).
          `elemento._msDestroy()` libera observadores y pausa los vídeos.

   Eventos del bus: "product:open" { id } · "product:close" { id }
   Enlace directo:  #producto-<id>  (solo ids con letras, dígitos y guiones)

   Ningún dato comercial está escrito aquí: precio, disponibilidad, entregas,
   pagos y políticas salen de MattSUP.catalog y MattSUP.config en tiempo real.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS || !MS.util) return;
  var U = MS.util;
  var html = U.html;

  var ID_RE = /^[A-Za-z0-9-]+$/;
  var HASH_PREFIX = "#producto-";
  var VIDEO_FILE_RE = /\.(?:mp4|m4v|webm|ogg|ogv)(?:[?#]|$)/i;
  var FALLBACK_MAX_QTY = 20;
  var SWIPE_MIN = 44;        // px de arrastre horizontal para cambiar de foto
  var FADE_MS = 400;         // algo más que --ms-dur-3 (360 ms)

  /* ---- Utilidades ----------------------------------------------------------- */
  function list(v) { return Array.isArray(v) ? v : []; }
  function str(v) { return v == null ? "" : String(v).trim(); }
  function noop() {}

  function galleryOf(p) {
    var items = MS.catalog && MS.catalog.galleryMedia ? MS.catalog.galleryMedia(p) : p.media;
    return list(items).filter(function (m) { return m && (m.type === "placeholder" || m.src); });
  }
  function availabilityOf(p) {
    return MS.catalog && MS.catalog.availabilityInfo ? MS.catalog.availabilityInfo(p) : null;
  }
  function canBuy(p) {
    return MS.catalog && MS.catalog.canBuy ? MS.catalog.canBuy(p) : true;
  }
  function maxQty(id) {
    var n = MS.cart && MS.cart.maxQty ? Number(MS.cart.maxQty(id)) : FALLBACK_MAX_QTY;
    return n > 0 ? n : FALLBACK_MAX_QTY;
  }
  function finePointer() {
    return !!(w.matchMedia && w.matchMedia("(hover: hover) and (pointer: fine)").matches);
  }
  function notify(message, opts) {
    if (typeof MS.toast === "function") MS.toast(message, opts);
  }

  /* Copia defensiva: el panel administrativo puede pasar un borrador incompleto. */
  function withDefaults(product) {
    var p = Object.assign({}, product || {});
    p.id = p.id == null ? "" : String(p.id);
    p.name = str(p.name) || "Producto sin nombre";
    p.shortName = str(p.shortName) || p.name;
    p.category = str(p.category);
    p.price = p.price == null || p.price === "" ? NaN : Number(p.price); // sin precio no se muestra ninguno
    p.summary = str(p.summary);
    p.description = str(p.description);
    p.specs = list(p.specs);
    p.boxContents = list(p.boxContents);
    p.infoBlocks = list(p.infoBlocks);
    p.reviews = list(p.reviews);
    p.media = list(p.media);
    return p;
  }

  /* Un vídeo solo se incrusta si es un archivo; YouTube, TikTok y similares no
     pueden reproducirse dentro de la ficha y se ofrecen como enlace externo.
     Cualquier otro esquema (javascript:, etc.) se descarta.                     */
  function videoKind(src) {
    src = str(src);
    if (/^blob:/i.test(src) || /^data:video\//i.test(src) || VIDEO_FILE_RE.test(src)) return "file";
    if (/^https?:\/\//i.test(src)) return "external";
    return "invalid";
  }

  function ownLabel(item) {
    return item.type === "video" ? str(item.title) || str(item.angle) : str(item.angle) || str(item.title);
  }
  function itemLabel(item, i, total) {
    return ownLabel(item) || (i + 1) + " de " + total;
  }
  function thumbLabel(item, i, total) {
    var what = item.type === "video" ? "Ver vídeo: "
      : item.type === "placeholder" ? "Ver espacio provisional: "
      : "Ver foto: ";
    return what + itemLabel(item, i, total);
  }
  /* Rótulo bajo el visor: el ángulo de la pieza activa. Con una sola pieza sin
     ángulo no hay nada que decir y el rótulo se oculta.                         */
  function captionText(item, i, total) {
    var text = ownLabel(item) || (total > 1 ? (i + 1) + " de " + total : "");
    return text && item.type === "placeholder" ? text + " · espacio provisional" : text;
  }

  function scrollParent(node) {
    for (var n = node.parentElement; n && n !== d.body && n !== d.documentElement; n = n.parentElement) {
      var oy = w.getComputedStyle(n).overflowY;
      if (oy === "auto" || oy === "scroll") return n;
    }
    return null;
  }

  /* Tope de ampliación: una foto nunca se muestra a más del doble de su tamaño
     natural. Se aplica al conocer las medidas (del dato o al cargar la imagen). */
  function capToNatural(img, width, height) {
    var nw = Number(width) || img.naturalWidth;
    var nh = Number(height) || img.naturalHeight;
    if (!(nw > 0 && nh > 0)) return;
    img.style.maxWidth = Math.round(nw * 2.25) + "px";   // 2× más el margen interior del escenario
    img.style.maxHeight = Math.round(nh * 2.25) + "px";
  }

  /* Gesto horizontal con eventos de puntero. El desplazamiento vertical lo
     conserva el navegador (touch-action: pan-y en la hoja de estilos).         */
  function bindSwipe(el, onSwipe) {
    var start = null;
    var swiped = false;
    el.addEventListener("pointerdown", function (e) {
      swiped = false;
      var onVideo = e.target.closest && e.target.closest("video");
      start = e.pointerType === "mouse" || onVideo ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    el.addEventListener("pointerup", function (e) {
      if (!start || start.id !== e.pointerId) return;
      var dx = e.clientX - start.x;
      var dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      swiped = true;
      onSwipe(dx < 0 ? 1 : -1);
    });
    el.addEventListener("pointercancel", function () { start = null; });
    /* El clic que sigue a un arrastre no debe ampliar ni abrir nada. */
    return { consumed: function () { var s = swiped; swiped = false; return s; } };
  }

  /* ---- Galería: marcado ------------------------------------------------------- */
  function imageSlideHtml(item, name, eager) {
    var wd = Number(item.width) > 0 ? Number(item.width) : 0;
    var hg = Number(item.height) > 0 ? Number(item.height) : 0;
    return html`
      <div class="ms-photo ms-gallery__photo" data-gallery-zoom>
        <img src="${U.asset(item.src)}" alt="${str(item.alt) || name}"
          ${wd && hg ? html`width="${wd}" height="${hg}"` : ""}
          decoding="async" ${eager ? "" : U.raw('loading="lazy"')} draggable="false">
      </div>
      <p class="ms-gallery__error">${MS.icon("image", { size: "lg" })}<span>No se pudo cargar esta imagen.</span></p>`;
  }

  function videoSlideHtml(item) {
    var kind = videoKind(item.src);
    var title = str(item.title) || "Vídeo del producto";
    if (kind === "file") {
      return html`
        <div class="ms-gallery__video-box">
          <video class="ms-gallery__video" src="${U.asset(item.src)}"
            ${item.poster ? html`poster="${U.asset(item.poster)}"` : ""}
            controls playsinline preload="metadata" aria-label="${title}"></video>
        </div>`;
    }
    return html`
      <div class="ms-gallery__external">
        ${item.poster ? html`<img class="ms-gallery__external-poster" src="${U.asset(item.poster)}" alt="" decoding="async" loading="lazy">` : ""}
        <div class="ms-gallery__external-body">
          <span class="ms-empty__icon">${MS.icon("play", { size: "lg" })}</span>
          <p class="ms-gallery__external-title">${title}</p>
          ${kind === "external"
            ? html`<p class="ms-muted">Se reproduce fuera de la tienda, en una pestaña nueva.</p>
                <a class="ms-btn ms-btn--secondary" href="${str(item.src)}" target="_blank" rel="noopener noreferrer">Ver vídeo ${MS.icon("external", { size: "sm" })}</a>`
            : html`<p class="ms-muted">El enlace de este vídeo no está disponible.</p>`}
        </div>
      </div>`;
  }

  function placeholderSlideHtml(item) {
    var isVideo = item.kind === "video";
    return html`
      <div class="ms-photo ms-photo--placeholder ms-gallery__photo">
        <div class="ms-photo__ph">
          ${MS.icon(isVideo ? "video" : "image", { size: "xl" })}
          <span>${str(item.title) || (isVideo ? "Vídeo pendiente" : "Foto pendiente")}</span>
          ${str(item.angle) ? html`<span class="ms-gallery__ph-angle">${str(item.angle)}</span>` : ""}
          ${str(item.note) ? html`<small class="ms-gallery__ph-note">${str(item.note)}</small>` : ""}
        </div>
      </div>
      <span class="ms-status ms-status--accent ms-gallery__stamp">Espacio provisional</span>`;
  }

  function slideHtml(item, i, total, name, active) {
    var body = item.type === "video" ? videoSlideHtml(item)
      : item.type === "placeholder" ? placeholderSlideHtml(item)
      : imageSlideHtml(item, name, active);
    return html`<div class="ms-gallery__slide ms-gallery__slide--${item.type === "video" || item.type === "placeholder" ? item.type : "image"}${active ? " is-active" : ""}"
      role="group" aria-label="${(i + 1) + " de " + total + ": " + itemLabel(item, i, total)}" data-gallery-slide="${i}">${body}</div>`;
  }

  function thumbHtml(item, i, total) {
    var inner;
    var mod = "";
    if (item.type === "placeholder") {
      mod = " ms-gallery__thumb--placeholder";
      inner = MS.icon(item.kind === "video" ? "video" : "image");
    } else if (item.type === "video") {
      mod = " ms-gallery__thumb--video";
      inner = html`${item.poster
        ? html`<img class="ms-gallery__thumb-poster" src="${U.asset(item.poster)}" alt="" width="72" height="72" decoding="async" loading="lazy">`
        : MS.icon("video")}<span class="ms-gallery__thumb-badge">${MS.icon("play", { size: "sm" })}</span>`;
    } else {
      inner = html`<span class="ms-photo ms-gallery__thumb-photo"><img src="${U.asset(item.src)}" alt="" width="72" height="72" decoding="async" loading="lazy"></span>`;
    }
    return html`<button type="button" class="ms-gallery__thumb${mod}" data-gallery-thumb="${i}"
      aria-label="${thumbLabel(item, i, total)}" ${i === 0 ? U.raw('aria-current="true"') : ""}>${inner}</button>`;
  }

  function galleryHtml(items, p) {
    var total = items.length;
    if (!total) {
      return html`<div class="ms-gallery">
        <div class="ms-gallery__frame"><div class="ms-gallery__viewer"><div class="ms-gallery__slides">
          <div class="ms-gallery__slide ms-gallery__slide--placeholder is-active">
            <div class="ms-photo ms-photo--placeholder ms-gallery__photo">
              <div class="ms-photo__ph">${MS.icon("image", { size: "xl" })}<span>Sin fotografías</span><small class="ms-gallery__ph-note">Este producto todavía no tiene imágenes.</small></div>
            </div>
          </div>
        </div></div></div>
      </div>`;
    }
    var multi = total > 1;
    var first = items[0];
    return html`<div class="ms-gallery${multi ? " ms-gallery--multi" : ""}" data-gallery role="group" aria-label="${"Galería de " + p.name}">
      <div class="ms-gallery__frame">
        <div class="ms-gallery__viewer" data-gallery-viewer>
          <div class="ms-gallery__slides" data-gallery-slides>${slideHtml(first, 0, total, p.name, true)}</div>
          ${multi ? html`
            <button type="button" class="ms-icon-btn ms-icon-btn--round ms-gallery__nav ms-gallery__nav--prev" data-gallery-step="-1" aria-label="Elemento anterior de la galería">${MS.icon("chevron-left")}</button>
            <button type="button" class="ms-icon-btn ms-icon-btn--round ms-gallery__nav ms-gallery__nav--next" data-gallery-step="1" aria-label="Elemento siguiente de la galería">${MS.icon("chevron-right")}</button>
            <span class="ms-gallery__counter" data-gallery-counter aria-hidden="true">${"1 / " + total}</span>` : ""}
          <button type="button" class="ms-btn ms-gallery__expand" data-gallery-expand ${first.type === "image" ? "" : U.raw("hidden")}>${MS.icon("expand", { size: "sm" })}<span>Ampliar</span></button>
        </div>
        ${multi ? html`<div class="ms-gallery__thumbs" role="group" aria-label="Miniaturas de la galería" data-gallery-thumbs>
          ${items.map(function (item, i) { return thumbHtml(item, i, total); })}
        </div>` : ""}
      </div>
      <p class="ms-tag ms-gallery__caption" data-gallery-caption aria-live="polite" ${captionText(first, 0, total) ? "" : U.raw("hidden")}>${captionText(first, 0, total)}</p>
    </div>`;
  }

  /* ---- Galería: comportamiento ---------------------------------------------------
     Las diapositivas se crean al visitarlas (la primera viene en el marcado):
     un vídeo o una foto que nadie abre no llega a descargarse.                  */
  function setupGallery(root, p, items) {
    var api = { pause: noop, destroy: noop };
    var gallery = U.$("[data-gallery]", root);
    if (!gallery) return api;

    var total = items.length;
    var viewer = U.$("[data-gallery-viewer]", gallery);
    var stage = U.$("[data-gallery-slides]", gallery);
    var strip = U.$("[data-gallery-thumbs]", gallery);
    var thumbs = U.$$("[data-gallery-thumb]", gallery);
    var counter = U.$("[data-gallery-counter]", gallery);
    var caption = U.$("[data-gallery-caption]", gallery);
    var expandBtn = U.$("[data-gallery-expand]", gallery);
    var slides = [U.$("[data-gallery-slide]", stage)];
    var index = 0;
    var zoomed = false;
    var frame = 0;
    var lastMove = null;
    var lastPointer = "mouse";

    function zoomable(i) {
      return items[i].type === "image" && !(slides[i] && slides[i].classList.contains("is-broken"));
    }

    function prepare(slide, item, i) {
      if (item.type !== "image") return;
      var img = U.$("img", slide);
      if (!img) return;
      capToNatural(img, item.width, item.height);
      img.addEventListener("load", function () { capToNatural(img); }, { once: true });
      img.addEventListener("error", function () {
        slide.classList.add("is-broken");
        if (i === index) syncUi(false);
      }, { once: true });
    }

    function slideAt(i) {
      if (!slides[i]) {
        slides[i] = U.el(slideHtml(items[i], i, total, p.name, false));
        prepare(slides[i], items[i], i);
        stage.appendChild(slides[i]);
      }
      return slides[i];
    }

    function pauseAt(i) {
      var video = slides[i] && U.$("video", slides[i]);
      if (video && !video.paused) {
        try { video.pause(); } catch (e) { /* reproductor no disponible */ }
      }
    }

    function unzoom() {
      if (!zoomed) return;
      zoomed = false;
      slides[index].classList.remove("is-zoomed");
    }

    function revealThumb(moveFocus) {
      var thumb = thumbs[index];
      if (!thumb || !strip) return;
      if (moveFocus) {
        try { thumb.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
      }
      /* Se desplaza solo la tira: scrollIntoView movería también la ficha. */
      var sr = strip.getBoundingClientRect();
      var tr = thumb.getBoundingClientRect();
      var dx = tr.left < sr.left + 6 ? tr.left - sr.left - 6 : tr.right > sr.right - 6 ? tr.right - sr.right + 6 : 0;
      var dy = tr.top < sr.top + 6 ? tr.top - sr.top - 6 : tr.bottom > sr.bottom - 6 ? tr.bottom - sr.bottom + 6 : 0;
      if (!dx && !dy) return;
      if (strip.scrollBy) strip.scrollBy({ left: dx, top: dy, behavior: U.reducedMotion() ? "auto" : "smooth" });
      else { strip.scrollLeft += dx; strip.scrollTop += dy; }
    }

    function syncUi(moveFocus) {
      var item = items[index];
      thumbs.forEach(function (thumb, i) {
        if (i === index) thumb.setAttribute("aria-current", "true");
        else thumb.removeAttribute("aria-current");
      });
      if (counter) counter.textContent = (index + 1) + " / " + total;
      if (caption) {
        var text = captionText(item, index, total);
        caption.textContent = text;
        caption.hidden = !text;
      }
      if (expandBtn) {
        var show = zoomable(index);
        /* Si el botón tenía el foco y va a ocultarse, el foco pasa a la miniatura. */
        if (!show && d.activeElement === expandBtn) moveFocus = true;
        expandBtn.hidden = !show;
      }
      revealThumb(moveFocus);
    }

    function go(next, moveFocus) {
      if (total < 2) return;
      next = ((next % total) + total) % total;
      if (next === index) return;
      var prev = slides[index];
      unzoom();
      pauseAt(index);
      prev.classList.remove("is-active");
      prev.classList.add("is-leaving");
      w.setTimeout(function () { prev.classList.remove("is-leaving"); }, FADE_MS);
      var cur = slideAt(next);
      void cur.offsetWidth; // un nodo recién creado necesita un fotograma en reposo para transicionar
      cur.classList.remove("is-leaving");
      cur.classList.add("is-active");
      index = next;
      syncUi(!!moveFocus);
    }

    /* Zoom 2× que sigue al cursor. El factor baja si la foto ya se muestra
       ampliada, para no pasar del doble de su tamaño natural.                  */
    function zoomFactor(photo, img) {
      var pad = photo.clientWidth * 0.12;
      var bw = img.clientWidth - pad;
      var bh = img.clientHeight - pad;
      if (!(img.naturalWidth > 0 && img.naturalHeight > 0 && bw > 0 && bh > 0)) return 2;
      var shown = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
      return U.clamp(2 / shown, 1.5, 2);
    }

    function setOrigin(photo, e) {
      var r = photo.getBoundingClientRect();
      if (!r.width || !r.height) return;
      photo.style.setProperty("--ms-zx", U.clamp((e.clientX - r.left) / r.width * 100, 0, 100).toFixed(1) + "%");
      photo.style.setProperty("--ms-zy", U.clamp((e.clientY - r.top) / r.height * 100, 0, 100).toFixed(1) + "%");
    }

    function toggleZoom(photo, e) {
      if (zoomed) { unzoom(); return; }
      var img = U.$("img", photo);
      if (!img) return;
      photo.style.setProperty("--ms-zoom", zoomFactor(photo, img).toFixed(3));
      setOrigin(photo, e);
      slides[index].classList.add("is-zoomed");
      zoomed = true;
    }

    function openZoomView() {
      if (!zoomable(index)) return;
      unzoom();
      var images = [];
      var map = [];
      items.forEach(function (item, i) {
        if (zoomable(i)) { images.push(item); map.push(i); }
      });
      openLightbox({
        items: images,
        index: map.indexOf(index),
        name: p.name,
        trigger: expandBtn,
        onIndex: function (k) { go(map[k]); }
      });
    }

    var swipe = bindSwipe(viewer, function (dir) { go(index + dir); });

    viewer.addEventListener("pointerdown", function (e) { lastPointer = e.pointerType || "mouse"; });
    viewer.addEventListener("pointermove", function (e) {
      if (!zoomed || e.pointerType === "touch") return;
      lastMove = e;
      if (frame) return;
      frame = w.requestAnimationFrame(function () {
        frame = 0;
        var photo = zoomed ? U.$("[data-gallery-zoom]", slides[index]) : null;
        if (photo) setOrigin(photo, lastMove);
      });
    }, { passive: true });
    viewer.addEventListener("pointerleave", unzoom);

    gallery.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var step = t.closest("[data-gallery-step]");
      if (step) { go(index + Number(step.getAttribute("data-gallery-step"))); return; }
      var thumb = t.closest("[data-gallery-thumb]");
      if (thumb) { go(Number(thumb.getAttribute("data-gallery-thumb"))); return; }
      if (t.closest("[data-gallery-expand]")) { openZoomView(); return; }
      var photo = t.closest("[data-gallery-zoom]");
      if (!photo || !slides[index].contains(photo) || !zoomable(index)) return;
      if (swipe.consumed()) return;
      /* Con ratón: zoom en el sitio. Con el dedo: la ampliación a pantalla completa. */
      if (lastPointer === "mouse" && finePointer()) toggleZoom(photo, e);
      else openZoomView();
    });

    gallery.addEventListener("keydown", function (e) {
      if (total < 2 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var t = e.target;
      if (!t || !t.closest || t.closest("video")) return; // el reproductor usa las flechas para avanzar
      var onThumb = !!t.closest("[data-gallery-thumb]");
      var key = e.key;
      var next = key === "ArrowRight" ? index + 1
        : key === "ArrowLeft" ? index - 1
        : onThumb && key === "ArrowDown" ? index + 1
        : onThumb && key === "ArrowUp" ? index - 1
        : onThumb && key === "Home" ? 0
        : onThumb && key === "End" ? total - 1
        : null;
      if (next === null) return;
      e.preventDefault();
      go(next, onThumb);
    });

    prepare(slides[0], items[0], 0);

    api.pause = function () {
      for (var i = 0; i < slides.length; i++) pauseAt(i);
    };
    api.destroy = function () {
      api.pause();
      if (frame) w.cancelAnimationFrame(frame);
    };
    return api;
  }

  /* ---- Ampliación: segundo diálogo sobre la ficha ---------------------------------- */
  var lb = null;

  function lbSize(nw, nh) {
    nw = Number(nw);
    nh = Number(nh);
    if (!(nw > 0 && nh > 0)) return;
    lb.photo.style.setProperty("--ms-lb-max", Math.round(nw * 2.25) + "px");
    lb.photo.style.setProperty("--ms-lb-ratio", (nw / nh).toFixed(4));
  }

  function lbShow(i, silent) {
    var total = lb.items.length;
    if (!total) return;
    lb.index = ((i % total) + total) % total;
    var item = lb.items[lb.index];
    var img = lb.img;
    var src = U.asset(item.src);
    var token = ++lb.token;

    function done() {
      if (token !== lb.token) return;
      lbSize(img.naturalWidth, img.naturalHeight);
      lb.photo.classList.remove("is-changing");
    }

    lb.counter.textContent = (lb.index + 1) + " / " + total;
    lb.caption.textContent = str(item.angle);
    img.alt = str(item.alt) || lb.name;
    lbSize(item.width, item.height);

    if (img.getAttribute("src") !== src) {
      lb.photo.classList.add("is-changing");
      img.onload = done;
      img.onerror = done;
      img.src = src;
      /* Respaldo: algunas vistas no emiten "load" con imágenes ya en memoria. */
      w.setTimeout(function () { if (img.complete) done(); }, 80);
      w.setTimeout(done, 1500);
    } else {
      done();
    }
    if (!silent && lb.onIndex) lb.onIndex(lb.index);
  }

  function ensureLightbox() {
    if (lb) return lb;
    var el = U.el(html`
      <div class="ms-dialog ms-lightbox" id="ms-lightbox" role="dialog" aria-modal="true" aria-labelledby="ms-lightbox-title" hidden>
        <div class="ms-dialog__panel ms-lightbox__panel">
          <div class="ms-panel-head ms-lightbox__head">
            <h2 class="ms-lightbox__title" id="ms-lightbox-title"></h2>
            <span class="ms-lightbox__counter" data-lightbox-counter></span>
            <button type="button" class="ms-icon-btn ms-icon-btn--plain" data-lightbox-close aria-label="Cerrar la imagen ampliada">${MS.icon("close")}</button>
          </div>
          <div class="ms-lightbox__stage" data-lightbox-stage>
            <figure class="ms-lightbox__figure">
              <div class="ms-photo ms-lightbox__photo" data-lightbox-photo><img alt="" decoding="async" draggable="false" data-lightbox-img></div>
              <figcaption class="ms-tag ms-lightbox__caption" data-lightbox-caption aria-live="polite"></figcaption>
            </figure>
            <button type="button" class="ms-icon-btn ms-icon-btn--round ms-lightbox__nav ms-lightbox__nav--prev" data-lightbox-step="-1" aria-label="Imagen anterior">${MS.icon("chevron-left")}</button>
            <button type="button" class="ms-icon-btn ms-icon-btn--round ms-lightbox__nav ms-lightbox__nav--next" data-lightbox-step="1" aria-label="Imagen siguiente">${MS.icon("chevron-right")}</button>
          </div>
        </div>
      </div>`);
    d.body.appendChild(el);

    lb = {
      el: el,
      title: U.$(".ms-lightbox__title", el),
      counter: U.$("[data-lightbox-counter]", el),
      photo: U.$("[data-lightbox-photo]", el),
      img: U.$("[data-lightbox-img]", el),
      caption: U.$("[data-lightbox-caption]", el),
      navs: U.$$("[data-lightbox-step]", el),
      items: [],
      index: 0,
      token: 0,
      name: "",
      onIndex: null
    };

    el.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-lightbox-close]")) { MS.overlay.close(el, "button"); return; }
      var step = t.closest("[data-lightbox-step]");
      if (step) lbShow(lb.index + Number(step.getAttribute("data-lightbox-step")));
    });
    el.addEventListener("keydown", function (e) {
      if (lb.items.length < 2 || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") { e.preventDefault(); lbShow(lb.index + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); lbShow(lb.index - 1); }
    });
    bindSwipe(U.$("[data-lightbox-stage]", el), function (dir) {
      if (lb.items.length > 1) lbShow(lb.index + dir);
    });
    return lb;
  }

  function openLightbox(opts) {
    if (!MS.overlay || !opts.items.length) return;
    var box = ensureLightbox();
    var multi = opts.items.length > 1;
    box.items = opts.items;
    box.name = opts.name;
    box.onIndex = opts.onIndex || null;
    box.title.textContent = opts.name;
    box.counter.hidden = !multi;
    box.navs.forEach(function (btn) { btn.hidden = !multi; });
    lbShow(Math.max(0, opts.index), true);
    MS.overlay.open(box.el, {
      trigger: opts.trigger,
      initialFocus: "[data-lightbox-close]",
      onClose: function () { box.onIndex = null; }
    });
  }

  function closeLightbox(reason) {
    if (lb && MS.overlay && MS.overlay.isOpen(lb.el)) MS.overlay.close(lb.el, reason || "close");
  }

  /* ---- Información: marcado -------------------------------------------------------- */
  function sectionHtml(title, icon, body, animate) {
    return html`<section class="ms-sheet__section" ${animate ? U.raw("data-ms-reveal") : ""}>
      <h3 class="ms-divider ms-sheet__heading">${icon ? MS.icon(icon, { size: "sm" }) : ""}<span>${title}</span></h3>
      ${body}
    </section>`;
  }

  /* El sello solo existe si el sistema entrega la disponibilidad; la cifra de
     «Quedan N unidades» es la cantidad real que informa el catálogo.           */
  function availabilityHtml(p) {
    var info = availabilityOf(p);
    if (!info) return "";
    var text = info.label;
    if (info.status === "low_stock" && typeof info.quantity === "number" && info.quantity > 0) {
      text = info.quantity === 1 ? "Queda 1 unidad" : "Quedan " + info.quantity + " unidades";
    }
    return html`<span class="ms-status ms-status--${info.tone}">${text}</span>`;
  }

  function headerHtml(p, titleId) {
    return html`<header class="ms-sheet__header">
        ${p.category ? html`<p class="ms-tag">${p.category}</p>` : ""}
        <h2 class="ms-sheet__title" id="${titleId}" data-sheet-title>${p.name}</h2>
        <div class="ms-sheet__price-row">
          ${isFinite(p.price) ? html`<p class="ms-price ms-price--xl"><span class="ms-sr-only">Precio: </span>${U.priceHtml(p.price)}</p>` : ""}
          ${availabilityHtml(p)}
        </div>
      </header>
      ${p.summary ? html`<p class="ms-lead ms-sheet__summary">${p.summary}</p>` : ""}`;
  }

  /* Vista previa: los botones existen pero no compran. Agotado: deshabilitados. */
  function lockAttr(o) {
    if (o.preview) return U.raw('aria-disabled="true" title="Vista previa"');
    return o.buyable ? "" : U.raw("disabled");
  }

  function buyHtml(p, o) {
    return html`<section class="ms-surface ms-surface--lit ms-sheet__buy" aria-label="Comprar este producto" data-sheet-buy>
      <div class="ms-sheet__buy-row">
        <span class="ms-sheet__buy-label" id="${o.qtyId}">Cantidad</span>
        <div class="ms-qty ms-qty--lg" role="group" aria-labelledby="${o.qtyId}">
          <button type="button" data-sheet-qty="-1" aria-label="Quitar una unidad">${MS.icon("minus", { size: "sm" })}</button>
          <output class="ms-qty__value" data-sheet-qty-value>${o.qty}</output>
          <button type="button" data-sheet-qty="1" aria-label="Añadir una unidad">${MS.icon("plus", { size: "sm" })}</button>
        </div>
      </div>
      ${isFinite(p.price) ? html`<div class="ms-sheet__buy-row ms-sheet__buy-row--subtotal">
        <span class="ms-sheet__buy-label">Subtotal</span>
        <span class="ms-price" data-sheet-subtotal>${U.priceHtml(p.price * o.qty)}</span>
      </div>` : ""}
      <div class="ms-sheet__actions">
        <button type="button" class="ms-btn ms-btn--primary ms-btn--lg ms-btn--block ms-sheet__cta" data-sheet-action="buy" ${lockAttr(o)}>${o.buyable ? "COMPRAR" : "Agotado"}</button>
        <button type="button" class="ms-btn ms-btn--secondary ms-btn--block ms-sheet__add" data-sheet-action="add" ${lockAttr(o)}>${MS.icon("cart")}<span>Agregar al carrito</span></button>
      </div>
    </section>`;
  }

  function barHtml(p, o) {
    return html`<div class="ms-sheet__bar" data-sheet-bar hidden>
      <div class="ms-sheet__bar-info">
        <span class="ms-sheet__bar-name">${p.shortName}</span>
        ${isFinite(p.price) ? html`<span class="ms-price">${U.priceHtml(p.price)}</span>` : ""}
      </div>
      <button type="button" class="ms-btn ms-btn--primary ms-sheet__cta ms-sheet__bar-cta" data-sheet-action="buy" ${lockAttr(o)}>${o.buyable ? "COMPRAR" : "Agotado"}</button>
    </div>`;
  }

  function descriptionHtml(p, animate) {
    var paragraphs = p.description.split(/\n\s*\n/).map(str).filter(Boolean);
    if (!paragraphs.length) return "";
    return sectionHtml("Descripción", "text", html`<div class="ms-sheet__prose">
      ${paragraphs.map(function (text) { return html`<p class="ms-text ms-sheet__paragraph">${text}</p>`; })}
    </div>`, animate);
  }

  function specsHtml(p, animate) {
    var labeled = [];
    var plain = [];
    p.specs.forEach(function (s) {
      if (s == null) return;
      var label = typeof s === "object" ? str(s.label) : "";
      var value = typeof s === "object" ? str(s.value) : str(s);
      if (value) (label ? labeled : plain).push({ label: label, value: value });
    });
    if (!labeled.length && !plain.length) return "";
    return sectionHtml("Características técnicas", "sliders", html`
      ${labeled.length ? html`<dl class="ms-sheet__specs">
        ${labeled.map(function (s) {
          return html`<div class="ms-sheet__spec"><dt class="ms-sheet__spec-label">${s.label}</dt><dd class="ms-sheet__spec-value">${s.value}</dd></div>`;
        })}
      </dl>` : ""}
      ${plain.length ? html`<ul class="ms-sheet__list">
        ${plain.map(function (s) { return html`<li class="ms-sheet__item">${MS.icon("check", { size: "sm" })}<span>${s.value}</span></li>`; })}
      </ul>` : ""}`, animate);
  }

  function boxHtml(p, animate) {
    var contents = p.boxContents.map(str).filter(Boolean);
    if (!contents.length) return "";
    return sectionHtml("Qué incluye la caja", "box", html`<ul class="ms-sheet__list">
      ${contents.map(function (text) { return html`<li class="ms-sheet__item">${MS.icon("check", { size: "sm" })}<span>${text}</span></li>`; })}
    </ul>`, animate);
  }

  function infoBlocksHtml(p, animate) {
    var blocks = p.infoBlocks.filter(function (b) { return b && str(b.text); });
    if (!blocks.length) return "";
    return sectionHtml("Información adicional", "info", html`<div class="ms-sheet__blocks">
      ${blocks.map(function (b) {
        return html`<article class="ms-sheet__block">
          ${str(b.title) ? html`<h4 class="ms-sheet__block-title">${str(b.title)}</h4>` : ""}
          <p class="ms-sheet__block-text">${str(b.text)}</p>
        </article>`;
      })}
    </div>`, animate);
  }

  /* Costo de una modalidad: el importe si el sistema lo conoce; si no, la nota
     de la configuración. Nunca se escribe aquí una cifra.                       */
  function costHtml(mode) {
    if (typeof mode.cost === "number" && isFinite(mode.cost)) {
      return html`<p class="ms-sheet__option-cost">Costo: <strong>${U.money(mode.cost)}</strong></p>`;
    }
    return str(mode.costNote) ? html`<p class="ms-sheet__option-cost">${str(mode.costNote)}</p>` : "";
  }

  function shippingHtml(animate) {
    var cfg = MS.config || {};
    var enabled = function (m) { return m && m.enabled === true && str(m.label); };
    var delivery = list(cfg.delivery).filter(enabled);
    var payments = list(cfg.payments).filter(enabled);
    var time = str(cfg.policies && cfg.policies.deliveryTime);
    if (!delivery.length && !payments.length && !time) return "";
    return sectionHtml("Entrega y pago", "truck", html`
      ${delivery.length ? html`<div class="ms-sheet__group">
        <h4 class="ms-sheet__subheading">Modalidades de entrega</h4>
        <ul class="ms-sheet__options">
          ${delivery.map(function (m) {
            return html`<li class="ms-sheet__option">
              <span class="ms-sheet__option-icon">${MS.icon(m.icon || "truck")}</span>
              <div class="ms-sheet__option-body">
                <p class="ms-sheet__option-title">${str(m.label)}</p>
                ${str(m.summary) ? html`<p class="ms-sheet__option-text">${str(m.summary)}</p>` : ""}
                ${costHtml(m)}
              </div>
            </li>`;
          })}
        </ul>
      </div>` : ""}
      ${payments.length ? html`<div class="ms-sheet__group">
        <h4 class="ms-sheet__subheading">Métodos de pago</h4>
        <ul class="ms-sheet__options">
          ${payments.map(function (m) {
            return html`<li class="ms-sheet__option">
              <span class="ms-sheet__option-icon">${MS.icon(m.icon || "wallet")}</span>
              <div class="ms-sheet__option-body">
                <p class="ms-sheet__option-title">${str(m.label)}</p>
                ${str(m.detail) ? html`<p class="ms-sheet__option-text">${str(m.detail)}</p>` : ""}
              </div>
            </li>`;
          })}
        </ul>
      </div>` : ""}
      ${time ? html`<p class="ms-muted ms-sheet__policy">${MS.icon("clock", { size: "sm" })}<span>${time}</span></p>` : ""}`, animate);
  }

  function starsHtml(rating, label, size) {
    var stars = [1, 2, 3, 4, 5].map(function (n) {
      return MS.icon("star", { size: size || "", cls: n <= Math.round(rating) ? "ms-sheet__star--on" : "" });
    });
    return html`<span class="ms-sheet__stars" ${label ? html`role="img" aria-label="${label}"` : U.raw('aria-hidden="true"')}>${stars}</span>`;
  }

  function reviewDateHtml(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return html`<span class="ms-sheet__review-date">${value}</span>`;
    /* Una fecha sin hora se interpreta en UTC: se muestra en UTC para no restarle un día en Lima. */
    var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    var label = value;
    try {
      var fmt = { year: "numeric", month: "long", day: "numeric" };
      if (dateOnly) fmt.timeZone = "UTC";
      label = date.toLocaleDateString("es-PE", fmt);
    } catch (e) { /* se muestra el valor original */ }
    return html`<time class="ms-sheet__review-date" datetime="${dateOnly ? value : date.toISOString()}">${label}</time>`;
  }

  function normalizeReview(r) {
    if (!r || typeof r !== "object") return null;
    var text = str(r.text || r.comment || r.body);
    /* Una calificación fuera de la escala 1–5 no se corrige: se omite. */
    var rating = Number(r.rating != null ? r.rating : r.stars);
    if (!(rating >= 1 && rating <= 5)) rating = 0;
    if (!text && !rating) return null;
    return { author: str(r.author || r.name), text: text, rating: rating, date: str(r.date || r.createdAt || r.created_at) };
  }

  /* PUNTO DE INTEGRACIÓN — reseñas: se muestran las de producto.reviews (las
     entrega el catálogo del backend) solo si MattSUP.config.features.reviews
     .enabled es true. Sin datos reales el espacio queda vacío, sin promedios,
     cifras ni nombres.                                                          */
  function reviewsHtml(p, animate) {
    var feature = MS.config && MS.config.features && MS.config.features.reviews;
    var reviews = feature && feature.enabled === true ? p.reviews.map(normalizeReview).filter(Boolean) : [];
    if (!reviews.length) {
      return sectionHtml("Reseñas", "star", html`<div class="ms-empty ms-sheet__no-reviews">
        ${starsHtml(0, "", "")}
        <p class="ms-empty__title">Aún no hay reseñas</p>
        <p class="ms-empty__text">Las opiniones de compradores aparecerán aquí cuando estén disponibles.</p>
      </div>`, animate);
    }
    return sectionHtml("Reseñas", "star", html`<ul class="ms-sheet__reviews">
      ${reviews.map(function (r) {
        return html`<li class="ms-sheet__review">
          <div class="ms-sheet__review-head">
            ${r.author ? html`<span class="ms-sheet__review-author">${r.author}</span>` : ""}
            ${r.rating ? starsHtml(r.rating, "Calificación: " + r.rating + " de 5", "sm") : ""}
            ${reviewDateHtml(r.date)}
          </div>
          ${r.text ? html`<p class="ms-sheet__review-text">${r.text}</p>` : ""}
        </li>`;
      })}
    </ul>`, animate);
  }

  /* ---- Estados: carga, error y producto inexistente --------------------------------- */
  function skeletonNode() {
    return U.el(html`<div class="ms-sheet ms-sheet--loading" aria-busy="true">
      <h2 class="ms-sr-only" id="${U.uid("ms-sheet-title")}" data-sheet-title>Cargando producto</h2>
      <p class="ms-sr-only" role="status">Cargando la ficha del producto…</p>
      <div class="ms-sheet__grid" aria-hidden="true">
        <div class="ms-sheet__media">
          <div class="ms-skeleton ms-sheet__sk-photo"></div>
          <div class="ms-sheet__sk-thumbs">
            <div class="ms-skeleton ms-sheet__sk-thumb"></div>
            <div class="ms-skeleton ms-sheet__sk-thumb"></div>
            <div class="ms-skeleton ms-sheet__sk-thumb"></div>
          </div>
        </div>
        <div class="ms-sheet__info">
          <div class="ms-skeleton ms-sheet__sk-line ms-sheet__sk-line--tag"></div>
          <div class="ms-skeleton ms-sheet__sk-line ms-sheet__sk-line--title"></div>
          <div class="ms-skeleton ms-sheet__sk-line ms-sheet__sk-line--price"></div>
          <div class="ms-skeleton ms-sheet__sk-line"></div>
          <div class="ms-skeleton ms-sheet__sk-line ms-sheet__sk-line--short"></div>
          <div class="ms-skeleton ms-sheet__sk-block"></div>
        </div>
      </div>
    </div>`);
  }

  function missingNode() {
    return U.el(html`<div class="ms-sheet ms-sheet--empty">
      <div class="ms-sheet__state">
        <div class="ms-empty">
          <span class="ms-empty__icon">${MS.icon("box", { size: "lg" })}</span>
          <h2 class="ms-empty__title" id="${U.uid("ms-sheet-title")}" data-sheet-title>Este producto ya no está disponible</h2>
          <p class="ms-empty__text">Es posible que haya salido del catálogo. Puedes seguir viendo los demás productos de la tienda.</p>
          <button type="button" class="ms-btn ms-btn--secondary" data-sheet-close>${MS.icon("arrow-left")}<span>Volver al catálogo</span></button>
        </div>
      </div>
    </div>`);
  }

  function errorNode() {
    var detail = str(MS.catalog && MS.catalog.error) || "Revisa tu conexión e inténtalo de nuevo.";
    return U.el(html`<div class="ms-sheet ms-sheet--empty">
      <div class="ms-sheet__state">
        <div class="ms-empty ms-empty--error" role="alert">
          <span class="ms-empty__icon">${MS.icon("alert", { size: "lg" })}</span>
          <h2 class="ms-empty__title" id="${U.uid("ms-sheet-title")}" data-sheet-title>No pudimos cargar este producto</h2>
          <p class="ms-empty__text">${detail}</p>
          <div class="ms-sheet__state-actions">
            <button type="button" class="ms-btn ms-btn--secondary" data-sheet-retry>${MS.icon("refresh")}<span>Reintentar</span></button>
            <button type="button" class="ms-btn ms-btn--ghost" data-sheet-close>${MS.icon("arrow-left")}<span>Volver al catálogo</span></button>
          </div>
        </div>
      </div>
    </div>`);
  }

  /* ---- Ficha: construcción -----------------------------------------------------------
     Devuelve un nodo autónomo. En vista previa no anima la entrada (el panel
     administrativo la vuelve a pintar con cada cambio) ni toca el carrito.      */
  function render(product, opts) {
    opts = opts || {};
    var preview = !!opts.preview;
    var p = withDefaults(product);
    var id = p.id;
    var items = galleryOf(p);
    var animate = !preview && !U.reducedMotion();
    var buyable = canBuy(p);
    var max = maxQty(id);
    var inCart = !preview && MS.cart && MS.cart.qty ? Number(MS.cart.qty(id)) || 0 : 0;
    var qty = U.clamp(inCart || 1, 1, max);
    var o = { preview: preview, buyable: buyable, qty: qty, qtyId: U.uid("ms-sheet-qty") };
    var enter = animate ? " ms-enter" : "";

    var root = U.el(html`<div class="ms-sheet${preview ? " ms-sheet--preview" : ""}" data-product-id="${id}">
      <div class="ms-sheet__grid">
        <div class="ms-sheet__media${enter}">${galleryHtml(items, p)}</div>
        <div class="ms-sheet__info${enter}" ${animate ? U.raw('style="--ms-i: 1"') : ""}>
          ${headerHtml(p, U.uid("ms-sheet-title"))}
          ${buyHtml(p, o)}
          <div class="ms-sheet__sections">
            ${descriptionHtml(p, animate)}
            ${specsHtml(p, animate)}
            ${boxHtml(p, animate)}
            ${infoBlocksHtml(p, animate)}
            ${shippingHtml(animate)}
            ${reviewsHtml(p, animate)}
          </div>
        </div>
      </div>
      ${barHtml(p, o)}
    </div>`);

    var gallery = setupGallery(root, p, items);
    var qtyValue = U.$("[data-sheet-qty-value]", root);
    var qtyBtns = U.$$("[data-sheet-qty]", root);
    var subtotal = U.$("[data-sheet-subtotal]", root);
    var buyBlock = U.$("[data-sheet-buy]", root);
    var bar = U.$("[data-sheet-bar]", root);
    var doneTimer = 0;
    var barTimer = 0;
    var io = null;

    function setQty(n) {
      qty = U.clamp(Math.round(n) || 1, 1, max);
      qtyValue.textContent = String(qty);
      qtyBtns.forEach(function (btn) {
        var dir = Number(btn.getAttribute("data-sheet-qty"));
        btn.disabled = !buyable || (dir < 0 ? qty <= 1 : qty >= max);
      });
      if (subtotal) subtotal.innerHTML = String(U.priceHtml(p.price * qty));
    }

    /* Un único pedido en curso: la ficha fija en el carrito la cantidad elegida. */
    function commit() {
      if (!MS.cart || !MS.cart.ensure || !MS.cart.ensure(id)) {
        notify("No pudimos agregar este producto al pedido.", { type: "error" });
        return false;
      }
      MS.cart.setQty(id, qty);
      return true;
    }

    function buy(btn) {
      if (!commit()) return;
      gallery.pause();
      /* La ficha queda abierta debajo: el panel de compra ofrece regresar a ella. */
      if (MS.checkout && typeof MS.checkout.open === "function") {
        MS.checkout.open({ source: "sheet", productId: id, trigger: btn });
      } else if (MS.cartDrawer && typeof MS.cartDrawer.open === "function") {
        MS.cartDrawer.open(btn);
      } else {
        notify("Agregado al carrito");
      }
    }

    function add(btn) {
      if (!commit()) return;
      notify("Agregado al carrito");
      btn.classList.add("is-done");
      btn.innerHTML = String(html`${MS.icon("check")}<span>Agregado</span>`);
      w.clearTimeout(doneTimer);
      doneTimer = w.setTimeout(function () {
        btn.classList.remove("is-done");
        btn.innerHTML = String(html`${MS.icon("cart")}<span>Agregar al carrito</span>`);
      }, 1600);
    }

    root.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var step = t.closest("[data-sheet-qty]");
      if (step) {
        if (step.disabled) return;
        setQty(qty + Number(step.getAttribute("data-sheet-qty")));
        if (step.disabled) {
          /* Al llegar al tope el botón se deshabilita: el foco pasa al otro. */
          var other = qtyBtns.filter(function (btn) { return btn !== step && !btn.disabled; })[0];
          if (other) other.focus();
        }
        return;
      }
      var action = t.closest("[data-sheet-action]");
      if (!action || preview || !buyable || action.disabled || action.getAttribute("aria-disabled") === "true") return;
      if (action.getAttribute("data-sheet-action") === "buy") buy(action);
      else add(action);
    });

    /* Barra fija (solo en una columna): aparece cuando el bloque de compra ya
       quedó atrás, no mientras sigue más abajo esperando su turno. Oculta lleva
       [hidden], así su botón no entra en el recorrido del teclado.             */
    function showBar(on) {
      w.clearTimeout(barTimer);
      if (on) {
        if (bar.hidden) {
          bar.hidden = false;
          void bar.offsetWidth; // fotograma en reposo para que la entrada transicione
        }
        bar.classList.add("is-visible");
      } else if (!bar.hidden) {
        bar.classList.remove("is-visible");
        barTimer = w.setTimeout(function () { bar.hidden = true; }, FADE_MS);
      }
    }

    if (bar && buyBlock && "IntersectionObserver" in w) {
      io = new IntersectionObserver(function (entries) {
        var entry = entries[entries.length - 1];
        var rect = entry.boundingClientRect;
        var scroller = scrollParent(root);
        var top = scroller ? Math.max(0, scroller.getBoundingClientRect().top) : 0;
        showBar(!entry.isIntersecting && rect.height > 0 && rect.bottom <= top + 8);
      });
      io.observe(buyBlock);
    }

    setQty(qty);

    root._msDestroy = function () {
      if (io) { io.disconnect(); io = null; }
      w.clearTimeout(doneTimer);
      w.clearTimeout(barTimer);
      gallery.destroy();
    };
    return root;
  }

  /* ---- Diálogo de la ficha ------------------------------------------------------------ */
  var dialog = null;
  var bodyEl = null;
  var content = null;
  var currentId = null;

  function isOpen() {
    return !!(dialog && MS.overlay && MS.overlay.isOpen(dialog));
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = U.el(html`
      <div class="ms-dialog ms-sheet-dialog" id="ms-product-sheet" role="dialog" aria-modal="true" aria-labelledby="ms-product-sheet-title" hidden>
        <div class="ms-dialog__panel ms-sheet-dialog__panel">
          <div class="ms-panel-head ms-sheet-dialog__head">
            <button type="button" class="ms-btn ms-btn--ghost" data-sheet-close data-sheet-back>${MS.icon("arrow-left")}<span>Volver al catálogo</span></button>
            <button type="button" class="ms-icon-btn ms-icon-btn--plain" data-sheet-close aria-label="Cerrar la ficha">${MS.icon("close")}</button>
          </div>
          <div class="ms-panel-body ms-sheet-dialog__body" data-sheet-body></div>
        </div>
      </div>`);
    bodyEl = U.$("[data-sheet-body]", dialog);
    dialog.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("[data-sheet-close]")) { close(); return; }
      if (t.closest("[data-sheet-retry]") && MS.catalog && MS.catalog.load) MS.catalog.load({ force: true });
    });
    d.body.appendChild(dialog);
    return dialog;
  }

  function unmount() {
    if (!content) return;
    if (typeof content._msDestroy === "function") content._msDestroy();
    if (content.parentNode) content.parentNode.removeChild(content);
    content = null;
  }

  /* Pinta el estado que corresponde al catálogo: esqueleto, error, producto
     inexistente o la ficha completa.                                            */
  function mount() {
    var status = MS.catalog ? MS.catalog.status : "error";
    var node;
    if (status === "ready") {
      var product = MS.catalog.byId(currentId);
      node = product ? render(product) : missingNode();
    } else if (status === "error") {
      node = errorNode();
    } else {
      node = skeletonNode();
    }
    var hadFocus = !!(content && content.contains(d.activeElement));
    unmount();
    content = node;
    bodyEl.appendChild(node);
    bodyEl.scrollTop = 0;
    var title = U.$("[data-sheet-title]", node);
    if (title && title.id) dialog.setAttribute("aria-labelledby", title.id);
    if (hadFocus) {
      var back = U.$("[data-sheet-back]", dialog);
      try { back.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
    }
  }

  /* ---- Enlace directo (#producto-<id>) ---------------------------------------------------
     Todo acceso a history va protegido: en un marco aislado puede lanzar, y
     entonces la ficha sigue funcionando sin tocar la URL.                       */
  var historyOk = true;
  var pendingBack = false;
  var pendingTimer = 0;

  function hashId() {
    var hash = "";
    try { hash = w.location.hash || ""; } catch (e) { return null; }
    if (hash.indexOf(HASH_PREFIX) !== 0) return null;
    var id = hash.slice(HASH_PREFIX.length);
    return ID_RE.test(id) ? id : null;
  }

  function stateOwned() {
    try { return !!(w.history.state && w.history.state.msProductSheet); } catch (e) { return false; }
  }

  function writeHash(id) {
    /* Con un «atrás» en curso la URL aún es la anterior: se escribe al terminar. */
    if (!historyOk || pendingBack || !ID_RE.test(id)) return;
    try {
      if (hashId() === id) return; // llegó por enlace directo o por el historial
      if (stateOwned()) w.history.replaceState({ msProductSheet: id }, "", HASH_PREFIX + id);
      else if (hashId()) w.history.replaceState(w.history.state, "", HASH_PREFIX + id);
      else w.history.pushState({ msProductSheet: id }, "", HASH_PREFIX + id);
    } catch (e) { historyOk = false; }
  }

  function clearHash() {
    if (!historyOk) return;
    try {
      if (stateOwned()) {
        /* La entrada la creó la ficha: se deshace, y «Atrás» no reabre nada. */
        pendingBack = true;
        w.clearTimeout(pendingTimer);
        pendingTimer = w.setTimeout(function () { pendingBack = false; }, 800);
        w.history.back();
      } else if (hashId()) {
        w.history.replaceState(w.history.state, "", w.location.pathname + w.location.search);
      }
    } catch (e) {
      historyOk = false;
      pendingBack = false;
    }
  }

  function syncFromLocation() {
    var id = hashId();
    if (id) {
      if (isOpen() && currentId === id) return;
      /* Sin catálogo todavía: "catalog:ready" vuelve a llamar a esta función. */
      if (MS.catalog && MS.catalog.status === "ready") open(id);
    } else if (isOpen()) {
      closeLightbox("history");
      MS.overlay.close(dialog, "history");
    }
  }

  function onHistoryNav() {
    if (pendingBack) {
      pendingBack = false;
      w.clearTimeout(pendingTimer);
      if (isOpen() && currentId != null) writeHash(currentId); // se abrió otra ficha mientras el navegador volvía
      return;
    }
    syncFromLocation();
  }

  /* ---- Abrir y cerrar ----------------------------------------------------------------- */
  function onClosed(reason) {
    var id = currentId;
    currentId = null;
    if (content && typeof content._msDestroy === "function") content._msDestroy(); // pausa los vídeos
    if (reason !== "history") clearHash();
    /* El contenido se retira cuando termina la transición de salida. */
    w.setTimeout(function () { if (!isOpen()) unmount(); }, FADE_MS + 40);
    if (id != null) MS.bus.emit("product:close", { id: id });
  }

  function open(id, opts) {
    if (id == null || !MS.overlay) return;
    opts = opts || {};
    id = String(id);
    ensureDialog();
    var wasOpen = isOpen();
    if (wasOpen && currentId === id) return;
    closeLightbox("switch");
    var previous = wasOpen ? currentId : null;
    currentId = id;
    mount();
    if (!wasOpen) {
      MS.overlay.open(dialog, { trigger: opts.trigger, initialFocus: "[data-sheet-back]", onClose: onClosed });
    }
    writeHash(id);
    if (previous != null) MS.bus.emit("product:close", { id: previous });
    MS.bus.emit("product:open", { id: id });
    if (MS.catalog && MS.catalog.status === "idle" && MS.catalog.load) MS.catalog.load();
  }

  function close() {
    closeLightbox("sheet-close");
    if (isOpen()) MS.overlay.close(dialog, "close");
  }

  /* ---- Arranque ------------------------------------------------------------------------- */
  var started = false;

  function init() {
    if (started) return;
    started = true;
    ensureDialog();
    MS.bus.on("catalog:status", function (detail) {
      /* "ready" lo atiende catalog:ready; aquí solo carga y error. */
      if (isOpen() && currentId != null && !(detail && detail.status === "ready")) mount();
    });
    MS.bus.on("catalog:ready", function () {
      if (isOpen() && currentId != null) mount();
      else syncFromLocation();
    });
    w.addEventListener("popstate", onHistoryNav);
    w.addEventListener("hashchange", onHistoryNav);
    if (MS.catalog && MS.catalog.status === "ready") syncFromLocation();
  }

  MS.productSheet = { open: open, close: close, render: render };
  if (typeof MS.register === "function") MS.register("productSheet", { init: init });
})(window, document);
