/* ==========================================================================
   MattSUP · Secciones informativas
   Barra superior, categorías, pagos y entregas, preguntas frecuentes,
   contacto y redes del pie. Ningún dato comercial está escrito aquí: todo
   se compone en tiempo de ejecución desde MattSUP.config y MattSUP.catalog.

   Ganchos del DOM (index.html):
     [data-ms-topbar]                 barra superior
     [data-ms-categories-section]     sección de categorías · #ms-categories-root
     #ms-info-root                    pagos y entregas
     #ms-faq-root                     preguntas frecuentes
     [data-ms-contact-actions]        acciones de contacto
     [data-ms-footer-social]          redes del pie
   Usa: MattSUP.catalogView.setCategory / reset, MattSUP.chat.open
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS) return;
  var U = MS.util;
  var html = U.html;

  var TOPBAR_MS = 4200;
  var WA_MESSAGE = "Hola MattSUP, tengo una consulta sobre sus productos.";
  var started = false;

  /* ---- Lectura de la configuración ------------------------------------------- */
  function enabled(item) { return !!(item && item.enabled); }
  function payments() { return ((MS.config && MS.config.payments) || []).filter(enabled); }
  function deliveries() { return ((MS.config && MS.config.delivery) || []).filter(enabled); }
  function policies() { return (MS.config && MS.config.policies) || {}; }
  function contact() { return (MS.config && MS.config.contact) || {}; }
  function socials() {
    return (contact().social || []).filter(function (s) { return s && /^https?:\/\//i.test(s.url || ""); });
  }

  /* «A», «A y B», «A, B y C» */
  function joinList(list) {
    if (list.length < 2) return list[0] || "";
    return list.slice(0, -1).join(", ") + " y " + list[list.length - 1];
  }

  /* Importe cuando el sistema lo conoce; si no, la nota de la modalidad. */
  function costText(mode) {
    if (typeof mode.cost === "number" && isFinite(mode.cost)) return "Costo: " + U.money(mode.cost);
    return mode.costNote || "";
  }

  function scrollToSection(id) {
    var target = d.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ behavior: U.reducedMotion() ? "auto" : "smooth", block: "start" });
    try { target.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
  }

  /* ---- Barra superior ------------------------------------------------------------ */
  function renderTopbar() {
    var bar = U.$("[data-ms-topbar]");
    var list = bar && U.$(".ms-topbar__list", bar);
    if (!list || !MS.config) return;

    var facts = deliveries().map(function (m) { return m.label; });
    var pays = payments().map(function (p) { return p.label; });
    if (pays.length) facts.push("Pago con " + joinList(pays));
    if (!facts.length) { bar.hidden = true; return; }

    list.innerHTML = String(html`${facts.map(function (fact) { return html`<li class="ms-topbar__item">${fact}</li>`; })}`);
    bindTopbarRotation(bar);
  }

  /* En pantallas estrechas se muestra un dato a la vez con un fundido suave.
     Con movimiento reducido no hay rotación: el CSS deja los que caben.        */
  function bindTopbarRotation(bar) {
    if (!w.matchMedia) return;
    var narrow = w.matchMedia("(max-width: 639px)");
    var timer = 0;
    var current = 0;

    function show(i) {
      var items = U.$$(".ms-topbar__item", bar);
      if (!items.length) return;
      current = i % items.length;
      items.forEach(function (node, k) { node.classList.toggle("is-active", k === current); });
    }

    function update() {
      w.clearInterval(timer);
      timer = 0;
      var rotate = narrow.matches && !U.reducedMotion() && U.$$(".ms-topbar__item", bar).length > 1;
      bar.classList.toggle("is-rotating", rotate);
      if (!rotate) return;
      show(current);
      timer = w.setInterval(function () { if (!d.hidden) show(current + 1); }, TOPBAR_MS);
    }

    if (narrow.addEventListener) narrow.addEventListener("change", update);
    else if (narrow.addListener) narrow.addListener(update);
    update();
  }

  /* ---- Categorías ------------------------------------------------------------------ */
  function countLabel(n) { return n === 1 ? "1 producto" : n + " productos"; }

  function thumb(media) {
    var size = media.width && media.height
      ? html` width="${media.width}" height="${media.height}"`
      : "";
    return html`<span class="ms-photo ms-cat__thumb"><img src="${U.asset(media.src)}" alt="${media.alt || ""}"${size} loading="lazy" decoding="async"></span>`;
  }

  function categoryTile(tile, i) {
    var thumbs = tile.products.map(MS.catalog.primaryMedia).filter(Boolean).slice(0, 3);
    var count = countLabel(tile.count);
    return html`
      <li class="ms-cats__item" data-ms-reveal style="--ms-i: ${i}">
        <button type="button" class="ms-cat${tile.all ? " ms-cat--all" : ""}" data-ms-category="${tile.all ? "" : tile.name}" aria-label="${tile.name}: ${count}. Ver en el catálogo">
          <span class="ms-cat__thumbs">${thumbs.map(thumb)}</span>
          <span class="ms-cat__text">
            <span class="ms-cat__name">${tile.name}</span>
            <span class="ms-cat__count ms-num">${count}</span>
          </span>
          <span class="ms-cat__arrow" aria-hidden="true">${MS.icon("arrow-right")}</span>
        </button>
      </li>`;
  }

  function renderCategories(status) {
    var section = U.$("[data-ms-categories-section]");
    var root = d.getElementById("ms-categories-root");
    if (!section || !root) return;

    if (status === "error") { root.innerHTML = ""; section.hidden = true; return; }

    if (status !== "ready") {
      section.hidden = false;
      root.setAttribute("aria-busy", "true");
      /* El HTML estático ya trae el esqueleto: no se repinta si sigue ahí. */
      if (U.$(".ms-cat--skeleton", root)) return;
      root.innerHTML = String(html`<ul class="ms-cats" role="list" aria-hidden="true">${[0, 1, 2].map(function () {
        return html`<li class="ms-cats__item"><span class="ms-cat ms-cat--skeleton ms-skeleton"></span></li>`;
      })}</ul>`);
      return;
    }

    var categories = MS.catalog.categories();
    var all = MS.catalog.all();
    root.removeAttribute("aria-busy");
    if (!categories.length) { root.innerHTML = ""; section.hidden = true; return; }

    var tiles = [{ all: true, name: "Todo el catálogo", count: all.length, products: all }].concat(categories);
    section.hidden = false;
    root.innerHTML = String(html`<ul class="ms-cats" role="list">${tiles.map(categoryTile)}</ul>`);
  }

  function onCategoryClick(e) {
    var btn = e.target.closest ? e.target.closest("[data-ms-category]") : null;
    if (!btn) return;
    var name = btn.getAttribute("data-ms-category");
    var view = MS.catalogView;
    if (view) {
      if (name && typeof view.setCategory === "function") view.setCategory(name);
      else if (!name && typeof view.reset === "function") view.reset();
    }
    scrollToSection("catalogo");
  }

  /* ---- Pagos y entregas --------------------------------------------------------------- */
  var POLICY_ITEMS = [
    { key: "productsCondition", icon: "box" },
    { key: "deliveryTime", icon: "clock" },
    { key: "inspection", icon: "eye" },
    { key: "damage", icon: "shield" },
    { key: "cancellation", icon: "undo" }
  ];

  function policyLines() {
    var pol = policies();
    var lines = POLICY_ITEMS.filter(function (item) { return !!pol[item.key]; })
      .map(function (item) { return { icon: item.icon, text: pol[item.key] }; });
    if (pol.physicalStore === false) lines.push({ icon: "store", text: "MattSUP atiende solo en línea: no tiene tienda física." });
    return lines;
  }

  function renderInfo() {
    var root = d.getElementById("ms-info-root");
    if (!root || !MS.config) return;
    var modes = deliveries();
    var pays = payments();
    var lines = policyLines();

    if (!modes.length && !pays.length && !lines.length) {
      var section = root.closest("section");
      if (section) section.hidden = true;
      return;
    }

    root.innerHTML = String(html`
      ${modes.length ? html`
        <section class="ms-info__block ms-info__block--delivery" aria-labelledby="ms-info-delivery-title">
          <h3 class="ms-divider ms-info__title" id="ms-info-delivery-title">Modalidades de entrega</h3>
          <ul class="ms-info__cards" role="list">
            ${modes.map(function (mode, i) {
              var cost = costText(mode);
              return html`
                <li class="ms-info__cell" data-ms-reveal style="--ms-i: ${i}">
                  <article class="ms-info-card ms-surface">
                    <span class="ms-info-card__icon">${MS.icon(mode.icon || "truck", { size: "lg" })}</span>
                    <h4 class="ms-info-card__title">${mode.label}</h4>
                    ${mode.summary ? html`<p class="ms-info-card__text">${mode.summary}</p>` : ""}
                    ${cost ? html`<p class="ms-info-card__cost">${MS.icon("tag", { size: "sm" })}<span>${cost}</span></p>` : ""}
                  </article>
                </li>`;
            })}
          </ul>
        </section>` : ""}

      ${pays.length ? html`
        <section class="ms-info__block ms-info__block--pay" aria-labelledby="ms-info-pay-title">
          <h3 class="ms-divider ms-info__title" id="ms-info-pay-title">Métodos de pago</h3>
          <ul class="ms-info__stack" role="list">
            ${pays.map(function (pay, i) {
              return html`
                <li class="ms-info__cell" data-ms-reveal style="--ms-i: ${i}">
                  <article class="ms-info-card ms-info-card--row ms-surface ms-surface--lit">
                    <span class="ms-info-card__icon">${MS.icon(pay.icon || "wallet", { size: "lg" })}</span>
                    <div class="ms-info-card__main">
                      <h4 class="ms-info-card__title">${pay.label}</h4>
                      ${pay.detail ? html`<p class="ms-info-card__text">${pay.detail}</p>` : ""}
                    </div>
                  </article>
                </li>`;
            })}
          </ul>
          ${pays.length === 1 ? html`<p class="ms-muted ms-info__only">Por ahora es el único método de pago habilitado.</p>` : ""}
        </section>` : ""}

      ${lines.length ? html`
        <section class="ms-info__block ms-info__block--policy" aria-labelledby="ms-info-policy-title">
          <h3 class="ms-divider ms-info__title" id="ms-info-policy-title">Antes de comprar</h3>
          <div class="ms-info__cell" data-ms-reveal>
            <ul class="ms-policy ms-surface" role="list">
              ${lines.map(function (line) {
                return html`<li class="ms-policy__item"><span class="ms-policy__icon">${MS.icon(line.icon)}</span><p class="ms-policy__text">${line.text}</p></li>`;
              })}
            </ul>
          </div>
        </section>` : ""}`);
  }

  /* ---- Preguntas frecuentes ---------------------------------------------------------------
     Cada respuesta se arma con la configuración vigente. Si falta el dato, la
     pregunta no se muestra: nunca se rellena con un texto supuesto.              */
  function faqItems() {
    var pays = payments();
    var modes = deliveries();
    var pol = policies();
    var items = [];

    if (pays.length) {
      items.push({
        q: "¿Cómo puedo pagar?",
        a: html`${pays.map(function (p) { return html`<p><strong>${p.label}.</strong> ${p.detail}</p>`; })}
          ${pays.length === 1 ? html`<p>Por ahora es el único método de pago habilitado.</p>` : ""}`
      });
    }

    if (modes.length) {
      items.push({
        q: "¿Cómo recibo mi pedido?",
        a: html`<ul class="ms-faq__bullets">${modes.map(function (m) { return html`<li><strong>${m.label}.</strong> ${m.summary}</li>`; })}</ul>`
      });
    }

    var priced = modes.filter(function (m) { return !!costText(m); });
    if (priced.length || pol.deliveryTime) {
      items.push({
        q: "¿Cuánto cuesta el envío y cuánto demora?",
        a: html`${priced.length ? html`<ul class="ms-faq__bullets">${priced.map(function (m) { return html`<li><strong>${m.label}.</strong> ${costText(m)}</li>`; })}</ul>` : ""}
          ${pol.deliveryTime ? html`<p>${pol.deliveryTime}</p>` : ""}`
      });
    }

    if (pol.physicalStore === false) {
      items.push({
        q: "¿Tienen tienda física?",
        a: html`<p>No. MattSUP atiende solo en línea: no tiene tienda física.</p>
          ${modes.length ? html`<p>Modalidades de entrega habilitadas: ${joinList(modes.map(function (m) { return m.label; }))}.</p>` : ""}`
      });
    } else if (pol.physicalStore === true) {
      items.push({ q: "¿Tienen tienda física?", a: html`<p>Sí, MattSUP tiene tienda física.</p>` });
    }

    if (pol.damage || pol.inspection) {
      items.push({
        q: "¿Qué pasa si mi producto llega dañado?",
        a: html`${pol.damage ? html`<p>${pol.damage}</p>` : ""}${pol.inspection ? html`<p>${pol.inspection}</p>` : ""}`
      });
    }

    if (pol.cancellation) items.push({ q: "¿Puedo cancelar mi pedido?", a: html`<p>${pol.cancellation}</p>` });
    if (pol.productsCondition) items.push({ q: "¿Los productos son nuevos?", a: html`<p>${pol.productsCondition}</p>` });

    return items;
  }

  function renderFaq() {
    var root = d.getElementById("ms-faq-root");
    if (!root || !MS.config) return;
    var items = faqItems();
    if (!items.length) {
      var section = root.closest("section");
      if (section) section.hidden = true;
      return;
    }
    root.innerHTML = String(html`${items.map(function (item, i) {
      return html`
        <div class="ms-faq__row" data-ms-reveal style="--ms-i: ${i}">
          <details class="ms-faq__item" name="ms-faq">
            <summary class="ms-faq__q">
              <span class="ms-faq__q-text">${item.q}</span>
              <span class="ms-faq__chevron" aria-hidden="true">${MS.icon("chevron-down")}</span>
            </summary>
            <div class="ms-faq__a">${item.a}</div>
          </details>
        </div>`;
    })}`);
  }

  /* ---- Contacto y redes --------------------------------------------------------------------- */
  function renderContact() {
    var box = U.$("[data-ms-contact-actions]");
    if (!box || !MS.config) return;
    var c = contact();
    var social = socials();
    var hasChat = !!(MS.chat && typeof MS.chat.open === "function");

    box.innerHTML = String(html`
      <div class="ms-contact__buttons">
        ${c.whatsapp ? html`<a class="ms-btn ms-btn--primary ms-btn--lg" href="${U.waLink(WA_MESSAGE)}" target="_blank" rel="noopener noreferrer">${MS.icon("whatsapp")}Escribir por WhatsApp</a>` : ""}
        ${hasChat ? html`<button type="button" class="ms-btn ms-btn--secondary ms-btn--lg" data-ms-contact-chat>${MS.icon("chat")}Abrir chat</button>` : ""}
      </div>
      ${c.whatsapp && c.whatsappDisplay ? html`<p class="ms-contact__number">${MS.icon("phone", { size: "sm" })}<span>WhatsApp: <strong class="ms-num">${c.whatsappDisplay}</strong></span></p>` : ""}
      ${social.length ? html`
        <ul class="ms-social" role="list" aria-label="Redes sociales">
          ${social.map(function (s) {
            return html`<li><a class="ms-social__link" href="${s.url}" target="_blank" rel="noopener noreferrer">${MS.icon(s.icon || "link")}<span class="ms-sr-only">${s.label}: </span><span>${s.handle || s.label}</span></a></li>`;
          })}
        </ul>` : ""}`);
  }

  function renderFooterSocial() {
    var list = U.$("[data-ms-footer-social]");
    if (!list || !MS.config) return;
    var social = socials();
    list.hidden = !social.length;
    list.innerHTML = String(html`${social.map(function (s) {
      return html`<li><a class="ms-icon-btn ms-icon-btn--round" href="${s.url}" target="_blank" rel="noopener noreferrer" aria-label="${s.label}${s.handle ? " (" + s.handle + ")" : ""}">${MS.icon(s.icon || "link")}</a></li>`;
    })}`);
  }

  function init() {
    if (started) return;
    started = true;

    renderTopbar();
    renderInfo();
    renderFaq();
    renderContact();
    renderFooterSocial();

    /* El chat se registra después de este módulo: al terminar el arranque se
       vuelve a componer el contacto para mostrar u ocultar «Abrir chat».       */
    MS.bus.on("app:ready", renderContact);

    var contactBox = U.$("[data-ms-contact-actions]");
    if (contactBox) {
      contactBox.addEventListener("click", function (e) {
        var btn = e.target.closest ? e.target.closest("[data-ms-contact-chat]") : null;
        if (btn && MS.chat && typeof MS.chat.open === "function") MS.chat.open();
      });
    }

    var catRoot = d.getElementById("ms-categories-root");
    if (catRoot) catRoot.addEventListener("click", onCategoryClick);
    if (MS.catalog) {
      MS.bus.on("catalog:status", function (detail) { renderCategories(detail && detail.status); });
      renderCategories(MS.catalog.status);
    } else {
      renderCategories("error");
    }
  }

  MS.register("sections", { init: init });
})(window, document);
