/* textlens front end: talks to the FastAPI backend and draws the results. */
(function () {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const reviewsWord = (n) => `${fmt(n)} ${n === 1 ? "review" : "reviews"}`;
  const LABELS = ["Positive", "Neutral", "Negative"];
  const PAGE = 20;

  // Scraped text is untrusted: everything goes through esc() or textContent.
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const countUp = (el, n, opts = {}) =>
    window.Motion ? Motion.countUp(el, n, opts) : (el.textContent = n.toFixed(opts.decimals || 0) + (opts.suffix || ""));
  const state = { source: "url", filter: "All", shown: PAGE, result: null };

  // ---------------- segmented controls with a springing indicator ----------------
  function segmented(el, onChange) {
    const ind = $(".seg-indicator", el);
    const buttons = $$("button", el);
    const place = () => {
      const on = buttons.find((b) => b.getAttribute("aria-checked") === "true");
      if (!on) return;
      ind.style.left = on.offsetLeft + "px";
      ind.style.width = on.offsetWidth + "px";
    };
    const select = (value) => {
      buttons.forEach((x) => x.setAttribute("aria-checked", String(x.dataset.value === value)));
      place();
    };
    buttons.forEach((b) =>
      b.addEventListener("click", () => {
        select(b.dataset.value);
        onChange(b.dataset.value);
      })
    );
    el.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const i = buttons.findIndex((b) => b.getAttribute("aria-checked") === "true");
      const next = buttons[(i + (e.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length];
      next.click();
      next.focus();
    });
    place();
    window.addEventListener("resize", place);
    document.fonts.ready.then(place);
    return { place, select };
  }

  segmented($("#source-switch"), (v) => {
    state.source = v;
    $("#url-block").hidden = v !== "url";
    $("#text-panel").hidden = v !== "text";
    $(v === "url" ? "#url" : "#text").focus();
  });
  const filterSwitch = segmented($("#filter-switch"), (v) => {
    state.filter = v;
    state.shown = PAGE;
    renderReviews();
  });

  // sample links fill the box and run straight away
  $$(".sample").forEach((b) =>
    b.addEventListener("click", () => {
      if (submit.disabled) return;
      $$(".sample").forEach((x) => x.classList.toggle("is-picked", x === b));
      $("#url").value = b.dataset.url;
      $("#analyze-form").requestSubmit();
    })
  );

  // ---------------- entrances: fade and lift, staggered ----------------
  const revealObserver = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        revealObserver.unobserve(e.target);
      }),
    { rootMargin: "0px 0px -10% 0px" }
  );
  function observeReveals(scope = document) {
    $$(".reveal:not(.in)", scope).forEach((el, i) => {
      el.style.transitionDelay = reduceMotion ? "0ms" : `${(i % 4) * 100}ms`;
      revealObserver.observe(el);
    });
  }

  // ---------------- find an app by name ----------------
  const looksLikeLink = (v) => /^https?:\/\//i.test(v) || /play\.google\.com|apps\.apple\.com/i.test(v) || /^[a-z]\w*(\.\w+){2,}$/i.test(v);
  const input = $("#url"), box = $("#suggest");
  let hits = [], active = -1, searchTimer, searchSeq = 0;

  function closeSuggest() {
    box.hidden = true; active = -1;
    input.setAttribute("aria-expanded", "false");
  }
  function paintSuggest(list, q) {
    hits = list; active = -1;
    if (!list.length) {
      box.innerHTML = `<li class="empty">No apps found for "${esc(q)}". Try another name or paste a link.</li>`;
    } else {
      let html = "", last = "";
      list.forEach((r, i) => {
        if (r.store !== last) { html += `<li class="group-label" role="presentation">${esc(r.store)}</li>`; last = r.store; }
        const icon = r.icon ? `<img src="${esc(r.icon)}" alt="" width="40" height="40" referrerpolicy="no-referrer">` : `<span class="ph"></span>`;
        html += `<li class="item" role="option" data-i="${i}" id="sg-${i}">${icon}<span class="name-line"><span class="t">${esc(r.title)}</span><span class="d">${esc(r.developer || "")}</span></span><span class="go-hint">Read reviews</span></li>`;
      });
      box.innerHTML = html;
    }
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
    box.scrollTop = 0;
    // keep the list inside the window: it scrolls on its own if there are more apps than room
    box.style.maxHeight = Math.max(200, Math.min(440, innerHeight - box.getBoundingClientRect().top - 16)) + "px";
  }
  // an icon that fails to load becomes a plain tile instead of a broken-image mark
  box.addEventListener("error", (e) => {
    if (e.target.tagName !== "IMG") return;
    const ph = document.createElement("span");
    ph.className = "ph";
    e.target.replaceWith(ph);
  }, true);
  async function search(q, now = false) {
    clearTimeout(searchTimer);
    const run = async () => {
      const seq = ++searchSeq;
      box.innerHTML = `<li class="empty">Searching Google Play and the App Store…</li>`;
      box.hidden = false;
      try {
        const res = await fetch("/api/search?q=" + encodeURIComponent(q));
        const data = await res.json();
        if (seq === searchSeq && input.value.trim() === q) paintSuggest(data.results || [], q);
      } catch {
        if (seq === searchSeq) { box.innerHTML = `<li class="empty">Couldn't search right now. Paste a link instead.</li>`; }
      }
    };
    now ? run() : (searchTimer = setTimeout(run, 350));
  }
  function choose(i) {
    const r = hits[i];
    if (!r) return;
    input.value = r.url;
    closeSuggest();
    $("#analyze-form").requestSubmit();
  }
  input.addEventListener("input", () => {
    const v = input.value.trim();
    searchSeq++;
    if (v.length < 2 || looksLikeLink(v)) { clearTimeout(searchTimer); return closeSuggest(); }
    search(v);
  });
  input.addEventListener("keydown", (e) => {
    if (box.hidden || !hits.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      $$("#suggest .item").forEach((li) => li.setAttribute("aria-selected", String(+li.dataset.i === active)));
      const li = $("#sg-" + active); li.scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", "sg-" + active);
    } else if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === "Escape") closeSuggest();
  });
  box.addEventListener("mousedown", (e) => {            // mousedown so the input doesn't lose focus first
    const li = e.target.closest(".item");
    if (li) { e.preventDefault(); choose(+li.dataset.i); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest("#url-block")) closeSuggest(); });

  // ---------------- analyze ----------------
  const form = $("#analyze-form");
  const submit = $("#submit");
  const status = $("#status");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const payload = {};
    if (state.source === "url") {
      const url = $("#url").value.trim();
      if (!url) return showError("Type an app name or paste a link first.");
      if (!looksLikeLink(url)) {                       // a plain name: ask which app they mean
        search(url, true);
        return showError("Pick your app from the list.");
      }
      closeSuggest();
      payload.url = url;
    } else {
      const text = $("#text").value.trim();
      if (!text) return showError("Paste at least one review.");
      payload.text = text;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : `The server answered ${res.status}.`);
      state.result = data;
      completeProgress();
      render(data);
      status.textContent = `Read ${reviewsWord(data.source.n_reviews)}. Scroll down.`;
      status.classList.remove("is-error");
      await new Promise((r) => setTimeout(r, reduceMotion ? 0 : 500));   // let the fill finish first
      const feeling = document.getElementById("feeling");
      window.Motion ? Motion.scrollTo(feeling) : feeling.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
    } catch (err) {
      showError(err.message === "Failed to fetch" ? "Couldn't reach the server. Is it running?" : err.message);
    } finally {
      setLoading(false);
    }
  });

  // loading: the button itself walks through the pipeline. Its label slides to the
  // current step and a fill grows across it, so nothing else on the page moves.
  const STEPS = $$(".btn-steps span", submit);
  let progressTimer;
  function paintStep(i) {
    submit.style.setProperty("--step", i);
    submit.style.setProperty("--fill", (i / STEPS.length).toFixed(3));
    $(".btn-count", submit).textContent = i ? `${i}/${STEPS.length - 1}` : "";
    submit.setAttribute("aria-label", STEPS[i].textContent);
  }
  function showProgress(on) {
    clearInterval(progressTimer);
    submit.classList.toggle("is-busy", on);
    if (!on) return paintStep(0), submit.style.setProperty("--fill", 0);
    let i = 1;
    paintStep(i);
    progressTimer = setInterval(() => i < STEPS.length - 1 && paintStep(++i), 1500);
  }
  function completeProgress() {
    clearInterval(progressTimer);
    paintStep(STEPS.length - 1);
    submit.style.setProperty("--fill", 1);
  }

  function setLoading(on) {
    submit.disabled = on;
    showProgress(on);
    window.Motion && Motion.busy(on);
    if (!on) $$(".sample").forEach((x) => x.classList.remove("is-picked"));
    if (on) {
      status.classList.remove("is-error");
      status.textContent = "Reading the reviews. This takes a few seconds.";
    }
  }

  function showError(msg) {
    status.textContent = "Couldn't read that: " + msg;
    status.classList.add("is-error");
  }

  $("#new-analysis").addEventListener("click", () => setTimeout(() => $("#url").focus({ preventScroll: true }), 900));

  // ---------------- small builders ----------------
  const legend = (c) => LABELS.map((l) => `${l} ${c[l] || 0}`).join(" · ");

  // labels: false when the shares are already printed nearby, so they aren't shown twice
  function stackBar(counts, dotted = false, labels = true) {
    const total = LABELS.reduce((a, k) => a + (counts[k] || 0), 0) || 1;
    const lead = LABELS.reduce((a, k) => ((counts[k] || 0) > (counts[a] || 0) ? k : a), "Positive");
    return `<div class="stack" role="img" aria-label="${esc(legend(counts))}">${LABELS.filter((k) => counts[k] > 0)
      .map((k) => {
        const p = (100 * counts[k]) / total;
        const text = !labels ? "" : p >= 16 ? `${k} ${Math.round(p)}%` : p >= 6 ? `${Math.round(p)}%` : "";
        return `<span class="${k}${dotted && k === lead ? " dots" : ""}" style="flex-grow:${counts[k]}">${text}</span>`;
      })
      .join("")}</div>`;
  }

    const quoteRow = (text, label) =>
    `<li><div class="text-clamp">${esc(text)}</div><span class="meta"><span class="label ${label}">${label}</span></span></li>`;

  // ---------------- stacked bars, redrawn as dither ----------------
  function ditherBars(scope) {
    if (!window.PixelArt) return;
    $$(".stack", scope).forEach((st) => {
      const segs = $$(":scope > span", st).map((sp) => ({
        share: +sp.style.flexGrow || 0,
        palette: LABELS.find((l) => sp.classList.contains(l)),
      }));
      if (st.clientWidth) return PixelArt.bar(st, segs);
      // not laid out yet (a hidden group, or measured too early): draw once it has a size
      const ro = new ResizeObserver(() => {
        if (!st.clientWidth) return;
        ro.disconnect();
        PixelArt.bar(st, segs);
      });
      ro.observe(st);
    });
  }

  // ---------------- long lists: show a few, then unfold more ----------------
  // New rows arrive through a pixel dissolve (.unfold in styles.css).
  function fold(list, first, step) {
    const items = [...list.children];
    let box = list._fold;
    if (!box) {
      box = document.createElement("div");
      box.className = "fold";
      box.innerHTML = `<button type="button" class="fold-btn mono"><span class="fold-label"></span><span class="fold-count"></span>
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`;
      list.after(box);
      list._fold = box;
      box.firstElementChild.addEventListener("click", () => list._foldNext());
    }
    const btn = box.firstElementChild;
    let shown = Math.min(first, items.length);
    const paint = () => {
      items.forEach((li, i) => li.classList.toggle("is-folded", i >= shown));
      const left = items.length - shown;
      box.hidden = items.length <= first;
      btn.classList.toggle("is-open", left <= 0);
      $(".fold-label", btn).textContent = left > 0 ? `show ${Math.min(step, left)} more` : "show less";
      $(".fold-count", btn).textContent = left > 0 ? `+${left}` : "";
    };
    list._foldNext = () => {
      if (shown >= items.length) {
        shown = Math.min(first, items.length);
        paint();
        if (list.getBoundingClientRect().top < 0 && window.Motion) Motion.scrollTo(list.closest(".group") || list);
      } else {
        const from = shown;
        shown = Math.min(items.length, shown + step);
        paint();
        items.slice(from, shown).forEach((li, k) => {
          li.style.setProperty("--k", k);
          li.classList.remove("unfold");
          void li.offsetWidth;                            // restart the animation
          li.classList.add("unfold");
        });
      }
      window.Motion && Motion.refresh();
    };
    paint();
  }

  // ---------------- rendering ----------------
  // stretch the hero word to the full width of its box, then repaint its dithered fill
  function fitHero() {
    const box = $("#feel-hero"), word = $("#feel-hero-word");
    if (!word.textContent || !box.clientWidth) return;
    word.style.fontSize = "100px";
    const w = word.getBoundingClientRect().width;
    if (!w) return;
    word.style.fontSize = (100 * box.clientWidth / w).toFixed(2) + "px";
    window.PixelArt && PixelArt.fillText(word, word.dataset.palette);
  }
  let heroBoxW = 0;
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (w !== heroBoxW) { heroBoxW = w; fitHero(); }
  }).observe($("#feel-hero"));
  document.fonts && document.fonts.ready.then(fitHero);   // the web font is wider than the fallback

  function render(d) {
    $("#results").hidden = false;
      // the footer's glass word wall shows this app's own most-used words
    window.Glass && window.Glass.setWords(d.words || []);
    window.Motion && window.Motion.setWords(d.words || []);

    // verdict
    const src = d.source;
    const s = d.sentiment;
    // app stores: every star group weighted by its share of all ratings (see star_weighted in app.py)
    const wt = s.weighting;
    const lead = LABELS.reduce((a, k) => (s.pct[k] > s.pct[a] ? k : a), "Positive");
    // one store: its own total, as the store shows it (the star counts can be a few apart);
    // App Store pages of several countries: the counts added up over those stores
    const multi = wt && src.star_stores > 1;
    const nRatings = wt && (multi ? wt.n_ratings : (src.app && src.app.ratings) || wt.n_ratings);
    const ratingsWhere = multi ? `in ${src.star_stores} App Stores` : `on the ${(src.app && src.app.store) || "store"}`;
    // colours follow whichever label is biggest, so a mostly positive app looks positive
    window.Motion && Motion.setMood(lead);

    // the three feelings, each number as big as its share (square root, so 1% is still readable)
    LABELS.forEach((l) => {
      const card = $(`#feelings .feel.${l}`);
      card.style.setProperty("--s", Math.sqrt(s.pct[l] / 100).toFixed(3));
      card.classList.toggle("is-lead", l === lead);
      countUp(card.querySelector(".feel-num"), Math.round(s.pct[l]), { suffix: "%" });
      // weighted: raw counts would contradict the share (106 of 229 is not 85%), so they stay out
      card.querySelector(".feel-meta").textContent = wt ? "" : `${fmt(s.counts[l])} of ${reviewsWord(src.n_reviews)}`;
    });
    // the winner as one giant word: "mostly POSITIVE", "leaning NEGATIVE", or MIXED when nothing wins
    const m = s.overall.match(/^(Mostly|Leaning) (\w+)$/);
    const heroWord = $("#feel-hero-word");
    heroWord.textContent = m ? m[2] : "mixed";
    heroWord.dataset.palette = m ? m[2][0].toUpperCase() + m[2].slice(1) : "amber";
    // the app's short name ("Swiggy" from "Swiggy: Food Instamart Dineout"), since the page no longer prints the title
    const short = src.url && src.title ? src.title.split(/\s*[:|–—-]\s+|\s+[–—-]\s*/)[0].trim() : "";
    const who = short && short.length <= 24 ? `${short} users` : "people";
    $("#feel-hero-kicker").textContent = `${who} ${m ? (m[1] === "Mostly" ? "feel mostly" : "are leaning") : "feel"}`;
    $("#feel-hero").dataset.mood = heroWord.dataset.palette;
    heroWord.style.animation = "none"; void heroWord.offsetWidth; heroWord.style.animation = "";   // replay the rise
    fitHero();
    // two plain lines: where the numbers come from, and how sure the model is
    const few = src.url && src.n_reviews < 30 ? " Only these were available, so treat it as rough." : "";
    const from = wt
      ? `From ${reviewsWord(src.n_reviews)}, scaled up to all ${fmt(nRatings)} ratings ${ratingsWhere}.`
      : `From ${reviewsWord(src.n_reviews)}.${few}`;
    $("#sentiment-caption").innerHTML =
      `${esc(from)}<br>The model is ${Math.round(s.avg_confidence * 100)}% sure of its labels.`;
    $("#sentiment-bars").innerHTML = stackBar(s.pct, true, false);

    // every review
    state.filter = "All";
    state.shown = PAGE;
    filterSwitch.select("All");
    renderReviews();

    $$("#results .reveal").forEach((el) => el.classList.remove("in"));
    observeReveals($("#results"));
    requestAnimationFrame(() => {
      ditherBars($("#results"));
      window.Motion && Motion.refresh();
    });
  }

  function renderReviews() {
    const d = state.result;
    if (!d) return;
    const rows = d.reviews.filter((r) => state.filter === "All" || r.label === state.filter);
    $("#reviews").innerHTML =
      rows
        .map((r) => {
          const probs = LABELS.map((l) => `<span class="${l}" style="width:${(r.probs[l] * 100).toFixed(1)}%"></span>`).join("");
          return `<li>
            <div><div class="text" title="Click to expand" data-cursor="expand">${esc(r.text)}</div></div>
            <div class="verdict-cell">
              <span class="label ${r.label}">${r.label} · ${Math.round(r.confidence * 100)}% sure</span>
              <div class="prob" role="img" aria-label="${LABELS.map((l) => `${l} ${Math.round(r.probs[l] * 100)}%`).join(", ")}">${probs}</div>
              <span class="small">${LABELS.map((l) => `${l[0]}${l.slice(1, 3)} ${Math.round(r.probs[l] * 100)}%`).join(" · ")}</span>
            </div>
          </li>`;
        })
        .join("") || `<li class="small">No ${state.filter.toLowerCase()} reviews here.</li>`;
    fold($("#reviews"), 4, 6);
    window.Motion && requestAnimationFrame(() => Motion.refresh());
  }
  $("#reviews").addEventListener("click", (e) => {
    const t = e.target.closest(".text");
    if (t) t.classList.toggle("open");
  });

  // ---------------- CSV download ----------------
  $("#download").addEventListener("click", () => {
    const d = state.result;
    if (!d) return;
    const cols = ["text", "label", "confidence", "p_positive", "p_neutral", "p_negative"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [
      cols.join(","),
      ...d.reviews.map((r) =>
        [r.text, r.label, r.confidence, r.probs.Positive, r.probs.Neutral, r.probs.Negative]
          .map(q)
          .join(",")
      ),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "textlens-reviews.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  observeReveals();
})();
