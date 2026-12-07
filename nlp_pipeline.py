"""
NLP pipeline for textlens: review sentiment and topics.

Steps
-----
1. play_reviews()      -> fetch an app's Google Play reviews with their 1-5 star ratings
   appstore_reviews()  -> or its Apple App Store reviews, also with 1-5 stars
   scrape_reviews()    -> or download any other page and pull out its reviews
2. clean_text()        -> lowercase, remove noise, stopwords, lemmatize
3. train_sentiment()   -> negation marking -> TF-IDF (1-2 grams) -> Logistic Regression
                          3 classes: Positive / Neutral / Negative, trained on star-rated reviews
4. predict_sentiment() -> label + confidence for every review
5. topic_model()       -> LDA topic modelling on the reviews
"""

import json
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import certifi
import joblib
import numpy as np
import pandas as pd
import requests
from bs4 import BeautifulSoup
from google_play_scraper import Sort, app as play_app, reviews as play_review_list, search as play_search
from google_play_scraper.exceptions import NotFoundError
import nltk
from sklearn.decomposition import LatentDirichletAllocation
from sklearn.feature_extraction.text import (
    ENGLISH_STOP_WORDS,
    CountVectorizer,
    TfidfVectorizer,
)
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.pipeline import Pipeline


# ---------------------------------------------------------------------------
# Paths: NLTK data and the trained model ship inside the project, because the
# Vercel server can't download anything at runtime (its filesystem is read-only).
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
NLTK_DIR = os.path.join(BASE_DIR, "nltk_data")
MODEL_PATH = os.path.join(BASE_DIR, "model", "sentiment.joblib")
nltk.data.path.insert(0, NLTK_DIR)
# google-play-scraper uses urllib, which on macOS's python.org build has no CA certificates
os.environ.setdefault("SSL_CERT_FILE", certifi.where())

LABELS = ["Negative", "Neutral", "Positive"]
MAX_REVIEWS = 300
PLAY_PER_STAR = 50      # newest Google Play reviews read for each star rating, 1 to 5


# ---------------------------------------------------------------------------
# 1. Getting the reviews
# ---------------------------------------------------------------------------
class NotAnApp(Exception):
    pass


def play_package(url: str) -> str | None:
    """play.google.com/store/apps/details?id=com.whatsapp -> com.whatsapp"""
    url = url.strip()
    m = re.search(r"play\.google\.com/store/apps/details\?(?:.*&)?id=([\w.]+)", url)
    if m:
        return m.group(1)
    if re.fullmatch(r"[a-zA-Z]\w*(\.\w+)+", url) and not re.search(r"\.(com|in|org|net|co|io)$", url):
        return url              # a bare package name such as com.whatsapp
    return None


def play_reviews(url: str, country: str = "in") -> dict:
    """An app's newest English Google Play reviews, up to PLAY_PER_STAR for each star rating,
    plus how many people gave each star. Google Play answers these requests from anywhere
    (unlike Amazon, which blocks cloud servers).

    Why per star: Google's "most relevant" order puts long complaints first, so 200 of them
    can read 98% negative for an app rated 4.5. Taking the same number from every star and
    then weighting each group by its share of all ratings (see star_weighted in app.py)
    gives an estimate that is fair to every kind of user."""
    package = play_package(url)
    m = re.search(r"[?&]gl=([a-zA-Z]{2})", url)
    country = m.group(1).lower() if m else country

    def newest(star):
        # extra, because short ("good") and non-English ones are dropped below
        found, _ = play_review_list(package, lang="en", country=country, sort=Sort.NEWEST,
                                    count=PLAY_PER_STAR * 4, filter_score_with=star)
        return found

    try:
        info = play_app(package, lang="en", country=country)
        with ThreadPoolExecutor(max_workers=5) as pool:
            groups = list(pool.map(newest, range(1, 6)))
    except NotFoundError:
        raise NotAnApp(f"Google Play has no app called {package} in this country's store. "
                       "Check the link: it should end in ?id=com.something.")
    reviews, skipped = [], 0
    for found in groups:
        found = _dedupe([{"text": r["content"].strip(), "stars": r["score"], "at": r["at"]}
                         for r in found if r["content"] and _words(r["content"]) >= 3])
        kept = 0
        for r in found:                     # WordNet lookups: not thread-safe, so done here
            if kept == PLAY_PER_STAR:
                break
            if _looks_english(r["text"]):
                reviews.append(r)
                kept += 1
            else:
                skipped += 1
    reviews.sort(key=lambda r: r.pop("at"), reverse=True)      # newest first, all stars mixed
    hist = info.get("histogram") or []
    return {
        "url": f"https://play.google.com/store/apps/details?id={package}",
        "title": info["title"],
        "method": f"newest Google Play reviews, up to {PLAY_PER_STAR} for each star rating",
        "skipped_non_english": skipped,
        "reviews": reviews,
        # people who gave 1, 2, 3, 4 and 5 stars, written review or not
        "star_counts": [int(x or 0) for x in hist] if len(hist) == 5 else None,
        "star_stores": 1,
        "app": {"store": "Play Store", "developer": info.get("developer"), "score": info.get("score"),
                "ratings": info.get("ratings"), "installs": info.get("installs"),
                "icon": info.get("icon")},
    }


