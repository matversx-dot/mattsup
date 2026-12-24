/* ==========================================================================
   MattSUP · Base de conocimiento del chat comercial
   Copia literal de la base existente del proyecto (window.CHAT_KB).
   No modificar aquí: la fuente es el proyecto local. Si el proyecto ya carga
   su propio CHAT_KB, este archivo sobra y puede omitirse.
   ========================================================================== */
window.CHAT_KB = window.CHAT_KB || {
  catalogUrl: "https://mattsup.netlify.app",
  payments: { confirmed: ["Yape"], verifyBeforeAnnouncing: ["Plin", "transferencia", "tarjeta", "contraentrega"] },
  delivery: { modes: ["recojo en Shalom", "contraentrega en Lima", "ubicacion especifica coordinada"], physicalStore: false },
  damagePolicy: "MattSUP ofrece reposicion sin costo adicional cuando el producto llega danado, previa gestion y verificacion.",
  incompleteOrder: "Registrar la incidencia y gestionar su solucion. No afirmar que esta resuelta antes de completarla.",
  cancellation: { unpaidWithinHour: true, paidRequiresRefundReview: true },
  humanContact: "918883407",
  productsCondition: "Productos nuevos y sellados. Verificar condiciones del producto concreto antes de afirmarlo.",
  inspection: "El cliente puede reportar danos o anomalias al recibir su pedido, tanto en contraentrega como en recojo por Shalom. Condiciones de inspeccion de Shalom y procedimiento de devolucion pendientes de verificacion.",
  deliveryTime: "No existe promedio verificado. No prometer 12 ni 24 horas.",
  tone: "respetuoso, profesional, espanol natural, emojis moderados, respuestas cortas"
};
