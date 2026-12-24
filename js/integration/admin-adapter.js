/* ==========================================================================
   MattSUP · Adaptador del panel administrativo de contenido
   --------------------------------------------------------------------------
   PUNTO DE INTEGRACIÓN — sesión administrativa, listado y guardado de
   productos, subida y eliminación de fotografías y vídeos.

   El panel (js/admin/admin-app.js) no sabe quién está autorizado ni dónde se
   guardan los datos: se lo pregunta al adaptador activo y muestra exactamente
   lo que este responde. No implementa ni simula inicio de sesión, contraseñas,
   roles ni tokens: eso pertenece al sistema administrativo que el proyecto ya
   tiene.

   Este archivo se carga ANTES que admin-app.js y deja MattSUP.adminAdapter en
   null. Sin adaptador el panel abre en «modo diseño»: muestra el catálogo de
   referencia, permite probar la edición y la vista previa en memoria, y deja
   deshabilitados el guardado y la subida.

   Cómo conectar el sistema real
     · Aquí, antes de admin-app.js:      MattSUP.adminAdapter = miAdaptador;
     · En cualquier momento después:     MattSUP.admin.setAdapter(miAdaptador);
   Conviene la primera forma: así el modo diseño nunca llega a mostrarse.

   Contrato del adaptador
   ----------------------
   getSession() → Promise<{ user: { name } } | null>
     Comprueba la sesión con el sistema administrativo existente. Devuelve null
     cuando no hay una sesión autorizada: el panel muestra «Acceso restringido»
     y no construye ningún control de edición. Si la promesa se rechaza, el
     panel muestra el error y ofrece reintentar.

   listProducts() → Promise<producto[]>
     Productos con el mismo modelo que el catálogo (ver js/data/catalog.js);
     también se acepta el formato heredado, porque pasan por
     MattSUP.catalog.normalize(). Cada medio debería traer un id estable.

   saveProduct(product) → Promise<producto>
     Recibe el producto completo en el modelo del catálogo y resuelve con el
     producto tal como quedó guardado. El panel solo modifica summary,
     description, specs, boxContents, infoBlocks y media (orden, ángulo, texto
     alternativo, título); nombre, categoría, precio y disponibilidad vuelven
     sin cambios. El orden de media es el de la galería: la primera imagen es
     la principal y lleva primary:true.

   uploadMedia(file, { productId, onProgress }) → Promise<{ id, type, src, poster }>
     Sube un File al almacenamiento del proyecto. type es "image" o "video";
     src es la dirección pública del archivo; poster es opcional (vídeos).
     onProgress es opcional: llamarlo con un número de 0 a 1 muestra el avance.
     El panel valida antes formato y peso (imágenes JPG, PNG o WebP de hasta
     5 MB; vídeos MP4 o WebM de hasta 50 MB), pero el servidor debe repetir
     esa validación.

   deleteMedia(mediaId, { productId }) → Promise
     Elimina un archivo del almacenamiento. El panel lo llama en dos casos:
       · después de un guardado correcto, para cada medio con id que el
         producto tenía al cargarse y que ya no forma parte de él (así
         «Descartar cambios» siempre puede restaurar lo que había);
       · para archivos subidos en esta sesión que se quitaron o descartaron
         antes de guardar, de modo que no queden huérfanos.

   Todas las promesas deben resolverse o rechazarse. Un rechazo debe llevar un
   Error con message en español: el panel lo enseña tal cual junto a la acción
   que falló.

   Seguridad: ocultar la interfaz no protege los datos. saveProduct,
   uploadMedia y deleteMedia deben comprobar la sesión y los permisos en el
   servidor en cada llamada. Este archivo es público: no debe contener
   direcciones internas, llaves, tokens ni credenciales.
   ========================================================================== */
(function (w) {
  "use strict";
  var MS = w.MattSUP;

  /* No pisa un adaptador que el proyecto haya dejado activo antes de este archivo. */
  if (!MS.adminAdapter || typeof MS.adminAdapter.getSession !== "function") {
    MS.adminAdapter = null;
  }

  // --------------------------------------------------------------------------
  // PUNTO DE INTEGRACIÓN — ejemplo de adaptador conectado al sistema existente
  // --------------------------------------------------------------------------
  // «panelAdmin» representa el cliente que el proyecto ya usa para su panel
  // administrativo (sesión, base de datos y almacenamiento). Sustituye cada
  // llamada por la real; aquí no van direcciones, llaves ni credenciales.
  //
  // MattSUP.adminAdapter = {
  //   // 1) Sesión: la comprobación REAL del panel administrativo existente.
  //   getSession: function () {
  //     return panelAdmin.sesionActual().then(function (sesion) {
  //       if (!sesion || !sesion.puedeEditarContenido) return null;
  //       return { user: { name: sesion.nombre } };
  //     });
  //   },
  //
  //   // 2) Productos tal como los entrega el catálogo del proyecto.
  //   listProducts: function () {
  //     return panelAdmin.productos.listar();
  //   },
  //
  //   // 3) Guardado: el servidor valida la sesión y devuelve el producto guardado.
  //   saveProduct: function (product) {
  //     return panelAdmin.productos.guardar(product.id, product).catch(function () {
  //       throw new Error("No pudimos guardar el producto. Revisa tu conexión e inténtalo de nuevo.");
  //     });
  //   },
  //
  //   // 4) Subida: aquí va la llamada de subida al almacenamiento del proyecto.
  //   uploadMedia: function (file, opts) {
  //     return panelAdmin.almacen.subir(file, {
  //       carpeta: "productos/" + opts.productId,
  //       alAvanzar: opts.onProgress            // opcional: fracción de 0 a 1
  //     }).then(function (archivo) {
  //       return {
  //         id: archivo.id,
  //         type: file.type.indexOf("video/") === 0 ? "video" : "image",
  //         src: archivo.direccionPublica,
  //         poster: archivo.miniatura || ""
  //       };
  //     });
  //   },
  //
  //   // 5) Eliminación de un archivo que ya no pertenece a ningún producto.
  //   deleteMedia: function (mediaId, opts) {
  //     return panelAdmin.almacen.eliminar(mediaId, { producto: opts.productId });
  //   }
  // };
  //
  // MattSUP.admin.setAdapter(miAdaptador);   // alternativa, desde el proyecto,
  //                                          // una vez cargado admin-app.js
})(window);