# ---------------------------------------------------------------------------
# 1b. Find an app by name (so nobody has to paste a link)
# ---------------------------------------------------------------------------
def _search_play(query: str, n: int) -> list[dict]:
    hits = play_search(query, lang="en", country="in", n_hits=n + 2)
    ids = [h["appId"] for h in hits if h.get("appId")]
    missing = next((h for h in hits if not h.get("appId")), None)
    if missing is not None:
        # the library leaves the top, "featured" hit without a package name: read it off the results page
        page = requests.get("https://play.google.com/store/search",
                            params={"q": query, "c": "apps", "hl": "en", "gl": "in"},
                            headers={"User-Agent": "Mozilla/5.0"}, timeout=10).text
        for pid in dict.fromkeys(re.findall(r"/store/apps/details\?id=([\w.]+)", page)):
            if pid not in ids:
                missing["appId"] = pid
                break
    out = []
    for h in hits:
        if h.get("appId") and len(out) < n:
            out.append({"store": "Play Store", "title": h["title"], "developer": h.get("developer"),
                        "icon": (h.get("icon") or "").split("=")[0] + "=s96" if h.get("icon") else None,
                        "url": f"https://play.google.com/store/apps/details?id={h['appId']}"})
    return out


def _search_appstore(query: str, n: int) -> list[dict]:
    r = requests.get("https://itunes.apple.com/search", timeout=10,
                     params={"term": query, "entity": "software", "country": "in", "limit": n})
    r.raise_for_status()
    return [{"store": "App Store", "title": a["trackName"], "developer": a.get("artistName"),
             "icon": a.get("artworkUrl100") or a.get("artworkUrl60"),
             "url": a["trackViewUrl"].split("?")[0]}
            for a in r.json().get("results", []) if a.get("trackViewUrl")][:n]


def search_apps(query: str, per_store: int = 4) -> list[dict]:
    """Apps matching a name, from Google Play and the App Store. A store that fails is skipped."""
    query = query.strip()
    if len(query) < 2:
        return []
    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(_search_play, query, per_store), pool.submit(_search_appstore, query, per_store)]
        out = []
        for f in futures:
            try:
                out.append(f.result(timeout=15))
            except Exception:
                out.append([])
    return out[0] + out[1]


APPSTORE_PAGES = 4      # 50 reviews per page; Apple's feed stops at page 10


def appstore_id(url: str) -> tuple[str, str] | None:
    """apps.apple.com/in/app/whatsapp-messenger/id310633997 -> ("310633997", "in")"""
    m = re.search(r"apps\.apple\.com/(?:([a-z]{2})/)?(?:[^?#]*/)?id(\d+)", url.strip(), re.I)
    if m:
        return m.group(2), (m.group(1) or "in").lower()
    return None


def _appstore_review(title: str, body: str, stars) -> dict | None:
    if _words(body) < 3:
        return None
    try:
        stars = int(stars)
    except (TypeError, ValueError):
        stars = None
    # The headline is part of the opinion ("Worst update ever"), so keep it
    return {"text": f"{title}. {body}" if title else body, "stars": stars}


def _appstore_feed(app_id: str, country: str) -> list[dict]:
    """Apple's customer-reviews RSS feed (JSON), 50 reviews a page."""
    found = []
    for page in range(1, APPSTORE_PAGES + 1):
        r = requests.get(f"https://itunes.apple.com/{country}/rss/customerreviews/page={page}"
                         f"/id={app_id}/sortby=mosthelpful/json", timeout=15)
        if r.status_code != 200:
            break
        entries = r.json().get("feed", {}).get("entry", [])
        entries = entries if isinstance(entries, list) else [entries]
        if not entries:
            break
        for e in entries:
            rev = _appstore_review(e.get("title", {}).get("label", "").strip(),
                                   e.get("content", {}).get("label", "").strip(),
                                   e.get("im:rating", {}).get("label"))
            if rev:
                found.append(rev)
    return found


