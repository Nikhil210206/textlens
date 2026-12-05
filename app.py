"""
FastAPI backend for textlens: Google Play and App Store review sentiment and topics.

Run locally:   uvicorn app:app --reload      ->  http://127.0.0.1:8000
On Vercel:     this file is detected automatically as the Python (FastAPI) entrypoint.
"""

import os
from urllib.parse import urlparse

import numpy as np
import requests
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import nlp_pipeline as nlp

app = FastAPI(title="textlens")

LABELS = nlp.LABELS  # Negative, Neutral, Positive
_bundle = None       # trained model + metrics, loaded once per server instance


def get_bundle():
    global _bundle
    if _bundle is None:
        _bundle = nlp.load_model()
    return _bundle


class AnalyzeRequest(BaseModel):
    url: str | None = None
    text: str | None = None                 # optional: paste reviews, one per line
    topic_method: str | None = None         # ignored: topics always use LDA (kept so old pages still work)
    n_topics: int = Field(4, ge=2, le=10)
    n_top_words: int = Field(8, ge=3, le=15)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/model")
def model_info():
    return get_bundle()["metrics"]


def verdict(pct: dict) -> str:
    pos, neg = pct["Positive"], pct["Negative"]
    if pos >= 60:
        return "Mostly positive"
    if neg >= 60:
        return "Mostly negative"
    if pct["Neutral"] >= 50:                # most reviews sit on the fence
        return "Mostly neutral"
    if pos - neg >= 15:
        return "Leaning positive"
    if neg - pos >= 15:
        return "Leaning negative"
    return "Mixed"


def blocked_message(url: str, e: Exception) -> str:
    host = urlparse(url if "://" in url else "https://" + url).netloc.replace("www.", "") or "The website"
    if isinstance(e, requests.exceptions.HTTPError):
        why = f"{host} turned the request away (error {e.response.status_code})."
    elif isinstance(e, nlp.EmptyPage):
        why = str(e)
    else:
        why = f"Could not reach {host} ({type(e).__name__})."
    return (why + " Shops like Amazon and Flipkart block requests from cloud servers like the one "
            "this site runs on. Paste a Google Play or App Store link instead, or paste the reviews.")


