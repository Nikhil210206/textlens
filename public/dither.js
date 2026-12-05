/*
 * dither.js: procedural noise, ordered dithering and halftone in one small WebGL shader.
 *
 *   const d = Dither.create(canvas, {
 *     mode: "dither" | "halftone",
 *     palette: ["#hex", x4],      dark to light; a 5th colour paints the asterisk
 *     cell: 9,                    pixel cell size in CSS px
 *     star: true,                 draw the ✳ mark in the middle (dither mode)
 *     mask: (ctx, w, h) => {},    halftone mode: paint white where the dots go
 *     pointer: element,           where the cursor lens listens (default: the canvas)
 *   });
 *   d.set({ palette, speed, develop, starScale }); d.redraw(); d.destroy();
 *
 * Dither mode: domain-warped fbm noise, quantised into cells (some cells merge into
 * bigger blocks), then a 4x4 Bayer threshold picks one of four tones, and each tone has
 * its own tiny pattern (solid, diagonal hatch, dots, fine lines). Halftone mode: a dot
 * grid whose dot size follows a mask (a word) times the noise.
 * In both, the cursor is a magnifier: the field under it zooms in and the cells shrink.
 * Options that change that:
 *   still: true    the field holds still; only the patch under the cursor stirs (no zoom),
 *                  and nothing is drawn while the pointer is away
 *   spot: true     only draw the field around the cursor, over `bg`; `base` (0-1) keeps a
 *                  sparse scatter of it everywhere; the edge of the patch is dithered too
 *   moveOnly: true the patch fades once the pointer stops moving
 */
(function () {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const VERT = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }";

  const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform float uLens;
uniform float uLensR;
uniform float uMag;
uniform float uCell;
uniform float uMode;
uniform float uDevelop;
uniform float uStar;
uniform float uStarScale;
uniform vec2 uStarPos;
uniform float uScale;
uniform vec3 uC0, uC1, uC2, uC3, uC4;
uniform sampler2D uMask;
uniform float uStill;
uniform float uSpot;
uniform float uBase;
uniform vec3 uBg;
uniform float uReveal;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
// six-armed asterisk
float star(vec2 p, float r, float w) {
  float d = 1e3;
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 1.0472 + 0.5236;
    vec2 dir = vec2(cos(a), sin(a)) * r;
    d = min(d, sdSeg(p, -dir, dir));
  }
  return d - w;
}

