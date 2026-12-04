"""
FastAPI backend for the Web Sentiment & Topic Analyzer.

Run locally:   uvicorn app:app --reload      ->  http://127.0.0.1:8000
On Vercel:     this file is detected automatically as the Python (FastAPI) entrypoint.
"""

import os

import numpy as np
import requests
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import nlp_pipeline as nlp

app = FastAPI(title="Web Sentiment & Topic Analyzer")

MAX_SENTENCES = 500
_bundle = None  # trained model + metrics, loaded once per server instance


def get_bundle():
    global _bundle
    if _bundle is None:
        _bundle = nlp.load_model()
    return _bundle


class AnalyzeRequest(BaseModel):
    url: str | None = None
    text: str | None = None                 # optional: paste text if a site blocks scraping
    topic_method: str = Field("LDA", pattern="^(LDA|LSA)$")
    n_topics: int = Field(5, ge=2, le=10)
    n_top_words: int = Field(8, ge=3, le=15)
    neutral_band: float = Field(0.1, ge=0.0, le=0.3)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/model")
def model_info():
    return get_bundle()["metrics"]


def _overall(counts: dict) -> str:
    """Overall verdict from the sentence counts (neutral-heavy pages are 'Neutral')."""
    pos, neg, neu = counts["Positive"], counts["Negative"], counts["Neutral"]
    total = pos + neg + neu
    if total == 0 or neu / total >= 0.7:
        return "Neutral"
    net = (pos - neg) / max(pos + neg, 1)
    if net >= 0.2:
        return "Positive"
    if net <= -0.2:
        return "Negative"
    return "Mixed"


@app.post("/api/analyze")
def analyze(req: AnalyzeRequest):
    # ---------- 1. Get the text (scrape or pasted) ----------
    if req.text and req.text.strip():
        source = {"url": None, "title": "Pasted text", "raw_text": req.text,
                  "blocks": req.text.split("\n"), "html_chars": None}
    elif req.url and req.url.strip():
        try:
            source = nlp.scrape_url(req.url.strip())
        except requests.exceptions.HTTPError as e:
            raise HTTPException(400, f"The website returned an error: {e.response.status_code}. "
                                     "Some sites block scrapers - try another link or paste the text.")
        except requests.exceptions.RequestException as e:
            raise HTTPException(400, f"Could not reach the website ({type(e).__name__}). "
                                     "Check the link and try again.")
    else:
        raise HTTPException(400, "Please enter a URL or paste some text.")

    # ---------- 2. Sentences ----------
    sentences = nlp.split_sentences(source["raw_text"])[:MAX_SENTENCES]
    if len(sentences) < 3:
        raise HTTPException(422, "Not enough readable text was found on this page "
                                 "(it may load its content with JavaScript). Try another link "
                                 "or paste the text.")

    # ---------- 3. Cleaning ----------
    cleaned = [nlp.clean_text(s) for s in sentences]

    # ---------- 4. Sentiment: LSA classifier + VADER ----------
    model = get_bundle()["model"]
    lsa = nlp.predict_sentiment(model, cleaned, neutral_band=req.neutral_band)
    vader = nlp.vader_sentiment(sentences)

    # ---------- 5. Topic modelling ----------
    topics = nlp.topic_model(cleaned, method=req.topic_method,
                             n_topics=req.n_topics, n_top_words=req.n_top_words)

    # ---------- Build the response ----------
    rows = []
    for i, s in enumerate(sentences):
        rows.append({
            "text": s,
            "clean": cleaned[i],
            "lsa_label": lsa.lsa_label[i],
            "lsa_pos_prob": float(lsa.lsa_pos_prob[i]),
            "vader_label": vader.vader_label[i],
            "vader_compound": float(vader.vader_compound[i]),
            "topic": topics["dominant_topic"][i],
        })

    labels = ["Positive", "Neutral", "Negative"]
    lsa_counts = {l: int((lsa.lsa_label == l).sum()) for l in labels}
    vader_counts = {l: int((vader.vader_label == l).sum()) for l in labels}
    prob_mean = float(lsa.lsa_pos_prob.mean())

    # Sentiment breakdown per topic
    topic_sentiment = []
    for t in topics["topics"]:
        members = [r for r in rows if r["topic"] == t["topic"]]
        topic_sentiment.append({
            "topic": t["topic"],
            "size": len(members),
            **{l: sum(r["lsa_label"] == l for r in members) for l in labels},
            "avg_pos_prob": round(float(np.mean([r["lsa_pos_prob"] for r in members])), 3)
                            if members else None,
        })

    by_prob = sorted(rows, key=lambda r: r["lsa_pos_prob"])
    raw_words = sum(len(s.split()) for s in sentences)
    clean_words = sum(len(c.split()) for c in cleaned)

    return {
        "source": {
            "url": source["url"],
            "title": source["title"],
            "html_chars": source["html_chars"],
            "text_blocks": len(source["blocks"]),
            "raw_preview": source["raw_text"][:3000],
        },
        "cleaning": {
            "n_sentences": len(sentences),
            "raw_words": raw_words,
            "clean_words": clean_words,
            "removed_pct": round(100 * (1 - clean_words / max(raw_words, 1)), 1),
            "examples": [{"before": sentences[i], "after": cleaned[i]}
                         for i in range(min(6, len(sentences)))],
            "top_words": nlp.word_frequencies(cleaned, 20).to_dict(orient="records"),
        },
        "sentiment": {
            "overall": _overall(lsa_counts),
            "net_score": round((lsa_counts["Positive"] - lsa_counts["Negative"])
                               / max(len(rows), 1), 3),
            "avg_pos_prob": round(prob_mean, 3),
            "lsa_counts": lsa_counts,
            "vader_counts": vader_counts,
            "vader_avg_compound": round(float(vader.vader_compound.mean()), 3),
            "agreement_pct": round(100 * float((lsa.lsa_label == vader.vader_label).mean()), 1),
            "most_positive": [r["text"] for r in by_prob[::-1][:3]],
            "most_negative": [r["text"] for r in by_prob[:3]],
        },
        "topics": {
            "method": topics["method"],
            "n_topics": topics["n_topics"],
            "dtm_shape": list(topics["dtm_shape"]),
            "explained_variance": round(float(topics["explained_variance"]), 4)
                                  if "explained_variance" in topics else None,
            "perplexity": round(float(topics["perplexity"]), 1)
                          if "perplexity" in topics else None,
            "topics": topics["topics"],
            "topic_sentiment": topic_sentiment,
        },
        "sentences": rows,
    }


# The website itself (index.html, styles.css, app.js, glass.js).
# Mounted last so the /api routes above take priority. On Vercel the public/
# folder is also served straight from the CDN.
app.mount("/", StaticFiles(directory=os.path.join(nlp.BASE_DIR, "public"),
                           html=True, check_dir=False), name="site")
