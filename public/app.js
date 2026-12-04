/* textlens front end: talks to the FastAPI backend and draws the results. */
(function () {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (n) => Number(n).toLocaleString("en-US");

  // Scraped text is untrusted: everything goes through textContent or esc().
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const state = {
    source: "url",
    method: "LDA",
    topics: 5,
    filter: "All",
    shown: 25,
    result: null,
  };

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
    buttons.forEach((b) =>
      b.addEventListener("click", () => {
        buttons.forEach((x) => x.setAttribute("aria-checked", String(x === b)));
        place();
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
    return { place };
  }

  segmented($("#source-switch"), (v) => {
    state.source = v;
    $("#url-pill").hidden = v !== "url";
    $("#text-panel").hidden = v !== "text";
    $(v === "url" ? "#url" : "#text").focus();
  });
  segmented($("#method-switch"), (v) => (state.method = v));
  const filterSwitch = segmented($("#filter-switch"), (v) => {
    state.filter = v;
    state.shown = 25;
    renderSentences();
  });

  // topics stepper
  const setTopics = (n) => {
    state.topics = Math.max(2, Math.min(10, n));
    $("#topics-count").textContent = `${state.topics} topics`;
  };
  $("#topics-minus").addEventListener("click", () => setTopics(state.topics - 1));
  $("#topics-plus").addEventListener("click", () => setTopics(state.topics + 1));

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
    $$("[data-needs-result]").forEach((a) => {
      if (enabled) a.removeAttribute("aria-disabled");
      else a.setAttribute("aria-disabled", "true");
    });
  }
  setNeedsResult(false);

  const sectionObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const link = navLinks.find((a) => a.getAttribute("href") === "#" + e.target.id);
        if (link) {
          activeLink = link;
          if (!nav.matches(":hover")) lightUp(link);
        }
      });
    },
    { rootMargin: "-45% 0px -50% 0px" }
  );
  ["read", "feeling", "cleaning", "topics", "method"].forEach((id) => sectionObserver.observe(document.getElementById(id)));

  // ---------------- entrances: fade and lift, staggered ----------------
  const revealObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        revealObserver.unobserve(e.target);
      });
    },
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
        `accuracy on ${fmt(m.n_test)} review sentences the model never saw while training on ${fmt(m.n_train)}.`;
      $("#lsa-step").textContent =
        `Truncated SVD squeezes the TF-IDF matrix into ${m.lsa_components} latent "concept" dimensions ` +
        `(keeping ${(m.explained_variance * 100).toFixed(0)}% of the variance), so words used in similar contexts land close together.`;
      const [[tn, fp], [fn, tp]] = m.confusion_matrix;
      $("#matrix tbody").innerHTML =
        `<tr><th scope="row">Actually negative</th><td class="hit">${fmt(tn)}</td><td>${fmt(fp)}</td></tr>` +
        `<tr><th scope="row">Actually positive</th><td>${fmt(fn)}</td><td class="hit">${fmt(tp)}</td></tr>`;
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
    const payload = { topic_method: state.method, n_topics: state.topics, n_top_words: 8 };
    if (state.source === "url") {
      const url = $("#url").value.trim();
      if (!url) return showError("Paste a link first.");
      payload.url = url;
    } else {
      const text = $("#text").value.trim();
      if (text.split(/\s+/).length < 15) return showError("Paste at least a few sentences of text.");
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
      status.textContent = `Read ${fmt(data.cleaning.n_sentences)} sentences. Scroll down.`;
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
    $(".btn-text", submit).textContent = on ? "Reading…" : "Read this page";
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

  // ---------------- rendering ----------------
  function render(d) {
    $("#results").hidden = false;
    setNeedsResult(true);
    window.Glass && window.Glass.setWords(d.cleaning.top_words.map((w) => w.word));

    // source line
    const src = d.source;
    $("#source-line").innerHTML = src.url
      ? `${esc(src.title)} · <a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.url)}</a>`
      : esc(src.title);

    // verdict
    const s = d.sentiment, c = s.lsa_counts, total = c.Positive + c.Neutral + c.Negative;
    const lead = s.overall === "Neutral" ? "Neutral" : c.Positive >= c.Negative ? "Positive" : "Negative";
    const pct = Math.round((100 * c[lead]) / total);
    $("#verdict-number").textContent = pct + "%";
    $("#verdict-caption").textContent = `of ${fmt(total)} sentences read ${lead.toLowerCase()}.`;
    $("#verdict-word").textContent =
      { Positive: "leans positive", Negative: "leans negative", Mixed: "mixed feelings", Neutral: "mostly neutral" }[s.overall];

    // two readers
    $("#sentiment-bars").innerHTML =
      stackRow("LSA classifier", c, `Average P(positive) ${s.avg_pos_prob.toFixed(2)}`, true) +
      stackRow("VADER lexicon", s.vader_counts,
        `Average compound score ${s.vader_avg_compound.toFixed(2)}. The two agree on ${s.agreement_pct}% of sentences.`);

    $("#most-positive").innerHTML = s.most_positive.map((t) => quoteRow(t, "Positive")).join("");
    $("#most-negative").innerHTML = s.most_negative.map((t) => quoteRow(t, "Negative")).join("");

    // sentences
    state.filter = "All";
    state.shown = 25;
    $$("#filter-switch button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.value === "All")));
    filterSwitch.place();
    renderSentences();

    // cleaning
    const cl = d.cleaning;
    $("#removed-number").textContent = cl.removed_pct + "%";
    $("#removed-caption").textContent =
      `of the words were noise. ${fmt(cl.raw_words)} words went in, ${fmt(cl.clean_words)} came out.`;
    $("#examples").innerHTML = cl.examples
      .map((ex) => `<li><div class="before">${esc(ex.before)}</div><div class="after">${esc(ex.after) || "(nothing left)"}</div></li>`)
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
      `${tp.n_topics} topics found with ${tp.method} on a ${fmt(tp.dtm_shape[0])} × ${fmt(tp.dtm_shape[1])} sentence-by-word matrix. ${extra}`;
    const bySize = Object.fromEntries(tp.topic_sentiment.map((t) => [t.topic, t]));
    $("#topic-list").innerHTML = tp.topics
      .map((t) => {
        const ts = bySize[t.topic];
        const maxW = Math.max(...t.weights), minW = Math.min(...t.weights);
        const wordsHtml = t.words
          .map((w, i) => {
            const k = maxW === minW ? 1 : (t.weights[i] - minW) / (maxW - minW);
            const size = 16 + k * 18, weight = k > 0.66 ? 400 : 300;
            return `<span style="font-size:${size.toFixed(0)}px;font-weight:${weight}">${esc(w)}</span>`;
          })
          .join("");
        return `<li>
          <div class="topic-name">${esc(t.topic.toLowerCase())}<span class="small">${fmt(ts.size)} sentences</span></div>
          <div class="topic-words">${wordsHtml}</div>
          <div class="stack-small">${stackBar(ts)}<span class="small stack-meta">${legend(ts)}</span></div>
        </li>`;
      })
      .join("");

    $$("#results .reveal").forEach((el) => el.classList.remove("in"));
    observeReveals($("#results"));
    // bars grow in once visible
    requestAnimationFrame(() => $$(".bar-fill").forEach((b) => revealObserver.observe(b)));
  }

  function stackBar(counts, dotted = false) {
    const keys = ["Positive", "Neutral", "Negative"];
    const total = keys.reduce((a, k) => a + (counts[k] || 0), 0) || 1;
    const lead = counts.Positive >= counts.Negative ? "Positive" : "Negative";
    return `<div class="stack" role="img" aria-label="${esc(legend(counts))}">${keys
      .filter((k) => counts[k] > 0)
      .map((k) => {
        const p = (100 * counts[k]) / total;
        const text = p >= 14 ? `${k} ${Math.round(p)}%` : p >= 6 ? `${Math.round(p)}%` : "";
        return `<span class="${k}${dotted && k === lead ? " dots" : ""}" style="flex-grow:${counts[k]}">${text}</span>`;
      })
      .join("")}</div>`;
  }

  const legend = (c) => `Positive ${c.Positive} · Neutral ${c.Neutral} · Negative ${c.Negative}`;

  function stackRow(name, counts, meta, dotted = false) {
    return `<li class="stack-row"><strong style="font-weight:500">${name}</strong>${stackBar(counts, dotted)}<span class="small stack-meta">${legend(counts)}. ${esc(meta)}</span></li>`;
  }

  function quoteRow(text, label) {
    return `<li>${esc(text)}<span class="meta"><span class="label ${label}">${label}</span></span></li>`;
  }

  function renderSentences() {
    const d = state.result;
    if (!d) return;
    const rows = d.sentences.filter((r) => state.filter === "All" || r.lsa_label === state.filter);
    const list = $("#sentences");
    list.innerHTML = rows
      .slice(0, state.shown)
      .map(
        (r) => `<li>
          <div class="text">${esc(r.text)}<span class="small meta">${esc(r.topic.toLowerCase())} · P(positive) ${r.lsa_pos_prob.toFixed(2)} · VADER ${r.vader_compound.toFixed(2)}</span></div>
          <div class="labels"><span class="label ${r.lsa_label}" title="LSA classifier">LSA ${r.lsa_label.toLowerCase()}</span><span class="label ${r.vader_label}" title="VADER">VADER ${r.vader_label.toLowerCase()}</span></div>
        </li>`
      )
      .join("") || `<li class="small">No ${state.filter.toLowerCase()} sentences on this page.</li>`;
    const more = $("#more");
    const left = rows.length - state.shown;
    more.hidden = left <= 0;
    more.textContent = `Show ${Math.min(25, left)} more`;
  }
  $("#more").addEventListener("click", () => {
    state.shown += 25;
    renderSentences();
  });

  // ---------------- CSV download ----------------
  $("#download").addEventListener("click", () => {
    const d = state.result;
    if (!d) return;
    const cols = ["text", "clean", "lsa_label", "lsa_pos_prob", "vader_label", "vader_compound", "topic"];
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [cols.join(","), ...d.sentences.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "textlens-sentences.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  observeReveals();
})();
