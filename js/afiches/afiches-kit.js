/* ==========================================================================
   MattSUP · Kit de afiches (herramienta interna)
   --------------------------------------------------------------------------
   Genera piezas promocionales con datos reales del catálogo: fotografía,
   nombre y precio. La herramienta no propone texto promocional: los campos
   se rellenan solo con datos del catálogo y lo demás lo escribe la tienda.

   Un único renderizador dibuja la pieza en un <canvas> a su tamaño real en
   píxeles. La vista previa es ese mismo canvas reducido con CSS, así que lo
   que se ve es lo que se exporta. Las guías de zonas seguras son elementos
   del DOM superpuestos: nunca forman parte del canvas.

   PUNTO DE INTEGRACIÓN — catálogo: el kit lee MattSUP.catalog. Cuando el
   proyecto conecte el catálogo dinámico con MattSUP.catalog.setAdapter(...),
   esta herramienta mostrará esos productos sin cambios. Si las fotografías
   se sirven desde otro dominio, ese servidor debe enviar la cabecera CORS
   Access-Control-Allow-Origin; sin ella el navegador muestra la vista previa
   pero no permite exportar la pieza.

   API: MattSUP.afichesKit.redraw() · .formats() · .fileName()
        MattSUP.afichesKit.render(canvas, spec)   (renderizador reutilizable)
   ========================================================================== */
