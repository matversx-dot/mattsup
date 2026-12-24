/* ==========================================================================
   MattSUP · Catálogo de referencia (semilla)
   --------------------------------------------------------------------------
   Los tres productos reales de la tienda publicada, con su fotografía real
   (extraída sin retocar de legacy/index.html). Sirve para que la propuesta
   funcione sin backend. En el proyecto, el catálogo dinámico sustituye esta
   semilla con MattSUP.catalog.setAdapter(...) — ver docs/INTEGRACION.md.

   No se ha inventado ningún dato:
     · nombre, categoría y precio → tal cual en la tienda publicada;
     · descripción y características → mismas frases, sin las afirmaciones de
       stock, urgencia o pago que la base de conocimiento no confirma;
     · availability: null → el sistema todavía no entrega ese dato;
     · una sola fotografía por producto → es la única que existe hoy.
   ========================================================================== */
(function (w) {
  "use strict";

  w.MattSUP.catalogSeed = [
    {
      id: "neon",
      name: "Tira LED Neón Flex RGB (Kit 5 metros)",
      shortName: "Tira LED Neón 5 m",
      category: "Iluminación",
      price: 89.99,
      summary: "Neón flexible RGB de 5 metros con control remoto y app.",
      description: "Convierte tu pared, escritorio o rack en un setup que se ve (y se graba) mejor. Incluye control remoto y app para elegir colores y programar el temporizador.",
      specs: [
        { label: "Longitud", value: "Kit de 5 metros" },
        { label: "Control", value: "Control remoto infrarrojo y app móvil" },
        { label: "Funciones", value: "Colores personalizados y temporizador" },
        { label: "Montaje", value: "Controlador USB, adaptador y clips de montaje" }
      ],
      boxContents: [
        "Tira LED Neón Flex RGB de 5 metros",
        "Fuente de poder",
        "Controlador Bluetooth",
        "Control remoto",
        "Clips de instalación"
      ],
      media: [
        { type: "image", src: "assets/img/products/neon-01.jpg", alt: "Kit de tira LED Neón Flex RGB de 5 metros con su caja, control remoto, controlador USB, adaptador y clips", angle: "Contenido del kit", width: 447, height: 447 }
      ],
      availability: null
    },
    {
      id: "lamp",
      name: "Lámpara LED Ambiental / Setup RGB",
      shortName: "Lámpara LED",
      category: "Iluminación",
      price: 39.99,
      summary: "Ambiente RGB desde tu celular, listo para pegar y usar.",
      description: "La forma más simple de darle ambiente a tu escritorio. Cambias el color desde tu celular y creas el clima que quieras para jugar, estudiar o grabar.",
      specs: [
        { label: "Control", value: "Controlador USB con app en tu celular" },
        { label: "Iluminación", value: "Colores RGB y modos de ambiente" },
        { label: "Uso", value: "Para escritorio, monitor o repisa" },
        { label: "Instalación", value: "Ligera y fácil de instalar" }
      ],
      boxContents: [
        "Tira / lámpara LED RGB",
        "Controlador con conexión USB"
      ],
      media: [
        { type: "image", src: "assets/img/products/lamp-01.jpg", alt: "Lámpara LED inteligente en carrete con su caja y controlador USB", angle: "Producto y caja", width: 426, height: 469 }
      ],
      availability: null
    },
    {
      id: "f11",
      name: "Pack 2 Micrófonos Inalámbricos de Solapa F11-2",
      shortName: "Micrófonos F11-2",
      category: "Audio",
      price: 69.99,
      summary: "Audio limpio para tus videos, sin cables ni complicaciones.",
      description: "Dos micrófonos de solapa inalámbricos para que tus vlogs, entrevistas y lives suenen claros.",
      specs: [
        { label: "Contenido", value: "Pack de 2 transmisores + receptor" },
        { label: "Accesorios", value: "Parabrisas de pelo incluidos" },
        { label: "Uso", value: "Para vlogs, entrevistas y lives" }
      ],
      boxContents: [
        "2 transmisores de solapa",
        "2 filtros antiviento de peluche",
        "1 receptor",
        "1 estuche"
      ],
      media: [
        { type: "image", src: "assets/img/products/f11-01.jpg", alt: "Caja del pack de micrófonos inalámbricos F11-2 con dos transmisores con filtro antiviento y receptor", angle: "Caja del producto", width: 447, height: 447 }
      ],
      availability: null
    }
  ];
})(window);