# English-speaking stores; each one's page shows its own ten reviews
APPSTORE_STORES = ["us", "gb", "in", "ca", "au", "nz", "ie", "sg", "ph", "za", "my", "ng"]


def _appstore_data(app_id: str, country: str, params: dict | None = None):
    """The data an app's App Store web page is built from (JSON), or None."""
    try:
        r = requests.get(f"https://apps.apple.com/{country}/app/id{app_id}",
                         params=params, headers=HEADERS, timeout=12)
    except requests.exceptions.RequestException:
        return None
    if r.status_code != 200:
        return None
    # Apple sends "text/html" with no charset, so requests would guess Latin-1 and turn
    # every curly quote into "â€™"; the page is UTF-8
    r.encoding = "utf-8"
    m = re.search(r'<script[^>]*id="serialized-server-data"[^>]*>(.*?)</script>', r.text, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except ValueError:
        return None


def _star_counts(data) -> list[int] | None:
    """How many people gave 1, 2, 3, 4 and 5 stars, from an App Store page's data.
    Apple lists them from 5 stars down, so they are reversed here."""
    found = []

    def walk(node):
        if found:
            return
        if isinstance(node, dict):
            c = node.get("ratingCounts")
            if isinstance(c, list) and len(c) == 5:
                found.append([int(round(float(x or 0))) for x in reversed(c)])
                return
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    if data is not None:
        walk(data)
    return found[0] if found and sum(found[0]) > 0 else None


def _appstore_page(app_id: str, country: str) -> tuple[list[dict], list[int] | None]:
    """The reviews printed on an app's 'Ratings & Reviews' page in one country's store,
    and that store's count of each star."""
    data = _appstore_data(app_id, country, {"see-all": "reviews"})
    if data is None:
        data = _appstore_data(app_id, country)        # the plain page has the counts too
        return [], _star_counts(data)
    found = {}

    def walk(node):
        if isinstance(node, dict):
            if isinstance(node.get("contents"), str) and "rating" in node:
                rev = _appstore_review((node.get("title") or "").strip(),
                                       node["contents"].strip(), node.get("rating"))
                if rev:
                    found[node.get("id") or rev["text"][:80]] = rev
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(data)
    return list(found.values()), _star_counts(data)


def _appstore_pages(app_id: str, country: str):
    """Reviews from the app's page in several English-speaking stores, how many stores had
    some, and the star counts added up over the stores they came from (plus the link's own),
    so the weighting describes the same people the reviews come from."""
    stores = [country] + [c for c in APPSTORE_STORES if c != country]
    with ThreadPoolExecutor(max_workers=6) as pool:
        pages = list(pool.map(lambda c: _appstore_page(app_id, c), stores))
    used = [(revs, counts) for i, (revs, counts) in enumerate(pages) if revs or i == 0]
    counts = [c for _, c in used if c]
    total = [sum(c[k] for c in counts) for k in range(5)] if counts else None
    return ([r for revs, _ in pages for r in revs], sum(1 for revs, _ in pages if revs),
            total, len(counts))


def appstore_reviews(url: str) -> dict:
    """An iPhone app's most helpful App Store reviews, each with its 1-5 star rating, and
    how many people gave each star in the stores they came from.
    Uses Apple's public iTunes lookup and customer-reviews RSS (JSON) feed: no key needed.
    When the feed is empty, falls back to the reviews printed on the app's own page in
    several English-language stores. Whatever is found is analysed, even a few."""
    app_id, country = appstore_id(url)
    info = requests.get("https://itunes.apple.com/lookup",
                        params={"id": app_id, "country": country}, timeout=15)
    info.raise_for_status()
    results = info.json().get("results", [])
    if not results:
        raise NotAnApp(f"The App Store has no app with id {app_id} in this country's store. "
                       "Check the link: it should look like apps.apple.com/in/app/name/id123456789.")
    info = results[0]

    found = []
    try:
        found = _appstore_feed(app_id, country)
    except (requests.exceptions.RequestException, ValueError):
        pass
    method = "most helpful App Store reviews"
    star_counts, star_stores = None, 1
    if len(found) < 100:
        # Apple's feed now returns nothing (or very little) for many apps. The app's own
        # page still shows a handful, and each country's store shows different ones, so
        # add the page in several English-speaking stores.
        extra, n_stores, star_counts, star_stores = _appstore_pages(app_id, country)
        if extra:
            where = f"{n_stores} English-speaking {'country' if n_stores == 1 else 'countries'}"
            method = (f"App Store's feed and review pages of {where}" if found
                      else f"App Store review pages of {where}")
            found += extra
    else:
        _, star_counts = _appstore_page(app_id, country)      # the feed is this store only

    found = _dedupe(found)
    english = [r for r in found if _looks_english(r["text"])]
    return {
        "url": f"https://apps.apple.com/{country}/app/id{app_id}",
        "title": info.get("trackName", f"App {app_id}"),
        "method": method,
        "skipped_non_english": len(found) - len(english),
        "reviews": english,
        "star_counts": star_counts,
        "star_stores": star_stores if star_counts else 0,     # stores the counts come from
        "app": {"store": "App Store", "developer": info.get("artistName"),
                "score": info.get("averageUserRating"), "ratings": info.get("userRatingCount"),
                "icon": info.get("artworkUrl100")},
    }


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}

