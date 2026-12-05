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
  const meter = (name, share, text, cls = "") =>
    `<div class="meter ${cls}"><div class="meter-head"><span>${esc(name)}</span><strong>${esc(text)}</strong></div>` +
    `<div class="meter-track"><div class="meter-fill" style="--v:${Math.max(0, Math.min(1, share)).toFixed(4)}"></div></div></div>`;

  const state = { source: "url", topics: 4, filter: "All", shown: PAGE, result: null };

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

  const setTopics = (n) => {
    state.topics = Math.max(2, Math.min(10, n));
    $("#topics-count").textContent = `${state.topics} topics`;
  };
  $("#topics-minus").addEventListener("click", () => setTopics(state.topics - 1));
  $("#topics-plus").addEventListener("click", () => setTopics(state.topics + 1));

  // sample links fill the box and run straight away
  $$(".sample").forEach((b) =>
    b.addEventListener("click", () => {
      if (submit.disabled) return;
      $$(".sample").forEach((x) => x.classList.toggle("is-picked", x === b));
      $("#url").value = b.dataset.url;
      $("#analyze-form").requestSubmit();
    })
  );

  // ---------------- nav pill ----------------
  const nav = $(".navpill");
  const navInd = $(".navpill-indicator");
  const navLinks = $$("a", nav);
  let activeLink = navLinks[0];

  function lightUp(link) {
    navInd.style.left = link.offsetLeft + "px";
    navInd.style.width = link.offsetWidth + "px";
    navLinks.forEach((a) => a.classList.toggle("is-lit", a === link));
  }
  navLinks.forEach((a) => a.addEventListener("mouseenter", () => lightUp(a)));
  nav.addEventListener("mouseleave", () => lightUp(activeLink));
  document.fonts.ready.then(() => lightUp(activeLink));
  window.addEventListener("resize", () => lightUp(activeLink));

  function setNeedsResult(enabled) {
    $$("[data-needs-result]").forEach((a) =>
      enabled ? a.removeAttribute("aria-disabled") : a.setAttribute("aria-disabled", "true")
    );
  }
  setNeedsResult(false);

  const sectionObserver = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const link = navLinks.find((a) => a.getAttribute("href") === "#" + e.target.id);
        if (link) {
          activeLink = link;
          if (!nav.matches(":hover")) lightUp(link);
        }
      }),
    { rootMargin: "-45% 0px -50% 0px" }
  );
  ["read", "feeling", "cleaning", "topics", "method"].forEach((id) => sectionObserver.observe(document.getElementById(id)));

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

  // ---------------- model info (method section) ----------------
  fetch("/api/model")
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((m) => {
      countUp($("#accuracy-number"), m.accuracy * 100, { decimals: 1, suffix: "%" });
      $("#accuracy-meters").innerHTML =
        meter("Balanced test set", m.accuracy, (m.accuracy * 100).toFixed(1) + "%") +
        (m.real_mix ? meter("Real mix of reviews", m.real_mix.accuracy, (m.real_mix.accuracy * 100).toFixed(1) + "%") : "") +
        meter("Guessing at random", 1 / 3, "33.3%", "muted");
      $("#accuracy-caption").textContent =
        `of ${fmt(m.n_test)} reviews from ${m.test_apps || 10} apps the model never saw, with the same number of each class, ` +
        `land in the right class out of three. Guessing would get 33%.` +
        (m.real_mix ? ` On those apps' real mix of ${fmt(m.real_mix.n)} reviews, mostly 1 and 5 stars, it gets ` +
          `${(m.real_mix.accuracy * 100).toFixed(1)}% right.` : "");
      $("#data-step").textContent =
        `${fmt(m.n_train)} Google Play reviews of ${m.train_apps || 60} other apps, with their star ratings. ` +
        `1–2 stars count as negative, 3 stars as neutral, 4–5 stars as positive. Neutral reviews are rare ` +
        `(${fmt(m.train_counts ? m.train_counts.Neutral : 0)} of them), so in training each one counts about twice.`;
      $("#lsa-step").textContent =
        `Truncated SVD squeezes the ${fmt(m.vocabulary)}-term TF-IDF matrix into ${m.lsa_components} latent "concept" ` +
        `dimensions, so words used in similar contexts land close together.`;
      const cm = m.confusion_matrix; // rows: actual Negative, Neutral, Positive
      const names = ["negative", "neutral", "positive"];
      $("#matrix tbody").innerHTML = cm
        .map((row, i) => `<tr><th scope="row">Actually ${names[i]}</th>${row
          .map((v, j) => `<td class="${i === j ? "hit" : ""}">${fmt(v)}</td>`).join("")}</tr>`)
        .join("");
      const flips = cm[0][2] + cm[2][0];
      const total = cm.flat().reduce((a, b) => a + b, 0);
      $("#matrix-caption").textContent =
        `Most mistakes are one step away (negative ↔ neutral ↔ positive). Positive and negative are swapped in only ` +
        `${((100 * flips) / total).toFixed(1)}% of reviews. Neutral is the hardest: 3-star reviews mix praise and complaints.`;
    })
    .catch(() => {
      $("#accuracy-caption").textContent = "Couldn't load the model details. Is the backend running?";
    });

  // ---------------- analyze ----------------
  const form = $("#analyze-form");
  const submit = $("#submit");
  const status = $("#status");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const payload = { n_topics: state.topics, n_top_words: 8 };
    if (state.source === "url") {
      const url = $("#url").value.trim();
      if (!url) return showError("Paste a link first.");
      payload.url = url;
    } else {
      const text = $("#text").value.trim();
      if (text.split("\n").filter((l) => l.trim().split(/\s+/).length >= 3).length < 3)
        return showError("Paste at least 3 reviews, one per line.");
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

  function stackBar(counts, dotted = false) {
    const total = LABELS.reduce((a, k) => a + (counts[k] || 0), 0) || 1;
    const lead = LABELS.reduce((a, k) => ((counts[k] || 0) > (counts[a] || 0) ? k : a), "Positive");
    return `<div class="stack" role="img" aria-label="${esc(legend(counts))}">${LABELS.filter((k) => counts[k] > 0)
      .map((k) => {
        const p = (100 * counts[k]) / total;
        const text = p >= 16 ? `${k} ${Math.round(p)}%` : p >= 6 ? `${Math.round(p)}%` : "";
        return `<span class="${k}${dotted && k === lead ? " dots" : ""}" style="flex-grow:${counts[k]}">${text}</span>`;
      })
      .join("")}</div>`;
  }

  const stackRow = (name, counts, meta, dotted = false) =>
    `<li class="stack-row"><strong style="font-weight:500">${name}</strong>${stackBar(counts, dotted)}<span class="small stack-meta">${esc(meta)}</span></li>`;

  const starsText = (s) => (s == null ? "" : `${Number.isInteger(s) ? s : s.toFixed(1)} of 5 stars`);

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
  function render(d) {
    $("#results").hidden = false;
    setNeedsResult(true);
    const topWords = d.cleaning.top_words.map((w) => w.word);
    window.Glass && window.Glass.setWords(topWords);
    window.Motion && window.Motion.setWords(topWords);

    // source line
    const src = d.source;
    const where = src.url
      ? `${esc(src.title)} · <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.url)}</a>`
      : esc(src.title);
    let how = `${reviewsWord(src.n_reviews)} read from the ${esc(src.method)}.`;
    if (src.app && src.app.score)
      how += ` ${esc(src.app.store || "Play Store")} rating ${src.app.score.toFixed(1)} from ${fmt(src.app.ratings)} ratings.`;
    if (src.skipped_non_english) how += ` Skipped ${src.skipped_non_english} non-English.`;
    if (src.n_reviews < 30 && src.url) how += ` Only ${src.n_reviews === 1 ? "one was" : fmt(src.n_reviews) + " were"} available, so treat the numbers as rough.`;
    $("#source-line").innerHTML = `${where}<br>${how}`;

    // verdict
    const s = d.sentiment;
    const lead = LABELS.reduce((a, k) => (s.counts[k] > s.counts[a] ? k : a), "Positive");
    countUp($("#verdict-number"), Math.round(s.pct[lead]), { suffix: "%" });
    $("#verdict-caption").textContent = `of ${fmt(src.n_reviews)} reviews are ${lead.toLowerCase()}.`;
    $("#verdict-word").textContent = s.overall.toLowerCase();
    // colours and the picture follow whichever label is biggest, so a mostly positive app looks positive
    window.Motion && Motion.setMood(lead);
    window.PixelArt && PixelArt.setArt($("#feeling-art"),
      { Positive: "smile", Neutral: "meh", Negative: "frown" }[lead],
      { Positive: "green", Neutral: "ink", Negative: "Negative" }[lead]);

    // at a glance: the three counts, the model's confidence and the stars
    const rcG = s.rating_check;
    $("#glance").innerHTML =
      LABELS.map((l) => `<div><dt><i class="dot ${l}"></i>${l}</dt><dd>${fmt(s.counts[l])} <span>${Math.round(s.pct[l])}%</span></dd></div>`).join("") +
      `<div><dt>Model is sure</dt><dd>${Math.round(s.avg_confidence * 100)}% <span>on average</span></dd></div>` +
      (rcG ? `<div><dt>Reviewers gave</dt><dd>${rcG.avg_stars} <span>stars on average</span></dd></div>` : "");

    $("#sentiment-bars").innerHTML = stackRow(
      "LSA classifier",
      s.counts,
      `${legend(s.counts)}. The model is ${Math.round(s.avg_confidence * 100)}% sure on average.`,
      true
    );

    // check against the reviewers' own star ratings
    const rc = s.rating_check;
    $("#rating-group").hidden = !rc;
    if (rc) {
      $("#rating-caption").textContent =
        `${fmt(rc.n_rated)} reviews came with a star rating (average ${rc.avg_stars} stars). ` +
        `The model matches the reviewer's own stars on ${rc.agreement_pct}% of them, ` +
        `and swaps positive with negative on ${rc.opposite_pct}%.`;
      $("#rating-bars").innerHTML =
        stackRow("Star ratings", rc.star_counts, `${legend(rc.star_counts)}. 1–2 stars negative, 3 neutral, 4–5 positive.`) +
        stackRow("Model, same reviews", countLabels(d.reviews.filter((r) => r.star_label)), "What the model said for those reviews.");
    }

    $("#most-positive").innerHTML = s.most_positive.map((t) => quoteRow(t, "Positive")).join("");
    $("#most-negative").innerHTML = s.most_negative.map((t) => quoteRow(t, "Negative")).join("");
    fold($("#most-positive"), 3, 3);
    fold($("#most-negative"), 3, 3);

    // every review
    state.filter = "All";
    state.shown = PAGE;
    filterSwitch.select("All");
    renderReviews();

    // cleaning
    const cl = d.cleaning;
    countUp($("#removed-number"), cl.removed_pct, { decimals: Number.isInteger(cl.removed_pct) ? 0 : 1, suffix: "%" });
    $("#clean-meters").innerHTML =
      meter("Words in", 1, fmt(cl.raw_words)) +
      meter("Words out", cl.clean_words / Math.max(cl.raw_words, 1), fmt(cl.clean_words)) +
      `<p class="small">About ${fmt(Math.round(cl.raw_words / src.n_reviews))} words per review before cleaning, ` +
      `${fmt(Math.round(cl.clean_words / src.n_reviews))} after.</p>`;
    $("#removed-caption").textContent =
      `of the words were removed. ${fmt(cl.raw_words)} words went in, ${fmt(cl.clean_words)} came out.`;
    $("#examples").innerHTML = cl.examples
      .map((ex) => `<li><div class="before text-clamp">${esc(ex.before)}</div><div class="after text-clamp">${esc(ex.after) || "(nothing left)"}</div></li>`)
      .join("");
    fold($("#examples"), 3, 3);
    const maxCount = Math.max(...cl.top_words.map((w) => w.count), 1);
    $("#top-words").innerHTML = cl.top_words
      .map((w) => `<li><span>${esc(w.word)}</span><div class="bar-track"><div class="bar-fill" style="width:${(100 * w.count) / maxCount}%"></div></div><span class="count">${fmt(w.count)}</span></li>`)
      .join("");
    fold($("#top-words"), 6, 6);

    // topics
    const tp = d.topics;
    const extra = tp.perplexity != null ? ` Perplexity ${fmt(tp.perplexity)}; lower is better.` : "";
    const few = tp.n_topics < state.topics && tp.n_topics > 0 ? ` (fewer than asked: there are only ${reviewsWord(src.n_reviews)})` : "";
    $("#topics-caption").textContent = tp.n_topics
      ? `${tp.n_topics} ${tp.n_topics === 1 ? "topic" : "topics"} found with LDA${few} on a ${fmt(tp.dtm_shape[0])} × ${fmt(tp.dtm_shape[1])} review-by-word matrix.${extra}`
      : "Too few words were left after cleaning to find topics.";
    const byTopic = Object.fromEntries(tp.topic_sentiment.map((t) => [t.topic, t]));
    $("#topic-list").innerHTML = tp.topics
      .map((t) => {
        const ts = byTopic[t.topic];
        const maxW = Math.max(...t.weights), minW = Math.min(...t.weights);
        const wordsHtml = t.words
          .map((w, i) => {
            const k = maxW === minW ? 1 : (t.weights[i] - minW) / (maxW - minW);
            return `<span style="font-size:${(16 + k * 18).toFixed(0)}px;font-weight:${k > 0.66 ? 400 : 300}">${esc(w)}</span>`;
          })
          .join("");
        return `<li>
          <div class="topic-name">${esc(t.topic.toLowerCase())}<span class="small">${fmt(ts.size)} reviews</span></div>
          <div class="topic-words">${wordsHtml}</div>
          <div class="stack-small">${stackBar(ts)}<span class="small stack-meta">${legend(ts)}</span></div>
        </li>`;
      })
      .join("");
    fold($("#topic-list"), 4, 4);

    $$("#results .reveal").forEach((el) => el.classList.remove("in"));
    observeReveals($("#results"));
    requestAnimationFrame(() => {
      ditherBars($("#results"));
      window.Motion && Motion.refresh();
    });
  }

  function countLabels(rows) {
    const c = { Positive: 0, Neutral: 0, Negative: 0 };
    rows.forEach((r) => c[r.label]++);
    return c;
  }

  function renderReviews() {
    const d = state.result;
    if (!d) return;
    const rows = d.reviews.filter((r) => state.filter === "All" || r.label === state.filter);
    $("#reviews").innerHTML =
      rows
        .map((r) => {
          const probs = LABELS.map((l) => `<span class="${l}" style="width:${(r.probs[l] * 100).toFixed(1)}%"></span>`).join("");
          const meta = [esc(r.topic.toLowerCase()), r.stars != null ? `the reviewer gave ${starsText(r.stars)}` : ""]
            .filter(Boolean)
            .join(" · ");
          return `<li>
            <div><div class="text" title="Click to expand" data-cursor="expand">${esc(r.text)}</div><span class="small meta">${meta}</span></div>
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
    const cols = ["text", "clean", "label", "confidence", "p_positive", "p_neutral", "p_negative", "stars", "star_label", "topic"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [
      cols.join(","),
      ...d.reviews.map((r) =>
        [r.text, r.clean, r.label, r.confidence, r.probs.Positive, r.probs.Neutral, r.probs.Negative, r.stars, r.star_label, r.topic]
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
