# MattSUP · Sistema visual

Dirección: **Premium Dark + Cyber Neon controlado**. Lienzo negro azulado, superficies
grafito en tres niveles de elevación y un único acento, el cian eléctrico de la marca,
que lleva la interacción y la luz. El azul eléctrico aparece solo como iluminación
ambiental secundaria. Las fotografías reales de los productos son las protagonistas.

Todos los valores viven en [`css/tokens.css`](../css/tokens.css). Ningún componente
declara colores, tamaños de letra, radios o duraciones por su cuenta.

## Color

| Token | Valor | Uso |
| --- | --- | --- |
| `--ms-c-bg` | `#05080d` | Lienzo |
| `--ms-c-bg-raised` | `#080d14` | Franjas, pies |
| `--ms-c-surface-1` | `#0b121a` | Tarjetas |
| `--ms-c-surface-2` | `#101a24` | Paneles, campos |
| `--ms-c-surface-3` | `#17232f` | Controles, hover |
| `--ms-c-line` / `--ms-c-line-strong` | blanco azulado al 12 % / 24 % | Bordes |
| `--ms-c-text` | `#f1f6fa` | Texto principal |
| `--ms-c-text-2` | `#b3c1ce` | Descripciones |
| `--ms-c-text-3` | `#8496a6` | Información secundaria (contraste AA sobre el lienzo) |
| `--ms-c-cyan` | `#00f0ff` | Acento: botón principal, enlaces, iconos, bordes iluminados, foco |
| `--ms-c-blue` | `#2f7bff` | Luz ambiental secundaria y avisos informativos |
| `--ms-c-success` / `--ms-c-warning` / `--ms-c-danger` | `#36e3a0` / `#ffb547` / `#ff5c7a` | Solo estados con función |

Reglas de uso del cian:

- Un solo botón principal por vista.
- El brillo acompaña a un elemento concreto (botón, borde activo, foto en foco); nunca se
  aplica a una superficie completa.
- Sobre cian, el texto es `--ms-c-cyan-ink` (`#00181c`).

## Tipografía

- **Space Grotesk** (500, 600, 700): títulos, precios, botones y etiquetas.
- **Manrope** (400–800): texto corrido, formularios y ayudas.

Dos familias, sin excepciones. Ambas cubren el español completo (tildes, ñ, ¿ ¡).

| Nivel | Token | Tamaño | Familia · peso |
| --- | --- | --- | --- |
| Título principal | `--ms-fs-h1` | 40 → 76 px (fluido) | Space Grotesk 700 |
| Título de sección | `--ms-fs-h2` | 28 → 44 px (fluido) | Space Grotesk 700 |
| Título de bloque | `--ms-fs-h3` | 20 → 24 px (fluido) | Space Grotesk 600 |
| Precio destacado | `--ms-fs-32` | 32 px | Space Grotesk 700, cifras tabulares |
| Precio en tarjeta, título de panel | `--ms-fs-20` | 20 px | Space Grotesk 700 |
| Nombre de producto, entradilla | `--ms-fs-18` | 18 px | Space Grotesk 600 / Manrope 400 |
| Texto base, botones | `--ms-fs-16` | 16 px | Manrope 400 / Space Grotesk 600 |
| Información secundaria | `--ms-fs-14` | 14 px | Manrope 400–600 |
| Etiquetas en mayúsculas, sellos | `--ms-fs-12` | 12 px | Space Grotesk 600, interletrado 0.14em |

No existe texto por debajo de 12 px y los 12 px se reservan para etiquetas en mayúsculas.
Los campos de formulario usan 16 px para que iOS no amplíe la pantalla al enfocarlos.

## Espaciado, radios y medidas

- Espaciado en base 4: `4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96` (`--ms-sp-1` … `--ms-sp-9`).
- Separación vertical entre secciones: `--ms-section-y` (56 → 112 px).
- Radios: 8 (sellos, miniaturas) · 12 (botones, campos) · 16 (tarjetas) · 24 (paneles, afiches) · píldora.
- Alturas de control: 36 · 44 (mínimo táctil) · 52.
- Iconos: 16 · 20 · 24 · 32, trazo de 1.75.
- Contenedor: 1200 px con margen lateral de 16 → 32 px.

## Profundidad y luz

