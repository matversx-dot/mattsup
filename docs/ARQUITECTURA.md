# MattSUP · Arquitectura del frontend

Capa de interfaz en HTML, CSS y JavaScript sin dependencias ni paso de compilación.
Todo el código vive bajo el prefijo `ms-` (clases), `--ms-` (variables CSS) y el
espacio de nombres global `window.MattSUP`, para convivir con el código existente
del proyecto sin colisiones.

## Mapa de archivos

```
index.html                     Tienda pública
admin/index.html               Panel administrativo de contenido (no enlazado desde la tienda)
afiches/index.html             Kit de afiches y banners (herramienta interna)
revision.html                  Hoja de revisión de la propuesta (tienda, admin y afiches por dispositivo)
legacy/index.html              Tienda publicada original, intacta

assets/img/logo-mattsup.png    Logo real
assets/img/favicon.svg         Icono de pestaña
assets/img/products/*.jpg      Fotografías reales del catálogo

css/tokens.css                 Variables: color, tipografía, espaciado, radios, sombras, movimiento
css/base.css                   Reinicio, tipografía, contenedores, iconos
css/components.css             Botones, chips, campos, opciones, sellos, fotos, paneles, toasts…
css/motion.css                 Keyframes, aparición progresiva, movimiento reducido
css/store.css                  Encabezado, hero, afiches, categorías, información, pie
css/catalog.css                Barra de filtros, rejilla y tarjetas
css/cart.css                   Carrito lateral
css/product-sheet.css          Ficha premium y galería
css/checkout.css               Panel de confirmación de compra
css/chat.css                   Chat comercial
css/admin.css                  Panel administrativo
css/afiches.css                Kit de afiches
css/revision.css               Hoja de revisión

js/core/core.js                Espacio de nombres, utilidades, bus de eventos, registro de módulos
js/core/icons.js               Sprite de iconos y MattSUP.icon()
js/core/overlay.js             Pila de paneles modales, foco, Escape, bloqueo de scroll
js/core/feedback.js            MattSUP.toast() y MattSUP.motion
js/config/store-config.js      Datos comerciales (contacto, pagos, entregas, políticas)
js/data/chat-kb.js             Base de conocimiento del chat (copia de la existente)
js/data/catalog-seed.js        Los tres productos reales
js/data/catalog.js             Almacén del catálogo + adaptador (punto de integración)
js/data/cart.js                Carrito / pedido en curso
js/integration/checkout-adapter.js   Envío del pedido (punto de integración)
js/integration/chat-adapter.js       Respuestas del chat (punto de integración)
js/integration/admin-adapter.js      Sesión, guardado y subida de medios (punto de integración)
js/components/header.js        Encabezado y menú móvil
js/components/hero.js          Composición del hero con fotos reales
js/components/banners.js       Carrusel de afiches
js/components/sections.js      Categorías, pagos y entregas, preguntas, contacto, pie
js/components/catalog-view.js  Catálogo: filtros, tarjetas y estados
js/components/cart-drawer.js   Carrito lateral
js/components/product-sheet.js Ficha premium, galería y ampliación
js/components/checkout.js      Panel de confirmación de compra
js/components/chat.js          Chat comercial
js/admin/admin-app.js          Panel administrativo
js/afiches/afiches-kit.js      Generador de afiches
js/revision.js                 Hoja de revisión: vistas, dispositivos y estados
js/main.js                     Arranque de la tienda
```

## Orden de carga en `index.html`

Hojas de estilo: `tokens → base → components → motion → store → catalog → cart → product-sheet → checkout → chat`.

Scripts (todos con `defer`, en este orden):

```
js/core/core.js
js/core/icons.js
js/core/overlay.js
js/core/feedback.js
js/config/store-config.js
js/data/chat-kb.js
js/data/catalog-seed.js
js/data/catalog.js
js/data/cart.js
js/integration/checkout-adapter.js
js/integration/chat-adapter.js
js/components/header.js
js/components/hero.js
js/components/banners.js
js/components/sections.js
js/components/catalog-view.js
js/components/cart-drawer.js
js/components/product-sheet.js
js/components/checkout.js
js/components/chat.js
js/main.js
```

Las páginas en subcarpetas declaran `<html lang="es" data-ms-base="../">` y cargan los
archivos con `../css/...` y `../js/...`. Cualquier ruta de imagen que venga de datos se
resuelve con `MattSUP.util.asset(src)`.

## Convenciones

- Scripts clásicos envueltos en IIFE con `"use strict"`. Nada de módulos ES, bundlers ni librerías.
- Cada componente se registra con `MattSUP.register("nombre", { init() { … } })` y `js/main.js`
  llama a `MattSUP.boot()`. `init` es idempotente: no duplica nodos ni listeners.
- Clases BEM con prefijo: `.ms-bloque`, `.ms-bloque__parte`, `.ms-bloque--variante`; estados con `.is-*`.
- Los ids del DOM también empiezan por `ms-`, salvo las anclas de sección (`#catalogo`, `#categorias`,
  `#pagos-entregas`, `#preguntas`, `#contacto`).
