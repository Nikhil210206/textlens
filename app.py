"""
FastAPI backend for textlens: Google Play and App Store review sentiment (positive / neutral / negative).

Run locally:   uvicorn app:app --reload      ->  http://127.0.0.1:8000
On Vercel:     this file is detected automatically as the Python (FastAPI) entrypoint.
"""

import os
import re
from collections import Counter
from urllib.parse import urlparse

import requests
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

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
    # Old pages may still send these; they are accepted and ignored (the site now shows sentiment only).
    topic_method: str | None = None
    n_topics: int | None = None
    n_top_words: int | None = None


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/search")
def search(q: str = ""):
    """Apps matching a name from Google Play and the App Store, so users don't need a link."""
    return {"query": q, "results": nlp.search_apps(q[:80])}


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


MIN_PER_STAR = 5     # fewer reviews than this for a star: pooled with its neighbour


def star_weighted(rows: list[dict], star_counts: list[int] | None) -> dict | None:
    """
    The sentiment of everyone who rated the app, estimated from the reviews we read.

    The model labels every review from its text alone. The reviews are then grouped by the
    stars their writer gave, and each group counts as much as its share of ALL the app's
    ratings. If 75% of users gave 5 stars, the 5-star reviews decide 75% of the result,
    however many of them we read. Polls do the same: ask every group, then weight each by
    its real size. Without this, the sample's mix decides the answer (Google's "most
    relevant" reviews are mostly long complaints).

    Assumes the people who only tapped stars feel like the ones who wrote with the same
    stars. Returns None when there are no star counts, or when star groups we have no
    reviews for hold more than a fifth of the ratings (the estimate would be guesswork).
    """
    if not star_counts or len(star_counts) != 5 or sum(star_counts) <= 0:
        return None
    read = {k: [r for r in rows if r["stars"] == k] for k in range(1, 6)}
    # A star group with only a few reviews would let two or three people speak for millions,
    # so pool it with its neighbour on the same side: 1 with 2, 4 with 5.
    units = [[1], [2], [3], [4], [5]]
    for a, b in ((1, 2), (4, 5)):
        if min(len(read[a]), len(read[b])) < MIN_PER_STAR:
            units = [u for u in units if u not in ([a], [b])] + [[a, b]]
    units.sort()
    units = [u for u in units if any(read[k] for k in u) and sum(star_counts[k - 1] for k in u) > 0]
    total = sum(star_counts)
    covered = sum(star_counts[k - 1] for u in units for k in u)
    if not units or covered / total < 0.8:
        return None
    pct = dict.fromkeys(LABELS, 0.0)
    per_star = []
    for u in units:
        w = sum(star_counts[k - 1] for k in u) / covered   # groups with no reviews are left out
        g = [r for k in u for r in read[k]]
        counts = {l: sum(r["label"] == l for r in g) for l in LABELS}
        for l in LABELS:
            pct[l] += 100 * w * counts[l] / len(g)
        per_star.append({"stars": u, "n_read": len(g),
                         "n_ratings": int(sum(star_counts[k - 1] for k in u)),
                         "weight_pct": round(100 * w, 1), "counts": counts})
    return {
        "pct": {l: round(pct[l], 1) for l in LABELS},
        "n_ratings": int(total),
        "covered_pct": round(100 * covered / total, 1),
        "per_star": per_star,
    }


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
    pasted = source["url"] is None            # the user's own text: even one review is fine
    if len(reviews) < (1 if (from_store or pasted) else 3):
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

    # ---------- 2. Sentiment: negation marking -> TF-IDF -> Logistic Regression ----------
    pred = nlp.predict_sentiment(get_bundle()["model"], texts)

    # The most-used words in these reviews: they fill the glass word wall in the page footer.
    freq = nlp.word_frequencies([nlp.clean_text(t) for t in texts], 24)
    wall_words = [w for w in freq["word"].tolist() if len(w) > 2 and w != "app"][:18]
    if len(wall_words) < 12:        # short or pasted text: fall back to the words as typed
        raw = Counter(re.findall(r"[a-z][a-z']+", " ".join(texts).lower()))
        extra = [w for w, _ in raw.most_common() if w not in wall_words and w != "app"]
        wall_words += ([w for w in extra if w not in ENGLISH_STOP_WORDS] or extra)[:18 - len(wall_words)]
    while 0 < len(wall_words) < 6:  # the wall repeats a handful of words, so a tiny list still fills it
        wall_words = wall_words + wall_words

    # ---------- Build the response ----------
    rows = []
    for i, r in enumerate(reviews):
        rows.append({
            "text": r["text"],
            "label": pred.label[i],
            "confidence": float(pred.confidence[i]),
            "probs": {l: float(pred[l][i]) for l in LABELS},
        })

    n = len(rows)
    counts = {l: int((pred.label == l).sum()) for l in LABELS}
    sample_pct = {l: round(100 * counts[l] / n, 1) for l in LABELS}
    # app stores: weight by how many people gave each star; otherwise the reviews as read
    weighting = star_weighted([{"stars": r["stars"], "label": pred.label[i]} for i, r in enumerate(reviews)],
                              source.get("star_counts"))
    pct = weighting["pct"] if weighting else sample_pct

    def top(label, k=3):
        return [r["text"] for r in sorted(rows, key=lambda r: -r["probs"][label])[:k]]

    return {
        "source": {
            "url": source["url"],
            "title": source["title"],
            "method": source["method"],
            "skipped_non_english": source["skipped_non_english"],
            "n_reviews": n,
            "star_counts": source.get("star_counts"),
            "star_stores": source.get("star_stores", 0),   # stores the star counts come from
            "app": source.get("app"),
        },
        "sentiment": {
            "overall": verdict(pct),
            "counts": counts,               # labels among the reviews read
            "pct": pct,                     # the headline: star-weighted when possible
            "sample_pct": sample_pct,       # labels among the reviews read, in %
            "weighting": weighting,         # None: pct is just the reviews as read
            "avg_confidence": round(float(pred.confidence.mean()), 3),
            "most_positive": top("Positive"),
            "most_negative": top("Negative"),
        },
        "words": wall_words,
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