void main() {
  vec2 frag = gl_FragCoord.xy;

  // the cursor lens: magnify the field around the pointer and make its cells finer
  float d = length(frag - uMouse);
  float lens = uLens * (1.0 - smoothstep(uLensR * 0.35, uLensR, d));
  vec2 q = uMouse + (frag - uMouse) * (1.0 - uMag * lens);
  float cell = uCell * (1.0 - 0.55 * lens * (1.0 - uStill)); // under the cursor the cells get finer: focus
  cell = mix(uCell * 9.0, cell, uDevelop);               // the loader "develops" from huge cells

  if (uMode > 0.5) {
    // ---------------- halftone ----------------
    vec2 id = floor(q / cell);
    vec2 cc = (id + 0.5) * cell;
    vec2 local = q - cc;
    float m = texture2D(uMask, cc / uRes).r;
    float n = fbm(cc / uRes.y * 3.0 + vec2(uTime * 0.05, -uTime * 0.03));
    float v = m * (0.5 + 0.6 * n) + lens * m * 0.35;
    float r = 0.5 * cell * 1.2 * sqrt(clamp(v, 0.0, 1.0));
    float dotA = (1.0 - smoothstep(r - 0.8, r + 0.8, length(local))) * step(0.03, v);
    vec3 ink = mix(uC1, uC2, smoothstep(0.2, 0.9, lens));
    gl_FragColor = vec4(mix(uC0, ink, dotA), 1.0);
    return;
  }

  // ---------------- dither ----------------
  // some regions merge into blocks twice the size, like a quadtree
  vec2 big = floor(q / (cell * 2.0));
  float merge = step(0.62, hash(big + 7.0));
  float c = mix(cell, cell * 2.0, merge);
  vec2 id = floor(q / c);
  vec2 cc = (id + 0.5) * c;
  vec2 local = fract(q / c);

  vec2 uv = cc / uRes.y * uScale;
  // still mode: the field is frozen, and only the patch under the cursor is stirred
  float t = mix(uTime * 0.07, 3.0, uStill);
  vec2 stir = uStill * lens * vec2(sin(uTime * 1.3), cos(uTime * 0.9)) * 0.55;
  vec2 w = vec2(fbm(uv + vec2(t, 0.0) + stir), fbm(uv + vec2(5.2, 1.3) - t - stir));
  float v = fbm(uv + 1.7 * w + vec2(0.0, t * 0.6));
  float raw = v;
  v = smoothstep(0.2, 0.8, v);

  // a soft glow gathers around the asterisk
  vec2 sc = uStarPos * uRes;
  float side = min(uRes.x, uRes.y);
  vec2 sp = (cc - sc) / side;
  float rs = uStarScale;
  float halo = uStar * (1.0 - smoothstep(0.0, rs * 1.6, length(sp)));
  v = clamp(v + halo * 0.35, 0.0, 1.0);

  float level = v * 4.0 + (bayer4(id) - 0.5) * 1.1;
  float k = clamp(floor(level), 0.0, 3.0);

  vec3 col;
  if (k < 0.5) {
    col = uC0;
  } else if (k < 1.5) {                                   // diagonal hatch
    float line = step(0.55, fract((local.x + local.y) * 2.0));
    col = mix(uC0, uC1, line);
  } else if (k < 2.5) {                                   // dots
    float dt = 1.0 - step(0.26, length(fract(local * 2.0) - 0.5));
    col = mix(uC2, uC1, dt);
  } else {                                                // fine vertical lines
    float ln = step(0.7, fract(local.x * 3.0));
    col = mix(uC3, uC2, ln);
  }

  // the asterisk: crisp, unpixelated, with a hard offset shadow
  if (uStar > 0.5) {
    vec2 p = (q - sc) / side;
    mat2 R = rot(uTime * 0.12 * (1.0 - uStill));
    float s = star(R * p, rs, rs * 0.17);
    float sh = star(R * (p - vec2(0.012, -0.016)), rs, rs * 0.17);
    col = mix(col, uC0, (1.0 - smoothstep(0.0, 0.003, sh)) * 0.55);
    col = mix(col, uC4, 1.0 - smoothstep(0.0, 0.0025, s));
  }

  // spot mode: the field only shows around the cursor, with a dithered edge
  // contour mode: dithered isolines of the noise, like a topographic map; every third is darker
  // streak mode: long horizontal combed strands, like text swept clean, thinning to dust
  if (uSpot > 2.5) {
    vec2 sv = vec2(uv.x * 0.22, uv.y * 4.2) + stir * vec2(0.6, 2.0);
    float s = fbm(sv + 0.6 * vec2(fbm(sv * 0.5 + 3.1), 0.0));
    float ridge = 1.0 - abs(s * 2.0 - 1.0);                    // 1 along each strand
    float strand = smoothstep(0.8, 0.97, ridge) * smoothstep(0.15, 0.5, fbm(uv * 0.8 + 2.0));
    float dust = smoothstep(0.66, 0.92, fbm(uv * 3.0 + 8.0)) * 0.22;
    float m = max(strand * 0.75, dust) + lens * 0.35 * max(strand, 0.25);
    float keep = step(bayer4(id) + 0.001, m);
    float hot = step(0.85, strand) * step(bayer4(id), 0.4);
    vec3 ink = mix(mix(uC2, uC3, hot), uC4, step(0.5, lens) * strand);
    gl_FragColor = vec4(mix(uBg, ink, keep), 1.0);
    return;
  }
  if (uSpot > 1.5) {
    float f = raw * 11.0;
    float dist = abs(fract(f + 0.5) - 0.5);                   // 0 on a contour line
    float line = 1.0 - smoothstep(0.015, 0.085, dist);
    float major = step(0.5, 1.0 - abs(mod(floor(f + 0.5), 3.0) - 0.0));
    float keep = step(bayer4(id) + 0.001, line * (0.55 + 0.45 * major) + lens * line * 0.4);
    // under the cursor the lines pick up the accent colour
    vec3 ink = mix(mix(uC2, uC3, major), uC4, smoothstep(0.25, 0.8, lens));
    gl_FragColor = vec4(mix(uBg, ink, keep), 1.0);
    return;
  }
  // the scatter clusters where the noise is high; uReveal lets the cursor uncover more
  if (uSpot > 0.5) {
    float m = max(uBase * smoothstep(0.35, 0.95, v) * 1.6, lens * uReveal);
    col = mix(uBg, col, step(bayer4(id) + 0.001, m));
  }

  gl_FragColor = vec4(col, 1.0);
}`;

  const hex = (h) => {
    const v = h.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  };

  function create(canvas, opts = {}) {
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) return null;

    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (err) {
      console.warn("Dither shader failed:", err);
      return null;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const U = {};
    ["uRes", "uTime", "uMouse", "uLens", "uLensR", "uMag", "uCell", "uMode", "uDevelop", "uStar", "uStarScale",
     "uScale", "uStarPos", "uC0", "uC1", "uC2", "uC3", "uC4", "uMask", "uStill", "uSpot", "uBase", "uBg", "uReveal"].forEach((n) => (U[n] = gl.getUniformLocation(prog, n)));

    // mask texture (halftone); a 1x1 white pixel until a mask is painted
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.uniform1i(U.uMask, 0);
    const maskCanvas = document.createElement("canvas");

    const s = {
      mode: opts.mode === "halftone" ? 1 : 0,
      palette: opts.palette || ["#1A1C1B", "#C93A17", "#FF7A3D", "#FFB35C", "#F6EBDD"],
      cell: opts.cell || 9,
      scale: opts.scale || 2.2,
      star: opts.star ? 1 : 0,
      starScale: opts.starScale || 0.26,
      starPos: opts.starPos || [0.5, 0.5],
      develop: opts.develop == null ? 1 : opts.develop,
      speed: 1,
      lensR: opts.lensR || 150,
      mag: opts.mag || 0,                 // 0: the lens only sharpens; >0: it also magnifies
      lowres: !!opts.lowres,              // one canvas pixel per cell, scaled up by CSS (cheap)
      maxDpr: opts.maxDpr || 1.5,
      fps: opts.fps || 60,                // a background field can tick slower
      still: !!opts.still,
      spot: opts.spot || false,          // true: a patch around the cursor; "contour": dithered contour lines
      base: opts.base || 0,
      bg: opts.bg || "#FFFFFF",
      reveal: opts.reveal == null ? 1 : opts.reveal,   // spot mode: 0 = the cursor only stirs what is there
      moveOnly: !!opts.moveOnly,
      mask: opts.mask || null,
    };
    let dpr = 1, time = Math.random() * 50, last = performance.now(), lastDraw = 0;
    let running = false, visible = true, alive = true, lastMove = 0;
    const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999 };
    let lens = 0, lensTarget = 0;

    function applyPalette() {
      const p = s.palette;
      ["uC0", "uC1", "uC2", "uC3", "uC4"].forEach((n, i) => gl.uniform3fv(U[n], hex(p[Math.min(i, p.length - 1)])));
    }
    function paintMask() {
      if (!s.mask) return;
      maskCanvas.width = canvas.width;
      maskCanvas.height = canvas.height;
      const ctx = maskCanvas.getContext("2d");
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
      ctx.fillStyle = "#fff";
      s.mask(ctx, maskCanvas.width, maskCanvas.height);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    }
    function resize() {
      const r = canvas.getBoundingClientRect();
      dpr = s.lowres ? 1 / s.cell : Math.min(window.devicePixelRatio || 1, s.maxDpr);
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
      paintMask();
      draw();
    }
    function draw() {
      if (!alive) return;
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform1f(U.uTime, time);
      gl.uniform2f(U.uMouse, mouse.x, mouse.y);
      gl.uniform1f(U.uLens, lens);
      gl.uniform1f(U.uLensR, s.lensR * dpr);
      gl.uniform1f(U.uMag, s.mag);
      gl.uniform1f(U.uCell, s.cell * dpr);
      gl.uniform1f(U.uMode, s.mode);
      gl.uniform1f(U.uDevelop, s.develop);
      gl.uniform1f(U.uStar, s.star);
      gl.uniform1f(U.uStarScale, s.starScale);
      gl.uniform2f(U.uStarPos, s.starPos[0], s.starPos[1]);
      gl.uniform1f(U.uScale, s.scale);
      gl.uniform1f(U.uStill, s.still ? 1 : 0);
      gl.uniform1f(U.uSpot, s.spot === "streaks" ? 3 : s.spot === "contour" ? 2 : s.spot ? 1 : 0);
      gl.uniform1f(U.uBase, s.base);
      gl.uniform3fv(U.uBg, hex(s.bg));
      gl.uniform1f(U.uReveal, s.reveal);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function frame(now) {
      if (!alive || !visible || document.hidden) { running = false; return; }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!reduce) time += dt * s.speed;
      if (s.moveOnly && lensTarget > 0 && now - lastMove > 650) lensTarget = 0;
      lens += (lensTarget - lens) * (lensTarget > lens ? 0.12 : 0.06);
      mouse.x += (mouse.tx - mouse.x) * 0.22;
      mouse.y += (mouse.ty - mouse.y) * 0.22;
      // still fields stop drawing once the pointer has gone and the patch has settled
      if (s.still && lensTarget === 0 && lens < 0.004) { lens = 0; draw(); running = false; return; }
      if (now - lastDraw >= 1000 / s.fps - 2) { lastDraw = now; draw(); }
      // with reduced motion, only keep drawing while the lens is still settling
      if (reduce && Math.abs(lensTarget - lens) < 0.01 && Math.abs(mouse.tx - mouse.x) < 0.5) { running = false; return; }
      requestAnimationFrame(frame);
    }
    function run() {
      if (running || !alive) return;
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }

    const target = opts.pointer || canvas;
    const onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) * dpr;
      mouse.ty = (r.bottom - e.clientY) * dpr;
      if (mouse.x < -9000) { mouse.x = mouse.tx; mouse.y = mouse.ty; }
      lensTarget = e.pointerType === "touch" ? 0 : 1;
      lastMove = performance.now();
      run();
    };
    const onLeave = () => { lensTarget = 0; run(); };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerleave", onLeave);

    const io = new IntersectionObserver(([en]) => {
      visible = en.isIntersecting;
      if (visible && !reduce) run();
    });
    io.observe(canvas);
    const onVis = () => !document.hidden && visible && !reduce && run();
    document.addEventListener("visibilitychange", onVis);
    let rt;
    const onResize = () => { clearTimeout(rt); rt = setTimeout(resize, 120); };
    window.addEventListener("resize", onResize);

    applyPalette();
    resize();
    if (!reduce) run();

    return {
      canvas,
      set(o) {
        Object.assign(s, o);
        if (o.palette) applyPalette();
        if (o.mask) paintMask();
        if (o.mode) s.mode = o.mode === "halftone" ? 1 : 0;
        draw();
        if (!reduce) run();
      },
      get state() { return s; },
      redraw() { paintMask(); draw(); },
      resize,
      destroy() {
        alive = false;
        io.disconnect();
        target.removeEventListener("pointermove", onMove);
        target.removeEventListener("pointerleave", onLeave);
        window.removeEventListener("resize", onResize);
        document.removeEventListener("visibilitychange", onVis);
        const ext = gl.getExtension("WEBGL_lose_context");
        ext && ext.loseContext();
      },
    };
  }

  window.Dither = { create };
})();