@app.post("/api/analyze")
def analyze(req: AnalyzeRequest):
    # ---------- 1. Get the reviews (scrape or pasted) ----------
    if req.text and req.text.strip():
        source = {"url": None, "title": "Pasted reviews", "method": "pasted text, one review per line",
                  "skipped_non_english": 0,
                  "reviews": nlp.split_pasted(req.text)}
    elif req.url and req.url.strip() and nlp.play_package(req.url):
        try:
            source = nlp.play_reviews(req.url)
        except nlp.NotAnApp as e:
            raise HTTPException(404, str(e))
        except Exception as e:
            raise HTTPException(502, f"Google Play didn't answer ({type(e).__name__}). Try again in a moment.")
    elif req.url and req.url.strip() and nlp.appstore_id(req.url):
        try:
            source = nlp.appstore_reviews(req.url)
        except nlp.NotAnApp as e:
            raise HTTPException(404, str(e))
        except Exception as e:
            raise HTTPException(502, f"The App Store didn't answer ({type(e).__name__}). Try again in a moment.")
    elif req.url and req.url.strip():
        # Any other page: the general review scraper. Works for some sites; Amazon and most
        # shops block requests from cloud servers, which is where this site runs.
        url = req.url.strip()
        try:
            source = nlp.scrape_reviews(url)
        except (requests.exceptions.RequestException, nlp.EmptyPage) as e:
            raise HTTPException(400, blocked_message(url, e))
    else:
        raise HTTPException(400, "Paste a Google Play or App Store link, or paste some reviews.")

    reviews = source["reviews"]
    host = urlparse(source["url"] or "").netloc
    # App stores: analyse whatever is there, even a handful. Other pages need a few,
    # because one or two "reviews" there are usually bits of the page picked up by mistake.
    from_store = host in ("play.google.com", "apps.apple.com")
    if len(reviews) < (1 if from_store else 3):
        skipped = source["skipped_non_english"]
        if host.endswith("amazon.com"):
            raise HTTPException(422, "Amazon.com only shows reviews to signed-in users, so there is "
                                     "nothing to scrape. Use the same product on Amazon.in.")
        if from_store:
            store = "Google Play" if host == "play.google.com" else "the App Store"
            note = f" ({skipped} were not in English)" if skipped else ""
            raise HTTPException(422, f"{source['title']} has no English reviews on {store} yet{note}, "
                                     "so there is nothing to analyse.")
        if not reviews and not skipped:
            if "amazon." in host:
                raise HTTPException(422, "This Amazon product has no customer reviews to read yet. "
                                         "New listings often have none. Try a product that has been "
                                         "on sale for a while.")
            raise HTTPException(422, "No customer reviews found on this page. textlens reads app "
                                     "reviews: paste a Google Play or App Store link.")
        note = f" ({skipped} more were not in English)" if skipped else ""
        raise HTTPException(422, f"Found only {len(reviews)} English review{'' if len(reviews) == 1 else 's'} here{note}. "
                                 "That's too few to analyse. Try a page with more reviews.")

    texts = [r["text"] for r in reviews]

    # ---------- 2. Cleaning ----------
    cleaned = [nlp.clean_text(t) for t in texts]

    # ---------- 3. Sentiment: TF-IDF -> LSA -> Logistic Regression ----------
    pred = nlp.predict_sentiment(get_bundle()["model"], texts)

    # ---------- 4. Topic modelling ----------
    topics = nlp.topic_model(cleaned, n_topics=req.n_topics, n_top_words=req.n_top_words)

    # ---------- Build the response ----------
    rows = []
    for i, r in enumerate(reviews):
        rows.append({
            "text": r["text"],
            "clean": cleaned[i],
            "label": pred.label[i],
            "confidence": float(pred.confidence[i]),
            "probs": {l: float(pred[l][i]) for l in LABELS},
            "stars": r["stars"],
            "star_label": nlp.stars_to_label(r["stars"]),
            "topic": topics["dominant_topic"][i],
        })

    n = len(rows)
    counts = {l: int((pred.label == l).sum()) for l in LABELS}
    pct = {l: round(100 * counts[l] / n, 1) for l in LABELS}

    # If the page shows star ratings, check the model against them
    rated = [r for r in rows if r["star_label"]]
    rating_check = None
    if len(rated) >= 3:
        agree = sum(r["label"] == r["star_label"] for r in rated)
        opposite = sum({r["label"], r["star_label"]} == {"Positive", "Negative"} for r in rated)
        rating_check = {
            "n_rated": len(rated),
            "agreement_pct": round(100 * agree / len(rated), 1),
            "opposite_pct": round(100 * opposite / len(rated), 1),
            "avg_stars": round(float(np.mean([r["stars"] for r in rated])), 2),
            "star_counts": {l: sum(r["star_label"] == l for r in rated) for l in LABELS},
        }

    def top(label, k=3):
        return [r["text"] for r in sorted(rows, key=lambda r: -r["probs"][label])[:k]]

    topic_sentiment = []
    for t in topics["topics"]:
        members = [r for r in rows if r["topic"] == t["topic"]]
        topic_sentiment.append({"topic": t["topic"], "size": len(members),
                                **{l: sum(r["label"] == l for r in members) for l in LABELS}})

    raw_words = sum(len(t.split()) for t in texts)
    clean_words = sum(len(c.split()) for c in cleaned)

    return {
        "source": {
            "url": source["url"],
            "title": source["title"],
            "method": source["method"],
            "skipped_non_english": source["skipped_non_english"],
            "n_reviews": n,
            "app": source.get("app"),
        },
        "sentiment": {
            "overall": verdict(pct),
            "counts": counts,
            "pct": pct,
            "avg_confidence": round(float(pred.confidence.mean()), 3),
            "most_positive": top("Positive"),
            "most_negative": top("Negative"),
            "rating_check": rating_check,
        },
        "cleaning": {
            "raw_words": raw_words,
            "clean_words": clean_words,
            "removed_pct": round(100 * (1 - clean_words / max(raw_words, 1)), 1),
            "examples": [{"before": texts[i], "after": cleaned[i]} for i in range(min(5, n))],
            "top_words": nlp.word_frequencies(cleaned, 20).to_dict(orient="records"),
        },
        "topics": {
            "method": topics["method"],
            "n_topics": topics["n_topics"],
            "dtm_shape": list(topics["dtm_shape"]),
            "perplexity": round(float(topics["perplexity"]), 1) if topics["perplexity"] is not None else None,
            "topics": topics["topics"],
            "topic_sentiment": topic_sentiment,
        },
        "reviews": rows,
    }


@app.middleware("http")
async def revalidate_site_files(request, call_next):
    """Make browsers re-check the site files on every load, so edits show up at once.
    (It is a cheap 304 when nothing changed.)"""
    response = await call_next(request)
    if not request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# The website itself (index.html, styles.css, app.js, glass.js, dither.js, motion.js).
# Mounted last so the /api routes above take priority. On Vercel the public/
# folder is also served straight from the CDN.
app.mount("/", StaticFiles(directory=os.path.join(nlp.BASE_DIR, "public"),
                           html=True, check_dir=False), name="site")
