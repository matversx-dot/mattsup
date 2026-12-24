/* ==========================================================================
   MattSUP · Chat comercial
   --------------------------------------------------------------------------
   Botón flotante + ventana de conversación NO modal: no lleva fondo ni
   bloquea el scroll de la página, por eso no pasa por MattSUP.overlay.

   La ventana tiene dimensiones fijas (css/chat.css). Lo único que se desplaza
   es el historial; la conversación nunca la hace crecer ni moverse.

   Las respuestas las da el adaptador activo (MattSUP.chatAdapter, definido en
   js/integration/chat-adapter.js). Este componente no conoce datos
   comerciales y no simula respuestas: si el adaptador falla, lo dice.

   API:      MattSUP.chat.open() · close() · toggle() · isOpen()
             MattSUP.chat.setAdapter({ greet, send })
   Eventos:  "chat:open" · "chat:close"
   Gancho:   cualquier elemento con [data-ms-chat-open] abre el chat.
   Sesión:   sessionStorage["mattsup-chat"] → últimos 60 mensajes.
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;
  var html = U.html;

  var KEY = "mattsup-chat";
  var MAX_STORED = 60;      // mensajes que sobreviven a una recarga
  var MAX_DOM = 200;        // mensajes que se mantienen en pantalla
  var MAX_CHARS = 500;
  var COUNTER_FROM = 400;   // el contador aparece al acercarse al límite
  var NEAR_PX = 80;         // «cerca del final» del historial
  var TIMEOUT_MS = 20000;   // sin respuesta en este tiempo → aviso de error
  var CLOSE_MS = 360;       // igual que --ms-dur-3

  var state = { seen: false, messages: [] };
  var ui = null;
  var inited = false;
  var isOpen = false;
  var unread = false;
  var pending = null;       // { token, req, timer } mientras responde el adaptador
  var tokenSeq = 0;
  var idSeq = 0;
  var pinned = true;        // el historial está (o va camino de estar) al final
  var autoUntil = 0;        // marca de tiempo: desplazamiento suave en curso
  var hideTimer = 0;
  var vvFrame = 0;
  var limitTold = false;

  /* ---- Utilidades ----------------------------------------------------------- */
  function list(v) { return Array.isArray(v) ? v : []; }
  function clean(v) { return String(v == null ? "" : v).replace(/\r\n?/g, "\n").trim(); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function clock(ts) { var t = new Date(ts); return pad(t.getHours()) + ":" + pad(t.getMinutes()); }
  function iso(ts) { try { return new Date(ts).toISOString(); } catch (e) { return ""; } }
  function newId() { idSeq += 1; return "m" + Date.now().toString(36) + "-" + idSeq; }
  function mq(query) { return !!(w.matchMedia && w.matchMedia(query).matches); }
  /* Mismo corte que css/chat.css: ventana anclada abajo y botón oculto. */
  function compact() { return mq("(max-width: 639px), (max-height: 540px)"); }
  function finePointer() { return mq("(hover: hover) and (pointer: fine)"); }
  function brandName() { return (MS.config && MS.config.brand && MS.config.brand.name) || "MattSUP"; }

  function waHref(text) {
    var c = MS.config && MS.config.contact;
    return c && c.whatsapp ? U.waLink(text) : "";
  }

  /* Solo esquemas de navegación corrientes: los enlaces pueden venir de datos. */
  function safeHref(value) {
    var href = clean(value).replace(/[\u0000-\u0020\u007f]+/g, "");
    if (!href) return "";
    var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
    if (scheme && !/^(?:https?|mailto|tel)$/i.test(scheme[1])) return "";
    return href;
  }

  /* ---- Mensajes: forma interna ------------------------------------------------
     { id, role, text, time, quickReplies, actions, products, error, retry }
     `trusted` distingue lo que crea este componente (o lee de su sesión) de lo
     que entrega el adaptador, que no puede marcar errores ni reintentos.       */
  function toMessage(raw, role, trusted) {
    if (typeof raw === "string") raw = { text: raw };
    if (!raw || typeof raw !== "object") return null;

    var time = Number(raw.time);
    var m = {
      id: trusted && raw.id ? String(raw.id) : newId(),
      role: role === "user" ? "user" : "bot",
      text: clean(raw.text),
      time: trusted && isFinite(time) && time > 0 ? time : Date.now(),
      quickReplies: [],
      actions: [],
      products: [],
      error: !!(trusted && raw.error),
      retry: null
    };

    if (m.role === "bot") {
      list(raw.quickReplies).forEach(function (q) {
        if (typeof q === "string") q = { label: q, value: q };
        var label = q && clean(q.label);
        if (label) m.quickReplies.push({ label: label, value: q.value == null ? label : String(q.value) });
      });
      list(raw.actions).forEach(function (a) {
        var label = a && clean(a.label);
        if (!label) return;
        if (a.retry) { if (trusted) m.actions.push({ label: label, retry: true }); return; }
        var href = safeHref(a.href);
        if (href) m.actions.push({ label: label, href: href });
      });
      list(raw.products).forEach(function (id) {
        if (id == null || id === "") return;
        id = String(id);
        if (m.products.indexOf(id) === -1) m.products.push(id);
      });
      if (m.error && raw.retry && typeof raw.retry === "object") {
        m.retry = {
          kind: raw.retry.kind === "greet" ? "greet" : "send",
          text: clean(raw.retry.text),
          quickReply: raw.retry.quickReply == null ? null : String(raw.retry.quickReply)
        };
      }
    }

    return m.text || m.products.length || m.actions.length ? m : null;
  }

  function byId(id) {
    for (var i = 0; i < state.messages.length; i++) if (state.messages[i].id === id) return state.messages[i];
    return null;
  }

  /* ---- Sesión ------------------------------------------------------------------ */
  function persist() {
    U.session.set(KEY, { v: 1, seen: state.seen, messages: state.messages.slice(-MAX_STORED) });
  }

  function restore() {
    var saved = U.session.get(KEY, null);
    var stored = Array.isArray(saved) ? saved : saved && Array.isArray(saved.messages) ? saved.messages : [];
    state.messages = stored.map(function (raw) {
      return toMessage(raw, raw && raw.role === "user" ? "user" : "bot", true);
    }).filter(Boolean).slice(-MAX_STORED);
    state.seen = !!(saved && saved.seen) || state.messages.length > 0;
  }

  /* ---- Plantillas ----------------------------------------------------------------- */
  function arrowDown() {
    /* El sprite no incluye «arrow-down»: se gira «arrow-right» mientras no exista. */
    var names = typeof MS.icon.names === "function" ? MS.icon.names() : [];
    return names.indexOf("arrow-down") > -1
      ? MS.icon("arrow-down", { size: "sm" })
      : MS.icon("arrow-right", { size: "sm", cls: "ms-chat__icon-down" });
  }

  function actionHtml(action) {
    if (action.retry) {
      return html`<button type="button" class="ms-btn ms-btn--secondary ms-btn--sm ms-chat__action" data-ms-chat-retry>${MS.icon("refresh", { size: "sm" })}<span>${action.label}</span></button>`;
    }
    var external = /^(?:https?:)?\/\//i.test(action.href);
    if (external) {
      var name = /(?:wa\.me|whatsapp\.com)/i.test(action.href) ? "whatsapp" : "external";
      return html`<a class="ms-btn ms-btn--secondary ms-btn--sm ms-chat__action" href="${action.href}" target="_blank" rel="noopener noreferrer">${MS.icon(name, { size: "sm" })}<span>${action.label}</span><span class="ms-sr-only"> (se abre en otra pestaña)</span></a>`;
    }
    return html`<a class="ms-btn ms-btn--secondary ms-btn--sm ms-chat__action" href="${action.href}"><span>${action.label}</span>${MS.icon("arrow-right", { size: "sm", cls: "ms-icon--nudge" })}</a>`;
  }

  function productHtml(p) {
    var media = MS.catalog.primaryMedia(p);
    var info = MS.catalog.availabilityInfo(p);
    var cta = "";
    if (MS.productSheet && typeof MS.productSheet.open === "function") {
      cta = html`<button type="button" class="ms-btn ms-btn--secondary ms-btn--sm ms-chat__product-cta" data-ms-chat-product="${p.id}" aria-label="${"Ver detalles de " + p.name}">Ver detalles</button>`;
    } else if (d.getElementById("catalogo")) {
      /* Sin ficha en esta página, la acción real disponible es ir al catálogo. */
      cta = html`<a class="ms-btn ms-btn--secondary ms-btn--sm ms-chat__product-cta" href="#catalogo">Ver en el catálogo</a>`;
    }
    return html`<li class="ms-surface ms-chat__product">
      ${media
        ? html`<span class="ms-photo ms-chat__thumb"><img src="${U.asset(media.src)}" alt="${media.alt || p.name}" width="56" height="56" loading="lazy" decoding="async"></span>`
        : html`<span class="ms-photo ms-photo--placeholder ms-chat__thumb" aria-hidden="true">${MS.icon("image")}</span>`}
      <div class="ms-chat__product-info">
        <p class="ms-chat__product-name">${p.shortName || p.name}</p>
        <p class="ms-price ms-chat__product-price">${U.priceHtml(p.price)}</p>
        ${info ? html`<span class="ms-status ms-status--${info.tone} ms-chat__product-status">${info.label}</span>` : ""}
      </div>
      ${cta}
    </li>`;
  }

  /* Tarjetas de los productos que existen en el catálogo cargado. Mientras el
     catálogo carga se muestra un esqueleto; si un id no existe, no se pinta.   */
  function productRows(ids) {
    var cat = MS.catalog;
    if (!cat || !ids.length) return [];
    var found = ids.map(function (id) { return cat.byId(id); }).filter(Boolean);
    if (found.length) return found.map(productHtml);
    if (cat.status === "loading") {
      return ids.slice(0, 3).map(function () {
        return html`<li class="ms-surface ms-chat__product" aria-hidden="true"><span class="ms-skeleton ms-chat__thumb"></span><span class="ms-chat__product-info"><span class="ms-skeleton ms-chat__line"></span><span class="ms-skeleton ms-chat__line ms-chat__line--short"></span></span></li>`;
      });
    }
    return [];
  }

  function messageHtml(m) {
    var stamp = clock(m.time);
    var rows = m.products.length ? productRows(m.products) : [];
    return html`<div class="ms-chat__msg ms-chat__msg--${m.role}${m.error ? " ms-chat__msg--error" : ""}" data-ms-chat-msg="${m.id}" data-role="${m.role}" data-stamp="${stamp}">
      <span class="ms-sr-only">${m.role === "user" ? "Tú:" : "Asistente:"}</span>
      ${m.text ? html`<div class="ms-chat__bubble">${m.error ? MS.icon("alert", { size: "sm" }) : ""}<p class="ms-chat__text">${m.text}</p></div>` : ""}
      ${m.products.length ? html`<ul class="ms-chat__products" aria-label="Productos" ${rows.length ? "" : "hidden"}>${rows}</ul>` : ""}
      ${m.actions.length ? html`<div class="ms-chat__actions">${m.actions.map(function (a) { return actionHtml(a); })}</div>` : ""}
      <time class="ms-chat__time" datetime="${iso(m.time)}">${stamp}</time>
    </div>`;
  }

  /* ---- Historial: pintado ----------------------------------------------------------- */
  function msgNodes() { return U.$$("[data-ms-chat-msg]", ui.log); }

  function nodeOf(id) {
    return msgNodes().filter(function (n) { return n.getAttribute("data-ms-chat-msg") === id; })[0] || null;
  }

  /* Mensajes seguidos del mismo autor y minuto forman un grupo: se acercan y
     solo el último muestra la hora.                                            */
  function regroup() {
    var nodes = msgNodes();
    nodes.forEach(function (node, i) {
      var next = nodes[i + 1];
      node.classList.toggle("is-continued", !!next &&
        next.getAttribute("data-role") === node.getAttribute("data-role") &&
        next.getAttribute("data-stamp") === node.getAttribute("data-stamp"));
    });
  }

  function trimDom() {
    var nodes = msgNodes();
    var extra = nodes.length - MAX_DOM;
    if (extra <= 0) return;
    var before = ui.log.scrollHeight;
    nodes.slice(0, extra).forEach(function (n) { ui.log.removeChild(n); });
    /* Quien está leyendo mensajes anteriores no debe notar el recorte. */
    if (!pinned) ui.log.scrollTop -= before - ui.log.scrollHeight;
  }

  function renderAll() {
    ui.log.innerHTML = String(html`${state.messages.map(function (m) { return messageHtml(m); })}`);
    regroup();
    renderQuick();
  }

  /* Las respuestas rápidas pertenecen solo al último mensaje del asistente. */
  function renderQuick() {
    if (!ui) return;
    var last = state.messages[state.messages.length - 1];
    var items = !pending && last && last.role === "bot" ? last.quickReplies : [];
    ui.quick.hidden = !items.length;
    ui.quick.innerHTML = String(html`${items.map(function (item, i) {
      return html`<button type="button" class="ms-chip ms-chat__chip" data-ms-chat-quick="${i}">${item.label}</button>`;
    })}`);
    ui.quick.scrollLeft = 0;
  }

  /* El catálogo puede terminar de cargar después de restaurar la conversación. */
  function refreshProducts() {
    if (!ui) return;
    var stick = pinned;
    U.$$(".ms-chat__products", ui.log).forEach(function (box) {
      var host = box.closest("[data-ms-chat-msg]");
      var m = host && byId(host.getAttribute("data-ms-chat-msg"));
      var rows = m ? productRows(m.products) : [];
      box.hidden = !rows.length;
      box.innerHTML = String(html`${rows}`);
    });
    if (isOpen && stick) ui.log.scrollTop = ui.log.scrollHeight;
  }

  /* ---- Historial: desplazamiento -------------------------------------------------------
     Regla: un mensaje nuevo lleva al final solo si es propio o si la persona
     ya estaba cerca del final; si está leyendo más arriba, se le avisa.         */
  function distance() { return ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight; }

  function showPill(on) { ui.jump.hidden = !on; }

  function toBottom(smooth) {
    pinned = true;
    showPill(false);
    var top = ui.log.scrollHeight;
    if (smooth && !U.reducedMotion() && typeof ui.log.scrollTo === "function") {
      /* Durante el recorrido suave la distancia al final es grande sin que la
         persona se haya movido: se ignora para no dar el aviso por error.      */
      autoUntil = Date.now() + 700;
      try { ui.log.scrollTo({ top: top, behavior: "smooth" }); return; } catch (e) { /* navegador sin opciones */ }
    }
    ui.log.scrollTop = top;
  }

  function follow(own) {
    if (!isOpen) return;
    if (own || pinned) toBottom(true);
    else showPill(true);
  }

  function onScroll() {
    if (distance() <= NEAR_PX) { pinned = true; showPill(false); }
    else if (Date.now() > autoUntil) pinned = false;
  }

  /* Rueda, dedo, teclado o barra: la persona toma el control del historial y
     el recorrido automático deja de tener prioridad.                          */
  function onUserScroll() { autoUntil = 0; }

  /* ---- Historial: altas y bajas ----------------------------------------------------------- */
  function push(m, order) {
    if (!m) return;
    state.messages.push(m);
    if (state.messages.length > MAX_DOM) state.messages.splice(0, state.messages.length - MAX_DOM);
    persist();
    if (!ui) return;

    var node = U.el(messageHtml(m));
    node.classList.add("is-new");
    if (order) node.style.setProperty("--ms-i", String(order));
    ui.log.insertBefore(node, ui.typing || null);
    regroup();
    trimDom();
    renderQuick();
    follow(m.role === "user");
    if (m.role === "bot" && !isOpen) setUnread(true);
  }

  function removeWhere(test) {
    var gone = state.messages.filter(test);
    if (!gone.length) return;
    state.messages = state.messages.filter(function (m) { return !test(m); });
    persist();
    if (!ui) return;
    gone.forEach(function (m) {
      var node = nodeOf(m.id);
      if (node) ui.log.removeChild(node);
    });
    regroup();
  }

  function showTyping() {
    if (!ui || ui.typing) return;
    ui.typing = U.el(html`<div class="ms-chat__msg ms-chat__msg--bot is-new" data-ms-chat-typing><div class="ms-chat__bubble ms-chat__bubble--typing"><span class="ms-chat__dot"></span><span class="ms-chat__dot"></span><span class="ms-chat__dot"></span><span class="ms-sr-only">Escribiendo…</span></div></div>`);
    ui.log.appendChild(ui.typing);
    if (isOpen && pinned) toBottom(true);
  }

  function hideTyping() {
    if (!ui || !ui.typing) return;
    if (ui.typing.parentNode) ui.typing.parentNode.removeChild(ui.typing);
    ui.typing = null;
  }

  /* ---- Conversación con el adaptador ---------------------------------------------------------- */
  function historyFor(req) {
    var turns = state.messages.filter(function (m) { return !m.error; });
    /* El mensaje en curso ya está en pantalla: no forma parte de los turnos anteriores. */
    var last = turns[turns.length - 1];
    if (req.kind === "send" && last && last.role === "user" && last.text === req.text) turns.pop();
    return turns.slice(-MAX_STORED).map(function (m) { return { role: m.role, text: m.text, time: m.time }; });
  }

  function errorMessage(req) {
    var wa = waHref("Hola, " + brandName() + ". Tengo una consulta.");
    var actions = [{ label: "Reintentar", retry: true }];
    if (wa) actions.push({ label: "Escribir por WhatsApp", href: wa });
    return toMessage({
      error: true,
      retry: { kind: req.kind, text: req.text || "", quickReply: req.quickReply },
      text: (req.kind === "greet" ? "No pude iniciar la conversación." : "No pude obtener una respuesta.") +
        " Puedes reintentar" + (wa ? " o escribirnos por WhatsApp." : "."),
      actions: actions
    }, "bot", true);
  }

  function request(req) {
    if (pending) return;
    var token = ++tokenSeq;
    var run;
    pending = { token: token, req: req, timer: 0 };
    showTyping();
    renderQuick();
    syncComposer();

    /* PUNTO DE INTEGRACIÓN: la respuesta viene siempre del adaptador activo
       (MattSUP.chatAdapter). Para conectar la lógica comercial existente:
       MattSUP.chat.setAdapter({ greet, send }).                              */
    try {
      var adapter = MS.chatAdapter;
      if (!adapter || typeof adapter.send !== "function") throw new Error("Chat sin adaptador");
      run = req.kind === "greet"
        ? (typeof adapter.greet === "function" ? adapter.greet() : [])
        : adapter.send(req.text, { history: historyFor(req), quickReply: req.quickReply == null ? null : req.quickReply });
      run = Promise.resolve(run);
    } catch (e) {
      run = Promise.reject(e);
    }

    /* El indicador «Escribiendo…» nunca queda colgado: sin respuesta, se avisa. */
    pending.timer = w.setTimeout(function () { settle(token, null, true); }, TIMEOUT_MS);
    run.then(
      function (result) { settle(token, result, false); },
      function () { settle(token, null, true); }
    );
  }

  function settle(token, result, failed) {
    if (!pending || pending.token !== token) return; // respuesta tardía: ya se avisó del fallo
    var req = pending.req;
    w.clearTimeout(pending.timer);
    pending = null;
    hideTyping();

    var replies = failed ? [] : [].concat(result == null ? [] : result)
      .map(function (raw) { return toMessage(raw, "bot", false); })
      .filter(Boolean);
    if (failed || (!replies.length && req.kind === "send")) replies = [errorMessage(req)];

    replies.forEach(function (m, i) { push(m, i); });
    renderQuick();
    syncComposer();
  }

  function send(text, quickValue) {
    text = clean(text).slice(0, MAX_CHARS);
    if (!text || pending) return false;
    /* Un aviso de error anterior deja de tener sentido al seguir conversando. */
    removeWhere(function (m) { return m.error; });
    push(toMessage({ text: text }, "user", true));
    request({ kind: "send", text: text, quickReply: quickValue == null ? null : quickValue });
    return true;
  }

  function retry(id) {
    var m = byId(id);
    if (pending || !m || !m.retry) return;
    var req = m.retry;
    removeWhere(function (x) { return x.id === id; });
    request({ kind: req.kind, text: req.text, quickReply: req.quickReply });
  }

  /* ---- Redactor -------------------------------------------------------------------------------- */
  /* Crece hasta el tope definido en CSS (4 líneas) y luego se desplaza por dentro. */
  function growInput() {
    if (!ui || !isOpen) return;
    var field = ui.input;
    var stick = pinned;
    var before = field.offsetHeight;
    field.style.height = "auto";
    var max = parseFloat(w.getComputedStyle(field).maxHeight) || 116;
    var full = field.scrollHeight + (field.offsetHeight - field.clientHeight);
    field.style.height = Math.min(full, max) + "px";
    field.classList.toggle("is-scroll", full > max + 1);
    /* Al crecer el campo, el historial cede alto: quien estaba al final sigue
       al final (sin cortar un recorrido suave que ya va hacia allí).          */
    if (stick && field.offsetHeight !== before && Date.now() > autoUntil) ui.log.scrollTop = ui.log.scrollHeight;
  }

  function syncComposer() {
    if (!ui) return;
    var value = ui.input.value;
    var busy = !!pending;
    ui.send.disabled = !busy && !value.trim();
    ui.send.classList.toggle("is-loading", busy);
    if (busy) ui.send.setAttribute("aria-busy", "true");
    else ui.send.removeAttribute("aria-busy");

    var near = value.length >= COUNTER_FROM;
    ui.count.hidden = !near;
    ui.count.textContent = near ? value.length + "/" + MAX_CHARS : "";
    ui.count.classList.toggle("is-limit", value.length >= MAX_CHARS);

    if (value.length >= MAX_CHARS && !limitTold) {
      limitTold = true;
      ui.status.textContent = "Llegaste al límite de " + MAX_CHARS + " caracteres.";
    } else if (value.length < MAX_CHARS && limitTold) {
      limitTold = false;
      ui.status.textContent = "";
    }
  }

  function onInput() {
    if (ui.input.value.length > MAX_CHARS) ui.input.value = ui.input.value.slice(0, MAX_CHARS);
    growInput();
    syncComposer();
  }

  function submit() {
    if (pending || !send(ui.input.value)) return;
    ui.input.value = "";
    onInput();
  }

  /* ---- Botón flotante --------------------------------------------------------------------------- */
  function syncFab() {
    ui.fab.setAttribute("aria-expanded", isOpen ? "true" : "false");
    ui.fab.setAttribute("aria-label", isOpen ? "Cerrar chat" : unread ? "Abrir chat, hay mensajes nuevos" : "Abrir chat");
    ui.dot.hidden = !unread;
  }

  function setUnread(on) {
    unread = !!on;
    if (ui) syncFab();
  }

  /* ---- Teclado en pantalla ------------------------------------------------------------------------
     dvh no descuenta el teclado en iOS ni en Chrome para Android. Con la
     ventana abierta se mide el área realmente visible y se pasa a CSS para
     que la ventana quede completa por encima del teclado.                      */
  function syncViewport() {
    vvFrame = 0;
    var vv = w.visualViewport;
    if (!vv || !ui) return;
    var gap = Math.round(w.innerHeight - vv.height - vv.offsetTop);
    /* Con zoom de pellizco el área visible también se reduce: no es el teclado. */
    var on = isOpen && gap > 120 && Math.abs((vv.scale || 1) - 1) < 0.02;
    if (on) {
      ui.win.style.setProperty("--ms-chat-kb", gap + "px");
      ui.win.style.setProperty("--ms-chat-vh", Math.round(vv.height) + "px");
    } else {
      ui.win.style.removeProperty("--ms-chat-kb");
      ui.win.style.removeProperty("--ms-chat-vh");
    }
    ui.win.classList.toggle("is-kb", on);
  }

  function onViewport() {
    if (!vvFrame) vvFrame = w.requestAnimationFrame(syncViewport);
  }

  function watchViewport(on) {
    var vv = w.visualViewport;
    if (!vv) return;
    var method = on ? "addEventListener" : "removeEventListener";
    vv[method]("resize", onViewport);
    vv[method]("scroll", onViewport);
    onViewport();
  }

  /* ---- Abrir y cerrar ------------------------------------------------------------------------------ */
  /* Con ratón y teclado físico el foco va al campo de texto; en pantallas
     táctiles se queda en la ventana para no abrir el teclado en pantalla sin
     que la persona lo pida.                                                    */
  function focusHome() {
    var target = finePointer() ? ui.input : ui.win;
    try { target.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
  }

  function open() {
    init();
    if (!ui || isOpen) return;
    isOpen = true;
    unread = false;
    w.clearTimeout(hideTimer);

    ui.win.hidden = false;
    void ui.win.offsetWidth; // primer fotograma: sin esto la transición no arranca
    ui.win.classList.add("is-open");
    ui.fab.classList.remove("is-fresh");
    syncFab();
    if (!state.seen) { state.seen = true; persist(); }

    watchViewport(true);
    growInput();
    toBottom(false);

    if (!state.messages.length && !pending) request({ kind: "greet" });
    w.setTimeout(function () { if (isOpen) focusHome(); }, 60);
    MS.bus.emit("chat:open");
  }

  function close(opts) {
    if (!ui || !isOpen) return;
    isOpen = false;
    ui.win.classList.remove("is-open");
    syncFab();
    watchViewport(false);
    /* Al volver a mostrarse, una animación de entrada pendiente se repetiría. */
    U.$$(".is-new", ui.log).forEach(function (n) { n.classList.remove("is-new"); });
    hideTimer = w.setTimeout(function () {
      if (!isOpen) ui.win.hidden = true;
    }, U.reducedMotion() ? 0 : CLOSE_MS);

    /* El foco vuelve al botón solo si estaba dentro del chat (o en ningún sitio). */
    var active = d.activeElement;
    var inside = !active || active === d.body || ui.win.contains(active);
    if (inside && !(opts && opts.focus === false)) {
      try { ui.fab.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
    }
    MS.bus.emit("chat:close");
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  function setAdapter(adapter) {
    if (!adapter || typeof adapter.send !== "function") {
      if (w.console) console.warn("[MattSUP] chat.setAdapter: el adaptador necesita send(texto, contexto).");
      return false;
    }
    MS.chatAdapter = adapter;
    return true;
  }

  /* ---- Eventos de la ventana ------------------------------------------------------------------------- */
  function onClick(e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var hit;

    if (target.closest("[data-ms-chat-close]")) { close(); return; }

    if ((hit = target.closest("[data-ms-chat-quick]"))) {
      var last = state.messages[state.messages.length - 1];
      var item = last && last.quickReplies[Number(hit.getAttribute("data-ms-chat-quick"))];
      /* El chip pulsado desaparece con la fila: el foco no puede quedarse en él. */
      if (item && send(item.label, item.value)) focusHome();
      return;
    }

    if ((hit = target.closest("[data-ms-chat-retry]"))) {
      var host = hit.closest("[data-ms-chat-msg]");
      if (host && !pending) {
        retry(host.getAttribute("data-ms-chat-msg"));
        focusHome();
      }
      return;
    }

    if ((hit = target.closest("[data-ms-chat-product]"))) {
      if (MS.productSheet && typeof MS.productSheet.open === "function") {
        MS.productSheet.open(hit.getAttribute("data-ms-chat-product"), { trigger: hit });
      }
      return;
    }

    if (target.closest("[data-ms-chat-jump]")) {
      toBottom(true);
      try { ui.log.focus({ preventScroll: true }); } catch (err) { /* sin foco */ }
      return;
    }

    /* Un enlace a una sección de la página queda tapado por la ventana en
       pantallas pequeñas: se cierra para que el destino se vea.               */
    hit = target.closest("a[href]");
    if (hit && (hit.getAttribute("href") || "").charAt(0) === "#" && compact()) close({ focus: false });
  }

  function onKeydown(e) {
    if (e.key === "Escape") {
      /* Con un panel modal abierto, Escape le pertenece a MattSUP.overlay. */
      if (MS.overlay && typeof MS.overlay.count === "function" && MS.overlay.count() > 0) return;
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Enter" && e.target === ui.input && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit();
    }
  }

  /* La fila de respuestas rápidas se desplaza en horizontal: con ratón, la
     rueda vertical la mueve.                                                   */
  function onQuickWheel(e) {
    var row = ui.quick;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY;
  }

  /* ---- Construcción ------------------------------------------------------------------------------------ */
  function build() {
    ["ms-chat", "ms-chat-fab"].forEach(function (id) {
      var old = d.getElementById(id);
      if (old && old.parentNode) old.parentNode.removeChild(old);
    });

    var brand = brandName();
    var wa = waHref("Hola, " + brand + ". Tengo una consulta.");

    var fab = U.el(html`<button type="button" class="ms-chat-fab${state.seen ? "" : " is-fresh"}" id="ms-chat-fab" aria-label="Abrir chat" aria-expanded="false" aria-controls="ms-chat" aria-haspopup="dialog">
      <span class="ms-chat-fab__ring" aria-hidden="true"></span>
      <span class="ms-chat-fab__icon ms-chat-fab__icon--chat">${MS.icon("chat", { size: "lg" })}</span>
      <span class="ms-chat-fab__icon ms-chat-fab__icon--close">${MS.icon("close", { size: "lg" })}</span>
      <span class="ms-chat-fab__dot" aria-hidden="true" hidden></span>
    </button>`);

    var win = U.el(html`<section class="ms-chat" id="ms-chat" role="dialog" aria-label="${"Chat de " + brand}" tabindex="-1" hidden>
      <header class="ms-chat__head">
        <span class="ms-chat__mark" aria-hidden="true">${MS.icon("sparkle")}</span>
        <div class="ms-chat__id">
          <h2 class="ms-chat__name">${brand}</h2>
          <p class="ms-chat__role">Asistente de la tienda · respuestas automáticas</p>
        </div>
        <div class="ms-chat__tools">
          ${wa ? html`<a class="ms-icon-btn ms-icon-btn--plain" href="${wa}" target="_blank" rel="noopener noreferrer" aria-label="Continuar por WhatsApp">${MS.icon("whatsapp")}</a>` : ""}
          <button type="button" class="ms-icon-btn ms-icon-btn--plain" data-ms-chat-close aria-label="Cerrar chat">${MS.icon("close")}</button>
        </div>
      </header>
      <div class="ms-chat__body">
        <div class="ms-chat__log" role="log" aria-live="polite" aria-label="Conversación" tabindex="0"></div>
        <button type="button" class="ms-chat__new" data-ms-chat-jump hidden>${arrowDown()}<span>Nuevos mensajes</span></button>
      </div>
      <div class="ms-chat__quick" role="group" aria-label="Respuestas sugeridas" hidden></div>
      <form class="ms-chat__composer" novalidate>
        <textarea class="ms-textarea ms-chat__input" id="ms-chat-input" rows="1" maxlength="${MAX_CHARS}" aria-label="Escribe tu mensaje" placeholder="Escribe tu mensaje…" enterkeyhint="send" autocomplete="off"></textarea>
        <span class="ms-chat__count ms-num" aria-hidden="true" hidden></span>
        <button type="submit" class="ms-btn ms-btn--primary ms-chat__send" aria-label="Enviar mensaje" disabled>${MS.icon("send")}</button>
        <span class="ms-sr-only" role="status" data-ms-chat-status></span>
      </form>
    </section>`);

    ui = {
      fab: fab,
      win: win,
      dot: U.$(".ms-chat-fab__dot", fab),
      log: U.$(".ms-chat__log", win),
      jump: U.$("[data-ms-chat-jump]", win),
      quick: U.$(".ms-chat__quick", win),
      form: U.$(".ms-chat__composer", win),
      input: U.$(".ms-chat__input", win),
      count: U.$(".ms-chat__count", win),
      send: U.$(".ms-chat__send", win),
      status: U.$("[data-ms-chat-status]", win),
      typing: null
    };

    fab.addEventListener("click", function () { toggle(); });
    win.addEventListener("click", onClick);
    win.addEventListener("keydown", onKeydown);
    ui.form.addEventListener("submit", function (e) { e.preventDefault(); submit(); });
    ui.input.addEventListener("input", onInput);
    ui.log.addEventListener("scroll", onScroll, { passive: true });
    ["wheel", "touchstart", "pointerdown", "keydown"].forEach(function (type) {
      ui.log.addEventListener(type, onUserScroll, { passive: true });
    });
    ui.quick.addEventListener("wheel", onQuickWheel, { passive: false });
    /* Si el botón de enviar se llevara el foco, en móvil se cerraría el teclado. */
    ui.send.addEventListener("mousedown", function (e) { e.preventDefault(); });
    /* Terminada la entrada de un mensaje se retira la clase para que no se
       repita cada vez que la ventana vuelve a mostrarse.                       */
    ui.log.addEventListener("animationend", function (e) {
      if (e.target && e.target.classList) e.target.classList.remove("is-new");
    });
    /* Si el historial cambia de alto (respuestas rápidas, redactor, teclado)
       y la persona estaba al final, sigue al final.                            */
    if ("ResizeObserver" in w) {
      new w.ResizeObserver(function () {
        if (isOpen && pinned && Date.now() > autoUntil) ui.log.scrollTop = ui.log.scrollHeight;
      }).observe(ui.log);
    }

    d.body.appendChild(fab);
    d.body.appendChild(win);
    renderAll();
    syncComposer();
  }

  function init() {
    if (inited || !d.body) return;
    inited = true;
    restore();
    build();

    d.addEventListener("click", function (e) {
      var trigger = e.target && e.target.closest ? e.target.closest("[data-ms-chat-open]") : null;
      if (!trigger) return;
      e.preventDefault();
      open();
    });
    MS.bus.on("catalog:status", refreshProducts);
  }

  MS.chat = {
    open: function () { open(); },
    close: function () { close(); },
    toggle: function () { toggle(); },
    isOpen: function () { return isOpen; },
    setAdapter: setAdapter
  };

  MS.register("chat", { init: init });
})(window, document);
