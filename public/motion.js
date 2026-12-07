/*
 * textlens motion: everything that moves.
 *   - the loader: a dithered field develops from big blocks into fine ones while it counts to 100
 *   - Lenis smooth scroll, synced with GSAP ScrollTrigger
 *   - the portal: scrolling into Method pins the page and a dithered circle opens to fill it
 *   - a cursor that snaps onto buttons, fills them and pulls them toward the pointer
 *   - the shader pieces: the hero lens (✳), the mood capsule, the halftone wordmark, a faint grain
 *   - the hero ticket: one review is read, cleaned and stamped, then the next one prints
 *   - rolling labels, headings rising word by word, count-ups, marquee
 * Reduced motion: no loader, no Lenis, no portal, no custom cursor, static frames.
 *
 *   Motion.roll(el, text)  Motion.countUp(el, n, opts)  Motion.setWords(list)
 *   Motion.scrollTo(el)    Motion.setMood(overall)      Motion.busy(on)   Motion.refresh()
 */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const html = document.documentElement;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const G = window.gsap, ST = window.ScrollTrigger;
  if (G && ST) G.registerPlugin(ST);

  const PALETTES = {
    // bright orange: no brown or rust mid-tones
    specimen: ["#1A1C1B", "#FF5A1F", "#FF8A3D", "#FFC27A", "#FFF6EC"],
    loader:   ["#1A1C1B", "#FF5A1F", "#FF8A3D", "#FFC27A", "#FFF6EC"],
    portal:   ["#141615", "#2A1C15", "#FF5A1F", "#FF8A3D", "#FFF6EC"],
    // backgrounds: [_, _, minor ink, major ink, accent under the cursor]
    grain:    ["#FFFFFF", "#FFFFFF", "#D9DCD8", "#C8CCC8", "#FF8A3D"],
    night:    ["#141615", "#141615", "#242725", "#4A2A1C", "#FF5A1F"],
    feeling:  ["#E6E9E6", "#E6E9E6", "#D5D9D5", "#C2C7C3", "#FF7A33"],   // topographic contours
    cleaning: ["#F3F4F1", "#F3F4F1", "#DCDFDB", "#C4C9C5", "#FF7A33"],   // swept strands
    topics:   ["#C9CEC9", "#D3D7D3", "#CDD2CD", "#DADDD9", "#FF7A33"],   // clusters of scatter
    Negative: ["#1F0905", "#E0451B", "#FF6E33", "#FFB08A", "#FFE9DC"],
    Positive: ["#0B2215", "#1E6B3A", "#3FA393", "#BFE3C9", "#F2FBF5"],
    Neutral:  ["#1A1C1B", "#4F5553", "#9AA19E", "#FFB35C", "#FFF6EA"],
    halftone: ["#E6E9E6", "#1A1C1B", "#FF6A2B"],
  };

  // ---------------- smooth scroll ----------------
  let lenis = null;
  if (!reduce && window.Lenis) {
    lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 0.9 });
    html.classList.add("smooth-scroll");
    if (G && ST) {
      lenis.on("scroll", ST.update);
      G.ticker.add((t) => lenis.raf(t * 1000));
      G.ticker.lagSmoothing(0);
    } else {
      const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
      requestAnimationFrame(raf);
    }
  }
  function scrollTo(target) {
    const el = typeof target === "string" ? $(target) : target;
    if (!el) return;
    if (lenis) lenis.scrollTo(el, { offset: -88, duration: 1.3 });
    else el.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const el = document.querySelector(a.getAttribute("href"));
    if (!el || el.closest("[hidden]")) return;
    e.preventDefault();
    scrollTo(el);
  });

  // ---------------- rolling labels ----------------
  function roll(el, text) {
    text = text == null ? el.textContent.trim() : text;
    const wrap = document.createElement("span");
    wrap.className = "roll";
    const a = document.createElement("span");
    a.textContent = text;
    const b = document.createElement("span");
    b.textContent = text;
    b.setAttribute("aria-hidden", "true");
    wrap.append(a, b);
    el.replaceChildren(wrap);
    const host = el.closest("a, button");
    if (host) host.setAttribute("aria-label", text);
  }
  $$(".navpill a, .btn-text, #new-analysis, .footer-link").forEach((el) => roll(el));

  // ---------------- headings rise word by word ----------------
  const riseObserver = new IntersectionObserver(
    (entries) => entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add("in");
      riseObserver.unobserve(e.target);
    }),
    { rootMargin: "0px 0px -8% 0px" }
  );
  $$(".rise").forEach((el) => {
    const words = el.textContent.trim().split(/\s+/);
    el.setAttribute("aria-label", words.join(" "));
    el.replaceChildren();
    words.forEach((w, i) => {
      const outer = document.createElement("span");
      outer.className = "w";
      outer.setAttribute("aria-hidden", "true");
      const inner = document.createElement("span");
      inner.className = "wi";
      inner.style.setProperty("--i", i);
      inner.textContent = w;
      outer.append(inner);
      el.append(outer, i < words.length - 1 ? " " : "");
    });
  });

  // ---------------- count-up numbers ----------------
  function countUp(el, to, { decimals = 0, suffix = "" } = {}) {
    const show = (v) => (el.textContent = v.toFixed(decimals) + suffix);
    const token = (el._count = {});
    if (reduce) return show(to);
    show(0);
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now(), dur = 1400;
      const step = (now) => {
        if (el._count !== token) return;
        const p = Math.min(1, (now - t0) / dur);
        show(to * (1 - Math.pow(1 - p, 4)));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, { threshold: 0.3 });
    io.observe(el);
  }

  // ---------------- marquee of review words ----------------
  const marquee = $("#marquee");
  const track = $(".marquee-track", marquee);
  const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/></svg>';
  const DEFAULT_WORDS = ["love", "crash", "okay", "update", "ads", "perfect", "meh", "login", "recommend", "bug", "useless", "smooth", "great"];
  let half = 0, mx = 0, dir = -1, boost = 0, marqueeOn = false;
  const measure = () => (half = track.firstChild ? track.firstChild.offsetWidth : 0);

  function setWords(list) {
    const words = list && list.length >= 3 ? list.slice(0, 16) : DEFAULT_WORDS;
    const group = () => {
      const g = document.createElement("div");
      g.className = "marquee-group";
      words.forEach((w, i) => {
        const s = document.createElement("span");
        s.textContent = w;
        if (i % 2) s.className = "dim";
        const star = document.createElement("i");
        star.innerHTML = STAR;
        g.append(s, star);
      });
      return g;
    };
    track.replaceChildren(group(), group());
    measure();
    mx = 0;
  }
  setWords();
  document.fonts.ready.then(measure);
  window.addEventListener("resize", measure);

  let lastY = scrollY;
  addEventListener("scroll", () => {
    const dy = scrollY - lastY;
    lastY = scrollY;
    if (dy) {
      dir = dy > 0 ? -1 : 1;
      boost = Math.min(14, boost + Math.abs(dy) * 0.05);
    }
  }, { passive: true });

  function marqueeFrame() {
    if (!marqueeOn) return;
    boost *= 0.92;
    mx += dir * (0.5 + boost);
    if (half) {
      if (mx <= -half) mx += half;
      if (mx > 0) mx -= half;
    }
    track.style.transform = `translate3d(${mx.toFixed(2)}px,0,0)`;
    requestAnimationFrame(marqueeFrame);
  }
  if (!reduce) {
    new IntersectionObserver(([entry]) => {
      const was = marqueeOn;
      marqueeOn = entry.isIntersecting;
      if (marqueeOn && !was) requestAnimationFrame(marqueeFrame);
    }).observe(marquee);
  }

  // ---------------- scroll progress line ----------------
  const bar = $("#scroll-progress");
  let ticking = false;
  addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const max = html.scrollHeight - innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    });
  }, { passive: true });

  // ---------------- shader pieces ----------------
  const D = window.Dither;

  // the light sheets: a different dither per page, all still until the cursor moves.
  // Feeling: contour lines. Cleaning: long swept strands. Topics: clusters of scatter.
  const sheets = [];
  const sheet = (id, opts) => {
    const c = $(id);
    const fx = c && D && D.create(c, {
      lowres: true, fps: 30, lensR: 150, still: true, moveOnly: true, pointer: c.closest(".field"), ...opts,
    });
    if (c && !fx) c.parentElement.remove();
    fx && sheets.push(fx);
    return fx;
  };

  // the hero lens: the field sharpens under the pointer, the asterisk sits in the middle
  const specimen = $("#specimen");
  const specimenFx = D && D.create($("#specimen-canvas"), {
    palette: PALETTES.specimen, cell: 9, star: true, starScale: 0.2, starPos: [0.5, 0.5], scale: 1.6, lensR: 120, pointer: $("#lens"),
    still: true,                                       // holds still; only the patch under the cursor stirs
  });
  if (!specimenFx) specimen.classList.add("is-fallback");


  let capsuleFx = null;
  function setMood(overall) {
    const o = String(overall || "").toLowerCase();
    const mood = o.includes("negative") ? "Negative" : o.includes("positive") ? "Positive" : "Neutral";
    const capsule = $(".capsule");
    if (!capsule) return;                 // the results page no longer has the mood capsule
    capsule.dataset.mood = mood;
    if (!D) return;
    if (!capsuleFx) {
      capsuleFx = D.create($("#capsule-canvas"), { palette: PALETTES[mood], cell: 7, scale: 1.4, lensR: 90, pointer: capsule });
      if (capsuleFx) capsule.classList.add("has-canvas");
    } else {
      capsuleFx.resize();
      capsuleFx.set({ palette: PALETTES[mood] });
    }
  }

  // while the server works, the whole lens comes alive and its ring spins up
  function busy(on) {
    specimenFx && specimenFx.set({ still: !on, speed: on ? 5 : 1 });
    specimen.classList.toggle("is-busy", on);
  }

  // ---------------- the hero ticket: one review at a time ----------------
  const EXAMPLES = [
    { no: 214,  text: "Battery lasts all day and the screen is gorgeous.", label: "Positive", probs: [0.86, 0.09, 0.05] },
    { no: 1087, text: "It's okay for the price, nothing special.", label: "Neutral", probs: [0.24, 0.55, 0.21] },
    { no: 3302, text: "Crashes every time I open it after the update.", label: "Negative", probs: [0.04, 0.08, 0.88] },
    { no: 4810, text: "Love the new design, but way too many ads now.", label: "Neutral", probs: [0.31, 0.46, 0.23] },
  ];
  const demo = $("#demo");
  const textEl = $("#demo-text"), labelEl = $("#demo-label"), noEl = $("#demo-no");
  const stamp = $("#demo-stamp"), confEl = $("#demo-conf");
  const probSpans = $$("#demo-prob span"), steps = $$(".demo-steps li");
  let k = 0, timers = [], demoVisible = false, playing = false;
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  const setStep = (n) => steps.forEach((li, i) => li.classList.toggle("on", i <= n));
  function fill(ex) {
    noEl.textContent = "review #" + String(ex.no).padStart(4, "0");
    textEl.textContent = ex.text;
    stamp.dataset.label = ex.label;
    labelEl.textContent = ex.label;
    confEl.textContent = `${Math.round(Math.max(...ex.probs) * 100)}%`;
  }
  const showProbs = (ex, on) => probSpans.forEach((s, i) => (s.style.width = on ? ex.probs[i] * 100 + "%" : "0%"));
  function play() {
    if (playing || !demoVisible || document.hidden) return;
    playing = true;
    const ex = EXAMPLES[k];
    demo.classList.remove("is-label");
    demo.classList.add("is-swap");
    showProbs(ex, false);
    setStep(0);
    at(420, () => { fill(ex); demo.classList.remove("is-swap"); });
    at(1400, () => { demo.classList.add("is-label"); setStep(1); showProbs(ex, true); });
    at(5400, () => { playing = false; k = (k + 1) % EXAMPLES.length; play(); });
  }
  function stopDemo() { timers.forEach(clearTimeout); timers = []; playing = false; }
  fill(EXAMPLES[0]);
  if (reduce) {
    demo.classList.add("is-label");
    showProbs(EXAMPLES[0], true);
    setStep(1);
  }

  // ---------------- cursor: a dot that snaps onto buttons and fills them ----------------
  function initCursor() {
    if (!finePointer || reduce || !G) return;
    const dot = $("#cursor"), inner = $(".cursor-in", dot);
    html.classList.add("has-cursor");
    const STICK = ".btn, .sample, .segmented button, .stepper button, .name, .navpill a, .footer-link, .fold-btn";
    const PULL = 0.3;                                    // how far the button follows the pointer
    const qx = G.quickTo(dot, "x", { duration: 0.18, ease: "power3" });
    const qy = G.quickTo(dot, "y", { duration: 0.18, ease: "power3" });
    let px = -100, py = -100, stuck = null;

    // the element's rect without the pull we added to it
    function home(el) {
      const r = el.getBoundingClientRect();
      const ox = G.getProperty(el, "x") || 0, oy = G.getProperty(el, "y") || 0;
      return { cx: r.left - ox + r.width / 2, cy: r.top - oy + r.height / 2, w: r.width, h: r.height };
    }
    function follow() {
      if (!stuck) return qx(px), qy(py);
      const { cx, cy } = stuck.home;
      const ox = (px - cx) * PULL, oy = (py - cy) * PULL;
      stuck.mx(ox); stuck.my(oy);
      qx(cx + ox); qy(cy + oy);
    }
    function stick(el) {
      const h = home(el);
      stuck = {
        el, home: h,
        mx: G.quickTo(el, "x", { duration: 0.5, ease: "power3" }),
        my: G.quickTo(el, "y", { duration: 0.5, ease: "power3" }),
      };
      G.to(inner, {
        width: h.w + 6, height: h.h + 6, borderRadius: getComputedStyle(el).borderRadius,
        duration: 0.45, ease: "power3.out", overwrite: true,
      });
      html.classList.add("cursor-stuck");
      follow();
    }
    function unstick() {
      if (!stuck) return;
      G.to(stuck.el, { x: 0, y: 0, duration: 0.9, ease: "elastic.out(1, 0.35)", overwrite: true });
      stuck = null;
      html.classList.remove("cursor-stuck");
      G.to(inner, { width: 12, height: 12, borderRadius: 12, duration: 0.4, ease: "power3.out", overwrite: true });
    }

    addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      px = e.clientX; py = e.clientY;
      html.classList.add("cursor-on");
      follow();
    }, { passive: true });
    addEventListener("scroll", () => {
      if (!stuck) return;
      stuck.home = home(stuck.el);
      follow();
    }, { passive: true });
    document.addEventListener("pointerleave", () => { unstick(); html.classList.remove("cursor-on"); });
    document.addEventListener("pointerdown", () => html.classList.add("cursor-down"));
    document.addEventListener("pointerup", () => html.classList.remove("cursor-down"));
    document.addEventListener("pointerover", (e) => {
      const target = e.target.closest(STICK);
      const t = target && !target.disabled ? target : null;
      if (t !== (stuck && stuck.el)) {
        unstick();
        if (t) stick(t);
      }
      html.classList.remove("cursor-link", "cursor-text");
      if (t) return;
      if (e.target.closest("input, textarea, .url-pill, .text-panel")) html.classList.add("cursor-text");
      else if (e.target.closest("a, button, [data-cursor], summary, label")) html.classList.add("cursor-link");
    });
  }

  // ---------------- scroll-linked pieces ----------------
  function initScroll() {
    if (!G || !ST || reduce) return;
    G.utils.toArray(".number-xl").forEach((el) =>
      G.fromTo(el, { yPercent: 14 }, {
        yPercent: -14, ease: "none",
        scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: true },
      })
    );
    if ($(".capsule"))
      G.to(".capsule", {
        rotate: -8, ease: "none",
        scrollTrigger: { trigger: "#feeling", start: "top bottom", end: "bottom top", scrub: true },
      });
    // the hero lens drifts up a little slower than the page
    G.to("#lens", {
      yPercent: -10, ease: "none",
      scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true },
    });
  }
  // results start hidden, so the sheet backgrounds measure themselves again once shown
  function refresh() { sheets.forEach((fx) => fx.resize()); ST && ST.refresh(); }

  // ---------------- the loader ----------------
  function runLoader() {
    const loader = $("#loader");
    if (!loader || !html.classList.contains("is-loading") || !G || !D) {
      html.classList.remove("is-loading");
      loader && loader.remove();
      return Promise.resolve();
    }
    lenis && lenis.stop();
    const fx = D.create($("#loader-canvas"), {
      palette: PALETTES.loader, cell: 11, star: true, starScale: 0.1, scale: 1.5, develop: 0, lensR: 1,
    });
    const count = $("#loader-count");
    const st = { p: 0 };
    return new Promise((done) => {
      const finish = () => {
        fx && fx.destroy();
        loader.remove();
        html.classList.remove("is-loading");
        lenis && lenis.start();
        done();
      };
      G.timeline({ onComplete: finish })
        .to(st, {
          p: 100, duration: 1.7, ease: "power2.inOut",
          onUpdate() {
            count.textContent = String(Math.round(st.p)).padStart(3, "0");
            fx && fx.set({ develop: st.p / 100, starScale: 0.1 + 0.12 * (st.p / 100) });
          },
        })
        .to(".loader-ui", { opacity: 0, y: -12, duration: 0.3 }, "+=0.15")
        .to(loader, { clipPath: "inset(0% 0% 100% 0%)", duration: 0.9, ease: "expo.inOut" }, "<")
        .add(() => $$(".hero .rise").forEach((el) => el.classList.add("in")), "-=0.55");
    });
  }

  // ---------------- start ----------------
  initCursor();
  runLoader().then(() => {
    $$(".rise").forEach((el) => riseObserver.observe(el));
    initScroll();
    if (!reduce) {
      new IntersectionObserver(([en]) => {
        demoVisible = en.isIntersecting;
        demoVisible ? play() : stopDemo();
      }).observe(demo);
      document.addEventListener("visibilitychange", () => (document.hidden ? stopDemo() : play()));
    }
  });

  window.Motion = { roll, countUp, setWords, scrollTo, setMood, busy, refresh };
})();
