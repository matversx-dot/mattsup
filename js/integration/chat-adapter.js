/* ==========================================================================
   MattSUP · Adaptador del chat comercial
   --------------------------------------------------------------------------
   PUNTO DE INTEGRACIÓN: sustituir por la lógica comercial existente con
     MattSUP.chat.setAdapter({ greet, send });
   (o definiendo MattSUP.chatAdapter antes de cargar este archivo).

   Contrato que consume js/components/chat.js
   ------------------------------------------
     greet() → Promise<Mensaje[]>
       Mensajes que se muestran la primera vez que se abre el chat, cuando la
       sesión todavía no tiene historial.

     send(texto, contexto) → Promise<Mensaje[]>
       Respuestas del asistente a un mensaje del cliente.
         contexto = {
           history:    [{ role: "user" | "bot", text, time }],  // turnos anteriores
           quickReply: valor de la respuesta rápida pulsada, o null
         }

     Mensaje = {
       text:         string,                 // texto plano; respeta saltos de línea
       quickReplies: [{ label, value }],     // opcional
       actions:      [{ label, href }],      // opcional; enlaces (https, mailto, tel, #ancla)
       products:     [idDeProducto, …]       // opcional; ids de MattSUP.catalog
     }

     Si la promesa se rechaza o no responde a tiempo, el chat muestra un aviso
     con «Reintentar» y el acceso a WhatsApp. Nunca inventa una respuesta.

   Adaptador LOCAL DE REFERENCIA (el de este archivo)
   --------------------------------------------------
   No está conectado a ningún backend ni lo aparenta: no crea pedidos, no
   registra incidencias y no avisa a nadie del equipo. Responde por palabras
   clave y solo con lo que ya existe en MattSUP.config, window.CHAT_KB y
   MattSUP.catalog. Lo que no está ahí se deriva a una persona por WhatsApp.
   Tono (CHAT_KB.tone): respetuoso, profesional, respuestas cortas y, como
   mucho, un emoji por mensaje.
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;

  /* Pausa artificial para que el indicador «Escribiendo…» llegue a verse. */
  var DELAY_MIN = 500;
  var DELAY_MAX = 900;
  var CATALOG_WAIT = 2500;

  /* ---- Acceso a los datos de la tienda ------------------------------------- */
  function cfg() { return MS.config || {}; }
  function kb() { return w.CHAT_KB || {}; }
  function policy(name) { return (cfg().policies || {})[name]; }
  function brand() { return (cfg().brand && cfg().brand.name) || "MattSUP"; }
  function enabled(list) {
    return (Array.isArray(list) ? list : []).filter(function (item) { return item && item.enabled === true; });
  }
  function labelOf(item) { return item.label; }

  /* ---- Texto ------------------------------------------------------------------ */
  /* Minúsculas, sin tildes ni signos: «¿Envían a Lima?» → "envian a lima". */
  function norm(value) {
    var s = String(value == null ? "" : value).toLowerCase();
    if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return s.replace(/[^a-z0-9]+/g, " ").trim();
  }

  /* Coincidencia por inicio de palabra: "pago" encuentra «pagos» pero no
     «apago». Una clave terminada en espacio exige la palabra completa.
     `q` siempre llega con un espacio al inicio y otro al final.             */
  function has(q, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] && q.indexOf(" " + keys[i]) > -1) return true;
    }
    return false;
  }

  /* ["A", "B", "C"] → "A, B y C" */
  function names(list) {
    if (list.length < 2) return list[0] || "";
    return list.slice(0, -1).join(", ") + " y " + list[list.length - 1];
  }

  function message(text, extra) {
    extra = extra || {};
    return {
      text: text,
      quickReplies: extra.quickReplies || [],
      actions: extra.actions || [],
      products: extra.products || []
    };
  }

  /* ---- Respuestas rápidas ------------------------------------------------------ */
  var QUICK = [
    { label: "Ver productos", value: "productos" },
    { label: "Formas de pago", value: "pagos" },
    { label: "Entregas", value: "entregas" },
    { label: "Hablar con una persona", value: "persona" }
  ];

  function quick(except) {
    return QUICK.filter(function (item) { return item.value !== except; })
      .map(function (item) { return { label: item.label, value: item.value }; });
  }

  /* ---- Contacto humano ----------------------------------------------------------- */
  function contact() {
    var c = cfg().contact || {};
    return { link: !!c.whatsapp, display: c.whatsappDisplay || c.whatsapp || kb().humanContact || "" };
  }

  function waActions(prefill) {
    return contact().link ? [{ label: "Escribir por WhatsApp", href: U.waLink(prefill) }] : [];
  }

  function humanMessage(lead, prefill) {
    var who = contact();
    var text = lead ? lead + " " : "";
    if (who.link) {
      text += "Escríbenos por WhatsApp" + (who.display ? " al " + who.display : "") + " y te atiende una persona del equipo.";
    } else if (who.display) {
      text += "Puedes comunicarte con el equipo al " + who.display + ".";
    } else {
      text += "Por ahora no tengo un canal de contacto para compartirte.";
    }
    return message(text, { actions: waActions(prefill || "Hola, " + brand() + ". Quiero hablar con una persona del equipo.") });
  }

  /* ---- Palabras clave (ya normalizadas: sin tildes ni mayúsculas) ---------------- */
  var K = {
    damage: ["danad", "dano", "roto", "rota", "garantia", "falla", "fallo", "defect", "malogr", "no funciona", "no prende", "no enciende"],
    incomplete: ["incomplet", "falt"],
    cancellation: ["cancel", "devol", "devuel", "reembols", "anul"],
    human: ["asesor", "persona ", "personas ", "humano", "hablar con", "alguien", "agente", "vendedor"],
    contact: ["whatsapp", "wsp", "wasap", "numero", "telefono", "celular", "contacto", "llamar"],
    payment: ["pago", "paga", "pague", "yape", "plin", "tarjeta", "transferencia", "deposito", "efectivo"],
    time: ["demora", "tarda", "tiempo", "cuando llega", "cuando me llega", "cuando llegaria", "plazo", "cuantos dias", "cuantas horas", "mismo dia"],
    store: ["tienda fisica", "local ", "locales ", "direccion", "donde estan", "donde quedan", "donde se ubican", "donde se encuentran", "ubicados", "ubicacion", "showroom"],
    deliverySpecific: ["shalom", "contraentrega", "contra entrega", "provincia", "lima ", "agencia", "recojo", "recoger", "domicilio"],
    deliveryGeneric: ["entrega", "envi", "delivery", "despach"],
    outsideLima: ["provincia", "fuera de lima", "otra ciudad", "otro departamento"],
    catalog: ["catalogo", "producto", "que venden", "que tienen", "que ofrecen"],
    buy: ["compr"],
    price: ["precio", "cuanto cuesta", "cuanto vale", "cuanto esta", "cuanto sale", "cuesta", "costo"],
    greeting: ["hola", "buenas", "buenos dias", "buen dia", "que tal"],
    thanks: ["gracias"],
    ack: ["ok ", "okay ", "listo ", "perfecto ", "genial ", "dale ", "entendido "]
  };

  /* Palabras propias de la configuración, para reconocer métodos y modalidades
     que se añadan después sin tocar este archivo.                               */
  function wordsOf(text, min) {
    return norm(text).split(" ").filter(function (t) { return t.length >= min; });
  }
  function paymentWords(p) { return [norm(p.id)].concat(wordsOf(p.label, 4)); }
  function deliveryWords() {
    var out = [];
    enabled(cfg().delivery).forEach(function (m) { out = out.concat(wordsOf(m.label, 6)); });
    (cfg().limaDistricts || []).forEach(function (name) { out.push(norm(name) + " "); });
    return out;
  }

  /* ---- Temas ------------------------------------------------------------------------ */
  function paymentMessage(q) {
    var all = (cfg().payments || []).filter(Boolean);
    var on = enabled(all);
    if (!on.length) return humanMessage("Las formas de pago las confirma una persona del equipo.");

    var askedOff = all.filter(function (p) { return p.enabled !== true && has(q, paymentWords(p)); });
    var available = names(on.map(labelOf));
    var lines = [];

    if (askedOff.length) {
      lines.push(
        names(askedOff.map(labelOf)) + (askedOff.length > 1 ? " no están disponibles" : " no está disponible") + " por ahora. " +
        (on.length > 1 ? "Los métodos habilitados son " : "El método habilitado es ") + available + "."
      );
    } else {
      lines.push((on.length > 1 ? "Puedes pagar con " : "Por ahora puedes pagar con ") + available + ".");
    }
    on.forEach(function (p) {
      if (p.detail) lines.push(on.length > 1 ? "• " + p.label + ": " + p.detail : p.detail);
    });
    return message(lines.join("\n"), { quickReplies: quick("pagos") });
  }

  /* Importe solo cuando el sistema lo conoce; si no, la nota de la modalidad. */
  function costText(mode) {
    if (typeof mode.cost === "number" && isFinite(mode.cost)) return "Costo: " + U.money(mode.cost) + ".";
    return mode.costNote || "";
  }

  function deliveryMessage(q) {
    var on = enabled(cfg().delivery);
    if (!on.length) return humanMessage("Las modalidades de entrega las confirma una persona del equipo.");

    var lines = [on.length > 1 ? "Estas son las modalidades de entrega:" : "Esta es la modalidad de entrega:"];
    on.forEach(function (mode) {
      var detail = [mode.summary, costText(mode)].filter(Boolean).join(" ");
      lines.push("• " + mode.label + (detail ? ": " + detail : ""));
    });

    var actions = [];
    if (has(q, K.outsideLima)) {
      lines.push("La cobertura para tu ciudad la confirma una persona del equipo.");
      actions = waActions("Hola, " + brand() + ". Quiero consultar por un envío fuera de Lima.");
    }
    return message(lines.join("\n"), { actions: actions, quickReplies: quick("entregas") });
  }

  function timeMessage() {
    var text = policy("deliveryTime");
    if (!text) return humanMessage("El plazo de entrega lo confirma una persona del equipo.");
    return message(text, { quickReplies: quick() });
  }

  function storeMessage() {
    var store = policy("physicalStore");
    if (typeof store === "string" && store.trim()) return message(store.trim(), { quickReplies: quick() });
    if (store === false) {
      var modes = enabled(cfg().delivery).map(labelOf);
      var text = brand() + " no tiene tienda física.";
      if (modes.length) text += "\nLas entregas se coordinan así: " + names(modes) + ".";
      return message(text, { quickReplies: quick() });
    }
    return humanMessage("La dirección la confirma una persona del equipo.");
  }

  function damageMessage() {
    var lines = [policy("damage"), policy("inspection")].filter(Boolean);
    if (!lines.length) return humanMessage("Ese caso lo revisa una persona del equipo.");
    return message(lines.join("\n"), { actions: waActions("Hola, " + brand() + ". Quiero reportar un problema con mi producto.") });
  }

  function cancellationMessage() {
    var text = policy("cancellation");
    if (!text) return humanMessage("Las cancelaciones las revisa una persona del equipo.");
    return message(text, { actions: waActions("Hola, " + brand() + ". Quiero consultar por la cancelación de un pedido.") });
  }

  /* CHAT_KB.incompleteOrder: registrar la incidencia y gestionarla, sin darla
     por resuelta. Este chat no registra nada: deriva a una persona.            */
  function incompleteMessage() {
    var who = contact();
    var text = "Lamento lo ocurrido. Un pedido incompleto se registra como incidencia y lo gestiona una persona del equipo; desde este chat no puedo darlo por resuelto.";
    if (who.link) text += "\nEscríbenos por WhatsApp con tu nombre y el detalle de lo que faltó.";
    else if (who.display) text += "\nComunícate con el equipo al " + who.display + " con tu nombre y el detalle de lo que faltó.";
    return message(text, { actions: waActions("Hola, " + brand() + ". Mi pedido llegó incompleto.") });
  }

  /* ---- Productos ------------------------------------------------------------------------ */
  var STOP = ["del", "los", "las", "una", "uno", "con", "sin", "para", "por", "que"];

  function stem(token) {
    return token.length > 3 && token.charAt(token.length - 1) === "s" ? token.slice(0, -1) : token;
  }

  function tokens(text) {
    return norm(text).split(" ").map(stem).filter(function (t) {
      return t.length >= 3 && !/^\d+$/.test(t) && STOP.indexOf(t) === -1;
    });
  }

  function catalogProducts() {
    return MS.catalog && typeof MS.catalog.all === "function" ? MS.catalog.all() : [];
  }

  /* Productos cuyo nombre o categoría aparece en la pregunta; se quedan los de
     mayor coincidencia («tira led» → la tira, no todo lo que lleve LED).       */
  function matchProducts(q) {
    var words = tokens(q);
    if (!words.length) return [];
    var best = 0;
    var scored = [];
    catalogProducts().forEach(function (p) {
      var own = tokens([p.name, p.shortName, p.category].join(" "));
      var score = 0;
      words.forEach(function (word, i) {
        if (words.indexOf(word) === i && own.indexOf(word) > -1) score += 1;
      });
      if (!score) return;
      scored.push({ id: p.id, score: score });
      if (score > best) best = score;
    });
    return scored.filter(function (s) { return s.score === best; }).map(function (s) { return s.id; });
  }

  function productsMessage(ids, intent) {
    var all = catalogProducts();
    if (!all.length) {
      return message("El catálogo no está disponible en este momento. Inténtalo de nuevo en un momento.", {
        actions: waActions("Hola, " + brand() + ". Quiero consultar por sus productos."),
        quickReplies: quick("productos")
      });
    }

    var specific = ids.length > 0;
    var list = specific ? ids : all.map(function (p) { return p.id; });
    var text;
    if (intent.buy) {
      text = "Para comprar, abre el producto que te interesa y pulsa «Comprar»: ahí eliges la entrega y la forma de pago.";
    } else if (specific && intent.price && list.length === 1) {
      var p = MS.catalog.byId(list[0]);
      text = "El precio de " + (p.shortName || p.name) + " es " + U.money(p.price) + ".";
    } else if (specific) {
      text = "Esto es lo que encontré en el catálogo:";
    } else {
      text = "Este es el catálogo de " + brand() + " 👇";
    }
    return message(text, { products: list, quickReplies: quick("productos") });
  }

  /* ---- Mensajes generales ------------------------------------------------------------------ */
  function welcome() {
    return message(
      "¡Hola! 👋 Soy el asistente automático de " + brand() + ". Te cuento sobre productos, formas de pago y entregas. ¿En qué te ayudo?",
      { quickReplies: quick() }
    );
  }

  function fallback() {
    return message("Ese dato no lo tengo aquí: lo confirma una persona del equipo.", {
      actions: waActions("Hola, " + brand() + ". Tengo una consulta."),
      quickReplies: quick("persona")
    });
  }

  /* ---- Enrutado ------------------------------------------------------------------------------ */
  function answer(text, context) {
    var q = " " + norm(text) + " ";
    q = q.replace(/ hacen? falta /g, " "); // «hace falta» no es un pedido incompleto

    switch (context && context.quickReply) {
      case "productos": return [productsMessage([], {})];
      case "pagos": return [paymentMessage(q)];
      case "entregas": return [deliveryMessage(q)];
      case "persona": return [humanMessage()];
    }

    /* Incidencias y petición de una persona: una sola respuesta, sin mezclar temas. */
    if (has(q, K.damage)) return [damageMessage()];
    if (has(q, K.incomplete)) return [incompleteMessage()];
    if (has(q, K.cancellation)) return [cancellationMessage()];
    if (has(q, K.human)) return [humanMessage()];

    var payments = (cfg().payments || []).filter(Boolean);
    var isPayment = has(q, K.payment) || payments.some(function (p) { return has(q, paymentWords(p)); });
    var isTime = has(q, K.time);
    var isStore = has(q, K.store);
    var isSpecificDelivery = has(q, K.deliverySpecific) || has(q, deliveryWords());
    var isDelivery = isSpecificDelivery || has(q, K.deliveryGeneric);
    var intent = { buy: has(q, K.buy), price: has(q, K.price) };
    var ids = matchProducts(q);

    var out = [];
    if (isPayment) out.push(paymentMessage(q));
    if (isTime) out.push(timeMessage());
    /* La respuesta de tienda física ya nombra las entregas; y «¿cuánto tarda
       la entrega?» pregunta por el plazo, no por las modalidades.             */
    if (isStore) out.push(storeMessage());
    else if (isDelivery && (isSpecificDelivery || !isTime)) out.push(deliveryMessage(q));
    /* «¿Cuánto cuesta el envío?» no pide el catálogo: los productos solo se
       añaden a otro tema cuando la pregunta nombra uno.                       */
    if (ids.length || (!out.length && (has(q, K.catalog) || intent.buy || intent.price))) {
      out.push(productsMessage(ids, intent));
    }

    if (!out.length) {
      if (has(q, K.contact)) return [humanMessage()];
      if (has(q, K.thanks)) return [message("Con gusto 🙌 Si necesitas algo más, escríbeme por aquí.", { quickReplies: quick() })];
      if (has(q, K.greeting)) return [welcome()];
      if (has(q, K.ack) && q.trim().split(" ").length <= 3) {
        return [message("Listo. Si necesitas algo más, escríbeme por aquí.", { quickReplies: quick() })];
      }
      return [fallback()];
    }

    /* Como mucho dos mensajes seguidos; las respuestas rápidas van en el último. */
    out = out.slice(0, 2);
    out.forEach(function (m, i) { if (i < out.length - 1) m.quickReplies = []; });
    return out;
  }

  /* ---- Tiempos --------------------------------------------------------------------------------- */
  function pause() {
    var ms = DELAY_MIN + Math.round(Math.random() * (DELAY_MAX - DELAY_MIN));
    return new Promise(function (resolve) { w.setTimeout(resolve, ms); });
  }

  /* Los productos se reconocen por su nombre: si el catálogo aún está cargando
     se le da un margen breve, sin dejar la conversación esperando.             */
  function catalogSettled() {
    var c = MS.catalog;
    if (!c || typeof c.load !== "function" || c.status === "ready" || c.status === "error") return Promise.resolve();
    var limit = new Promise(function (resolve) { w.setTimeout(resolve, CATALOG_WAIT); });
    var load;
    try { load = Promise.resolve(c.load()); } catch (e) { load = Promise.resolve(); }
    return Promise.race([load, limit]).then(function () {}, function () {});
  }

  var localAdapter = {
    name: "local-reference",
    isReference: true,

    greet: function () {
      return pause().then(function () { return [welcome()]; });
    },

    send: function (text, context) {
      return Promise.all([pause(), catalogSettled()]).then(function () {
        return answer(text, context || {});
      });
    }
  };

  if (!MS.chatAdapter) MS.chatAdapter = localAdapter;
})(window);
