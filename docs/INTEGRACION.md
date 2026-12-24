# MattSUP · Guía de integración

Para quien integre esta propuesta en el proyecto local de MattSUP (Kilo Code).

Esta entrega es **solo frontend**: HTML, CSS y JavaScript sin dependencias ni compilación.
No contiene ni modifica Supabase, tablas, migraciones, autenticación, Edge Functions,
inventario, pagos ni la configuración de Netlify. No incluye credenciales.

## 1. Qué no se toca

- La base de datos, la autenticación y las Edge Functions existentes.
- El sistema de pedidos: el panel de compra **usa** el flujo actual a través de un adaptador; no crea otro.
- La conexión del catálogo: se enchufa a esta interfaz con una sola función.
- La lógica comercial del chat: se enchufa igual.
- `legacy/index.html`: es la tienda publicada tal cual, conservada como referencia.

## 2. Qué contiene

| Ruta | Contenido |
| --- | --- |
| `index.html` | Tienda pública rediseñada |
| `admin/index.html` | Panel administrativo de contenido (multimedia, descripciones, características) |
| `afiches/index.html` | Kit de afiches y banners (incluye 9:16 de 1080 × 1920) |
| `revision.html` | Hoja para revisar todo por tamaño de pantalla |
| `css/` | Sistema visual y estilos por componente |
| `js/` | Núcleo, datos, componentes y adaptadores |
| `assets/img/` | Logo y fotografías reales del catálogo |
| `docs/` | Esta guía, [ARQUITECTURA.md](ARQUITECTURA.md) y [SISTEMA-VISUAL.md](SISTEMA-VISUAL.md) |

Mapa completo de archivos, orden de carga, API y eventos: [ARQUITECTURA.md](ARQUITECTURA.md).

## 3. Probar en local

Hace falta un servidor estático (las fuentes y rutas relativas no dependen de nada más):

```bash
python -m http.server 5178 --directory .
```

- Tienda: `http://localhost:5178/`
- Hoja de revisión: `http://localhost:5178/revision.html`
- Panel de contenido: `http://localhost:5178/admin/`
- Kit de afiches: `http://localhost:5178/afiches/`

Parámetros que solo sirven para revisar estados con el catálogo de referencia:

| URL | Qué muestra |
| --- | --- |
| `index.html?catalogo=cargando` | Esqueletos de carga |
| `index.html?catalogo=vacio` | Catálogo sin productos |
| `index.html?catalogo=error` | Error de carga con «Reintentar» |
| `index.html?disponibilidad=demo` | Sellos de disponibilidad de ejemplo |

Dejan de tener efecto en cuanto se conecta el catálogo real (paso 4.3).

## 4. Pasos de integración

### 4.1 Copiar los archivos