# Elements whose class / id / data attributes look like a review card
REVIEW_ATTR = re.compile(r"review|comment|testimonial", re.I)
# Words in class names that mark the bits *around* a review (author, date, stars, buttons...)
NOISE_TOKEN = re.compile(
    r"summary|histogram|count|filter|sort|button|btn|write|form|nav|menu|header|hdr|"
    r"footer|stars?|avatar|author|aut|date|dt|time|title|meta|reply|replies|pagination|"
    r"helpful|vote|report|profile|badge|image|img|photo|thumb|tags?|actions?|rating|rtg|"
    r"score|follow|share|like|likes|response",
    re.I,
)
RATING_TEXT = re.compile(r"(\d(?:\.\d)?)\s*(?:out of|of|/)\s*(5|10)\b", re.I)


class EmptyPage(Exception):
    """The site answered but sent no content (usually rate limiting a scraper)."""


def _tokens(el):
    """Class / id / data-* values split into words: 'ReviewerProfile__avatar' -> Reviewer, Profile, avatar."""
    parts = el.get("class", []) + [el.get("id") or "", el.get("data-testid") or "", el.get("data-hook") or ""]
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", " ".join(parts))
    return [t for t in re.split(r"[\s_\-:]+", text) if t]


def _is_noise(el):
    return el.name in ("button", "time", "nav", "footer") or any(
        NOISE_TOKEN.fullmatch(t) for t in _tokens(el))


_english_words = {}


def _is_english_word(word):
    if word not in _english_words:
        try:
            from nltk.corpus import wordnet
            _english_words[word] = word in ENGLISH_STOP_WORDS or bool(wordnet.synsets(word))
        except LookupError:
            _english_words[word] = True
    return _english_words[word]


def _looks_english(text):
    """
    Our model is English-only. A review counts as English when it is written in Latin
    letters and most of its words are in the WordNet dictionary. Short reviews like
    "Good quality, reasonable price" pass; Hindi, Hinglish or Portuguese do not.
    """
    letters = [c for c in text if c.isalpha()]
    if letters and sum(c.isascii() for c in letters) / len(letters) < 0.7:
        return False
    words = [w for w in re.findall(r"[a-z]+", text.lower()) if len(w) > 2]
    if len(words) < 3:
        return True
    return sum(_is_english_word(w) for w in words) / len(words) >= 0.6


def stars_to_label(stars):
    """Convert a 1-5 star rating to a sentiment label (the same rule used for training)."""
    if stars is None:
        return None
    if stars < 2.5:
        return "Negative"
    if stars < 3.5:
        return "Neutral"
    return "Positive"


def _to_stars(value, best=5):
    """Normalise any rating (e.g. 8/10) to a 1-5 star scale."""
    try:
        value, best = float(value), float(best or 5)
        return round(value / best * 5, 1) if best > 0 else None
    except (TypeError, ValueError):
        return None


def _words(text):
    return len(text.split())


def _reviews_from_json_ld(soup):
    """Reviews embedded as schema.org JSON-LD (used by many shops for Google rich results)."""
    found = []

    def walk(node):
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            types = node.get("@type", [])
            types = types if isinstance(types, list) else [types]
            if "Review" in types:
                body = node.get("reviewBody") or node.get("description") or node.get("text") or ""
                body = BeautifulSoup(str(body), "html.parser").get_text(" ", strip=True)
                rating = node.get("reviewRating") or {}
                stars = None
                if isinstance(rating, dict):
                    stars = _to_stars(rating.get("ratingValue"), rating.get("bestRating", 5))
                if _words(body) >= 3:
                    found.append({"text": body, "stars": stars})
            for value in node.values():
                if isinstance(value, (dict, list)):
                    walk(value)

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            walk(json.loads(script.string or ""))
        except (json.JSONDecodeError, TypeError):
            continue
    return found


