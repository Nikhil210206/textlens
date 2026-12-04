/* textlens front end: talks to the FastAPI backend and draws the results. */
(function () {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const LABELS = ["Positive", "Neutral", "Negative"];
  const PAGE = 20;

  // Scraped text is untrusted: everything goes through esc() or textContent.
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const state = { source: "url", method: "LDA", topics: 4, filter: "All", shown: PAGE, result: null };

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
    $("#file-block").hidden = v !== "file";
    $("#text-panel").hidden = v !== "text";
    $({ url: "#url", file: "#file", text: "#text" }[v]).focus();
  });
  segmented($("#method-switch"), (v) => (state.method = v));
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
      $("#url").value = b.dataset.url;
      $("#analyze-form").requestSubmit();
    })
  );

  // saved page: show the chosen file's name
  $("#file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    $("#file-name").textContent = f ? f.name : "Choose a saved product page (.html)";
  });

  // A saved Amazon page is 1 to 3 MB, mostly scripts and styles. Keep only the markup
  // (and JSON-LD review data) so the upload stays well under the server's 4.5 MB limit.
  async function readSavedPage(file) {
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    doc.querySelectorAll('script:not([type="application/ld+json"]), style, noscript, svg, iframe, link[rel="stylesheet"], img')
      .forEach((n) => n.remove());
    return doc.documentElement.outerHTML;
  }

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
      $("#accuracy-number").textContent = (m.accuracy * 100).toFixed(1) + "%";
      $("#accuracy-caption").textContent =
        `of ${fmt(m.n_test)} unseen reviews land in the right class out of three. Guessing would get 33%.`;
      $("#data-step").textContent =
        `${fmt(m.n_train)} Amazon product reviews with star ratings. 1–2 stars count as negative, 3 stars as neutral, ` +
        `4–5 stars as positive, with the same number of each.`;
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
    const payload = { topic_method: state.method, n_topics: state.topics, n_top_words: 8 };
    if (state.source === "url") {
      const url = $("#url").value.trim();
      if (!url) return showError("Paste a link first.");
      payload.url = url;
    } else if (state.source === "file") {
      const file = $("#file").files[0];
      if (!file) return showError("Choose a saved page first.");
      payload.html = await readSavedPage(file);
      if (payload.html.length > 4_000_000) return showError("That page is too big to send. Save it as \"Webpage, HTML only\" and try again.");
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
      render(data);
      status.textContent = `Read ${fmt(data.source.n_reviews)} reviews. Scroll down.`;
      status.classList.remove("is-error");
      document.getElementById("feeling").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
    } catch (err) {
      showError(err.message === "Failed to fetch" ? "Couldn't reach the server. Is it running?" : err.message);
    } finally {
      setLoading(false);
    }
  });

  function setLoading(on) {
    submit.disabled = on;
    $(".btn-text", submit).textContent = on ? "Reading…" : "Read the reviews";
    $(".btn-disc", submit).innerHTML = on
      ? '<svg class="icon spin" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>'
      : '<svg class="icon" viewBox="0 0 24 24"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';
    if (on) {
      status.classList.remove("is-error");
      status.textContent = "Scraping, cleaning, classifying and finding topics. A few seconds.";
    }
  }

  function showError(msg) {
    status.textContent = "Couldn't read that: " + msg;
    status.classList.add("is-error");
  }

  $("#new-analysis").addEventListener("click", () => setTimeout(() => $("#url").focus(), 400));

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

  // ---------------- rendering ----------------
  function render(d) {
    $("#results").hidden = false;
    setNeedsResult(true);
    window.Glass && window.Glass.setWords(d.cleaning.top_words.map((w) => w.word));

    // source line
    const src = d.source;
    const where = src.url
      ? `${esc(src.title)} · <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.url)}</a>`
      : esc(src.title);
    let how = `${fmt(src.n_reviews)} reviews found in the ${esc(src.method)}.`;
    if (src.skipped_non_english) how += ` Skipped ${src.skipped_non_english} non-English.`;
    $("#source-line").innerHTML = `${where}<br>${how}`;

    // verdict
    const s = d.sentiment;
    const lead = LABELS.reduce((a, k) => (s.counts[k] > s.counts[a] ? k : a), "Positive");
    $("#verdict-number").textContent = Math.round(s.pct[lead]) + "%";
    $("#verdict-caption").textContent = `of ${fmt(src.n_reviews)} reviews are ${lead.toLowerCase()}.`;
    $("#verdict-word").textContent = s.overall.toLowerCase();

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

    // every review
    state.filter = "All";
    state.shown = PAGE;
    filterSwitch.select("All");
    renderReviews();

    // cleaning
    const cl = d.cleaning;
    $("#removed-number").textContent = cl.removed_pct + "%";
    $("#removed-caption").textContent =
      `of the words were removed. ${fmt(cl.raw_words)} words went in, ${fmt(cl.clean_words)} came out.`;
    $("#examples").innerHTML = cl.examples
      .map((ex) => `<li><div class="before text-clamp">${esc(ex.before)}</div><div class="after text-clamp">${esc(ex.after) || "(nothing left)"}</div></li>`)
      .join("");
    const maxCount = Math.max(...cl.top_words.map((w) => w.count), 1);
    $("#top-words").innerHTML = cl.top_words
      .map((w) => `<li><span>${esc(w.word)}</span><div class="bar-track"><div class="bar-fill" style="width:${(100 * w.count) / maxCount}%"></div></div><span class="count">${fmt(w.count)}</span></li>`)
      .join("");

    // topics
    const tp = d.topics;
    const extra = tp.method === "LDA"
      ? `Perplexity ${fmt(tp.perplexity)}; lower is better.`
      : `The ${tp.n_topics} components explain ${(tp.explained_variance * 100).toFixed(1)}% of the variance.`;
    $("#topics-caption").textContent =
      `${tp.n_topics} topics found with ${tp.method} on a ${fmt(tp.dtm_shape[0])} × ${fmt(tp.dtm_shape[1])} review-by-word matrix. ${extra}`;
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

    $$("#results .reveal").forEach((el) => el.classList.remove("in"));
    observeReveals($("#results"));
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
        .slice(0, state.shown)
        .map((r) => {
          const probs = LABELS.map((l) => `<span class="${l}" style="width:${(r.probs[l] * 100).toFixed(1)}%"></span>`).join("");
          const meta = [esc(r.topic.toLowerCase()), r.stars != null ? `the reviewer gave ${starsText(r.stars)}` : ""]
            .filter(Boolean)
            .join(" · ");
          return `<li>
            <div><div class="text" title="Click to expand">${esc(r.text)}</div><span class="small meta">${meta}</span></div>
            <div class="verdict-cell">
              <span class="label ${r.label}">${r.label} · ${Math.round(r.confidence * 100)}% sure</span>
              <div class="prob" role="img" aria-label="${LABELS.map((l) => `${l} ${Math.round(r.probs[l] * 100)}%`).join(", ")}">${probs}</div>
              <span class="small">${LABELS.map((l) => `${l[0]}${l.slice(1, 3)} ${Math.round(r.probs[l] * 100)}%`).join(" · ")}</span>
            </div>
          </li>`;
        })
        .join("") || `<li class="small">No ${state.filter.toLowerCase()} reviews here.</li>`;
    const more = $("#more");
    const left = rows.length - state.shown;
    more.hidden = left <= 0;
    more.textContent = `Show ${Math.min(PAGE, left)} more`;
  }
  $("#more").addEventListener("click", () => {
    state.shown += PAGE;
    renderReviews();
  });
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