- Tres sombras (`--ms-shadow-1/2/3`) para tarjeta, panel y diálogo.
- Tres brillos cian (`--ms-glow-sm/md/lg`) para hover, elemento activo y pieza protagonista.
- Fondo: dos luces ambientales fijas (cian arriba a la izquierda, azul a la derecha) y una
  retícula de 56 px al 5 % que se desvanece hacia abajo.
- `hr.ms-depth-line`: línea de luz que marca el paso de una sección a otra.
- Vidrio (`.ms-surface--glass`) solo en encabezado, leyendas sobre foto y paneles flotantes.

## Fotografías de producto

Las fotos reales tienen fondo blanco. Se muestran siempre dentro de `.ms-photo`: un
escenario claro con degradado y viñeta que las integra en la interfaz oscura sin retocarlas
ni recortarlas. Un espacio sin foto usa `.ms-photo--placeholder` (borde discontinuo, icono y
texto «Foto pendiente»), que nunca puede confundirse con una fotografía real.

Las fotos actuales miden unos 447 px de lado. La interfaz no las amplía más allá del doble
de su tamaño; conviene volver a subirlas a 1200 px o más desde el panel administrativo.

## Componentes

Definidos en [`css/components.css`](../css/components.css):

| Componente | Clases | Estados |
| --- | --- | --- |
| Botón | `.ms-btn` + `--primary` `--secondary` `--ghost` `--danger` · `--sm` `--lg` `--block` | hover, activo, deshabilitado, `.is-loading` |
| Botón de icono | `.ms-icon-btn` + `--sm` `--round` `--plain` | hover, activo, deshabilitado |
| Chip de filtro | `.ms-chip` con `aria-pressed` | hover, activo, seleccionado |
| Campo | `.ms-field` + `.ms-input` `.ms-select` `.ms-textarea` | hover, foco, inválido, deshabilitado |
| Opción | `.ms-choice` (radio o casilla en tarjeta) | hover, seleccionada, foco, deshabilitada |
| Sello de estado | `.ms-status` + `--success` `--warning` `--danger` `--info` `--accent` | — |
| Superficie | `.ms-surface` + `--glass` `--lit` | — |
| Fotografía | `.ms-photo` + `--wide` `--placeholder` | — |
| Precio | `.ms-price` + `--lg` `--xl` | — |
| Cantidad | `.ms-qty` + `--lg` | límites deshabilitados |
| Esqueleto | `.ms-skeleton` | carga |
| Estado vacío / error | `.ms-empty` + `--error` | — |
| Aviso | `.ms-note` + `--accent` `--warning` `--danger` `--integration` | — |
| Pestañas | `.ms-tabs` / `.ms-tab` con `aria-selected` | — |
| Paneles | `.ms-dialog`, `.ms-drawer`, `.ms-panel-head/body/foot` | `.is-open` |
| Totales | `.ms-totals` | — |

## Movimiento

Definido en [`css/motion.css`](../css/motion.css). Solo se animan `opacity` y `transform`.

| Token | Valor | Uso |
| --- | --- | --- |
| `--ms-dur-1` | 120 ms | Pulsación |
| `--ms-dur-2` | 220 ms | Hover, foco |
| `--ms-dur-3` | 360 ms | Paneles, cambio de imagen |
| `--ms-dur-4` | 640 ms | Entrada de secciones |

- **Entrada del hero**: `.ms-enter` con escalonado `--ms-i`.
- **Aparición progresiva**: atributo `data-ms-reveal` (`""`, `scale`, `left`, `right`). El
  contenido es visible por defecto; solo se oculta cuando el script confirma que puede observarlo.
- **Tarjetas**: elevación de 4 px, borde cian, foco de luz que sigue al cursor y zoom leve de la foto.
- **Paneles**: fondo con desenfoque y panel que entra con desplazamiento y escala.
- **Movimiento reducido**: `prefers-reduced-motion` anula animaciones, carrusel automático y paralaje.

## Adaptación

Diseño mobile-first con cortes en 640, 900 y 1200 px. En móvil los diálogos ocupan toda la
pantalla, las acciones principales quedan en una barra inferior fija y el chat se ancla
abajo con altura limitada. La ficha de producto responde al ancho de su contenedor
(container queries), por eso se ve igual en la tienda y en la vista previa del panel
administrativo.
