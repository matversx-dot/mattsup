/* ==========================================================================
   MattSUP · Configuración comercial de la tienda
   --------------------------------------------------------------------------
   ÚNICA fuente de los datos comerciales que muestra el frontend. Nada de lo
   que aparece en pantalla sobre pagos, entregas o políticas está escrito en
   los componentes: todo sale de aquí.

   Origen de cada dato:
     · Contacto, redes y número de Yape → tienda publicada (legacy/index.html).
     · Pagos, entregas y políticas      → base de conocimiento del chat
                                          (js/data/chat-kb.js, window.CHAT_KB).
   Lo que la base de conocimiento marca como «verificar antes de anunciar»
   queda con enabled:false y NO se muestra como disponible.

   PUNTO DE INTEGRACIÓN: si el backend ya expone esta configuración, basta con
   sobrescribir las claves necesarias antes de MattSUP.boot():
     Object.assign(MattSUP.config.features, { ... });
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;

  MS.config = {
    brand: {
      name: "MattSUP",
      logo: "assets/img/logo-mattsup.png",
      location: "Lima, Perú",
      url: "https://mattsup.netlify.app"
    },

    currency: { code: "PEN", symbol: "S/" },

    contact: {
      whatsapp: "51918883407",          // formato internacional para wa.me
      whatsappDisplay: "918 883 407",
      social: [
        { id: "tiktok", label: "TikTok", handle: "@mattsupx", url: "https://www.tiktok.com/@mattsupx", icon: "tiktok" },
        { id: "facebook", label: "Facebook", handle: "MattSUPx", url: "https://www.facebook.com/MattSUPx", icon: "facebook" },
        { id: "instagram", label: "Instagram", handle: "@mattsupx", url: "https://instagram.com/mattsupx", icon: "instagram" }
      ]
    },

    /* ---- Métodos de pago ---------------------------------------------------
       Solo se ofrecen los que tienen enabled:true. Yape es el único confirmado. */
    payments: [
      {
        id: "yape",
        label: "Yape",
        enabled: true,
        icon: "wallet",
        detail: "Yape al 918 883 407. MattSUP te confirma el monto por WhatsApp antes de que pagues.",
        account: "918 883 407"
      },
      { id: "plin", label: "Plin", enabled: false, icon: "wallet", detail: "" },
      { id: "transferencia", label: "Transferencia bancaria", enabled: false, icon: "wallet", detail: "" },
      { id: "tarjeta", label: "Tarjeta", enabled: false, icon: "wallet", detail: "" }
    ],

    /* ---- Modalidades de entrega ---------------------------------------------
       cost: número en soles cuando el sistema lo conoce; null = se confirma
       con MattSUP antes de pagar (nunca se inventa un importe).
       fields: datos que la modalidad necesita en el formulario de compra.       */
    delivery: [
      {
        id: "shalom",
        label: "Recojo en agencia Shalom",
        enabled: true,
        icon: "store",
        summary: "Recoges tu pedido en la agencia Shalom que elijas.",
        fields: ["agency"],
        cost: null,
        costNote: "El costo del envío se confirma antes de pagar."
      },
      {
        id: "contraentrega-lima",
        label: "Contraentrega en Lima",
        enabled: true,
        icon: "map-pin",
        summary: "Entrega coordinada dentro de Lima.",
        fields: ["district", "address", "reference"],
        cost: null,
        costNote: "El costo se confirma según tu distrito."
      },
      {
        id: "punto-coordinado",
        label: "Ubicación específica coordinada",
        enabled: true,
        icon: "truck",
        summary: "Acordamos contigo el punto de entrega por WhatsApp.",
        fields: ["location"],
        cost: null,
        costNote: "El costo se confirma al coordinar el punto."
      }
    ],

    /* Distritos de Lima para la contraentrega (lista de la tienda publicada). */
    limaDistricts: [
      "Ate", "Barranco", "Breña", "Callao", "Carabayllo", "Chorrillos", "Comas", "El Agustino",
      "Independencia", "Jesús María", "La Molina", "La Victoria", "Lima Cercado", "Lince",
      "Los Olivos", "Magdalena", "Miraflores", "Pueblo Libre", "Rímac", "San Borja", "San Isidro",
      "San Juan de Lurigancho", "San Juan de Miraflores", "San Luis", "San Martín de Porres",
      "San Miguel", "Santa Anita", "Santiago de Surco", "Surquillo", "Villa El Salvador",
      "Villa María del Triunfo"
    ],

    /* ---- Políticas (texto con tildes; mismo contenido que CHAT_KB) ------------ */
    policies: {
      physicalStore: false,
      productsCondition: "Productos nuevos y sellados.",
      damage: "Si tu producto llega dañado, MattSUP lo repone sin costo adicional, previa gestión y verificación.",
      cancellation: "Puedes cancelar un pedido que aún no has pagado dentro de la primera hora. Si ya pagaste, la devolución pasa por revisión.",
      deliveryTime: "El plazo de entrega se confirma al coordinar tu pedido; no prometemos un tiempo fijo.",
      inspection: "Al recibir tu pedido puedes reportar cualquier daño o anomalía, tanto en contraentrega como en recojo por Shalom."
    },

    /* ---- Interruptores de funciones --------------------------------------------- */
    features: {
      /* Espacios provisionales en la galería para revisar el cambio de imagen
         mientras solo exista una foto real por producto. Poner en false en
         producción o cuando el catálogo traiga varias fotos.                     */
      mediaPlaceholders: true,

      /* Descuento por combo de la tienda publicada (S/ 10 con 2 productos,
         S/ 15 con 3). Desactivado: el total debe venir del sistema de pedidos
         y la promoción no está confirmada. Activar solo si sigue vigente.        */
      combo: { enabled: false, two: 10, three: 15 },

      /* Reseñas: el espacio visual existe, sin datos hasta integrar las reales.   */
      reviews: { enabled: false }
    }
  };
})(window);