def _main_text(card):
    """
    The review text inside a card, without the author, date, stars and buttons around it.
    Walk down from the card into whichever child holds most (80%+) of the card's real
    sentences, and stop when no single child does.
    """
    noise = {id(e) for e in card.find_all(True) if _is_noise(e)}

    def sentence_words(el):
        total = 0
        for s in el.find_all(string=True):
            n = len(s.split())
            if n >= 5 and not any(id(p) in noise for p in s.parents if p is not card):
                total += n
        return total

    target = sentence_words(card)
    if target == 0:  # very short review: take the longest piece of text
        strings = [s.strip() for s in card.find_all(string=True) if s.strip()]
        return max(strings, key=len, default="")
    node = card
    while True:
        nxt = next((c for c in node.find_all(True, recursive=False)
                    if sentence_words(c) >= 0.8 * target), None)
        if nxt is None:
            return node.get_text(" ", strip=True)
        node = nxt


def _rating_in(card):
    """A star rating inside a card: schema.org ratingValue, or text like '4 out of 5'."""
    value = card.select_one('[itemprop="ratingValue"]')
    if value:
        best = card.select_one('[itemprop="bestRating"]')
        stars = _to_stars(value.get("content") or value.get_text(strip=True),
                          (best.get("content") or best.get_text(strip=True)) if best else 5)
        if stars:
            return stars
    for tag in [card, *card.find_all(True)]:
        for attr in ("aria-label", "title", "alt", "data-rating"):
            text = tag.get(attr)
            if isinstance(text, str):
                m = RATING_TEXT.search(text)
                if m and float(m.group(1)) > 0:  # 0 = an empty "rate this" widget
                    return _to_stars(m.group(1), m.group(2))
    return None


def _reviews_from_microdata(soup):
    """Cards marked up as schema.org Review (itemtype=".../Review")."""
    found = []
    for card in soup.find_all(attrs={"itemtype": re.compile(r"schema\.org/Review$", re.I)}):
        body = card.select_one('[itemprop="reviewBody"]')
        text = body.get_text(" ", strip=True) if body else _main_text(card)
        found.append({"text": text, "stars": _rating_in(card)})
    return found


def _reviews_from_cards(soup):
    """
    Heuristic for everything else: a review list is a set of repeating 'cards' whose
    class / id / data-testid mentions review or comment (ReviewCard, review-card, ...).
    """
    def signature(el):
        return (el.name, tuple(sorted(el.get("class", []))), el.get("data-testid"))

    candidates = [el for el in soup.find_all(True)
                  if REVIEW_ATTR.search(" ".join(_tokens(el))) and not _is_noise(el)]
    counts = Counter(signature(el) for el in candidates)
    repeating = [el for el in candidates if counts[signature(el)] >= 3]

    # Keep the outermost cards (the whole review), not the parts inside them
    ids = set(map(id, repeating))
    cards = [el for el in repeating if not any(id(p) in ids for p in el.parents)]
    return [{"text": _main_text(card), "stars": _rating_in(card)} for card in cards]


def _dedupe(items):
    seen, out = set(), []
    for r in items:
        key = re.sub(r"\s+", " ", r["text"]).strip().lower()
        if _words(key) >= 2 and key not in seen:
            seen.add(key)
            out.append({**r, "text": re.sub(r"\s+", " ", r["text"]).strip()})
    return out


def _reviews_from_amazon(soup):
    """
    Amazon product pages mark every review with data-hook attributes:
      data-hook="review"              one review card
      data-hook="review-star-rating"  "5 out of 5 stars"
      data-hook="reviewTitle"         the headline
      data-hook="review-body" / "reviewRichContentContainer"   the text
    """
    found = []
    for card in soup.select('[data-hook="review"]'):
        title = card.select_one('[data-hook="reviewTitle"], [data-hook="review-title"]')
        body = card.select_one('[data-hook="reviewRichContentContainer"], [data-hook="review-body"]')
        if not body:
            continue
        title_text = title.get_text(" ", strip=True).strip("“”\"") if title else ""
        title_text = re.sub(r"^\d(\.\d)? out of 5 stars\s*", "", title_text)
        body_text = re.sub(r"\s*Read (more|less)\s*", " ", body.get_text(" ", strip=True)).strip()
        stars_el = card.select_one('[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"]')
        m = RATING_TEXT.search(stars_el.get_text(" ", strip=True)) if stars_el else None
        found.append({
            # The headline is part of the opinion ("Worth every penny!"), so keep it
            "text": f"{title_text}. {body_text}" if title_text else body_text,
            "stars": _to_stars(m.group(1), m.group(2)) if m else None,
        })
    return found