- Solo se usan los tokens de `css/tokens.css`. No se añaden colores ni tamaños de letra fuera de la escala.
- HTML dinámico siempre con ``MattSUP.util.html`…` ``: escapa cada valor interpolado.
  Las listas se pasan como array (`items.map(x => html`…`)`), nunca con `.join("")`.
- Textos en español (es-PE), UTF-8 sin BOM.
- Diseño mobile-first. Cortes: `min-width: 640px`, `900px`, `1200px`. Objetivos táctiles de 44 px.
- Animaciones solo con `opacity` y `transform`; `css/motion.css` las anula con `prefers-reduced-motion`.

## API pública (`window.MattSUP`)

| Miembro | Descripción |
| --- | --- |
| `config` | Datos comerciales. Única fuente de pagos, entregas, políticas y contacto. |
| `util` | `html, raw, esc, el, $, $$, asset, money, priceHtml, amount, debounce, clamp, uid, reducedMotion, ready, store, session, param, waLink` |
| `icon(nombre, {size, cls, label})` | Devuelve el SVG del sprite. `icon.hydrate(root)` rellena `<span data-ms-icon="…">`. |
| `bus.on / off / emit` | Bus de eventos entre componentes. |
| `overlay.open / close / isOpen / top / closeAll` | Paneles modales apilables. |
| `toast(mensaje, {type, duration, icon})` | Aviso breve. |
| `motion.reveal(root)` · `motion.spotlight(contenedor, selector)` | Aparición progresiva y foco de luz. |
| `catalog` | `load, all, byId, categories, primaryMedia, galleryMedia, availabilityInfo, canBuy, setAdapter, status, error` |
| `cart` | `lines, add, ensure, setQty, remove, clear, count, isEmpty, subtotal, discount, total, has, qty, maxQty` |
| `catalogView` | `setCategory(nombre), focusSearch(), reset()` |
| `cartDrawer` | `open(trigger), close()` |
| `productSheet` | `open(id, {trigger}), close(), render(producto, {preview})` |
| `checkout` | `open({source, productId, trigger}), close(), setAdapter(adaptador)` |
| `chat` | `open(), close(), toggle(), isOpen(), setAdapter(adaptador)` |
| `admin` | `setAdapter(adaptador)` (solo en `admin/index.html`) |
| `afichesKit` | `redraw(), render(canvas, spec), fileName(), formats()` (solo en `afiches/index.html`) |
| `revision` | `setView(id), setDevice(id), state()` (solo en `revision.html`) |
| `checkoutAdapter` · `chatAdapter` · `adminAdapter` | Adaptadores activos. Se sustituyen con el `setAdapter` de cada módulo. |

### Eventos del bus

| Evento | Detalle | Emisor |
| --- | --- | --- |
| `app:ready` | — | `MattSUP.boot()` |
| `catalog:status` | `{ status: "loading" \| "ready" \| "error", error }` | `catalog` |
| `catalog:ready` | `{ products }` | `catalog` |
| `cart:change` | `{ reason, id }` | `cart` |
| `overlay:open` / `overlay:close` | `{ el, reason }` | `overlay` |
| `product:open` / `product:close` | `{ id }` | `productSheet` |
| `checkout:open` / `checkout:step` / `checkout:result` | `{ source }` / `{ step }` / `{ status }` | `checkout` |
| `chat:open` / `chat:close` | — | `chat` |

### Ganchos de marcado

| Atributo | Efecto |
| --- | --- |
| `data-ms-cart-open` | Abre el carrito al pulsar el elemento |
| `data-ms-cart-count` | Recibe el número de unidades del carrito |
| `data-ms-chat-open` | Abre el chat al pulsar el elemento |
| `data-ms-icon="nombre"` | Se rellena con el icono del sprite |
| `data-ms-reveal` | Aparición progresiva al entrar en pantalla |

## Flujo de compra

1. Tarjeta, afiche o ficha → **Ver detalles** abre `productSheet.open(id)`.
2. **Comprar** llama a `cart.ensure(id)` y a `checkout.open({ source, productId })`. No existe un
   segundo sistema de pedidos: el panel de compra trabaja sobre el mismo carrito.
3. El panel recoge datos del comprador, modalidad de entrega y método de pago, muestra la revisión
   y envía el pedido mediante el adaptador activo (`js/integration/checkout-adapter.js`).
4. El resultado que se muestra es el que devuelve el adaptador. Nunca se simula un pedido exitoso.

## Puntos de integración

| Qué | Dónde | Cómo |
| --- | --- | --- |
| Catálogo dinámico | `js/data/catalog.js` | `MattSUP.catalog.setAdapter(async () => productos)` |
| Envío del pedido, costo de envío, agencias Shalom | `js/integration/checkout-adapter.js` | `MattSUP.checkout.setAdapter({ submit, quoteDelivery, getShalomAgencies })` |
| Lógica del chat | `js/integration/chat-adapter.js` | `MattSUP.chat.setAdapter({ greet, send })` |
| Sesión y guardado del panel admin | `js/integration/admin-adapter.js` | `MattSUP.admin.setAdapter({ getSession, listProducts, saveProduct, uploadMedia, deleteMedia })` |
| Datos comerciales | `js/config/store-config.js` | Editar o sobrescribir `MattSUP.config` |
