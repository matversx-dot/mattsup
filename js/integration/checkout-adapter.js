/* ==========================================================================
   MattSUP · Adaptador de pedidos
   --------------------------------------------------------------------------
   PUNTO DE INTEGRACIÓN — envío del pedido, costo de envío y agencias Shalom.

   El panel de confirmación de compra (js/components/checkout.js) no sabe cómo
   se registra un pedido: se lo pide al adaptador activo, MattSUP.checkoutAdapter,
   y muestra exactamente lo que este responde. Nunca da un pedido por
   registrado por su cuenta.

   Este archivo se carga ANTES que checkout.js y deja activo el adaptador por
   defecto, que reproduce el cierre de compra que la tienda publicada ya usa
   (no es un sistema de pedidos nuevo): redacta el pedido y lo entrega al
   WhatsApp de MattSUP para que una persona lo confirme.

   Cómo conectar el sistema real
     · Antes de cargar checkout.js:   MattSUP.checkoutAdapter = miAdaptador;
     · En cualquier momento después:  MattSUP.checkout.setAdapter(miAdaptador);

   Contrato del adaptador
   ----------------------
   submit(order) → Promise                                        (obligatorio)
     Resuelve con UNA de estas dos respuestas:
       { status: "confirmed", orderId, message }
           El backend registró el pedido. El panel muestra «Pedido registrado»,
           el código (orderId) si viene y el texto de message, y vacía el carrito.
       { status: "handoff", channel: "whatsapp", url, message }
           El pedido pasa a un canal atendido por una persona. El panel lo
           muestra como paso pendiente (no como compra confirmada), enlaza a
           url (http o https) y enseña message para que el cliente lo copie.
     Rechaza con un Error cuyo message está en español y puede leerlo el
     cliente. Ante un rechazo o una respuesta distinta de las dos anteriores,
     el panel se queda en la revisión, muestra el error y permite reintentar;
     el carrito no se toca.
     La promesa SIEMPRE debe resolverse o rechazarse: el panel queda bloqueado
     mientras espera, así que el límite de tiempo lo pone el adaptador.

   quoteDelivery(order) → Promise<{ cost, note }>                    (opcional)
     cost: importe del envío en soles, o null si todavía no se conoce.
     note: texto breve que acompaña al dato (se muestra junto a «Envío»).
     Si existe, el panel lo llama al llegar a la revisión y cada vez que cambia
     el pedido. Si falla, se muestra «Se confirma antes de pagar».

   getShalomAgencies(query) → Promise<[{ id, name, address, city }]>  (opcional)
     Busca agencias Shalom por ciudad o nombre. Si existe, el campo de agencia
     se convierte en un buscador con resultados para elegir. Si no existe, el
     cliente escribe la agencia y MattSUP la valida antes del envío. El
     frontend nunca trae una lista de agencias propia.

   Objeto order que recibe el adaptador
   ------------------------------------
     {
       lines: [{ id, name, qty, unitPrice, lineTotal }],
       subtotal,                // suma de las líneas
       discount,                // ahorro por combo (0 si no aplica)
       deliveryCost,            // número, o null si aún no se conoce
       total,                   // productos − descuento + envío conocido
       buyer: { name, phone },  // phone: 9 dígitos, sin prefijo ni espacios
       delivery: { modeId, modeLabel, agency, district, address, reference, location },
                                // agencyId se añade solo si la agencia se eligió
                                // de la lista de getShalomAgencies
       payment: { methodId, label },
       notes,
       source,                  // desde dónde se abrió el panel: "sheet", "cart"…
       createdAt                // fecha ISO 8601
     }
   Los importes son los que el cliente vio en pantalla. El backend debe
   recalcularlos con sus propios precios antes de registrar el pedido.
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;
  var U = MS.util;

  function text(value) { return value == null ? "" : String(value).trim(); }

  function isAmount(value) { return typeof value === "number" && isFinite(value); }

  /* 987654321 → 987 654 321, para que el número se lea bien en el chat. */
  function formatPhone(value) {
    var digits = text(value);
    return /^\d{9}$/.test(digits) ? digits.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3") : digits;
  }

  /* Redacta el pedido con los mismos datos e importes que el cliente revisó. */
  function composeMessage(order) {
    var delivery = order.delivery || {};
    var payment = order.payment || {};
    var buyer = order.buyer || {};
    var discount = Number(order.discount) || 0;
    var products = +((Number(order.subtotal) || 0) - discount).toFixed(2);
    var out = ["Hola MattSUP, quiero hacer un pedido:", ""];

    (order.lines || []).forEach(function (line) {
      out.push("• " + line.qty + " × " + text(line.name) + " — " + U.money(line.lineTotal));
    });
    out.push("");

    if (discount > 0) out.push("Ahorro por combo: − " + U.money(discount));
    out.push("*Total de productos: " + U.money(products) + "*");
    if (isAmount(order.deliveryCost)) {
      out.push("Envío: " + U.money(order.deliveryCost));
      out.push("*Total con envío: " + U.money(products + order.deliveryCost) + "*");
    }
    out.push("");

    if (text(delivery.modeLabel)) out.push("Entrega: " + text(delivery.modeLabel));
    if (text(delivery.agency)) out.push("Agencia Shalom: " + text(delivery.agency));
    if (text(delivery.district)) out.push("Distrito: " + text(delivery.district));
    if (text(delivery.address)) out.push("Dirección: " + text(delivery.address));
    if (text(delivery.reference)) out.push("Referencia: " + text(delivery.reference));
    if (text(delivery.location)) out.push("Punto de entrega: " + text(delivery.location));
    if (text(payment.label)) out.push("Pago: " + text(payment.label));
    if (text(buyer.name)) out.push("Nombre: " + text(buyer.name));
    if (text(buyer.phone)) out.push("Celular: " + formatPhone(buyer.phone));
    if (text(order.notes)) out.push("Notas: " + text(order.notes));

    return out.join("\n");
  }

  /* ---- Adaptador por defecto: entrega del pedido por WhatsApp -----------------
     No define quoteDelivery ni getShalomAgencies: hoy el costo del envío y la
     agencia los confirma MattSUP en el chat.                                   */
  var whatsappAdapter = {
    name: "whatsapp",
    composeMessage: composeMessage,

    submit: function (order) {
      return new Promise(function (resolve, reject) {
        if (!order || !Array.isArray(order.lines) || !order.lines.length) {
          reject(new Error("Tu pedido está vacío. Agrega un producto antes de confirmar."));
          return;
        }
        if (!(MS.config && MS.config.contact && MS.config.contact.whatsapp)) {
          reject(new Error("No hay un número de WhatsApp configurado para recibir pedidos."));
          return;
        }
        var message = composeMessage(order);
        resolve({ status: "handoff", channel: "whatsapp", url: U.waLink(message), message: message });
      });
    }
  };

  /* Referencia estable al adaptador de WhatsApp: un adaptador de backend puede
     delegar en él (por ejemplo, si su servicio no responde). */
  MS.checkoutAdapterWhatsApp = whatsappAdapter;

  /* No pisa un adaptador que el proyecto haya dejado activo antes de este archivo. */
  if (!MS.checkoutAdapter || typeof MS.checkoutAdapter.submit !== "function") {
    MS.checkoutAdapter = whatsappAdapter;
  }

  // --------------------------------------------------------------------------
  // PUNTO DE INTEGRACIÓN — ejemplo de adaptador conectado al sistema de pedidos
  // --------------------------------------------------------------------------
  // Las rutas "/api/…" son imaginarias: sustitúyelas por los servicios que el
  // proyecto ya tiene, siempre en el mismo origen que la tienda. Este archivo
  // es público: no debe contener llaves, tokens ni credenciales.
  //
  // function pedir(ruta, opciones) {
  //   var control = new AbortController();
  //   var limite = setTimeout(function () { control.abort(); }, 20000);
  //   opciones = Object.assign({ credentials: "same-origin", signal: control.signal }, opciones);
  //   return fetch(ruta, opciones).then(function (res) {
  //     clearTimeout(limite);
  //     if (!res.ok) throw new Error("respuesta " + res.status);
  //     return res.json();
  //   }, function (err) {
  //     clearTimeout(limite);
  //     throw err;
  //   });
  // }
  //
  // var backendAdapter = {
  //   // Registra el pedido. El backend recalcula importes y devuelve su código.
  //   submit: function (order) {
  //     return pedir("/api/pedidos", {
  //       method: "POST",
  //       headers: { "Content-Type": "application/json" },
  //       body: JSON.stringify(order)
  //     }).then(function (data) {
  //       return { status: "confirmed", orderId: String(data.codigo), message: data.mensaje };
  //     }, function () {
  //       throw new Error("No pudimos registrar tu pedido. Revisa tu conexión e inténtalo de nuevo.");
  //     });
  //   },
  //
  //   // Costo del envío según la modalidad y el destino del pedido.
  //   quoteDelivery: function (order) {
  //     return pedir("/api/envios/cotizar", {
  //       method: "POST",
  //       headers: { "Content-Type": "application/json" },
  //       body: JSON.stringify({ delivery: order.delivery, lines: order.lines })
  //     }).then(function (data) {
  //       return { cost: typeof data.costo === "number" ? data.costo : null, note: data.nota || "" };
  //     });
  //   },
  //
  //   // Agencias Shalom que coinciden con lo que escribe el cliente.
  //   getShalomAgencies: function (query) {
  //     return pedir("/api/agencias-shalom?q=" + encodeURIComponent(query)).then(function (data) {
  //       return data.map(function (a) {
  //         return { id: a.id, name: a.nombre, address: a.direccion, city: a.ciudad };
  //       });
  //     });
  //   }
  // };
  //
  // MattSUP.checkoutAdapter = backendAdapter;       // aquí, antes de checkout.js
  // MattSUP.checkout.setAdapter(backendAdapter);    // o más tarde, desde el proyecto
  //
  // Para seguir ofreciendo WhatsApp cuando el servicio no responde:
  //   submit: function (order) {
  //     return registrar(order).catch(function () {
  //       return MattSUP.checkoutAdapterWhatsApp.submit(order);
  //     });
  //   }
})(window);