def scrape_reviews(url: str, timeout: int = 15) -> dict:
    """Fetch a page and extract its reviews (see parse_reviews)."""
    if not url.startswith(("http://", "https://")):
        url = "https://" + url

    response = requests.get(url, headers=HEADERS, timeout=timeout)
    response.raise_for_status()
    if response.status_code == 202 or len(response.content) < 500:
        raise EmptyPage("The website sent back an empty page. It is probably rate-limiting "
                        "scrapers: wait a minute and try again.")
    return parse_reviews(response.content, url)


def parse_reviews(html: bytes, url: str) -> dict:
    """Extract the reviews from a page's HTML. Tries, in order:
       Amazon review cards -> JSON-LD structured data -> microdata -> 'review' cards."""
    if b"validateCaptcha" in html or b"Enter the characters you see below" in html:
        raise EmptyPage("Amazon showed a captcha instead of the page, which happens after "
                        "several quick requests. Wait a minute and try again.")
    # Pass bytes so BeautifulSoup reads the page's own charset (avoids "itâs" garbage)
    soup = BeautifulSoup(html, "html.parser")
    product = soup.select_one("#productTitle")
    title = (product or soup.title).get_text(strip=True) if (product or soup.title) else url

    attempts = [("Amazon review cards", _reviews_from_amazon(soup))]
    if "amazon." in urlparse(url).netloc or attempts[0][1]:
        # On Amazon only its own review cards are reviews; the rest of the page holds
        # rating widgets and AI summaries ("57 customers mention performance") that look
        # like reviews to the general finders below.
        english = [r for r in _dedupe(attempts[0][1]) if _looks_english(r["text"])]
        return {"url": url, "title": title, "method": attempts[0][0],
                "skipped_non_english": len(_dedupe(attempts[0][1])) - len(english),
                "reviews": english[:MAX_REVIEWS]}

    attempts.append(("structured data (JSON-LD)", _reviews_from_json_ld(soup)))
    for tag in soup(["script", "style", "noscript", "svg", "iframe", "nav", "header", "footer"]):
        tag.decompose()
    attempts.append(("structured data (microdata)", _reviews_from_microdata(soup)))
    attempts.append(("review cards on the page", _reviews_from_cards(soup)))

    method, reviews = "", []
    for name, found in attempts:
        found = [r for r in _dedupe(found) if _words(r["text"]) >= 4]
        if len(found) >= 3:
            method, reviews = name, found
            break
        # one or two reviews are only trusted when the page labels them itself
        if name != "review cards on the page" and len(found) > len(reviews):
            method, reviews = name, found

    # No fallback to the page's paragraphs: a product description is not a review.
    # If nothing is found, the caller says so.
    english = [r for r in reviews if _looks_english(r["text"])]
    return {
        "url": url,
        "title": title,
        "method": method,
        "skipped_non_english": len(reviews) - len(english),
        "reviews": english[:MAX_REVIEWS],
    }


def split_pasted(text: str) -> list[dict]:
    """Pasted text: one review per line, even a single short line. Only one long paragraph
    (several sentences, 40+ words) is split into a review per sentence."""
    lines = [l.strip() for l in text.splitlines() if _words(l) >= 1]
    if len(lines) == 1 and _words(lines[0]) >= 40:
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", lines[0]) if _words(s) >= 1]
        if len(sentences) >= 3:
            lines = sentences
    seen, out = set(), []                      # drop exact repeats, but keep one-word reviews like "great"
    for l in lines:
        l = re.sub(r"\s+", " ", l).strip()
        if l.lower() not in seen:
            seen.add(l.lower())
            out.append({"text": l, "stars": None})
    return out[:MAX_REVIEWS]


# ---------------------------------------------------------------------------
# 2. Text cleaning
# ---------------------------------------------------------------------------
# Keep negation words: "not good" must stay negative!
NEGATIONS = {"no", "not", "nor", "never", "none", "nothing", "cannot"}
WEB_STOP_WORDS = {"doi", "pp", "et", "al", "isbn", "archived", "retrieved", "http", "https",
                  "www", "com", "html", "click", "read", "review", "reviews", "product",
                  "item", "star", "stars", "helpful", "report", "verified", "purchase",
                  "app", "apps", "application", "use", "using", "used"}
STOP_WORDS = (set(ENGLISH_STOP_WORDS) | WEB_STOP_WORDS) - NEGATIONS

_lemmatizer = None


