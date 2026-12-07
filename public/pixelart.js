/*
 * pixelart.js: small dithered pictures drawn from patterned cells on a 2D canvas.
 *
 *   Illustrations: <canvas class="dither-art" data-art="smile" data-palette="green" data-n="22" data-cell="5">
 *   Stacked bars:  PixelArt.bar(containerEl, [{ share, palette }, ...])
 *   Swap a picture: PixelArt.setArt(canvas, "frown", "pink")
 *
 * A cell's tone comes from a shade, a little fixed noise and a 4x4 Bayer threshold, and
 * every tone has its own tiny pattern (hatch, dots, fine lines, solid). Shapes fray at the
 * edge; bar segments fray into each other. Everything is still until hovered: then only
 * the cells near the pointer stir, and they settle back to the same picture afterwards.
 */
(function () {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // dark to light; the darkest tone only paints eyes, mouths and outlines
  const PALETTES = {
    orange:   ["#1A1C1B", "#FF5A1F", "#FF8A3D", "#FFC27A"],
    green:    ["#0B2215", "#1E8A4A", "#3FB37A", "#BDEBCD"],
    pink:     ["#3A0C1A", "#C42A55", "#EC5F86", "#F9C0CF"],
    ink:      ["#1A1C1B", "#4F5553", "#9AA19E", "#DCDFDB"],
    amber:    ["#1A1C1B", "#F08A00", "#FFB35C", "#FFE2AE"],
    night:    ["#3A2A22", "#FF5A1F", "#FF8A3D", "#FFC27A"],
    // stacked bars
    // the fifth colour is the bars' soft pixel shadow
    Positive: ["#0B2215", "#1E7A43", "#2F9E5F", "#8FD9AC", "#145C32"],
    Neutral:  ["#1A1C1B", "#9AA19E", "#B8BDBA", "#D9DCD9", "#7D8581"],
    Negative: ["#2A0A04", "#E0451B", "#FF6E33", "#FFB08A", "#B5300C"],
  };

  // ---------------- tiny maths ----------------
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const len = Math.hypot;
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  const bayerAt = (i, j) => bayer[(j & 3) * 4 + (i & 3)];
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function sdBox(x, y, w, h, r) {
    const qx = Math.abs(x) - w + r, qy = Math.abs(y) - h + r;
    return len(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }
  function sdSeg(px, py, ax, ay, bx, by) {
    const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
    const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
    return len(pax - bax * h, pay - bay * h);
  }
  function sdStar5(x, y, r, rf) {            // y points up
    const k1x = 0.809016994375, k1y = -0.587785252292, k2x = -k1x, k2y = k1y;
    x = Math.abs(x);
    let d = 2 * Math.max(k1x * x + k1y * y, 0); x -= d * k1x; y -= d * k1y;
    d = 2 * Math.max(k2x * x + k2y * y, 0); x -= d * k2x; y -= d * k2y;
    x = Math.abs(x); y -= r;
    const bax = rf * -k1y, bay = rf * k1x - 1;
    const h = clamp((x * bax + y * bay) / (bax * bax + bay * bay), 0, r);
    return len(x - bax * h, y - bay * h) * Math.sign(y * bax - x * bay);
  }
  function sdHeart(x, y) {                    // y points up, tip at 0, top near 1
    x = Math.abs(x);
    if (y + x > 1) return len(x - 0.25, y - 0.75) - Math.SQRT2 / 4;
    const m = 0.5 * Math.max(x + y, 0);
    return Math.sqrt(Math.min(x ** 2 + (y - 1) ** 2, (x - m) ** 2 + (y - m) ** 2)) * Math.sign(x - y);
  }
  const lit = (x, y, base = 0.55, k = 0.32) => base + k * (-x - y) * 0.7;   // light from the top left

  // ---------------- shapes: (x, y) in -1..1, y down; return [distance, shade 0..1] ----------------
  function face(mouth) {
    return (x, y) => {
      const d = len(x, y) - 0.86;
      let shade = lit(x, y, 0.62);
      const eye = Math.min(len(x + 0.3, y + 0.2), len(x - 0.3, y + 0.2)) - 0.12;
      if (eye < 0) shade = 0;
      if (mouth(x, y) < 0.07) shade = 0;
      return [d, shade];
    };
  }
  const SHAPES = {
    smile: face((x, y) => Math.abs(len(x, y + 0.05) - 0.48) + (y < 0.18 ? 1 : 0)),
    meh:   face((x, y) => sdSeg(x, y, -0.32, 0.38, 0.32, 0.38)),
    frown: face((x, y) => Math.abs(len(x, y - 1.0) - 0.55) + (y > 0.6 ? 1 : 0)),
    bubble(x, y) {
      const d = Math.min(sdBox(x, y + 0.12, 0.92, 0.62, 0.3), sdSeg(x, y, -0.45, 0.45, -0.72, 0.92) - 0.14);
      let shade = lit(x, y, 0.66);
      const lines = Math.min(
        sdSeg(x, y, -0.55, -0.35, 0.55, -0.35), sdSeg(x, y, -0.55, -0.05, 0.55, -0.05), sdSeg(x, y, -0.55, 0.25, 0.15, 0.25));
      if (lines < 0.07) shade = 0;
      return [d, shade];
    },
    talk(x, y) {                              // the textlens mark: a speech bubble with a smile
      const d = Math.min(sdBox(x, y + 0.14, 0.92, 0.66, 0.34), sdSeg(x, y, -0.42, 0.5, -0.7, 0.92) - 0.15);
      let shade = lit(x, y, 0.62);
      const eye = Math.min(len(x + 0.32, y + 0.36), len(x - 0.32, y + 0.36)) - 0.13;
      if (eye < 0) shade = 0;
      if (Math.abs(len(x, y + 0.3) - 0.48) < 0.09 && y > -0.02) shade = 0;
      return [d, shade];
    },
    star(x, y) {
      const d = sdStar5(x * 1.05, -y * 1.05 + 0.06, 0.95, 0.45);
      return [d, lit(x, y, 0.62) - smooth(-0.3, 0, d) * 0.2];
    },
    heart(x, y) { return [sdHeart(x * 0.68, -y * 0.68 + 0.5) / 0.68, lit(x, y, 0.6)]; },
    glass(x, y) {
      if (len(x + 0.18, y + 0.18) < 0.4)        // the lens itself: a faint, sparse fill
        return [hash(Math.floor(x * 20), Math.floor(y * 20)) < 0.22 ? -1 : 1, 0.95];
      const ring = Math.abs(len(x + 0.18, y + 0.18) - 0.56) - 0.16;
      const handle = sdSeg(x, y, 0.28, 0.28, 0.8, 0.8) - 0.15;
      return [Math.min(ring, handle), handle < 0 && ring > 0 ? 0.3 : lit(x, y, 0.55)];
    },
  };

  // ---------------- tiles: one per tone, per palette ----------------
  const tileCache = new Map();
  function tilesFor(name, cell, dpr) {
    const key = name + ":" + cell;
    if (tileCache.has(key)) return tileCache.get(key);
    const pal = PALETTES[name] || PALETTES.orange;
    const px = Math.max(1, Math.round(dpr));
    const tiles = [0, 1, 2, 3, 4].map((k) => {
      const t = document.createElement("canvas");
      t.width = t.height = cell;
      const g = t.getContext("2d");
      const fill = (c) => { g.fillStyle = c; g.fillRect(0, 0, cell, cell); };
      if (k === 0) fill(pal[0]);
      else if (k === 1) {                         // colour first, thin dark hatch on top
        fill(pal[1]); g.fillStyle = pal[0];
        for (let i = -cell; i < cell; i += px * 3) for (let j = 0; j < cell; j++) g.fillRect(i + j, j, px, 1);
      } else if (k === 2) {                       // dots
        fill(pal[1]); g.fillStyle = pal[2];
        const step = Math.max(2, Math.round(cell / 2.5));
        for (let i = 0; i < cell; i += step) for (let j = 0; j < cell; j += step) g.fillRect(i, j, px, px);
      } else if (k === 3) {                       // fine lines
        fill(pal[2]); g.fillStyle = pal[3];
        for (let i = 0; i < cell; i += px * 2) g.fillRect(i, 0, px, cell);
      } else fill(pal[3]);
      return t;
    });
    // flat tones for the bars: 5 = main colour, 6 = lighter, 7 = shadow (4 is already the lightest)
    [1, 2, pal[4] ? 4 : 0].forEach((k) => {
      const t = document.createElement("canvas");
      t.width = t.height = cell;
      const g = t.getContext("2d");
      g.fillStyle = pal[k]; g.fillRect(0, 0, cell, cell);
      tiles.push(t);
    });
    tileCache.set(key, tiles);
    return tiles;
  }

  const FLAT = [7, 5, 6, 4];                    // bar tones: shadow, main, lighter, lightest

  // ---------------- a sprite: a grid of cells, drawn from tiles ----------------
  // build() returns { cols, rows, cellCss, cells, palettes, radius }, where each cell is
  // { i, j, cx, cy (css px), d (edge distance, <0 inside; omit for "always"), edge, shade, p, b, n }
  function sprite(canvas, build, { fixedSize = false } = {}) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ctx = canvas.getContext("2d");
    const s = { canvas, build, cells: [], cell: 1, cellCss: 1, amp: 0, target: 0, t: 0, mx: -1e3, my: -1e3, radius: 60, rev: 1 };
    s.draw = function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const c of s.cells) {
        let w = 0;
        if (s.amp > 0.001) w = s.amp * (1 - smooth(s.radius * 0.2, s.radius, len(c.cx - s.mx, c.cy - s.my)));
        const wob = w ? vnoise(c.i * 0.5 + s.t * 2.2, c.j * 0.5 - s.t * 1.7) - 0.5 : 0;
        if (c.flat != null) {                       // bar cells: flat tones, ordered dither between them
          if (s.rev < 1 && c.u > s.rev * 1.35 - c.b * 0.35) continue;          // still building in
          const k = clamp(Math.floor(c.flat + c.b + wob * w * 2.4), -1, 2);
          ctx.drawImage(s.tiles[c.p][FLAT[k + 1]], c.i * s.cell, c.j * s.cell);
          continue;
        }
        if (c.d != null && 0.5 - (c.d + wob * w * 0.35) / c.edge <= c.b) continue;   // frayed edge
        const tiles = s.tiles[c.p];
        if (c.shade === 0) { ctx.drawImage(tiles[0], c.i * s.cell, c.j * s.cell); continue; }
        const level = c.shade * 4 + c.n * 0.9 + (c.b - 0.5) * 1.1 + wob * w * 2.6;
        ctx.drawImage(tiles[clamp(Math.floor(level), 1, 4)], c.i * s.cell, c.j * s.cell);
      }
    };
    s.layout = function layout() {
      const g = s.build();
      s.cell = Math.max(1, Math.round(g.cellCss * dpr));
      s.cellCss = g.cellCss;
      canvas.width = g.cols * s.cell;
      canvas.height = g.rows * s.cell;
      if (fixedSize) { canvas.style.width = g.cols * g.cellCss + "px"; canvas.style.height = g.rows * g.cellCss + "px"; }
      s.cells = g.cells;
      s.radius = g.radius;
      s.tiles = g.palettes.map((p) => tilesFor(p, s.cell, dpr));
      s.draw();
    };
    s.point = (e) => {
      const r = canvas.getBoundingClientRect();
      s.mx = ((e.clientX - r.left) / r.width) * (canvas.width / s.cell) * s.cellCss;
      s.my = ((e.clientY - r.top) / r.height) * (canvas.height / s.cell) * s.cellCss;
    };
    s.layout();
    attach(s);
    return s;
  }

  // an illustration: an N x N grid sampled from a shape
  const shapeBuild = (canvas) => () => {
    const shape = SHAPES[canvas.dataset.art] || SHAPES.smile;
    const N = +canvas.dataset.n || 22, cellCss = +canvas.dataset.cell || 5;
    const edge = (+canvas.dataset.fray || 2.6) / N;
    const seed = (canvas._seed = canvas._seed || Math.random() * 100);
    const cells = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N) * 2 - 1, y = ((j + 0.5) / N) * 2 - 1;
      const [d, shade] = shape(x, y);
      cells.push({ i, j, cx: (i + 0.5) * cellCss, cy: (j + 0.5) * cellCss, d, edge, shade, p: 0,
        b: bayerAt(i, j), n: vnoise(i * 0.35 + seed, j * 0.35) - 0.5 });
    }
    return { cols: N, rows: N, cellCss, cells, palettes: [canvas.dataset.palette || "orange"], radius: N * cellCss * 0.45 };
  };

  // ---------------- one shared loop for whichever sprites are stirring ----------------
  const live = new Set();
  let running = false, last = 0;
  function frame(now) {
    const real = (now - last) / 1000, dt = Math.min(0.05, real);
    last = now;
    for (const s of live) {
      // time-based easing: about 0.25s to wake, about 0.7s to settle, at any frame rate
      s.amp += (s.target - s.amp) * (1 - Math.exp(-real * (s.target > s.amp ? 12 : 6)));
      s.t += dt;
      s.draw();
      if (!s.target && s.amp < 0.002) { s.amp = 0; s.draw(); live.delete(s); }
    }
    if (live.size) requestAnimationFrame(frame);
    else running = false;
  }
  function wake(s) {
    if (reduce) return;
    live.add(s);
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  }
  function attach(s) {
    const el = s.canvas;
    el.addEventListener("pointerenter", (e) => { s.point(e); s.target = 1; wake(s); });
    el.addEventListener("pointermove", (e) => s.point(e));
    el.addEventListener("pointerleave", () => { s.target = 0; });
    el.addEventListener("pointerdown", (e) => {       // touch: a tap stirs it for a moment
      if (e.pointerType !== "touch") return;
      s.point(e); s.target = 1; wake(s);
      setTimeout(() => (s.target = 0), 900);
    });
  }

  document.querySelectorAll(".dither-art").forEach((c) => (c._sprite = sprite(c, shapeBuild(c), { fixedSize: true })));

  function setArt(canvas, art, palette) {
    canvas.dataset.art = art;
    if (palette) canvas.dataset.palette = palette;
    canvas._sprite && canvas._sprite.layout();
  }

  // ---------------- stacked bars ----------------
  // host: a positioned element; segments: [{ share, palette }]. Segments fray into each other.
  const bars = new Set();
  function bar(host, segments, { cellCss } = {}) {
    let canvas = host.querySelector(":scope > canvas.dither-bar");
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "dither-bar";
      canvas.setAttribute("aria-hidden", "true");
      host.prepend(canvas);
    }
    host.classList.add("has-dither");
    const seed = Math.random() * 100;
    const build = () => {
      const W = Math.max(1, host.clientWidth), H = Math.max(1, host.clientHeight);
      // chunky pixels: about seven rows whatever the bar's height
      const cc = cellCss || clamp(Math.round(H / 7), 4, 7);
      const cols = Math.ceil(W / cc), rows = Math.ceil(H / cc);
      const total = segments.reduce((a, s) => a + s.share, 0) || 1;
      let acc = 0;
      const starts = [];
      const stops = segments.map((s) => (starts.push(acc), (acc += s.share / total)));
      const cells = [];
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const b = bayerAt(i, j), n = vnoise(i * 0.22 + seed, j * 0.35) - 0.5;
        // where along the bar this cell sits, nudged so the seams between segments fray
        const x = (i + 0.5) / cols;
        const u = x + ((b - 0.5) * 2.2 + n * 2.5) / cols;
        let p = stops.findIndex((v) => u < v);
        if (p < 0) p = segments.length - 1;
        // tone: the main colour, lit along the top, a pixel shadow along the bottom,
        // and each segment dissolving into a lighter shade towards its end
        const t = clamp((x - starts[p]) / Math.max(stops[p] - starts[p], 1e-3), 0, 1);
        const y = (j + 0.5) / rows;
        const flat = 0.95 * smooth(0.5, 1.05, t) + 1.05 * smooth(0.42, 0, y) - 0.75 * smooth(0.7, 1, y) + n * 0.4 - 0.08;
        cells.push({ i, j, cx: (i + 0.5) * cc, cy: (j + 0.5) * cc, p, b, n, flat, u: x });
      }
      return { cols, rows, cellCss: cc, cells, palettes: segments.map((s) => s.palette), radius: 70 };
    };
    if (canvas._sprite) { canvas._sprite.build = build; canvas._sprite.layout(); }
    else { canvas._sprite = sprite(canvas, build); bars.add(canvas); }
    buildIn(canvas._sprite, host);
    return canvas;
  }

  // a bar builds itself left to right through the Bayer pattern the first time it is seen
  function buildIn(s, host) {
    if (reduce) return;
    s.rev = 0; s.draw();
    if (s._io) s._io.disconnect();
    s._io = new IntersectionObserver(([en]) => {
      if (!en.isIntersecting) return;
      s._io.disconnect();
      const t0 = performance.now(), dur = 1100;
      const step = (now) => {
        const k = clamp((now - t0) / dur, 0, 1);
        s.rev = 1 - (1 - k) ** 3;
        s.draw();
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, { threshold: 0.6 });
    s._io.observe(host);
  }
  // bars follow their container's width
  let rt;
  addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => bars.forEach((c) => (c.isConnected ? c._sprite.layout() : bars.delete(c))), 150);
  });

  // Dithered fill for big text: a light-to-dark ramp in the palette, drawn one cell per canvas
  // pixel and shown through the letters (background-clip: text, image-rendering: pixelated).
  function fillText(el, name, { cell = 4 } = {}) {
    const pal = PALETTES[name] || PALETTES.orange;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return;
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    const c = document.createElement("canvas");
    c.width = cols; c.height = rows;
    const g = c.getContext("2d");
    const tones = [pal[2], pal[1], pal[0]];           // light top, darker bottom
    const seed = name.length * 7.3;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const t = clamp(j / Math.max(1, rows - 1) + (vnoise(i * 0.12 + seed, j * 0.2) - 0.5) * 0.6, 0, 1) * 1.45;
        const k = Math.floor(t);
        g.fillStyle = tones[Math.min(2, k + (t - k > bayerAt(i, j) ? 1 : 0))];
        g.fillRect(i, j, 1, 1);
      }
    el.style.backgroundImage = `url(${c.toDataURL()})`;
    el.style.backgroundSize = `${cols * cell}px ${rows * cell}px`;
  }

  window.PixelArt = { bar, setArt, fillText, redrawBars: () => bars.forEach((c) => c.isConnected && c._sprite.layout()) };
})();
