# MattSUP · Rediseño premium

Propuesta de renovación visual de la tienda MattSUP: identidad oscura con acento cian,
fotografías reales como protagonistas, ficha premium de producto, panel de confirmación de
compra, chat comercial de ventana fija, panel administrativo de contenido y kit de afiches.

Es una capa de **frontend** en HTML, CSS y JavaScript sin dependencias ni compilación.
No toca el backend.

## Ver la propuesta

```bash
python -m http.server 5178 --directory .
```

| Página | Dirección |
| --- | --- |
| Tienda | `http://localhost:5178/` |
| Hoja de revisión por dispositivo | `http://localhost:5178/revision.html` |
| Panel de contenido | `http://localhost:5178/admin/` |
| Kit de afiches | `http://localhost:5178/afiches/` |

## Documentación

- [Guía de integración](docs/INTEGRACION.md): pasos para conectarla al proyecto, puntos de integración y ajustes antes de publicar.
- [Arquitectura](docs/ARQUITECTURA.md): mapa de archivos, orden de carga, API y eventos.
- [Sistema visual](docs/SISTEMA-VISUAL.md): color, tipografía, espaciado, componentes y movimiento.

## Estructura

```
index.html            Tienda pública
admin/                Panel administrativo de contenido
afiches/              Kit de afiches y banners
revision.html         Hoja de revisión de la propuesta
css/                  Sistema visual y estilos por componente
js/core/              Núcleo: utilidades, iconos, paneles, avisos
js/config/            Datos comerciales
js/data/              Catálogo, carrito y base de conocimiento del chat
js/components/        Componentes de la tienda
js/integration/       Adaptadores: pedidos, chat y panel administrativo
assets/img/           Logo y fotografías reales
legacy/index.html     Tienda publicada original, sin cambios
```

## Qué funciona sin backend

Navegación, catálogo con filtros y búsqueda, ficha con galería y ampliación, carrito, panel
de compra con validación, envío del pedido por WhatsApp (el flujo de la tienda publicada),
chat con respuestas de la base de conocimiento y descarga de afiches.

## Qué queda por conectar

Catálogo dinámico, registro del pedido en el backend, costo de envío y agencias Shalom,
lógica comercial del chat, sesión y guardado del panel administrativo, y reseñas reales.
Cada punto está descrito en la [guía de integración](docs/INTEGRACION.md).