# WordNet reads these as plural nouns ("does" -> "doe", "uses" -> "us")
VERB_FORMS = {"does": "do", "uses": "use", "goes": "go", "loses": "lose", "closes": "close"}


def _lemmatize(word: str) -> str:
    global _lemmatizer
    if _lemmatizer is None:
        try:
            from nltk.stem import WordNetLemmatizer
            _lemmatizer = WordNetLemmatizer()
            _lemmatizer.lemmatize("test")
        except LookupError:
            _lemmatizer = False
    if word in VERB_FORMS:
        return VERB_FORMS[word]
    # WordNet turns "boss" into "bos" and "class" into "clas": leave -ss words alone
    if not _lemmatizer or word.endswith("ss"):
        return word
    return _lemmatizer.lemmatize(word)


def clean_text(text: str, remove_stopwords: bool = True, lemmatize: bool = True) -> str:
    """
    Cleaning steps:
      1. lowercase
      2. expand "n't" -> " not"
      3. remove URLs, e-mails, HTML entities
      4. keep only letters (drops numbers & punctuation)
      5. tokenize on whitespace
      6. remove stopwords (keeping negations) - used for topics and word counts.
         The sentiment model keeps every word: "but", "only", "too" signal mixed reviews.
      7. lemmatize ("batteries" -> "battery")
    """
    text = text.lower()
    text = re.sub(r"n't\b", " not", text)
    text = re.sub(r"https?://\S+|www\.\S+", " ", text)
    text = re.sub(r"\S+@\S+", " ", text)
    text = re.sub(r"&\w+;", " ", text)
    text = re.sub(r"[^a-z\s]", " ", text)
    tokens = text.split()
    if remove_stopwords:
        tokens = [t for t in tokens if t not in STOP_WORDS]
    tokens = [t for t in tokens if len(t) > 1]
    if lemmatize:
        tokens = [_lemmatize(t) for t in tokens]
        if remove_stopwords:
            tokens = [t for t in tokens if t not in STOP_WORDS]
    return " ".join(tokens)


# words that flip what follows them: "not good", "never crashes", "without ads"
SENTIMENT_NEGATIONS = {"not", "no", "never", "cannot", "without", "nothing", "nobody", "none", "hardly"}


def mark_negation(cleaned: str) -> str:
    """Add not_<word> for the three words after a negation, so the model can learn them apart:
    "is not good at all" -> "is not good at all not_good not_at not_all". The plain words stay,
    so "good" alone and the two-word "not good" still count too."""
    tokens = cleaned.split()
    extra, left = [], 0
    for t in tokens:
        if t in SENTIMENT_NEGATIONS:
            left = 3
            continue
        if left:
            extra.append("not_" + t)
            left -= 1
    return " ".join(tokens + extra)


def clean_for_sentiment(text: str) -> str:
    """What the sentiment model reads: every word kept (no stopword removal), lemmatized,
    then negations marked."""
    return mark_negation(clean_text(text, remove_stopwords=False))


def word_frequencies(cleaned_docs: list[str], top_n: int = 20) -> pd.DataFrame:
    counts = Counter(w for doc in cleaned_docs for w in doc.split() if w not in NEGATIONS)
    return pd.DataFrame(counts.most_common(top_n), columns=["word", "count"])


# ---------------------------------------------------------------------------
# 3. Sentiment classifier:  negation marking -> TF-IDF -> Logistic Regression (3 classes)
# ---------------------------------------------------------------------------
def train_sentiment(train_df: pd.DataFrame, test_df: pd.DataFrame) -> dict:
    """train_df / test_df have columns 'text' and 'label' (Negative / Neutral / Positive).

    App reviews are mostly 1 or 5 stars, so the rarer classes are weighted up, by the square root
    of how rare they are. No weights: the model almost never says "neutral". Full weights: it says
    "neutral" three times too often. Square root: about as often as reviewers give 3 stars.

    There is no LSA step any more. Compressing the terms into 400 broad dimensions blurred rare but
    telling phrases ("battery drain", "not good") into common words ("fast", "good"). Without it the
    model is as accurate on whole apps, right more often on short complaints, and 20x smaller."""
    counts = train_df["label"].value_counts()
    class_weight = {l: float(np.sqrt(len(train_df) / (len(LABELS) * counts[l]))) for l in counts.index}
    X_train = train_df["text"].map(clean_for_sentiment)
    X_test = test_df["text"].map(clean_for_sentiment)

    model = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), min_df=3, sublinear_tf=True,
                                  max_features=60000)),
        ("clf", LogisticRegression(max_iter=3000, C=4.0, class_weight=class_weight)),
    ])
    model.fit(X_train, train_df["label"])
    # Not needed for prediction; removing it keeps the saved model small
    model.named_steps["tfidf"].stop_words_ = None

    y_pred = model.predict(X_test)
    report = classification_report(test_df["label"], y_pred, output_dict=True)
    return {
        "model": model,
        "metrics": {
            "accuracy": round(float(accuracy_score(test_df["label"], y_pred)), 4),
            "precision": {l: round(report[l]["precision"], 3) for l in LABELS},
            "recall": {l: round(report[l]["recall"], 3) for l in LABELS},
            "f1": {l: round(report[l]["f1-score"], 3) for l in LABELS},
            "confusion_matrix": confusion_matrix(test_df["label"], y_pred, labels=LABELS).tolist(),
            "labels": LABELS,
            "n_train": int(len(train_df)),
            "train_counts": {l: int((train_df["label"] == l).sum()) for l in LABELS},
            "class_weight": {l: round(class_weight[l], 2) for l in LABELS},
            "n_test": int(len(test_df)),
            "pipeline": "negation marking -> TF-IDF (1-2 grams) -> Logistic Regression",
            "vocabulary": int(len(model.named_steps["tfidf"].vocabulary_)),
        },
    }


