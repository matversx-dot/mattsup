/* ==========================================================================
   MattSUP · Catálogo — filtros, tarjetas y estados
   --------------------------------------------------------------------------
   Pinta todo dentro de #ms-catalog-root (si no existe, no hace nada).

   API:  MattSUP.catalogView.setCategory(nombre)   "" o desconocida = «Todos»
         MattSUP.catalogView.focusSearch()
         MattSUP.catalogView.reset()               categoría, búsqueda y orden

   Estados: los marca el evento "catalog:status" (loading | ready | error).
   La carga la inicia el arranque de la tienda con MattSUP.catalog.load();
   este módulo solo la pide si, tras su init, nadie lo ha hecho.
   Categoría, búsqueda y orden se recuerdan durante la sesión en
   "mattsup-catalog-view".
   ========================================================================== */
(function (w, d) {
  "use strict";

  var MS = w.MattSUP;
  if (!MS || !MS.util) return;
  var U = MS.util;
  var html = U.html;

  var ROOT_ID = "ms-catalog-root";
  var STORE_KEY = "mattsup-catalog-view";
  var ERROR_TITLE = "No pudimos cargar el catálogo";
  var SKELETON_CARDS = 6;
  var WIDE_FROM = 7;        // cuatro columnas solo con más de seis productos
  var STAGGER_MAX = 5;      // tope del escalonado: la última tarjeta no espera de más
  var ADDED_MS = 1200;
  var QUERY_MAX = 80;
  var SORTS = [
    { id: "featured", label: "Destacados" },
    { id: "price-asc", label: "Menor precio" },
    { id: "price-desc", label: "Mayor precio" },
    { id: "name", label: "Nombre A–Z" }
  ];

  var root = null;
  var refs = {};
  var started = false;
  var phase = "";           // loading | ready | empty | error
  var entered = false;      // la entrada escalonada solo se usa la primera vez
  var retrying = false;
  var haystack = {};        // texto de búsqueda ya normalizado, por id de producto
  var fadeFrame = 0;
  var view = { category: "", query: "", sort: SORTS[0].id };

  /* ---- Utilidades ---------------------------------------------------------- */

  /* Minúsculas y sin tildes: «neon» encuentra «Neón». */
  function fold(value) {
    var s = String(value == null ? "" : value).toLowerCase();
    return s.normalize ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s;
  }

  function isSort(id) {
    return SORTS.some(function (s) { return s.id === id; });
  }

  function countLabel(n) {
    return n + (n === 1 ? " producto" : " productos");
  }

  function toast(message, opts) {
    if (typeof MS.toast === "function") MS.toast(message, opts);
  }

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function restoreView() {
    var saved = U.session.get(STORE_KEY, null);
    if (!saved || typeof saved !== "object") return;
    if (typeof saved.category === "string") view.category = saved.category;
    if (typeof saved.query === "string") view.query = saved.query.slice(0, QUERY_MAX);
    if (isSort(saved.sort)) view.sort = saved.sort;
  }

  function persist() {
    U.session.set(STORE_KEY, { category: view.category, query: view.query, sort: view.sort });
  }

  /* ---- Plantillas ------------------------------------------------------------ */

  function shellTpl() {
    return html`
      <div class="ms-catalog">
        <div class="ms-catalog__bar" data-ms-catalog-ref="bar">
          <div class="ms-catalog__chips" role="group" aria-label="Filtrar por categoría" data-ms-catalog-ref="chips"></div>
          <div class="ms-input-wrap ms-catalog__search" data-ms-catalog-ref="search">
            ${MS.icon("search")}
            <input class="ms-input" type="search" placeholder="Buscar producto" aria-label="Buscar producto" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" maxlength="${QUERY_MAX}" data-ms-catalog-ref="input">
            <button type="button" class="ms-icon-btn ms-icon-btn--plain ms-catalog__clear" aria-label="Borrar búsqueda" data-ms-catalog-act="clear-search" data-ms-catalog-ref="clear" hidden>${MS.icon("close", { size: "sm" })}</button>
          </div>
          <select class="ms-select ms-catalog__sort" aria-label="Ordenar" data-ms-catalog-ref="sort">
            ${SORTS.map(function (s) { return html`<option value="${s.id}">${s.label}</option>`; })}
          </select>
          <p class="ms-catalog__count" aria-live="polite" aria-atomic="true" data-ms-catalog-ref="count"></p>
        </div>
        <ul class="ms-catalog__grid" role="list" data-ms-catalog-ref="grid"></ul>
        <div class="ms-catalog__state" data-ms-catalog-ref="state" hidden></div>
      </div>`;
  }

  function chipTpl(value, label, count) {
    return html`<button type="button" class="ms-chip" aria-pressed="false" data-ms-catalog-act="category" data-ms-category="${value}">${label}<span class="ms-chip__count" aria-hidden="true">${count}</span><span class="ms-sr-only">, ${countLabel(count)}</span></button>`;
  }

  /* Mientras carga no se conocen las categorías: «Todos» y dos huecos. */
  function loadingChipsTpl() {
    return html`
      <button type="button" class="ms-chip" aria-pressed="false" data-ms-catalog-act="category" data-ms-category="">Todos</button>
      <span class="ms-skeleton ms-catalog__chip-sk" aria-hidden="true"></span>
      <span class="ms-skeleton ms-catalog__chip-sk" aria-hidden="true"></span>`;
  }

  function placeholderTpl() {
    return html`<span class="ms-photo__ph">${MS.icon("image", { size: "lg" })}Foto pendiente</span>`;
  }

  function photoTpl(product, media) {
    if (!media || !media.src) {
      return html`<span class="ms-photo ms-photo--placeholder ms-card__photo">${placeholderTpl()}</span>`;
    }
    var width = Number(media.width);
    var height = Number(media.height);
    var size = width > 0 && height > 0 ? html` width="${width}" height="${height}"` : "";
    return html`<span class="ms-photo ms-card__photo"><img src="${U.asset(media.src)}" alt="${media.alt || product.name}"${size} loading="lazy" decoding="async"></span>`;
  }

  function cardTpl(product, index, entrance) {
    var media = MS.catalog.primaryMedia(product);
    var stamp = MS.catalog.availabilityInfo(product);
    var canBuy = MS.catalog.canBuy(product);
    var off = canBuy ? "" : U.raw(" disabled");
    return html`
      <li class="ms-catalog__item${entrance ? "" : " ms-catalog__item--fade"}"${entrance ? U.raw(" data-ms-reveal") : ""} style="--ms-i:${Math.min(index, STAGGER_MAX)}">
        <article class="ms-card ms-surface ms-spot" data-ms-card="${product.id}">
          <div class="ms-card__media-wrap">
            <button type="button" class="ms-card__media" data-ms-catalog-act="details" aria-label="Ver detalles de ${product.name}">${photoTpl(product, media)}</button>
            ${stamp ? html`<span class="ms-status ms-status--${stamp.tone} ms-card__stamp">${stamp.label}</span>` : ""}
          </div>
          <div class="ms-card__body">
            <div class="ms-card__text">
              <p class="ms-tag">${product.category}</p>
              <h3 class="ms-card__title"><button type="button" class="ms-card__title-btn" data-ms-catalog-act="details" tabindex="-1"><span class="ms-card__title-text">${product.name}</span></button></h3>
              ${product.summary ? html`<p class="ms-card__summary">${product.summary}</p>` : ""}
            </div>
            <div class="ms-card__commerce">
              <div class="ms-card__buy">
                <p class="ms-price"><span class="ms-sr-only">Precio: </span>${U.priceHtml(product.price)}</p>
                <button type="button" class="ms-icon-btn ms-card__add" data-ms-catalog-act="add" aria-label="Agregar ${product.name} al carrito" title="Agregar al carrito"${off}>
                  <span class="ms-card__add-icon">${MS.icon("cart")}<span class="ms-card__add-plus">${MS.icon("plus", { size: "sm" })}</span></span>
                  <span class="ms-card__add-check">${MS.icon("check")}</span>
                </button>
              </div>
              <div class="ms-card__actions">
                <button type="button" class="ms-btn ms-btn--secondary" data-ms-catalog-act="details" aria-label="Ver detalles de ${product.name}">Ver detalles</button>
                <button type="button" class="ms-btn ms-btn--primary" data-ms-catalog-act="buy" aria-label="${canBuy ? "Comprar" : "Agotado:"} ${product.name}"${off}>${canBuy ? "Comprar" : "Agotado"}</button>
              </div>
            </div>
          </div>
        </article>
      </li>`;
  }

  /* Misma estructura que la tarjeta real para que la carga no desplace nada. */
  function skeletonTpl() {
    return html`
      <li class="ms-catalog__item" aria-hidden="true">
        <div class="ms-card ms-card--skeleton ms-surface">
          <div class="ms-card__media-wrap"><div class="ms-skeleton ms-card__photo ms-card__sk-photo"></div></div>
          <div class="ms-card__body">
            <div class="ms-card__text">
              <div class="ms-skeleton ms-card__sk ms-card__sk--tag"></div>
              <div class="ms-card__sk-lines ms-card__sk-lines--title">
                <div class="ms-skeleton ms-card__sk"></div>
                <div class="ms-skeleton ms-card__sk ms-card__sk--short"></div>
              </div>
              <div class="ms-card__sk-lines ms-card__sk-lines--summary">
                <div class="ms-skeleton ms-card__sk"></div>
                <div class="ms-skeleton ms-card__sk ms-card__sk--short"></div>
              </div>
            </div>
            <div class="ms-card__commerce">
              <div class="ms-card__buy">
                <div class="ms-skeleton ms-card__sk ms-card__sk--price"></div>
                <div class="ms-skeleton ms-card__sk ms-card__sk--add"></div>
              </div>
              <div class="ms-card__actions">
                <div class="ms-skeleton ms-card__sk ms-card__sk--btn"></div>
                <div class="ms-skeleton ms-card__sk ms-card__sk--btn"></div>
              </div>
            </div>
          </div>
        </div>
      </li>`;
  }

  /* El adaptador suele repetir el título en su mensaje: se muestra solo el resto. */
  function errorDetail(message) {
    var text = String(message == null ? "" : message).trim();
    if (fold(text).indexOf(fold(ERROR_TITLE)) === 0) {
      text = text.slice(ERROR_TITLE.length).replace(/^[\s.:,;-]+/, "");
    }
    return text || "Revisa tu conexión e inténtalo de nuevo.";
  }

  function errorTpl(message) {
    return html`
      <div class="ms-empty ms-empty--error" role="alert">
        <span class="ms-empty__icon">${MS.icon("alert", { size: "lg" })}</span>
        <h3 class="ms-empty__title">${ERROR_TITLE}</h3>
        <p class="ms-empty__text">${errorDetail(message)}</p>
        <button type="button" class="ms-btn ms-btn--secondary" data-ms-catalog-act="retry">${MS.icon("refresh")}<span>Reintentar</span></button>
      </div>`;
  }

  function emptyTpl() {
    var contact = (MS.config && MS.config.contact) || {};
    var brand = (MS.config && MS.config.brand && MS.config.brand.name) || "";
    var greeting = "Hola" + (brand ? " " + brand : "") + ", quiero consultar por sus productos.";
    return html`
      <div class="ms-empty" role="status">
        <span class="ms-empty__icon">${MS.icon("box", { size: "lg" })}</span>
        <h3 class="ms-empty__title">Aún no hay productos publicados</h3>
        <p class="ms-empty__text">${contact.whatsapp ? "Vuelve pronto o escríbenos por WhatsApp para consultar." : "Vuelve pronto."}</p>
        ${contact.whatsapp ? html`<a class="ms-btn ms-btn--secondary" href="${U.waLink(greeting)}" target="_blank" rel="noopener noreferrer">${MS.icon("whatsapp")}<span>Escribir por WhatsApp</span></a>` : ""}
      </div>`;
  }

  function noResultsTpl() {
    var query = view.query;
    var category = view.category;
    var text = query && category
      ? html`No encontramos productos para «${query}» en la categoría ${category}.`
      : query
        ? html`No encontramos productos para «${query}».`
        : html`No hay productos en la categoría ${category}.`;
    return html`
      <div class="ms-empty">
        <span class="ms-empty__icon">${MS.icon("search", { size: "lg" })}</span>
        <h3 class="ms-empty__title">Sin resultados</h3>
        <p class="ms-empty__text">${text}</p>
        <button type="button" class="ms-btn ms-btn--secondary" data-ms-catalog-act="clear-filters">${MS.icon("close")}<span>Limpiar filtros</span></button>
      </div>`;
  }

  /* ---- Datos: índice de búsqueda, filtro y orden ------------------------------- */

  function indexProducts(products) {
    haystack = {};
    products.forEach(function (p) {
      var parts = [p.name, p.shortName, p.category, p.summary, p.description];
      (p.specs || []).forEach(function (s) { parts.push(s.label, s.value); });
      haystack[p.id] = fold(parts.join(" "));
    });
  }

  function resolveCategory(name) {
    var key = fold(name).trim();
    if (!key) return "";
    var match = MS.catalog.categories().filter(function (c) { return fold(c.name) === key; })[0];
    return match ? match.name : "";
  }

  /* PUNTO DE INTEGRACIÓN: el filtro, la búsqueda y el orden se aplican en el
     navegador sobre el catálogo ya cargado. Si el catálogo pasa a paginarse en
     el servidor, esta función es la que debe pedir la lista al adaptador.      */
  function currentList() {
    var tokens = fold(view.query).split(/\s+/).filter(Boolean);
    var list = MS.catalog.all().filter(function (p) {
      if (view.category && p.category !== view.category) return false;
      var text = haystack[p.id] || "";
      return tokens.every(function (t) { return text.indexOf(t) > -1; });
    });
    if (view.sort === "price-asc") list.sort(function (a, b) { return a.price - b.price; });
    else if (view.sort === "price-desc") list.sort(function (a, b) { return b.price - a.price; });
    else if (view.sort === "name") {
      list.sort(function (a, b) { return a.name.localeCompare(b.name, "es", { sensitivity: "base", numeric: true }); });
    }
    return list;
  }

  /* ---- Barra de filtros ---------------------------------------------------------- */

  function syncChips() {
    U.$$(".ms-chip", refs.chips).forEach(function (chip) {
      var on = (chip.getAttribute("data-ms-category") || "") === view.category;
      chip.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderChips() {
    var categories = MS.catalog.categories();
    var total = MS.catalog.all().length;
    refs.chips.innerHTML = String(html`${chipTpl("", "Todos", total)}${categories.map(function (c) { return chipTpl(c.name, c.name, c.count); })}`);
    syncChips();
    updateChipFade();
  }

  /* Difumina solo el borde hacia el que todavía se puede deslizar. */
  function updateChipFade() {
    var box = refs.chips;
    if (!box) return;
    var max = box.scrollWidth - box.clientWidth;
    box.classList.toggle("is-fade-start", max > 1 && box.scrollLeft > 4);
    box.classList.toggle("is-fade-end", max > 1 && box.scrollLeft < max - 4);
  }

  function onChipsScroll() {
    if (fadeFrame) return;
    fadeFrame = w.requestAnimationFrame(function () {
      fadeFrame = 0;
      updateChipFade();
    });
  }

  /* En móvil la fila se desliza: centra el chip activo sin mover la página. */
  function revealActiveChip() {
    var box = refs.chips;
    var chip = box.querySelector('.ms-chip[aria-pressed="true"]');
    var max = box.scrollWidth - box.clientWidth;
    if (!chip || max <= 0) return;
    var left = U.clamp(chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2, 0, max);
    try {
      box.scrollTo({ left: left, behavior: U.reducedMotion() ? "auto" : "smooth" });
    } catch (e) {
      box.scrollLeft = left;
    }
  }

  function toggleClear() {
    var filled = refs.input.value !== "";
    refs.clear.hidden = !filled;
    refs.search.classList.toggle("is-filled", filled);
  }

  /* Lleva la barra a la vista solo si quedó fuera (por ejemplo, al elegir una
     categoría desde otra sección de la página).                                */
  function keepBarInView() {
    var target = refs.bar && !refs.bar.hidden ? refs.bar : root;
    if (!target) return;
    var rect = target.getBoundingClientRect();
    var offset = parseFloat(w.getComputedStyle(d.documentElement).scrollPaddingTop) || 0;
    var viewport = w.innerHeight || d.documentElement.clientHeight;
    if (rect.top >= offset && rect.bottom <= viewport) return;
    try {
      target.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
    } catch (e) {
      target.scrollIntoView(true);
    }
  }

  /* ---- Pintado de estados ---------------------------------------------------------- */

  function showState(tpl) {
    refs.grid.hidden = true;
    refs.grid.textContent = "";
    refs.grid.removeAttribute("aria-busy");
    refs.state.innerHTML = String(tpl);
    refs.state.hidden = false;
  }

  function hideState() {
    refs.state.hidden = true;
    refs.state.textContent = "";
  }

  function renderLoading() {
    if (phase === "loading") return;
    phase = "loading";
    refs.bar.hidden = false;
    refs.chips.innerHTML = String(loadingChipsTpl());
    syncChips();
    updateChipFade();
    setText(refs.count, "Cargando catálogo…");
    hideState();
    var cards = [];
    for (var i = 0; i < SKELETON_CARDS; i++) cards.push(skeletonTpl());
    refs.grid.classList.remove("ms-catalog__grid--wide");
    refs.grid.setAttribute("aria-busy", "true");
    refs.grid.innerHTML = String(html`${cards}`);
    refs.grid.hidden = false;
  }

  function renderError(message) {
    phase = "error";
    refs.bar.hidden = true;
    setText(refs.count, "");
    showState(errorTpl(message));
  }

  function renderEmpty() {
    phase = "empty";
    refs.bar.hidden = true;
    setText(refs.count, "");
    showState(emptyTpl());
  }

  function renderReady() {
    var products = MS.catalog.all();
    phase = "ready";
    indexProducts(products);
    view.category = resolveCategory(view.category);
    refs.bar.hidden = false;
    renderChips();
    refs.grid.classList.toggle("ms-catalog__grid--wide", products.length >= WIDE_FROM);
    renderResults(!entered);
    entered = true;
  }

  /* entrance=true solo en la primera carga; los cambios de filtro usan un fundido. */
  function renderResults(entrance) {
    if (phase !== "ready") return;
    var list = currentList();
    setText(refs.count, countLabel(list.length));
    syncChips();
    if (!list.length) {
      showState(noResultsTpl());
      return;
    }
    hideState();
    refs.grid.removeAttribute("aria-busy");
    refs.grid.innerHTML = String(html`${list.map(function (p, i) { return cardTpl(p, i, !!entrance); })}`);
    refs.grid.hidden = false;
    /* Solo si la aparición progresiva ya está activa en la página: iniciarla
       desde aquí ocultaría los bloques de otros componentes.                  */
    if (entrance && MS.motion && MS.motion.reveal && d.documentElement.classList.contains("ms-reveal-ready")) {
      MS.motion.reveal(refs.grid);
    }
  }

  function sync() {
    if (!started) return;
    var status = MS.catalog.status;
    var hadFocus = refs.state.contains(d.activeElement);

    if (status === "ready") {
      retrying = false;
      if (MS.catalog.all().length) renderReady();
      else renderEmpty();
    } else if (status === "error") {
      retrying = false;
      renderError(MS.catalog.error);
    } else {
      /* Reintento en curso: el botón «Reintentar» muestra la carga en su sitio. */
      if (retrying && phase === "error") return;
      renderLoading();
    }

    /* El bloque que tenía el foco se ha repintado: se devuelve a un control útil. */
    if (hadFocus && !root.contains(d.activeElement)) {
      var next = U.$("[data-ms-catalog-act]", refs.state) || (refs.bar.hidden ? null : U.$(".ms-chip", refs.chips));
      if (next) next.focus();
    }
  }

  /* ---- Acciones --------------------------------------------------------------------- */

  function applyCategory(name, fromApi) {
    var next = name == null ? "" : String(name).trim();
    /* Antes de cargar no se puede validar: se resuelve al llegar el catálogo. */
    if (phase === "ready") next = resolveCategory(next);
    var changed = next !== view.category;
    view.category = next;
    persist();
    if (!started) return;
    syncChips();
    if (changed) renderResults(false);
    revealActiveChip();
    if (fromApi) keepBarInView();
  }

  function commitQuery(value) {
    var query = String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, QUERY_MAX);
    if (query === view.query) return;
    view.query = query;
    persist();
    renderResults(false);
  }

  var commitQueryLater = U.debounce(function () {
    if (started) commitQuery(refs.input.value);
  }, 220);

  function clearSearch() {
    refs.input.value = "";
    toggleClear();
    commitQuery("");
    refs.input.focus();
  }

  function clearFilters() {
    view.category = "";
    view.query = "";
    refs.input.value = "";
    toggleClear();
    persist();
    renderResults(false);
    var first = U.$(".ms-chip", refs.chips);
    if (first) first.focus();
  }

  function reset() {
    view.category = "";
    view.query = "";
    view.sort = SORTS[0].id;
    persist();
    if (!started) return;
    refs.input.value = "";
    refs.sort.value = view.sort;
    toggleClear();
    syncChips();
    renderResults(false);
  }

  function focusSearch() {
    if (!started || refs.bar.hidden) return false;
    try {
      refs.input.focus({ preventScroll: true });
    } catch (e) {
      refs.input.focus();
    }
    refs.input.select();
    keepBarInView();
    return true;
  }

  function retry(button) {
    if (retrying) return;
    retrying = true;
    button.classList.add("is-loading");
    button.setAttribute("aria-busy", "true");
    MS.catalog.load({ force: true });
  }

  function openDetails(id, trigger) {
    if (MS.productSheet && typeof MS.productSheet.open === "function") {
      MS.productSheet.open(id, { trigger: trigger });
    } else {
      toast("La ficha de este producto no está disponible en esta página.", { type: "error" });
    }
  }

  function markAdded(button) {
    button.classList.add("is-added");
    w.clearTimeout(button._msAddedTimer);
    button._msAddedTimer = w.setTimeout(function () { button.classList.remove("is-added"); }, ADDED_MS);
  }

  function addToCart(id, button) {
    var product = MS.catalog.byId(id);
    if (!product || !MS.cart || !MS.catalog.canBuy(product)) return;
    /* cart.add() recorta al tope sin avisar: no se anuncia un alta que no ocurrió. */
    if (MS.cart.qty(id) >= MS.cart.maxQty(id)) {
      toast("Ya tienes la cantidad máxima de este producto en tu carrito.", { icon: "info" });
      return;
    }
    if (!MS.cart.add(id, 1)) {
      toast("No pudimos agregar el producto. Inténtalo de nuevo.", { type: "error" });
      return;
    }
    markAdded(button);
    toast("Agregado al carrito");
  }

  function buy(id, button) {
    var product = MS.catalog.byId(id);
    if (!product || !MS.cart || !MS.catalog.canBuy(product)) return;
    if (!MS.cart.ensure(id)) {
      toast("No pudimos agregar el producto. Inténtalo de nuevo.", { type: "error" });
      return;
    }
    if (MS.checkout && typeof MS.checkout.open === "function") {
      MS.checkout.open({ source: "card", productId: id, trigger: button });
    } else if (MS.cartDrawer && typeof MS.cartDrawer.open === "function") {
      /* Sin panel de compra en la página, el pedido continúa desde el carrito. */
      MS.cartDrawer.open(button);
    } else {
      toast("Agregado al carrito");
    }
  }

  /* ---- Eventos ------------------------------------------------------------------------ */

  function onClick(e) {
    var target = e.target && e.target.closest ? e.target.closest("[data-ms-catalog-act]") : null;
    if (!target || !root.contains(target) || target.disabled) return;
    var card = target.closest("[data-ms-card]");
    var id = card ? card.getAttribute("data-ms-card") : "";
    switch (target.getAttribute("data-ms-catalog-act")) {
      case "category": applyCategory(target.getAttribute("data-ms-category"), false); break;
      case "clear-search": clearSearch(); break;
      case "clear-filters": clearFilters(); break;
      case "retry": retry(target); break;
      case "details": openDetails(id, target); break;
      case "add": addToCart(id, target); break;
      case "buy": buy(id, target); break;
      default: break;
    }
  }

  function onSearchInput() {
    toggleClear();
    commitQueryLater();
  }

  function onSearchKey(e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    commitQuery(refs.input.value);
    /* En táctil, Intro cierra el teclado para dejar ver los resultados. */
    if (w.matchMedia && w.matchMedia("(pointer: coarse)").matches) refs.input.blur();
  }

  function onSortChange() {
    var next = isSort(refs.sort.value) ? refs.sort.value : SORTS[0].id;
    if (next === view.sort) return;
    view.sort = next;
    persist();
    renderResults(false);
  }

  /* Una foto que no carga pasa a ser un espacio «Foto pendiente», nunca un icono roto. */
  function onImageError(e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG") return;
    var photo = img.closest(".ms-photo");
    if (!photo) return;
    photo.classList.add("ms-photo--placeholder");
    photo.innerHTML = String(placeholderTpl());
  }

  function bind() {
    root.addEventListener("click", onClick);
    refs.input.addEventListener("input", onSearchInput);
    refs.input.addEventListener("keydown", onSearchKey);
    refs.sort.addEventListener("change", onSortChange);
    refs.chips.addEventListener("scroll", onChipsScroll, { passive: true });
    refs.grid.addEventListener("error", onImageError, true);
    w.addEventListener("resize", U.debounce(updateChipFade, 150));
    if (d.fonts && d.fonts.ready && typeof d.fonts.ready.then === "function") d.fonts.ready.then(updateChipFade);
    if (MS.motion && typeof MS.motion.spotlight === "function") MS.motion.spotlight(refs.grid, ".ms-card");
    MS.bus.on("catalog:status", sync);
  }

  function init() {
    if (started) return;
    root = d.getElementById(ROOT_ID);
    if (!root || !MS.catalog) return;
    started = true;

    root.innerHTML = String(shellTpl());
    U.$$("[data-ms-catalog-ref]", root).forEach(function (node) {
      refs[node.getAttribute("data-ms-catalog-ref")] = node;
    });
    refs.input.value = view.query;
    refs.sort.value = view.sort;
    toggleClear();

    bind();
    /* La carga puede haber empezado o terminado antes de este init. */
    sync();
    /* Red de seguridad: si el arranque no pidió el catálogo, se pide aquí para
       que la sección no se quede en esqueleto. load() no duplica cargas.      */
    w.setTimeout(function () {
      if (MS.catalog.status === "idle") MS.catalog.load();
    }, 0);
  }

  restoreView();

  MS.catalogView = {
    setCategory: function (name) { applyCategory(name, true); },
    focusSearch: focusSearch,
    reset: reset
  };

  MS.register("catalogView", { init: init });
})(window, document);
