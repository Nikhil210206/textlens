/*
 * The glass lens: a ray-marched rounded box (soft pebble, corner radius 0.3)
 * refracting a 2D canvas "wall of words". Three refraction samples split the colour,
 * plus a fresnel rim and two speculars. It drifts when idle and follows the cursor
 * with a 6%-per-frame lag. Falls back to the DOM wordmark if WebGL is missing.
 *
 *   window.Glass.setWords(["sentiment", "topic", ...])  repaints the wall; the new words
 *   dissolve in through an ordered-dither pattern instead of snapping.
 */
(function () {
  const canvas = document.getElementById("glass");
  const stage = document.getElementById("stage");
  const root = document.documentElement;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const DEFAULT_WORDS = [
    "love", "crash", "okay", "update", "ads", "perfect", "meh", "login",
    "recommend", "never", "again", "bug", "useless", "average", "smooth", "great",
  ];
  let words = DEFAULT_WORDS;

  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();

  // ---------------- WebGL setup ----------------
  const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false });
  if (!gl) {
    root.classList.add("no-webgl");
    window.Glass = { setWords() {} };
    return;
  }

  const VERT = `
    attribute vec2 aPos;
    void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `
    precision highp float;
    uniform sampler2D uTex;
    uniform sampler2D uOld;
    uniform float uMix;
    uniform vec2 uRes;
    uniform vec2 uPos;
    uniform vec2 uTilt;
    uniform float uTime;
    uniform float uSize;
    uniform vec3 uWarm;

    // 4x4 Bayer threshold, in chunky 3px cells, with a slight top-down sweep
    float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
    float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
    vec3 wall(vec2 uv) {
      if (uMix >= 1.0) return texture2D(uTex, uv).rgb;
      float th = bayer4(gl_FragCoord.xy / 3.0) * 0.75 + (1.0 - gl_FragCoord.y / uRes.y) * 0.25;
      return th < uMix ? texture2D(uTex, uv).rgb : texture2D(uOld, uv).rgb;
    }

    mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

    float sdRoundBox(vec3 p, vec3 b, float r) {
      vec3 q = abs(p) - b;
      return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
    }

    vec3 toLocal(vec3 p) {
      p.xy -= uPos;
      p.yz = rot(uTilt.y) * p.yz;
      p.xz = rot(uTilt.x) * p.xz;
      p.xy = rot(0.18 + sin(uTime * 0.21) * 0.08) * p.xy;
      return p;
    }

    float map(vec3 p) {
      p = toLocal(p);
      float r = uSize * 0.3;                     // soft pebble: corner radius 0.3
      return sdRoundBox(p, vec3(uSize, uSize * 0.92, uSize * 0.34) - r, r);
    }

    vec3 calcNormal(vec3 p) {
      vec2 e = vec2(0.0015, 0.0);
      return normalize(vec3(
        map(p + e.xyy) - map(p - e.xyy),
        map(p + e.yxy) - map(p - e.yxy),
        map(p + e.yyx) - map(p - e.yyx)));
    }

    // where a refracted ray meets the wall behind the glass, in screen uv
    vec2 wallUV(vec3 h, vec3 r) {
      float t = (-0.9 - h.z) / min(r.z, -0.05);
      vec3 q = h + r * t;
      vec2 p = q.xy * 3.0 / (4.0 - q.z);
      return p * vec2(uRes.y / uRes.x, 1.0) + 0.5;
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / uRes;
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
      vec3 ro = vec3(0.0, 0.0, 4.0);
      vec3 rd = normalize(vec3(p, -3.0));

      float t = 2.6, dmin = 1e3;
      bool hit = false;
      for (int i = 0; i < 90; i++) {
        float d = map(ro + rd * t);
        dmin = min(dmin, d);
        if (d < 0.0008) { hit = true; break; }
        t += d;
        if (t > 6.0) break;
      }

      vec3 bg = wall(uv);

      if (!hit) {
        // faint light on the silhouette, so the edge reads as glass
        float edge = 1.0 - smoothstep(0.0, 0.01, dmin);
        gl_FragColor = vec4(mix(bg, vec3(1.0), edge * 0.35), 1.0);
        return;
      }

      vec3 h = ro + rd * t;
      vec3 n = calcNormal(h);

      // three refraction samples: slight colour split at the edges
      float eta = 1.0 / 1.47;
      vec3 rr = refract(rd, n, eta - 0.025);
      vec3 rg = refract(rd, n, eta);
      vec3 rb = refract(rd, n, eta + 0.025);
      vec3 col = vec3(
        wall(wallUV(h, rr)).r,
        wall(wallUV(h, rg)).g,
        wall(wallUV(h, rb)).b);

      // a little warmth inside the glass
      float facing = max(dot(-rd, n), 0.0);
      col = mix(col, col * 0.94 + uWarm * 0.06, 0.6);

      // fresnel rim
      float fres = pow(1.0 - facing, 3.0);
      col = mix(col, vec3(1.0), fres * 0.55);

      // two speculars
      vec3 refl = reflect(rd, n);
      float s1 = pow(max(dot(refl, normalize(vec3(-0.55, 0.75, 0.6))), 0.0), 70.0);
      float s2 = pow(max(dot(refl, normalize(vec3(0.65, -0.35, 0.55))), 0.0), 18.0);
      col += vec3(1.0) * s1 * 0.85 + vec3(1.0, 0.95, 0.9) * s2 * 0.22;

      gl_FragColor = vec4(col, 1.0);
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (err) {
    console.warn("Glass shader failed, using the fallback:", err);
    root.classList.add("no-webgl");
    window.Glass = { setWords() {} };
    return;
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  ["uTex", "uOld", "uMix", "uRes", "uPos", "uTilt", "uTime", "uSize", "uWarm"].forEach(
    (n) => (U[n] = gl.getUniformLocation(prog, n))
  );

  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  function makeTex(unit) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return t;
  }
  const oldTex = makeTex(1);   // the previous wall, while the new one dissolves in
  const tex = makeTex(0);      // unit 0 stays active from here on
  gl.uniform1i(U.uTex, 0);
  gl.uniform1i(U.uOld, 1);
  let mix = 1, mixFrom = 0;
  gl.uniform1f(U.uMix, 1);

  const warm = hexToRgb(css("--glow-warm"));
  gl.uniform3f(U.uWarm, warm[0], warm[1], warm[2]);

  // ---------------- the wall of words (2D texture) ----------------
  const wall = document.createElement("canvas");

  function paintWall() {
    const w = canvas.width, h = canvas.height;
    wall.width = w;
    wall.height = h;
    const ctx = wall.getContext("2d");

    ctx.fillStyle = "#ffffff";          // white, so multiply-blending lets the glass panel show through
    ctx.fillRect(0, 0, w, h);

    // glow behind the glass's resting place (the only gradients in the system)
    const cx = w / 2, cy = h / 2;
    blob(ctx, cx - h * 0.08, cy - h * 0.05, h * 0.34, css("--glow-warm"), 0.55);
    blob(ctx, cx + h * 0.12, cy + h * 0.08, h * 0.26, css("--glow-amber"), 0.5);
    blob(ctx, cx + h * 0.02, cy + h * 0.16, h * 0.14, css("--glow-cool"), 0.35);

    // rows of thin lowercase words, offset like brickwork
    const size = Math.round(h / 4.6);
    ctx.font = `200 ${size}px "Host Grotesk", system-ui, sans-serif`;
    ctx.textBaseline = "alphabetic";
    const giant = css("--type-giant"), dim = css("--ink-dim");
    const gap = size * 0.32;
    let k = 0;
    for (let row = 0, y = size * 0.82; y < h + size; row++, y += size * 0.98) {
      ctx.fillStyle = row % 2 ? dim : giant;
      let x = -((row * size * 1.37) % (size * 2.2));
      while (x < w) {
        const word = words[k++ % words.length];
        ctx.fillText(word, x, y);
        x += ctx.measureText(word).width + gap;
      }
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wall);
  }

  function blob(ctx, x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const [cr, cg, cb] = hexToRgb(color).map((v) => Math.round(v * 255));
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${alpha})`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function hexToRgb(hex) {
    const v = hex.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  }

  // ---------------- size, motion, render ----------------
  const DPR_SCALE = 0.8;
  let worldW = 1;
  const pos = { x: 0, y: 0 }, target = { x: 0, y: 0 }, tilt = { x: 0, y: 0 };
  let pointerActive = false, lastPointer = 0, visible = true, running = false;
  const start = performance.now();

  function resize() {
    const r = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * DPR_SCALE;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    worldW = (r.width / r.height) * (4 / 3);          // world units across at z = 0
    const size = Math.min(0.3, worldW * 0.16);
    gl.uniform1f(U.uSize, size);
    paintWall();
    if (reduceMotion) draw(0);
  }

  function draw(time) {
    gl.uniform2f(U.uPos, pos.x, pos.y);
    gl.uniform2f(U.uTilt, tilt.x, tilt.y);
    gl.uniform1f(U.uTime, time);
    gl.uniform1f(U.uMix, mix);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function frame(now) {
    if (!visible) { running = false; return; }
    const t = (now - start) / 1000;
    if (!pointerActive || now - lastPointer > 3000) {
      pointerActive = false;
      target.x = Math.sin(t * 0.31) * worldW * 0.12;
      target.y = Math.cos(t * 0.23) * 0.07;
    }
    const dx = target.x - pos.x, dy = target.y - pos.y;
    pos.x += dx * 0.06;                               // follow with a lag
    pos.y += dy * 0.06;
    tilt.x += (dx * 1.6 + Math.sin(t * 0.4) * 0.12 - tilt.x) * 0.08;  // tilt toward it
    tilt.y += (-dy * 1.6 + Math.cos(t * 0.33) * 0.1 - tilt.y) * 0.08;
    if (mix < 1) mix = Math.min(1, (now - mixFrom) / 1100);
    draw(t);
    requestAnimationFrame(frame);
  }

  function run() {
    if (reduceMotion || running) return;
    running = true;
    requestAnimationFrame(frame);
  }

  stage.parentElement.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    if (e.clientY > r.bottom) return;
    const px = (e.clientX - r.left - r.width / 2) / r.height;
    const py = -(e.clientY - r.top - r.height / 2) / r.height;
    target.x = Math.max(-worldW * 0.4, Math.min(worldW * 0.4, px * (4 / 3)));
    target.y = Math.max(-0.45, Math.min(0.45, py * (4 / 3)));
    pointerActive = true;
    lastPointer = performance.now();
  });

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) run();
  }).observe(stage);

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });

  // the first frame needs no text; repaint once the font has arrived
  resize();
  run();
  document.fonts.load('200 100px "Host Grotesk"').then(paintWall).catch(() => {});

  window.Glass = {
    setWords(list) {
      words = list && list.length >= 3 ? list : DEFAULT_WORDS;
      if (!reduceMotion && visible) {
        // keep the current wall on unit 1, paint the new one, then dissolve between them
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, oldTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wall);
        mix = 0;
        mixFrom = performance.now();
      }
      paintWall();
      if (reduceMotion) draw(0);
    },
  };
})();