def save_model(model, metrics: dict, path: str = MODEL_PATH):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    joblib.dump({"model": model, "metrics": metrics}, path, compress=3)


def load_model(path: str = MODEL_PATH) -> dict:
    return joblib.load(path)


def predict_sentiment(model, texts: list[str]) -> pd.DataFrame:
    """Label, confidence and the probability of each class, for every review."""
    proba = model.predict_proba([clean_for_sentiment(t) for t in texts])
    classes = list(model.classes_)
    df = pd.DataFrame(proba, columns=classes)[LABELS].round(3)
    df["label"] = df[LABELS].idxmax(axis=1)
    df["confidence"] = df[LABELS].max(axis=1)
    return df


# ---------------------------------------------------------------------------
# 4. Topic modelling: LDA
# ---------------------------------------------------------------------------
def topic_model(cleaned_docs: list[str], n_topics: int = 5, n_top_words: int = 8,
                random_state: int = 42) -> dict:
    """
    LDA: bag-of-words counts -> LatentDirichletAllocation (probabilistic topics).
    Returns the top words of every topic and the dominant topic of every document.
    Works on any number of reviews: with only a few, it finds fewer topics (down to one).
    """
    # Negation words carry no topic meaning
    docs = [" ".join(w for w in d.split() if w not in NEGATIONS) for d in cleaned_docs]
    keep = [i for i, d in enumerate(docs) if d.strip()]
    docs = [docs[i] for i in keep]

    nothing = {"method": "LDA", "n_topics": 0, "topics": [], "perplexity": None,
               "dominant_topic": ["—"] * len(cleaned_docs), "dtm_shape": (len(cleaned_docs), 0)}
    if not docs:                                 # nothing left after cleaning
        return nothing

    min_df = 2 if len(docs) >= 40 else 1
    # Words in more than half the reviews (usually the product's own name) say nothing
    # about what separates one topic from another
    max_df = 0.5 if len(docs) >= 10 else 1.0
    vectorizer = CountVectorizer(min_df=min_df, max_df=max_df)

    try:
        dtm = vectorizer.fit_transform(docs)
    except ValueError:                           # no usable words at all
        return nothing
    vocab = np.array(vectorizer.get_feature_names_out())
    # Few reviews can't support many topics: about one topic per three reviews
    n_topics = max(1, min(n_topics, len(docs) // 3, dtm.shape[1] - 1))

    model = LatentDirichletAllocation(
        n_components=n_topics, learning_method="batch",
        max_iter=30, random_state=random_state,
    )
    doc_topic = model.fit_transform(dtm)

    topics = []
    for k, weights in enumerate(model.components_):
        top_idx = weights.argsort()[::-1][:n_top_words]
        topics.append({
            "topic": f"Topic {k + 1}",
            "words": vocab[top_idx].tolist(),
            "weights": weights[top_idx].round(3).tolist(),
        })

    dominant = np.full(len(cleaned_docs), -1)
    dominant[keep] = doc_topic.argmax(axis=1)

    return {
        "method": "LDA",
        "n_topics": n_topics,
        "topics": topics,
        "dominant_topic": [f"Topic {t + 1}" if t >= 0 else "—" for t in dominant],
        "dtm_shape": dtm.shape,
        "perplexity": model.perplexity(dtm),
    }