Copiar `css/`, `js/` y `assets/` a la raíz pública del proyecto y enlazarlos como en
`index.html`. El orden de hojas de estilo y scripts importa y está en
[ARQUITECTURA.md](ARQUITECTURA.md#orden-de-carga-en-indexhtml).

Todo usa el prefijo `ms-` (clases e ids), `--ms-` (variables CSS) y el espacio de nombres
`window.MattSUP`, así que convive con el CSS y el JS actuales sin pisarlos. No hay que
borrar código existente para que funcione.

Cada componente se registra una sola vez (`MattSUP.register`) y `js/main.js` los inicia con
`MattSUP.boot()`. Un script cargado dos veces no duplica nodos ni listeners: el segundo
registro se descarta con un aviso en consola.

### 4.2 Codificación de los textos (el «CatÃ¡logo»)

Ese texto aparece cuando un archivo UTF-8 se lee como Windows-1252 y se vuelve a guardar.
En Windows ocurre sobre todo al reescribir archivos desde PowerShell 5.1 (`Set-Content`,
`Out-File` o `>` sin `-Encoding utf8`).

- Todos los archivos de esta entrega están en **UTF-8 sin BOM**, y cada página declara
  `<meta charset="utf-8">` como primer elemento de `<head>`.
- `.editorconfig` y `.gitattributes` fijan UTF-8 y saltos de línea LF en el repositorio.
- No convertir ni «reparar» estos archivos: copiarlos tal cual.
- Para detectar un archivo ya dañado:

```bash
grep -rlP 'Ã[\x80-\xBF]|Â[¿¡\x80-\xBF]' --include='*.html' --include='*.js' --include='*.css' .
```

Un archivo dañado se recupera desde el repositorio, no volviendo a convertirlo.

### 4.3 Catálogo dinámico

Punto de integración: [`js/data/catalog.js`](../js/data/catalog.js).

Registrar el adaptador después de cargar `catalog.js` y antes de `js/main.js`:

```html
<script defer src="js/data/catalog.js"></script>
<script defer src="js/mi-proyecto/catalogo-real.js"></script>
```

```js
// js/mi-proyecto/catalogo-real.js
MattSUP.catalog.setAdapter(async function () {
  // Llamar aquí a la función que el proyecto YA usa para leer el catálogo.
  const productos = await obtenerProductosExistentes();
  return productos;
});
```

El adaptador devuelve un array. Cada elemento puede venir en el modelo nuevo o en el formato
de la tienda publicada; `MattSUP.catalog.normalize()` acepta los dos:

| Modelo nuevo | Formato heredado | Notas |
| --- | --- | --- |
| `id` | `id` | Obligatorio |
| `name` | `n` | Obligatorio |
| `price` | `p` | Obligatorio, número |
| `shortName` | `sh` | |
| `category` | `c` | |
| `summary` | `hook` | Frase para tarjetas |
| `description` | `d` | |
| `specs: [{ label, value }]` | `s: [string]` | |
| `boxContents: [string]` | `inc` | |
| `media: [{ type, src, alt, angle, poster, title, primary }]` | `img` (una sola) | `type`: `image` o `video` |
| `infoBlocks: [{ title, text }]` | — | Textos informativos del panel admin |
| `availability: { status, quantity, label }` | `stock` (número) | `status`: `in_stock`, `low_stock`, `out_of_stock`, `preorder` |
| `reviews: []` | — | Vacío hasta integrar reseñas reales |

Si el sistema no entrega disponibilidad, dejar `availability` sin definir: la interfaz no
muestra ningún sello y no bloquea la compra. Las fotografías pueden ser rutas del propio
sitio o direcciones públicas del almacenamiento.

Con el catálogo real conectado, `js/data/catalog-seed.js` deja de usarse y puede quitarse.

### 4.4 Pedidos

Punto de integración: [`js/integration/checkout-adapter.js`](../js/integration/checkout-adapter.js)
(el contrato completo está en la cabecera del archivo).

Por defecto queda activo el cierre de compra de la tienda publicada: el pedido se redacta y
se entrega al WhatsApp de MattSUP. La interfaz lo presenta como **paso pendiente**, nunca
como compra confirmada.

Para registrar el pedido en el backend existente:

```js
MattSUP.checkout.setAdapter({
  async submit(order) {
    // Llamar aquí al flujo de pedidos que el proyecto YA tiene.
    const pedido = await crearPedidoExistente(order);
    return { status: "confirmed", orderId: pedido.codigo, message: "Te escribiremos por WhatsApp para coordinar la entrega." };
  },
  // Opcionales:
  async quoteDelivery(order) { return { cost: null, note: "" }; },
  async getShalomAgencies(query) { return []; }
});
```

- La pantalla de resultado muestra lo que responda `submit`. Si la promesa se rechaza, el
  panel vuelve a la revisión con el mensaje de error y no vacía el carrito.
- Los importes de `order` son los que vio el cliente. **El backend debe recalcularlos.**
- `quoteDelivery` permite mostrar el costo de envío antes de confirmar. Sin él se muestra
  «Se confirma antes de pagar».
- `getShalomAgencies` convierte el campo de agencia en un buscador. Sin él, el cliente
  escribe la agencia. El frontend no trae ninguna lista de agencias.

### 4.5 Chat comercial

Punto de integración: [`js/integration/chat-adapter.js`](../js/integration/chat-adapter.js).

El adaptador incluido es local y de referencia: responde por palabras clave usando solo
`MattSUP.config`, `window.CHAT_KB` y el catálogo. No está conectado a ningún backend.

```js
MattSUP.chat.setAdapter({
  async greet() { return [{ text: "…", quickReplies: [{ label: "…", value: "…" }] }]; },
  async send(texto, contexto) {
    // Llamar aquí a la lógica comercial existente del chat.
    return [{ text: respuesta }];
  }
});
```

Si el proyecto ya define `window.CHAT_KB`, `js/data/chat-kb.js` sobra y puede omitirse
(el archivo no pisa un `CHAT_KB` existente).

La ventana tiene dimensiones fijas (384 × hasta 600 px en escritorio; anclada abajo en
móvil). El historial es lo único que se desplaza. Esa parte no depende del adaptador.

### 4.6 Panel administrativo

Punto de integración: [`js/integration/admin-adapter.js`](../js/integration/admin-adapter.js).

`admin/index.html` no implementa ni simula inicio de sesión. Sin adaptador abre en
«modo diseño»: se puede probar la edición y la vista previa, pero no guarda ni sube nada y
lo dice en pantalla.

```js
MattSUP.adminAdapter = {
  async getSession() { /* sesión del sistema administrativo existente, o null */ },
  async listProducts() { /* productos */ },
  async saveProduct(product) { /* guardar y devolver el producto */ },
  async uploadMedia(file, { productId, onProgress }) { /* → { id, type, src, poster } */ },
  async deleteMedia(mediaId, { productId }) { /* eliminar del almacenamiento */ }
};
```

- Con `getSession()` en `null` el panel muestra «Acceso restringido» y no crea ningún
  control de edición.
- La interfaz no es una barrera de seguridad. **El servidor debe validar sesión y permisos**
  en guardar, subir y eliminar, y repetir la validación de formato y peso.
- La tienda pública no enlaza al panel ni contiene controles de edición. Si el proyecto ya
  tiene un panel, este módulo puede montarse dentro, detrás de su autenticación.

### 4.7 Datos comerciales

Todo lo que la tienda dice sobre pagos, entregas, políticas y contacto sale de
[`js/config/store-config.js`](../js/config/store-config.js). Ningún componente lo tiene escrito.

- Para habilitar un método de pago o una modalidad de entrega: `enabled: true`.
- Para mostrar el costo de una modalidad: `cost` con el importe en soles. Con `null` se
  muestra su `costNote`.
- Si el backend ya entrega esta configuración, sobrescribir `MattSUP.config` antes de
  `MattSUP.boot()`.

### 4.8 Antes de publicar

| Ajuste | Dónde | Por qué |
| --- | --- | --- |
| `features.mediaPlaceholders = false` | `store-config.js` | Oculta los espacios «Foto pendiente» de la galería. Están activos para poder revisar el cambio de imagen mientras solo hay una foto por producto. |
| Conectar el catálogo real | 4.3 | Desactiva la semilla y los parámetros de revisión. |
| Decidir el adaptador de pedidos | 4.4 | WhatsApp (actual) o registro en backend. |
| Proteger `admin/` y `afiches/` | servidor | Son herramientas internas; llevan `noindex` pero no control de acceso propio. |
| No publicar `revision.html` | — | Es la hoja de revisión de la propuesta. |

## 5. Regresiones señaladas y dónde quedan resueltas

| Regresión | Resolución |
| --- | --- |
| Textos corruptos («CatÃ¡logo», «Â¿DÃ³nde…») | Archivos en UTF-8 sin BOM, `charset` declarado, `.editorconfig` y `.gitattributes` (4.2) |
| Imágenes reales sustituidas por ilustraciones | Fotos reales en `assets/img/products/`, siempre dentro de `.ms-photo`; lo que falta se marca «Foto pendiente» |
| Distribución visual deteriorada | Sistema de tokens y componentes (`css/tokens.css`, `css/components.css`) |
| Tipografía inconsistente | Dos familias y una escala cerrada ([SISTEMA-VISUAL.md](SISTEMA-VISUAL.md#tipografía)) |
| Chat que crece hacia arriba | Ventana de alto definido con historial desplazable (`css/chat.css`) |
| Falta la ficha premium | `js/components/product-sheet.js` |
| Falta el panel de confirmación de compra | `js/components/checkout.js` |
| Faltan afiches y secciones premium | Hero, carrusel de destacados, categorías y kit de afiches |
| Animaciones perdidas | `css/motion.css` y microinteracciones por componente |

## 6. Datos de la tienda publicada que no se trasladaron

La base de conocimiento del chat solo confirma Yape como pago y tres modalidades de entrega.
Lo siguiente aparece en la tienda publicada y **no** está en la propuesta. Todo es
reversible desde `store-config.js` o el catálogo si sigue vigente:

| Dato de la tienda publicada | Estado en la propuesta |
| --- | --- |
| Pago con Plin o efectivo | No se muestra (`payments[].enabled: false`) |
| «Entrega GRATIS» en estaciones del Tren, Metropolitano y centros comerciales | No se muestra; el costo figura como «se confirma» |
| Descuento por combo (S/ 10 con 2 productos, S/ 15 con 3) | Desactivado (`features.combo.enabled: false`); el cálculo está implementado |
| Sellos «Más vendido», «Nuevo ingreso», «Stock limitado» | No se muestran; la disponibilidad solo aparece si el sistema la entrega |
| Avisos emergentes de actividad («Entrega coordinada hoy…») | Eliminados |
| «Garantía de funcionamiento», «pagas al revisar tu caja» | Sustituidos por las políticas de la base de conocimiento |
| Sección «Próximos drops» y simulador de ambiente | No incluidos (ilustraciones, no fotografías reales) |
| Frases de urgencia en descripciones («Quedan pocas unidades…») | Retiradas del catálogo de referencia |

## 7. Limitaciones conocidas

- Solo existe **una fotografía real por producto**, de unos 447 px de lado. La galería
  funciona con varias, pero hoy las demás posiciones son espacios provisionales. Conviene
  subir fotos de 1200 px o más desde el panel administrativo.
- No hay vídeos reales todavía. La ficha los admite (archivo MP4/WebM o enlace externo).
- Reseñas: el espacio existe y está vacío. Se activa con `features.reviews.enabled` y
  `producto.reviews`.
- El costo de envío y las agencias Shalom dependen del adaptador de pedidos (4.4).