(function (w, d) {
  "use strict";
  var MS = w.MattSUP;
  if (!MS || !MS.util) return;
  var U = MS.util;
  var html = U.html;

  /* ---- Formatos ------------------------------------------------------------ */
  var FORMATS = {
    historia: { id: "historia", label: "Historia 9:16", w: 1080, h: 1920, layout: "story" },
    cuadrado: { id: "cuadrado", label: "Cuadrado 1:1", w: 1080, h: 1080, layout: "square" },
    horizontal: { id: "horizontal", label: "Horizontal 16:9", w: 1920, h: 1080, layout: "wide" },
    banner: { id: "banner", label: "Banner web 3:1", w: 1800, h: 600, layout: "banner" }
  };

  /* Franjas de una historia que las aplicaciones sociales cubren (px reales). */
  var SAFE = { top: 250, bottom: 340 };
  var MAX_UPSCALE = 2.2;        // la foto nunca se amplía más de 2,2 veces su tamaño natural
  var MAX_CATEGORY_PHOTOS = 6;
  var TILE_PAD = 0.07;          // margen interior del escenario claro
  var TITLE_TRACKING = -0.022;  // en em, como --ms-tracking-display
  var DEFAULT_LOGO = "assets/img/logo-mattsup.png";

  /* Medidas de cada composición, en px reales del formato.
     centered: logo, foto y texto en columna · resto: texto a la izquierda y foto a la derecha. */
  var LAYOUTS = {
    story: {
      centered: true, logoTop: true,
      mx: 84, top: SAFE.top + 30, bottom: SAFE.bottom + 30,
      logoH: 72, footer: 28, gapBrand: 44, gapBlock: 60, tileGap: 28, prefTile: 580, minTile: 380, grid: 72,
      type: { label: 26, title: 76, titleMin: 44, titleLines: 4, support: 32, supportLines: 3, price: 96 },
      gaps: { title: 28, support: 24, price: 38 }
    },
    square: {
      centered: true, logoTop: false,
      mx: 72, top: 64, bottom: 60,
      logoH: 52, footer: 24, gapBrand: 30, gapBlock: 46, tileGap: 24, prefTile: 500, minTile: 320, grid: 72,
      type: { label: 22, title: 56, titleMin: 34, titleLines: 4, support: 27, supportLines: 2, price: 76 },
      gaps: { title: 22, support: 16, price: 26 }
    },
    wide: {
      centered: false,
      mx: 104, top: 92, bottom: 92,
      logoH: 60, footer: 26, gapBrand: 56, col: 800, colCategory: 640, gutter: 88, tileGap: 32, grid: 80,
      type: { label: 26, title: 82, titleMin: 44, titleLines: 4, support: 33, supportLines: 4, price: 108 },
      gaps: { title: 32, support: 28, price: 44 }
    },
    banner: {
      centered: false,
      mx: 64, top: 52, bottom: 52,
      logoH: 40, footer: 20, gapBrand: 28, col: 1000, colCategory: 620, gutter: 72, tileGap: 24, grid: 60,
      type: { label: 18, title: 54, titleMin: 30, titleLines: 3, support: 24, supportLines: 2, price: 64 },
      gaps: { title: 18, support: 12, price: 22 }
    }
  };

  /* ==========================================================================
     Renderizador
     ========================================================================== */

  /* Colores y tipografías salen de css/tokens.css para que la pieza y la tienda
     compartan una sola fuente; los valores de reserva solo cubren su ausencia. */
  function readTokens() {
    var cs = null;
    try { cs = w.getComputedStyle(d.documentElement); } catch (e) { cs = null; }
    function v(name, fallback) {
      var x = cs ? String(cs.getPropertyValue(name) || "").trim() : "";
      return x || fallback;
    }
    function hex(name, fallback) {
      var x = v(name, fallback);
      return /^#[0-9a-f]{6}$/i.test(x) ? x : fallback;
    }
    return {
      bg: hex("--ms-c-bg", "#05080d"),
      text: hex("--ms-c-text", "#f1f6fa"),
      text2: hex("--ms-c-text-2", "#b3c1ce"),
      cyan: hex("--ms-c-cyan", "#00f0ff"),
      blue: hex("--ms-c-blue", "#2f7bff"),
      blueSoft: hex("--ms-c-blue-soft", "#8db6ff"),
      display: v("--ms-font-display", '"Space Grotesk", "Manrope", system-ui, sans-serif'),
      body: v("--ms-font-body", '"Manrope", system-ui, sans-serif')
    };
  }

  /* main: luz y líneas · ink: texto en color de acento · second: luz ambiental secundaria */
  function accentOf(name, T) {
    return name === "azul"
      ? { main: T.blue, ink: T.blueSoft, second: T.cyan }
      : { main: T.cyan, ink: T.cyan, second: T.blue };
  }

  function rgba(hex, alpha) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ", " + alpha + ")";
  }

  function font(weight, size, family) {
    return weight + " " + (Math.round(size * 100) / 100) + "px " + family;
  }

  function clean(value) {
    return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
  }

  function roundRect(ctx, x, y, wd, ht, r) {
    r = Math.min(r, wd / 2, ht / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + wd, y, x + wd, y + ht, r);
    ctx.arcTo(x + wd, y + ht, x, y + ht, r);
    ctx.arcTo(x, y + ht, x, y, r);
    ctx.arcTo(x, y, x + wd, y, r);
    ctx.closePath();
  }

  /* Resplandor elíptico que se desvanece hacia el borde. */
  function ellipseGlow(ctx, cx, cy, rx, ry, hex, alpha) {
    if (rx <= 0 || ry <= 0) return;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, rgba(hex, alpha));
    g.addColorStop(0.45, rgba(hex, alpha * 0.42));
    g.addColorStop(1, rgba(hex, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ---- Texto ---------------------------------------------------------------- */

  /* El interletrado nativo del canvas no existe en todos los navegadores: el
     título lo usa solo si está; etiqueta y pie se dibujan letra a letra. */
  function setTracking(ctx, px) {
    if ("letterSpacing" in ctx) ctx.letterSpacing = (px ? px.toFixed(2) : "0") + "px";
  }

  function capHeight(ctx, size, sample) {
    var m = ctx.measureText(sample || "H");
    var a = m ? m.actualBoundingBoxAscent : 0;
    return a > 0 && isFinite(a) ? a : size * 0.72;
  }

  /* Une caracteres ya separados con Array.from (respeta emojis y tildes combinadas). */
  function glue(chars) { return "".concat.apply("", chars); }

  function trackedWidth(ctx, text, tr) {
    var chars = Array.from(text), total = 0;
    chars.forEach(function (ch) { total += ctx.measureText(ch).width + tr; });
    return chars.length ? total - tr : 0;
  }

  function fillTracked(ctx, text, x, y, tr) {
    ctx.textAlign = "left";
    Array.from(text).forEach(function (ch) {
      ctx.fillText(ch, x, y);
      x += ctx.measureText(ch).width + tr;
    });
  }

  function fitTracked(ctx, text, maxW, tr) {
    if (trackedWidth(ctx, text, tr) <= maxW) return text;
    var chars = Array.from(text);
    while (chars.length > 1 && trackedWidth(ctx, glue(chars) + "…", tr) > maxW) chars.pop();
    return glue(chars).replace(/\s+$/, "") + "…";
  }

  /* Parte el texto en líneas que caben en maxW; una palabra más ancha que la
     línea se corta por caracteres para que nada se salga de la pieza. */
  function wrap(ctx, text, maxW) {
    var out = [];
    String(text).split(/\n/).forEach(function (para) {
      var words = para.trim().split(/\s+/).filter(Boolean);
      var line = "";
      words.forEach(function (word) {
        var test = line ? line + " " + word : word;
        if (ctx.measureText(test).width <= maxW) { line = test; return; }
        if (line) { out.push(line); line = ""; }
        if (ctx.measureText(word).width <= maxW) { line = word; return; }
        var chunk = "";
        Array.from(word).forEach(function (ch) {
          if (chunk && ctx.measureText(chunk + ch).width > maxW) { out.push(chunk); chunk = ch; }
          else chunk += ch;
        });
        line = chunk;
      });
      if (line) out.push(line);
    });
    return out;
  }

  function clampLines(ctx, lines, maxLines, maxW) {
    if (lines.length <= maxLines) return lines;
    var kept = lines.slice(0, maxLines);
    var chars = Array.from(kept[maxLines - 1]);
    while (chars.length > 1 && ctx.measureText(glue(chars) + "…").width > maxW) chars.pop();
    kept[maxLines - 1] = glue(chars).replace(/[\s.,;:·-]+$/, "") + "…";
    return kept;
  }

  /* Título: baja de tamaño hasta caber en maxLines; si ni en el mínimo cabe,
     se recorta con puntos suspensivos. */
  function fitTitle(ctx, text, maxW, maxSize, minSize, maxLines, family) {
    var size = maxSize, lines;
    for (;;) {
      ctx.font = font(700, size, family);
      setTracking(ctx, size * TITLE_TRACKING);
      lines = wrap(ctx, text, maxW);
      if (lines.length <= maxLines || size <= minSize) break;
      size = Math.max(minSize, size * 0.94);
    }
    lines = clampLines(ctx, lines, maxLines, maxW);
    var cap = capHeight(ctx, size);
    setTracking(ctx, 0);
    return { size: size, lines: lines, lh: size * 1.08, cap: cap };
  }

  function fitLine(ctx, text, maxW, size, minSize, weight, family) {
    for (;;) {
      ctx.font = font(weight, size, family);
      if (ctx.measureText(text).width <= maxW || size <= minSize) break;
      size = Math.max(minSize, size * 0.94);
    }
    if (ctx.measureText(text).width > maxW) {
      var chars = Array.from(text);
      while (chars.length > 1 && ctx.measureText(glue(chars) + "…").width > maxW) chars.pop();
      text = glue(chars).replace(/[\s.,;:·|-]+$/, "") + "…";
    }
    return { text: text, size: size };
  }

  /* Mide el bloque de texto (etiqueta, título, apoyo y precio) a escala k.
     Cada elemento guarda su alto óptico y la separación con el anterior. */
  function planText(ctx, spec, L, maxW, k, supportLines) {
    var T = spec.tokens, ty = L.type, gaps = L.gaps;
    var items = [];
    var label = clean(spec.label);
    var title = clean(spec.title);
    var support = String(spec.support == null ? "" : spec.support).trim();
    ctx.textBaseline = "alphabetic";

    if (label) {
      var ls = ty.label * k;
      var tr = ls * 0.14;
      var lineW = ls * 1.7, lineGap = ls * 0.6;
      var deco = (lineW + lineGap) * (L.centered ? 2 : 1);
      ctx.font = font(600, ls, T.display);
      var ltext = fitTracked(ctx, label.toLocaleUpperCase("es"), Math.max(0, maxW - deco), tr);
      items.push({
        kind: "label", gap: 0, h: capHeight(ctx, ls), size: ls, text: ltext, tr: tr,
        lineW: lineW, lineGap: lineGap, w: trackedWidth(ctx, ltext, tr)
      });
    }

    if (title) {
      var fit = fitTitle(ctx, title, maxW, ty.title * k, ty.titleMin * k, ty.titleLines, T.display);
      items.push({
        kind: "title", gap: gaps.title * k, size: fit.size, lines: fit.lines, lh: fit.lh, cap: fit.cap,
        h: fit.cap + (fit.lines.length - 1) * fit.lh + fit.size * 0.16
      });
    }

    if (support && supportLines > 0) {
      var ss = ty.support * k;
      var sw = Math.min(maxW, ss * 29); // renglón cómodo de leer, sin estirarse a todo el ancho
      ctx.font = font(500, ss, T.body);
      var sl = clampLines(ctx, wrap(ctx, support, sw), supportLines, sw);
      if (sl.length) {
        var asc = capHeight(ctx, ss, "d");
        var slh = ss * 1.42;
        items.push({
          kind: "support", gap: gaps.support * k, size: ss, lines: sl, lh: slh, asc: asc,
          h: asc + (sl.length - 1) * slh + ss * 0.24
        });
      }
    }

    if (spec.showPrice && isFinite(spec.price)) {
      var ps = ty.price * k, cs, gapIn, cw, aw;
      var amount = U.amount(spec.price);
      var cur = spec.currency || "S/";
      for (;;) {
        cs = ps * 0.5;
        gapIn = ps * 0.14;
        ctx.font = font(600, cs, T.display);
        cw = ctx.measureText(cur).width;
        ctx.font = font(700, ps, T.display);
        aw = ctx.measureText(amount).width;
        if (cw + gapIn + aw <= maxW || ps <= 12) break;
        ps *= 0.92;
      }
      var pcap = capHeight(ctx, ps, "8");
      items.push({
        kind: "price", gap: gaps.price * k, h: pcap, cap: pcap, size: ps, curSize: cs,
        cur: cur, amount: amount, cw: cw, aw: aw, gapIn: gapIn
      });
    }

    var h = 0;
    items.forEach(function (it, i) { h += (i ? it.gap : 0) + it.h; });
    return { items: items, h: h };
  }

  function paintLabel(ctx, it, x, top, centered, T, A) {
    var arm = it.lineW + it.lineGap;
    var total = it.w + arm * (centered ? 2 : 1);
    var left = centered ? x - total / 2 : x;
    var mid = top + it.h / 2;
    var lw = Math.max(2, it.size * 0.11);

    ctx.save();
    ctx.strokeStyle = A.main;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.shadowColor = rgba(A.main, 0.9);
    ctx.shadowBlur = it.size * 0.5;
    ctx.beginPath();
    ctx.moveTo(left + lw / 2, mid);
    ctx.lineTo(left + it.lineW - lw / 2, mid);
    if (centered) {
      var right = left + arm + it.w + it.lineGap;
      ctx.moveTo(right + lw / 2, mid);
      ctx.lineTo(right + it.lineW - lw / 2, mid);
    }
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.font = font(600, it.size, T.display);
    ctx.fillStyle = A.ink;
    fillTracked(ctx, it.text, left + arm, top + it.h, it.tr);
    ctx.restore();
  }

  function paintPrice(ctx, it, x, top, centered, T, A) {
    var total = it.cw + it.gapIn + it.aw;
    var left = centered ? x - total / 2 : x;
    ctx.save();
    ctx.textAlign = "left";
    /* El símbolo va en acento, más pequeño y alineado con la parte alta de las cifras. */
    ctx.font = font(600, it.curSize, T.display);
    ctx.fillStyle = A.ink;
    ctx.shadowColor = rgba(A.main, 0.6);
    ctx.shadowBlur = it.curSize * 0.5;
    ctx.fillText(it.cur, left, top + capHeight(ctx, it.curSize, "S"));
    ctx.font = font(700, it.size, T.display);
    ctx.fillStyle = T.text;
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = it.size * 0.25;
    ctx.shadowOffsetY = it.size * 0.04;
    ctx.fillText(it.amount, left + it.cw + it.gapIn, top + it.cap);
    ctx.restore();
  }

  function paintText(ctx, text, x, y, centered, T, A) {
    var cy = y;
    ctx.textBaseline = "alphabetic";
    text.items.forEach(function (it, i) {
      if (i) cy += it.gap;
      if (it.kind === "label") {
        paintLabel(ctx, it, x, cy, centered, T, A);
      } else if (it.kind === "title") {
        ctx.save();
        ctx.font = font(700, it.size, T.display);
        setTracking(ctx, it.size * TITLE_TRACKING);
        ctx.fillStyle = T.text;
        ctx.textAlign = centered ? "center" : "left";
        ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
        ctx.shadowBlur = it.size * 0.3;
        ctx.shadowOffsetY = it.size * 0.05;
        it.lines.forEach(function (line, n) { ctx.fillText(line, x, cy + it.cap + n * it.lh); });
        setTracking(ctx, 0);
        ctx.restore();
      } else if (it.kind === "support") {
        ctx.save();
        ctx.font = font(500, it.size, T.body);
        ctx.fillStyle = T.text2;
        ctx.textAlign = centered ? "center" : "left";
        it.lines.forEach(function (line, n) { ctx.fillText(line, x, cy + it.asc + n * it.lh); });
        ctx.restore();
      } else {
        paintPrice(ctx, it, x, cy, centered, T, A);
      }
      cy += it.h;
    });
  }

  /* ---- Fondo ------------------------------------------------------------------ */

  /* Retícula tecnológica muy ligera que se desvanece, como la del lienzo de la tienda. */
  function paintGrid(ctx, W, H, step) {
    var off = d.createElement("canvas");
    off.width = W;
    off.height = H;
    var c = off.getContext("2d");
    if (!c) return;
    c.strokeStyle = "rgba(148, 190, 220, 0.075)";
    c.lineWidth = 1.5;
    c.beginPath();
    var x, y;
    for (x = (W % step) / 2; x <= W; x += step) { c.moveTo(Math.round(x) + 0.75, 0); c.lineTo(Math.round(x) + 0.75, H); }
    for (y = step; y <= H; y += step) { c.moveTo(0, Math.round(y) + 0.75); c.lineTo(W, Math.round(y) + 0.75); }
    c.stroke();

    var rx = W * 0.85, ry = H * 0.62, sy = ry / rx;
    c.globalCompositeOperation = "destination-in";
    c.translate(W / 2, 0);
    c.scale(1, sy);
    var g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, "rgba(0, 0, 0, 1)");
    g.addColorStop(0.18, "rgba(0, 0, 0, 1)");
    g.addColorStop(0.76, "rgba(0, 0, 0, 0)");
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    c.fillStyle = g;
    c.fillRect(-W, 0, W * 2, H / sy + 2);
    ctx.drawImage(off, 0, 0);
  }

  function paintBackground(ctx, W, H, T, A, L) {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#0a1320");
    g.addColorStop(0.5, T.bg);
    g.addColorStop(1, "#030508");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    var n = Math.min(W, H);
    ellipseGlow(ctx, W * 0.04, -H * 0.04, n * 0.95, n * 0.72, A.main, 0.17);
    ellipseGlow(ctx, W * 1.03, H * 0.2, n * 0.82, n * 0.68, A.second, 0.18);
    ellipseGlow(ctx, W * 0.5, H * 1.08, n * 0.9, n * 0.46, A.main, 0.1);

    paintGrid(ctx, W, H, L.grid);

    /* Viñeta: oscurece las esquinas y concentra la luz en el producto. */
    var v = ctx.createRadialGradient(W / 2, H / 2, n * 0.35, W / 2, H / 2, Math.sqrt(W * W + H * H) / 2);
    v.addColorStop(0, "rgba(2, 4, 8, 0)");
    v.addColorStop(1, "rgba(2, 4, 8, 0.5)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  /* ---- Fotografías --------------------------------------------------------------- */

  /* Reparte n escenarios cuadrados en la zona disponible buscando el mayor lado. */
  function tileGrid(photos, rw, rh, gap) {
    var n = photos.length, best = null, cols, rows, s;
    for (cols = 1; cols <= n; cols++) {
      rows = Math.ceil(n / cols);
      s = Math.min((rw - (cols - 1) * gap) / cols, (rh - (rows - 1) * gap) / rows);
      if (!best || s >= best.s - 0.5) best = { s: s, cols: cols, rows: rows };
    }
    /* El escenario se ciñe a la foto más pequeña para respetar el tope de ampliación. */
    var cap = Infinity;
    photos.forEach(function (img) {
      var side = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
      if (side) cap = Math.min(cap, side * MAX_UPSCALE / (1 - 2 * TILE_PAD));
    });
    s = Math.max(1, Math.floor(Math.min(best.s, cap)));
    cols = best.cols;
    rows = best.rows;
    var gw = cols * s + (cols - 1) * gap;
    var cells = photos.map(function (img, i) {
      var r = Math.floor(i / cols);
      var inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;
      var rowW = inRow * s + (inRow - 1) * gap;
      return { img: img, x: (gw - rowW) / 2 + (i % cols) * (s + gap), y: r * (s + gap) };
    });
    return { s: s, w: gw, h: rows * s + (rows - 1) * gap, cells: cells, x: 0, y: 0 };
  }

  /* Escenario claro (el mismo degradado que .ms-photo) con borde iluminado y luz
     bajo la base, como una plataforma. La foto entra completa y sin recortes. */
  function paintTile(ctx, x, y, s, img, A) {
    var r = s * 0.07;

    ellipseGlow(ctx, x + s / 2, y + s * 1.015, s * 0.62, s * 0.1, A.main, 0.44);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = s * 0.1;
    ctx.shadowOffsetY = s * 0.045;
    ctx.fillStyle = "#0b121a";
    roundRect(ctx, x, y, s, s, r);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.shadowColor = rgba(A.main, 0.45);
    ctx.shadowBlur = s * 0.09;
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, x, y, s, s, r);
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRect(ctx, x, y, s, s, r);
    ctx.clip();

    ctx.save();
    ctx.translate(x + s / 2, y);
    ctx.scale(1.2 / 0.9, 1); // elipse de 120 % × 90 %, como --ms-photo-stage
    var stage = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.9);
    stage.addColorStop(0, "#ffffff");
    stage.addColorStop(0.55, "#f1f5f9");
    stage.addColorStop(1, "#dbe5ee");
    ctx.fillStyle = stage;
    ctx.fillRect(-s, 0, s * 2, s);
    ctx.restore();

    var iw = img.naturalWidth, ih = img.naturalHeight;
    if (iw && ih) {
      var room = s * (1 - 2 * TILE_PAD);
      var k = Math.min(room / iw, room / ih, MAX_UPSCALE);
      var dw = iw * k, dh = ih * k;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      /* multiply funde el fondo blanco de la foto con el escenario sin retocarla */
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(img, x + (s - dw) / 2, y + (s - dh) / 2, dw, dh);
      ctx.globalCompositeOperation = "source-over";
    }

    var shade = ctx.createLinearGradient(0, y + s * 0.7, 0, y + s);
    shade.addColorStop(0, "rgba(0, 70, 96, 0)");
    shade.addColorStop(1, "rgba(0, 70, 96, 0.14)");
    ctx.fillStyle = shade;
    ctx.fillRect(x, y + s * 0.7, s, s * 0.3);
    ctx.restore();

    ctx.save();
    var rim = ctx.createLinearGradient(0, y, 0, y + s);
    rim.addColorStop(0, rgba(A.main, 0.95));
    rim.addColorStop(1, rgba(A.main, 0.45));
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(2, s * 0.006);
    roundRect(ctx, x, y, s, s, r);
    ctx.stroke();
    ctx.restore();
  }

  /* ---- Marca: logo, pie y líneas --------------------------------------------------- */

  function brandBox(ctx, spec, h) {
    var img = spec.logo;
    if (img && img.naturalWidth && img.naturalHeight) {
      return { img: img, w: h * img.naturalWidth / img.naturalHeight, h: h, x: 0, y: 0 };
    }
    /* Sin logo se escribe el nombre real de la marca; no se dibuja ningún sustituto. */
    var size = h * 0.6;
    ctx.font = font(700, size, spec.tokens.display);
    return { img: null, size: size, w: spec.brandName ? ctx.measureText(spec.brandName).width : 0, h: h, x: 0, y: 0 };
  }

  function paintRule(ctx, rule, A) {
    var g = ctx.createLinearGradient(rule.x0, 0, rule.x1, 0);
    g.addColorStop(0, "rgba(148, 190, 220, 0)");
    g.addColorStop(0.2, "rgba(148, 190, 220, 0.24)");
    g.addColorStop(0.5, rgba(A.main, 0.75));
    g.addColorStop(0.8, "rgba(148, 190, 220, 0.24)");
    g.addColorStop(1, "rgba(148, 190, 220, 0)");
    ctx.save();
    ctx.strokeStyle = g;
    ctx.lineWidth = 2;
    ctx.shadowColor = rgba(A.main, 0.45);
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(rule.x0, rule.y);
    ctx.lineTo(rule.x1, rule.y);
    ctx.stroke();
    ctx.restore();
  }

  function paintBrand(ctx, spec, brand) {
    var T = spec.tokens, A = spec.accent, b = brand.logo;
    if (b.img) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(b.img, b.x, b.y, b.w, b.h);
      ctx.restore();
    } else if (spec.brandName) {
      ctx.save();
      ctx.font = font(700, b.size, T.display);
      ctx.fillStyle = T.text;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(spec.brandName, b.x, b.y + b.h / 2);
      ctx.restore();
    }

    if (brand.rule) paintRule(ctx, brand.rule, A);

    if (brand.sep) {
      ctx.save();
      ctx.strokeStyle = "rgba(148, 190, 220, 0.3)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(brand.sep.x, brand.sep.y0);
      ctx.lineTo(brand.sep.x, brand.sep.y1);
      ctx.stroke();
      ctx.restore();
    }

    var f = brand.footer, text = clean(spec.footer);
    if (f && text && f.maxW > 0) {
      var fit = fitLine(ctx, text, f.maxW, f.size, f.size * 0.6, 600, T.body);
      ctx.save();
      ctx.font = font(600, fit.size, T.body);
      ctx.fillStyle = T.text2;
      ctx.textAlign = f.align;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(fit.text, f.x, f.middle + capHeight(ctx, fit.size) / 2);
      ctx.restore();
    }
  }

  /* ---- Composiciones ------------------------------------------------------------------ */

  /* Historia y cuadrado: el texto ocupa lo que necesita y la fotografía recibe el
     resto. Si el escenario queda pequeño, el texto baja de escala antes que la foto. */
  function planCentered(ctx, spec, L, W, H) {
    var cw = W - L.mx * 2, top = L.top, bottom = H - L.bottom;
    var logo = brandBox(ctx, spec, L.logoH);
    var hasFooter = !!clean(spec.footer);
    var brand = { logo: logo, footer: null, rule: null, sep: null };
    var bodyTop, bodyBottom;

    if (L.logoTop) {
      logo.x = (W - logo.w) / 2;
      logo.y = top;
      bodyTop = top + logo.h + L.gapBrand;
      bodyBottom = bottom;
      if (hasFooter) {
        var mid = bottom - L.footer * 0.4;
        brand.footer = { align: "center", x: W / 2, middle: mid, maxW: cw, size: L.footer };
        brand.rule = { x0: L.mx, x1: W - L.mx, y: mid - L.footer * 0.4 - L.gapBrand * 0.8 };
        bodyBottom = brand.rule.y - L.gapBrand;
      }
    } else {
      logo.x = L.mx;
      logo.y = bottom - logo.h;
      brand.rule = { x0: L.mx, x1: W - L.mx, y: logo.y - L.gapBrand };
      if (hasFooter) {
        brand.footer = {
          align: "right", x: W - L.mx, middle: logo.y + logo.h / 2,
          maxW: cw - logo.w - L.footer * 1.6, size: L.footer
        };
      }
      bodyTop = top;
      bodyBottom = brand.rule.y - L.gapBrand;
    }

    var zoneH = bodyBottom - bodyTop;
    var n = spec.photos.length;
    var k = 1, lines = L.type.supportLines, text, regionH;

    function measure() {
      text = planText(ctx, spec, L, cw, k, lines);
      regionH = zoneH - (text.h ? L.gapBlock + text.h : 0);
    }
    measure();
    while (n && regionH < L.prefTile && k > 0.64) { k -= 0.04; measure(); }
    while (n && regionH < L.minTile && lines > 0) { lines -= 1; measure(); }
    while (text.h > zoneH && k > 0.4) { k -= 0.04; measure(); }

    var grid = n ? tileGrid(spec.photos, cw, Math.max(regionH, 1), L.tileGap) : null;
    var gap = grid && text.h ? L.gapBlock : 0;
    var blockH = (grid ? grid.h : 0) + gap + text.h;
    var y = bodyTop + Math.max(0, (zoneH - blockH) / 2);
    if (grid) {
      grid.x = (W - grid.w) / 2;
      grid.y = y;
    }
    return { grid: grid, text: text, textX: W / 2, textY: y + (grid ? grid.h : 0) + gap, centered: true, brand: brand };
  }

  /* Horizontal y banner: columna de texto a la izquierda, fotografía a la derecha
     y, abajo a la izquierda, logo y pie en una misma línea. */
  function planSplit(ctx, spec, L, W, H) {
    var top = L.top, bottom = H - L.bottom;
    var n = spec.photos.length;
    var col = n ? (spec.composition === "categoria" ? L.colCategory : L.col) : W - L.mx * 2;
    var logo = brandBox(ctx, spec, L.logoH);
    var brand = { logo: logo, footer: null, rule: null, sep: null };
    logo.x = L.mx;
    logo.y = bottom - logo.h;

    if (clean(spec.footer)) {
      var pad = L.footer * 0.9;
      var fx = logo.x;
      if (logo.w) {
        brand.sep = { x: logo.x + logo.w + pad, y0: logo.y + logo.h * 0.18, y1: logo.y + logo.h * 0.82 };
        fx = brand.sep.x + pad;
      }
      brand.footer = { align: "left", x: fx, middle: logo.y + logo.h / 2, maxW: L.mx + col - fx, size: L.footer };
    }

    var zoneH = logo.y - L.gapBrand - top;
    var k = 1, lines = L.type.supportLines;
    var text = planText(ctx, spec, L, col, k, lines);
    while (text.h > zoneH) {
      if (k > 0.62) k -= 0.04;
      else if (lines > 0) lines -= 1;
      else if (k > 0.4) k -= 0.04;
      else break;
      text = planText(ctx, spec, L, col, k, lines);
    }

    var grid = null;
    if (n) {
      var rx = L.mx + col + L.gutter;
      var rw = W - L.mx - rx;
      var rh = (bottom - top) * 0.965; // deja sitio a la luz bajo la base
      grid = tileGrid(spec.photos, rw, rh, L.tileGap);
      grid.x = rx + rw - grid.w;
      grid.y = top + (rh - grid.h) / 2;
    }
    return { grid: grid, text: text, textX: L.mx, textY: top + Math.max(0, (zoneH - text.h) / 2), centered: false, brand: brand };
  }

  /* Acepta el formato por id u objeto y el acento por nombre. */
  function normalizeSpec(input) {
    var s = input || {};
    var T = s.tokens || readTokens();
    var fmt = typeof s.format === "string" ? FORMATS[s.format] : s.format;
    return {
      format: fmt && LAYOUTS[fmt.layout] ? fmt : FORMATS.historia,
      tokens: T,
      accent: s.accent && typeof s.accent === "object" ? s.accent : accentOf(s.accent, T),
      composition: s.composition === "categoria" ? "categoria" : "producto",
      label: s.label, title: s.title, support: s.support, footer: s.footer,
      showPrice: !!s.showPrice, price: Number(s.price), currency: s.currency || "S/",
      photos: (s.photos || []).filter(Boolean),
      logo: s.logo || null,
      brandName: s.brandName || ""
    };
  }

  /* Dibuja la pieza completa en el canvas, a su tamaño real. */
  function render(canvas, input) {
    var spec = normalizeSpec(input);
    var fmt = spec.format, W = fmt.w, H = fmt.h;
    var L = LAYOUTS[fmt.layout];
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    var ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas-2d");

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, H);

    paintBackground(ctx, W, H, spec.tokens, spec.accent, L);
    var plan = L.centered ? planCentered(ctx, spec, L, W, H) : planSplit(ctx, spec, L, W, H);

    if (plan.grid) {
      var g = plan.grid;
      var reach = Math.max(g.w, g.h) * 0.92;
      ellipseGlow(ctx, g.x + g.w / 2, g.y + g.h / 2, reach, reach * 0.9, spec.accent.main, 0.2);
      g.cells.forEach(function (cell) { paintTile(ctx, g.x + cell.x, g.y + cell.y, g.s, cell.img, spec.accent); });
    }
    paintText(ctx, plan.text, plan.textX, plan.textY, plan.centered, spec.tokens, spec.accent);
    paintBrand(ctx, spec, plan.brand);
    return plan;
  }

  /* ==========================================================================
     Recursos: tipografías e imágenes
     ========================================================================== */
  var fontsPromise = null;
  var imageCache = {};

  /* document.fonts.ready no basta: una fuente que la página aún no usa (por peso)
     no se descarga sola, y el canvas la dibujaría con la de reserva. */
  function whenFonts() {
    if (fontsPromise) return fontsPromise;
    var T = readTokens();
    var jobs = [];
    if (d.fonts && typeof d.fonts.load === "function") {
      [font(700, 64, T.display), font(600, 24, T.display), font(500, 32, T.body), font(600, 24, T.body)].forEach(function (f) {
        try { jobs.push(d.fonts.load(f, "Áé S/ 0123456789").catch(function () { return null; })); } catch (e) { /* fuente no disponible */ }
      });
    }
    var loaded = Promise.all(jobs).then(function () { return d.fonts && d.fonts.ready; }).catch(function () { return null; });
    /* Sin red o en un marco aislado la tipografía externa puede no llegar: no se bloquea la herramienta. */
    var limit = new Promise(function (resolve) { w.setTimeout(resolve, 2500); });
    fontsPromise = Promise.race([loaded, limit]);
    return fontsPromise;
  }

  function isCrossOrigin(url) {
    try {
      var u = new URL(url, d.baseURI);
      return (u.protocol === "http:" || u.protocol === "https:") && u.origin !== w.location.origin;
    } catch (e) { return false; }
  }

  /* Resuelve { img, tainted }. Una imagen de otro dominio se pide con CORS para
     poder exportar; si ese servidor no lo permite, se carga igual (la vista
     previa funciona) y se marca como no exportable. */
  function loadImage(src) {
    var url = U.asset(src);
    if (!url) return Promise.reject(new Error("sin-ruta"));
    if (imageCache[url]) return imageCache[url];
    var cross = isCrossOrigin(url);
    imageCache[url] = new Promise(function (resolve, reject) {
      function attempt(useCors) {
        var img = new Image();
        img.decoding = "async";
        if (useCors) img.crossOrigin = "anonymous";
        img.onload = function () {
          if (img.naturalWidth && img.naturalHeight) resolve({ img: img, tainted: cross && !useCors });
          else img.onerror();
        };
        img.onerror = function () {
          if (useCors) { attempt(false); return; }
          delete imageCache[url]; // permite reintentar más tarde
          reject(new Error("imagen"));
        };
        img.src = url;
      }
      attempt(cross);
    });
    return imageCache[url];
  }

  /* ==========================================================================
     Interfaz
     ========================================================================== */
  var FIELD_KEYS = ["label", "title", "support", "footer"];
  var PRODUCT_FIELDS = ["label", "title", "support"];

  var state = {
    productId: "",
    composition: "producto",
    format: "historia",
    accent: "cian",
    showPrice: true,
    showSafe: false
  };

  var els = {};
  var fields = {};
  var products = [];
  var started = false;
  var seq = 0;
  var dirty = false;
  var lastDraw = Promise.resolve();
  var canExport = false;
  var drawn = false;
  var shownFormat = "";
  var viewerUrl = "";
  var alertKey = "";
  var fontRedraws = 0;

  function byId(id) { return d.getElementById(id); }

  function current() {
    return state.productId && MS.catalog ? MS.catalog.byId(state.productId) : null;
  }

  function sizeText(fmt) { return fmt.w + " × " + fmt.h + " px"; }

  function slug(value) {
    var s = String(value == null ? "" : value);
    if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pieza";
  }

  function fileName() {
    var fmt = FORMATS[state.format], p = current();
    var key = !p ? "pieza" : state.composition === "categoria" ? "categoria-" + slug(p.category) : slug(p.id);
    return "mattsup-" + key + "-" + fmt.w + "x" + fmt.h + ".png";
  }

  function altText() {
    var fmt = FORMATS[state.format];
    var title = clean(fields.title.el.value);
    return "Afiche" + (title ? " de " + title : "") + ", formato " + fmt.label;
  }

  function sameCategory(p) {
    return products.filter(function (q) { return q.category === p.category; });
  }

  /* Fotografías reales de la pieza: la del producto o las de su categoría. */
  function photoSources(p) {
    var list = state.composition === "categoria" ? sameCategory(p) : [p];
    return list.map(function (q) {
      var m = MS.catalog.primaryMedia(q);
      return m && m.src ? { src: m.src, name: q.name } : null;
    }).filter(Boolean).slice(0, MAX_CATEGORY_PHOTOS);
  }

  /* ---- Textos: valores del catálogo y marca de edición ----------------------------- */

  /* Pie por defecto: URL de la tienda sin protocolo y el primer usuario de redes. */
  function footerDefault() {
    var cfg = MS.config || {};
    var url = String((cfg.brand && cfg.brand.url) || "").replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");
    var social = cfg.contact && Array.isArray(cfg.contact.social) ? cfg.contact.social[0] : null;
    var handle = social && social.handle ? String(social.handle) : "";
    return [url, handle].filter(Boolean).join(" · ");
  }

  function defaults() {
    var p = current();
    var footer = footerDefault();
    if (!p) return { label: "", title: "", support: "", footer: footer };
    if (state.composition === "categoria") return { label: "", title: p.category, support: "", footer: footer };
    return { label: p.category, title: p.name, support: p.summary, footer: footer };
  }

  function markEdited(key) {
    var f = fields[key];
    if (f.tag) f.tag.hidden = f.el.value === f.def;
  }

  /* Rellena los campos con datos del catálogo. Al cambiar de producto o de
     composición solo se reponen los textos ligados al producto: el pie se respeta. */
  function fillTexts(keys) {
    var def = defaults();
    FIELD_KEYS.forEach(function (key) {
      var f = fields[key];
      f.def = def[key] || "";
      if (keys.indexOf(key) > -1) f.el.value = f.def;
      markEdited(key);
    });
  }

  /* ---- Estado de la interfaz ----------------------------------------------------------- */

  function setStatus(text) { if (els.status) els.status.textContent = text || ""; }

  function setExport(on) {
    canExport = !!on;
    if (els.download) els.download.disabled = !canExport;
    if (els.open) els.open.disabled = !canExport;
  }

  function showVeil(on) {
    if (els.veil) els.veil.hidden = !on;
    if (els.frame) els.frame.setAttribute("aria-busy", on ? "true" : "false");
  }

  function hideAlert() {
    if (!els.alert) return;
    alertKey = "";
    els.alert.hidden = true;
    els.alert.innerHTML = "";
  }

  /* Un aviso idéntico no se vuelve a pintar: con role="alert" el lector de
     pantalla lo repetiría en cada pulsación mientras se escribe. */
  function showAlert(tone, messages) {
    if (!els.alert) return;
    var key = tone + "|" + messages.join("|");
    if (key === alertKey && !els.alert.hidden) return;
    alertKey = key;
    els.alert.className = "ms-note ms-kit__alert ms-note--" + (tone === "danger" ? "danger" : "warning");
    els.alert.innerHTML = String(html`${MS.icon("alert")}<div class="ms-kit__alert-body">${messages.map(function (m) { return html`<p>${m}</p>`; })}</div>`);
    els.alert.hidden = false;
  }

  /* Catálogo vacío o con error: el aviso ocupa la mesa de trabajo. */
  function showState(kind, message) {
    var on = !!kind;
    els.stage.classList.toggle("is-state", on);
    els.frame.hidden = on;
    els.stateBox.hidden = !on;
    if (!on) { els.stateBox.innerHTML = ""; return; }
    var isError = kind === "error";
    els.stateBox.innerHTML = String(html`
      <div class="ms-empty ms-kit__state-box${isError ? " ms-empty--error" : ""}">
        <span class="ms-empty__icon">${MS.icon(isError ? "alert" : "box", { size: "lg" })}</span>
        <p class="ms-empty__title">${isError ? "No pudimos cargar el catálogo" : "El catálogo todavía no tiene productos"}</p>
        <p class="ms-empty__text">${message}</p>
        <button type="button" class="ms-btn ms-btn--secondary" data-ms-kit-action="retry">${MS.icon("refresh")}<span>Volver a cargar</span></button>
      </div>`);
  }

  function describeComposition(p) {
    if (state.composition !== "categoria") return "Fotografía, nombre y precio del producto elegido.";
    var all = sameCategory(p);
    var withPhoto = all.filter(function (q) { return !!MS.catalog.primaryMedia(q); }).length;
    var text = all.length === 1
      ? "Fotografía del único producto de «" + p.category + "» y el nombre de la categoría."
      : "Fotografías de los " + all.length + " productos de «" + p.category + "» y el nombre de la categoría.";
    if (withPhoto < all.length) text += " " + (all.length - withPhoto) + " sin fotografía quedan fuera.";
    if (withPhoto > MAX_CATEGORY_PHOTOS) text += " Se usan las primeras " + MAX_CATEGORY_PHOTOS + ".";
    return text;
  }

  function renderProductInfo(p) {
    if (!els.productInfo) return;
    if (!p) { els.productInfo.innerHTML = ""; return; }
    var info = typeof MS.catalog.availabilityInfo === "function" ? MS.catalog.availabilityInfo(p) : null;
    els.productInfo.innerHTML = String(html`
      <span class="ms-tag">${p.category}</span>
      <span class="ms-price ms-kit__product-price">${U.priceHtml(p.price)}</span>
      ${info ? html`<span class="ms-status ms-status--${info.tone}">${info.label}</span>` : ""}`);
  }

  function syncGuides() {
    if (els.guides) els.guides.hidden = !(state.showSafe && FORMATS[shownFormat || state.format].layout === "story");
  }

  function syncUi() {
    var fmt = FORMATS[state.format];
    var p = current();
    var isProduct = state.composition === "producto";
    U.$$("[data-ms-kit-set]", els.form).forEach(function (btn) {
      var on = state[btn.getAttribute("data-ms-kit-set")] === btn.getAttribute("data-ms-kit-value");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    els.priceRow.hidden = !isProduct;
    els.safeRow.hidden = fmt.layout !== "story";
    els.size.textContent = sizeText(fmt);
    if (p) {
      els.compHint.textContent = describeComposition(p);
      els.priceHint.textContent = "Precio del catálogo: " + U.money(p.price) + ". No se edita aquí.";
    }
    renderProductInfo(p);
  }

  /* Ajusta el marco al formato en el mismo instante en que se dibuja, para que
     nunca se vea la pieza anterior deformada con la proporción nueva. */
  function commitFrame(fmt) {
    els.frame.style.setProperty("--ms-kit-w", String(fmt.w));
    els.frame.style.setProperty("--ms-kit-h", String(fmt.h));
    if (shownFormat !== fmt.id) {
      shownFormat = fmt.id;
      els.canvas.classList.remove("is-fresh");
      void els.canvas.offsetWidth; // reinicia la animación de entrada
      els.canvas.classList.add("is-fresh");
    }
    els.canvas.setAttribute("aria-label", "Vista previa. " + altText() + ", " + sizeText(fmt));
    syncGuides();
  }

  /* ---- Dibujo ------------------------------------------------------------------------------ */

  function buildSpec(p, fmt, loaded, logo) {
    var cfg = MS.config || {};
    var isProduct = state.composition === "producto";
    return {
      format: fmt,
      accent: state.accent,
      composition: state.composition,
      label: fields.label.el.value,
      title: fields.title.el.value,
      support: fields.support.el.value,
      footer: fields.footer.el.value,
      showPrice: isProduct && state.showPrice,
      price: p.price,                                              // siempre el precio del catálogo
      currency: (cfg.currency && cfg.currency.symbol) || "S/",
      photos: loaded.map(function (r) { return r.img; }),
      logo: logo ? logo.img : null,
      brandName: (cfg.brand && cfg.brand.name) || ""
    };
  }

  function logoSrc() {
    var cfg = MS.config || {};
    return (cfg.brand && cfg.brand.logo) || DEFAULT_LOGO;
  }

  function redraw(announce) {
    var p = current();
    if (!started || !p) return lastDraw;
    var job = ++seq;
    var fmt = FORMATS[state.format];
    var sources = photoSources(p);
    dirty = false;

    if (!sources.length) {
      setExport(false);
      showVeil(true);
      setStatus("");
      showAlert("danger", [state.composition === "categoria"
        ? "Ningún producto de «" + p.category + "» tiene fotografía en el catálogo. Añade al menos una para generar la pieza."
        : "«" + p.name + "» todavía no tiene fotografía en el catálogo. Añádela para generar su afiche."]);
      lastDraw = Promise.resolve();
      return lastDraw;
    }

    if (!drawn) setStatus("Preparando la vista previa…");

    var photos = Promise.all(sources.map(function (s) {
      return loadImage(s.src).then(
        function (r) { return { img: r.img, tainted: r.tainted, name: s.name }; },
        function () { return { failed: true, name: s.name }; }
      );
    }));
    var logo = loadImage(logoSrc()).catch(function () { return null; });

    lastDraw = Promise.all([photos, logo, whenFonts()]).then(function (res) {
      if (job !== seq) return;
      var loaded = res[0].filter(function (r) { return !r.failed; });
      var failed = res[0].filter(function (r) { return r.failed; });
      var notes = [];

      if (!loaded.length) {
        setExport(false);
        showVeil(true);
        setStatus("");
        showAlert("danger", [failed.length > 1
          ? "No se pudieron cargar las fotografías de la categoría. Revisa tu conexión e inténtalo de nuevo."
          : "No se pudo cargar la fotografía de «" + failed[0].name + "». Revisa tu conexión e inténtalo de nuevo."]);
        return;
      }

      try {
        commitFrame(fmt);
        render(els.canvas, buildSpec(p, fmt, loaded, res[1]));
      } catch (err) {
        setExport(false);
        showVeil(true);
        setStatus("");
        showAlert("danger", ["Este navegador no pudo dibujar la pieza."]);
        return;
      }

      drawn = true;
      showVeil(false);
      setExport(true);

      if (failed.length) {
        notes.push("No se pudo cargar la fotografía de: " + failed.map(function (r) { return r.name; }).join(", ") + ". La pieza se generó con las demás.");
      }
      if (!res[1]) notes.push("No se pudo cargar el logo; la pieza muestra el nombre de la marca en su lugar.");
      if (loaded.some(function (r) { return r.tainted; }) || (res[1] && res[1].tainted)) {
        notes.push("Las imágenes vienen de otro servidor que no autoriza su exportación. La vista previa funciona, pero el navegador puede bloquear la descarga.");
      }
      if (notes.length) showAlert("warning", notes); else hideAlert();
      if (announce !== false) setStatus("Pieza lista: " + fmt.label + ".");
    }).catch(function () {
      if (job !== seq) return;
      setExport(false);
      showVeil(true);
      setStatus("");
      showAlert("danger", ["No se pudo preparar la pieza. Vuelve a cargar la página e inténtalo de nuevo."]);
    });
    return lastDraw;
  }

  var scheduleRedraw = U.debounce(function () { if (dirty) redraw(false); }, 140);

  function touch() {
    dirty = true;
    scheduleRedraw();
  }

  /* Antes de exportar se asegura de que el canvas refleja el último cambio. */
  function fresh() { return dirty ? redraw(false) : lastDraw; }

  /* ---- Exportación ----------------------------------------------------------------------------- */

  function toBlob(canvas) {
    return new Promise(function (resolve, reject) {
      try {
        if (typeof canvas.toBlob !== "function") { reject(new Error("sin-soporte")); return; }
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob); else reject(new Error("vacío"));
        }, "image/png");
      } catch (e) { reject(e); }
    });
  }

  function busy(btn, on) {
    if (!btn) return;
    btn.classList.toggle("is-loading", on);
    if (on) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
  }

  /* Si no hay pieza dibujada, el aviso visible ya explica el motivo. */
  function exportBlocked() {
    if (!canExport) return;
    setStatus("");
    showAlert("danger", ["El navegador no permitió exportar la imagen desde esta ubicación. Abre el kit desde el sitio publicado o un servidor local e inténtalo de nuevo."]);
    if (MS.toast) MS.toast("No se pudo exportar la imagen", { type: "error" });
  }

  function download(btn) {
    if (!canExport) return;
    busy(btn, true);
    fresh().then(function () {
      if (!canExport) throw new Error("sin-pieza");
      return toBlob(els.canvas);
    }).then(function (blob) {
      /* El enlace de descarga se crea y se pulsa dentro del gesto del usuario. */
      var name = fileName();
      var url = URL.createObjectURL(blob);
      var a = d.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      a.hidden = true;
      d.body.appendChild(a);
      a.click();
      d.body.removeChild(a);
      w.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      setStatus("Imagen generada: " + name + ". Si la descarga no empieza, usa «Abrir imagen».");
      if (MS.toast) MS.toast("PNG generado", { icon: "download" });
    }).catch(exportBlocked).then(function () { busy(btn, false); });
  }

  function releaseViewer() {
    if (MS.overlay && MS.overlay.isOpen(els.dialog)) return;
    els.dialogMedia.innerHTML = "";
    els.dialogLink.innerHTML = "";
    if (viewerUrl) {
      try { URL.revokeObjectURL(viewerUrl); } catch (e) { /* ya liberada */ }
      viewerUrl = "";
    }
  }

  function showViewer(url, isBlob, trigger) {
    var fmt = FORMATS[state.format];
    releaseViewer();
    viewerUrl = isBlob ? url : "";
    els.dialogMedia.innerHTML = String(html`<img class="ms-kit-dialog__img" src="${url}" alt="${altText()}" width="${fmt.w}" height="${fmt.h}" decoding="async">`);
    els.dialogLink.innerHTML = String(html`<a class="ms-btn ms-btn--primary" href="${url}" download="${fileName()}">${MS.icon("download")}<span>Descargar PNG</span></a>`);
    els.dialogSize.textContent = sizeText(fmt) + " · PNG";

    /* Si el entorno no admite URL blob en imágenes, se muestra la misma pieza como URL de datos. */
    var img = els.dialogMedia.firstElementChild;
    if (img && isBlob) {
      img.addEventListener("error", function () {
        try {
          var data = els.canvas.toDataURL("image/png");
          var link = els.dialogLink.firstElementChild;
          img.setAttribute("src", data);
          if (link) link.setAttribute("href", data);
        } catch (e) {
          MS.overlay.close(els.dialog, "error");
          exportBlocked();
        }
      }, { once: true });
    }

    MS.overlay.open(els.dialog, {
      trigger: trigger,
      onClose: function () { w.setTimeout(releaseViewer, 420); } // tras la transición de cierre
    });
  }

  /* Alternativa a la descarga: algunos visores bloquean las descargas iniciadas
     por la página, pero permiten guardar una imagen con el menú contextual. */
  function openViewer(btn) {
    if (!canExport || !MS.overlay || !els.dialog || !els.dialogMedia || !els.dialogLink || !els.dialogSize) return;
    busy(btn, true);
    fresh().then(function () {
      if (!canExport) throw new Error("sin-pieza");
      return toBlob(els.canvas);
    }).then(function (blob) {
      showViewer(URL.createObjectURL(blob), true, btn);
    }, function () {
      if (!canExport) return;
      /* Sin blob: una URL de datos sirve igual para verla y guardarla. */
      showViewer(els.canvas.toDataURL("image/png"), false, btn);
    }).catch(exportBlocked).then(function () { busy(btn, false); });
  }

  /* ---- Catálogo ------------------------------------------------------------------------------------ */

  function fillProducts() {
    var groups = [], map = {};
    products.forEach(function (p) {
      if (!map[p.category]) { map[p.category] = { name: p.category, items: [] }; groups.push(map[p.category]); }
      map[p.category].items.push(p);
    });
    els.product.innerHTML = String(html`${groups.map(function (g) {
      return html`<optgroup label="${g.name}">${g.items.map(function (p) {
        return html`<option value="${p.id}">${p.name}</option>`;
      })}</optgroup>`;
    })}`);
    if (!state.productId || !MS.catalog.byId(state.productId)) state.productId = products[0].id;
    els.product.value = state.productId;
  }

  function onCatalog(e) {
    var status = e && e.status;
    var retry = U.$('[data-ms-kit-action="retry"]', els.stateBox);
    if (status === "loading" || status === "idle") {
      if (retry) busy(retry, true);
      els.fieldset.disabled = true;
      setExport(false);
      hideAlert();
      if (!retry) showVeil(true);
      setStatus("Cargando el catálogo…");
      return;
    }
    if (status === "error") {
      els.fieldset.disabled = true;
      setExport(false);
      hideAlert();
      setStatus("");
      showState("error", (e && e.error) || "Revisa tu conexión e inténtalo de nuevo.");
      return;
    }
    if (status !== "ready") return;

    products = MS.catalog.all();
    if (els.seedNote) els.seedNote.hidden = !(typeof MS.catalog.usingSeed === "function" && MS.catalog.usingSeed());
    if (!products.length) {
      els.fieldset.disabled = true;
      setExport(false);
      setStatus("");
      showState("empty", "Cuando el catálogo tenga productos podrás generar sus afiches aquí.");
      return;
    }
    showState(null);
    showVeil(true);
    els.fieldset.disabled = false;
    fillProducts();
    fillTexts(FIELD_KEYS);
    syncUi();
    redraw(true);
  }

  /* ---- Eventos ---------------------------------------------------------------------------------------- */

  function setChoice(key, value) {
    if (!(key in state) || state[key] === value) return;
    if (key === "format" && !FORMATS[value]) return;
    state[key] = value;
    if (key === "composition") fillTexts(PRODUCT_FIELDS);
    syncUi();
    redraw(true);
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-ms-kit-set], [data-ms-kit-action]") : null;
    if (!t || t.disabled) return;
    if (t.hasAttribute("data-ms-kit-set")) {
      setChoice(t.getAttribute("data-ms-kit-set"), t.getAttribute("data-ms-kit-value"));
      return;
    }
    switch (t.getAttribute("data-ms-kit-action")) {
      case "download": download(t); break;
      case "open": openViewer(t); break;
      case "close-viewer": if (MS.overlay) MS.overlay.close(els.dialog, "button"); break;
      case "reset":
        fillTexts(FIELD_KEYS);
        redraw(false);
        setStatus("Textos restablecidos con los datos del catálogo.");
        break;
      case "retry": if (MS.catalog) MS.catalog.load({ force: true }); break;
      default: break;
    }
  }

  function onInput(e) {
    var key = e.target && e.target.getAttribute ? e.target.getAttribute("data-ms-kit-field") : null;
    if (!key || !fields[key]) return;
    markEdited(key);
    touch();
  }

  function onChange(e) {
    var t = e.target;
    if (t === els.product) {
      state.productId = t.value;
      fillTexts(PRODUCT_FIELDS);
      syncUi();
      redraw(true);
    } else if (t === els.priceToggle) {
      state.showPrice = t.checked;
      redraw(false);
    } else if (t === els.safeToggle) {
      state.showSafe = t.checked;
      syncGuides();
    }
  }

  function init() {
    if (started) return;
    var root = byId("ms-kit");
    if (!root) return;

    els = {
      form: byId("ms-kit-form"), fieldset: byId("ms-kit-fieldset"),
      product: byId("ms-kit-product"), productInfo: byId("ms-kit-product-info"),
      compHint: byId("ms-kit-composition-hint"),
      priceRow: byId("ms-kit-price-row"), priceToggle: byId("ms-kit-price"), priceHint: byId("ms-kit-price-hint"),
      safeRow: byId("ms-kit-safe-row"), safeToggle: byId("ms-kit-safe"),
      seedNote: byId("ms-kit-seed-note"),
      stage: byId("ms-kit-stage"), frame: byId("ms-kit-frame"), canvas: byId("ms-kit-canvas"),
      guides: byId("ms-kit-guides"), veil: byId("ms-kit-veil"), stateBox: byId("ms-kit-state"),
      size: byId("ms-kit-size"), status: byId("ms-kit-status"), alert: byId("ms-kit-alert"),
      download: U.$('[data-ms-kit-action="download"]', root), open: U.$('[data-ms-kit-action="open"]', root),
      dialog: byId("ms-kit-dialog"), dialogMedia: byId("ms-kit-dialog-media"),
      dialogLink: byId("ms-kit-dialog-link"), dialogSize: byId("ms-kit-dialog-size")
    };
    FIELD_KEYS.forEach(function (key) {
      fields[key] = { el: byId("ms-kit-" + key), tag: byId("ms-kit-" + key + "-edited"), def: "" };
    });
    var complete = FIELD_KEYS.every(function (key) { return !!fields[key].el; }) &&
      ["form", "fieldset", "product", "compHint", "priceRow", "priceToggle", "priceHint", "safeRow", "safeToggle",
        "stage", "frame", "canvas", "stateBox", "size"].every(function (key) { return !!els[key]; });
    if (!complete) return;
    started = true;

    /* Las guías usan las mismas medidas que el renderizador. */
    var story = FORMATS.historia;
    els.frame.style.setProperty("--ms-kit-safe-top", (SAFE.top / story.h * 100).toFixed(3) + "%");
    els.frame.style.setProperty("--ms-kit-safe-bottom", (SAFE.bottom / story.h * 100).toFixed(3) + "%");

    state.showPrice = els.priceToggle.checked;
    state.showSafe = els.safeToggle.checked;
    syncUi();

    d.addEventListener("click", onClick);
    els.form.addEventListener("input", onInput);
    els.form.addEventListener("change", onChange);
    els.form.addEventListener("submit", function (e) { e.preventDefault(); });

    /* La tipografía empieza a cargarse ya, en paralelo con el catálogo. Si aun así
       llega después del primer dibujo, la pieza se rehace con ella. */
    whenFonts();
    if (d.fonts && d.fonts.addEventListener) {
      d.fonts.addEventListener("loadingdone", function () {
        if (!drawn || fontRedraws >= 6) return;
        fontRedraws += 1;
        touch();
      });
    }

    if (!MS.catalog) {
      onCatalog({ status: "error", error: "No se encontró el catálogo de la tienda en esta página." });
      return;
    }
    MS.bus.on("catalog:status", onCatalog);
    onCatalog({ status: MS.catalog.status, error: MS.catalog.error });
  }

  MS.register("afichesKit", { init: init });

  MS.afichesKit = {
    redraw: function () { return redraw(false); },
    render: render,
    fileName: fileName,
    formats: function () {
      return Object.keys(FORMATS).map(function (id) { return Object.assign({}, FORMATS[id]); });
    }
  };

  /* Esta página no carga js/main.js: el kit arranca la aplicación y pide el catálogo. */
  U.ready(function () {
    MS.boot();
    if (MS.catalog && typeof MS.catalog.load === "function") MS.catalog.load();
  });
})(window, document);
