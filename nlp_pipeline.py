"""
NLP pipeline for the Web Sentiment & Topic Analyzer.

Steps
-----
1. scrape_url()        -> download a web page and pull out readable text
2. split_sentences()   -> break the text into sentences (our "documents")
3. clean_text()        -> lowercase, remove noise, stopwords, lemmatize
4. train_sentiment()   -> TF-IDF  ->  LSA (TruncatedSVD)  ->  Logistic Regression
5. vader_sentiment()   -> lexicon-based sentiment (for comparison)
6. topic_model()       -> LDA or LSA topic modelling on the scraped sentences
"""

import os
import re
from collections import Counter

import joblib
import numpy as np
import pandas as pd
import requests
from bs4 import BeautifulSoup
import nltk
from sklearn.decomposition import LatentDirichletAllocation, TruncatedSVD
from sklearn.feature_extraction.text import (
    ENGLISH_STOP_WORDS,
    CountVectorizer,
    TfidfVectorizer,
)
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline


# ---------------------------------------------------------------------------
# Paths: NLTK data and the trained model ship inside the project, because the
# Vercel server can't download anything at runtime (its filesystem is read-only).
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
NLTK_DIR = os.path.join(BASE_DIR, "nltk_data")
MODEL_PATH = os.path.join(BASE_DIR, "model", "sentiment_lsa.joblib")
nltk.data.path.insert(0, NLTK_DIR)


# ---------------------------------------------------------------------------
# 1. Scraping
# ---------------------------------------------------------------------------
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    )
}

NOISE_TAGS = ["script", "style", "noscript", "header", "footer", "nav",
              "aside", "form", "svg", "iframe", "button"]


def scrape_url(url: str, timeout: int = 15) -> dict:
    """Fetch a URL and return its title, the readable text blocks and raw HTML size."""
    if not url.startswith(("http://", "https://")):
        url = "https://" + url

    response = requests.get(url, headers=HEADERS, timeout=timeout)
    response.raise_for_status()

    soup = BeautifulSoup(response.text, "html.parser")
    title = soup.title.get_text(strip=True) if soup.title else url

    # Remove parts of the page that are not real content
    for tag in soup(NOISE_TAGS):
        tag.decompose()
    # Remove citations / reference lists / navigation boxes (common on Wikipedia, blogs)
    for tag in soup.select(".reference, .references, .reflist, .refbegin, .navbox, "
                           ".mw-editsection, .citation, sup, cite, .sidebar, .infobox"):
        tag.decompose()

    # Prefer the main article area if the page has one
    root = soup.find("article") or soup.find("main") or soup.body or soup

    blocks = []
    for el in root.find_all(["h1", "h2", "h3", "p", "li", "blockquote", "td"]):
        text = el.get_text(" ", strip=True)
        if len(text.split()) >= 4:          # skip tiny menu items / labels
            blocks.append(text)

    # Remove duplicate blocks while keeping order
    seen, unique_blocks = set(), []
    for b in blocks:
        if b not in seen:
            seen.add(b)
            unique_blocks.append(b)

    return {
        "url": url,
        "title": title,
        "blocks": unique_blocks,
        "raw_text": "\n".join(unique_blocks),
        "html_chars": len(response.text),
    }


# ---------------------------------------------------------------------------
# 2. Sentence splitting
# ---------------------------------------------------------------------------
def split_sentences(text: str, min_words: int = 5) -> list[str]:
    """Split text into sentences using punctuation (no extra downloads needed)."""
    text = re.sub(r"\s+", " ", text.replace("\n", ". "))
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'“(])", text)
    sentences = []
    for s in parts:
        s = s.strip(" .")
        if len(s.split()) >= min_words:
            sentences.append(s)
    return sentences


# ---------------------------------------------------------------------------
# 3. Text cleaning
# ---------------------------------------------------------------------------
# Keep negation words: "not good" must stay negative for sentiment!
NEGATIONS = {"no", "not", "nor", "never", "none", "nothing", "cannot"}
# Extra "web noise" words that are not useful for analysis
WEB_STOP_WORDS = {"doi", "pp", "et", "al", "isbn", "issn", "pmid", "archived", "retrieved",
                  "original", "vol", "http", "https", "www", "com", "html", "click",
                  "cookie", "cookies", "subscribe", "newsletter", "login", "sign"}
STOP_WORDS = (set(ENGLISH_STOP_WORDS) | WEB_STOP_WORDS) - NEGATIONS

_lemmatizer = None


def _lemmatize(word: str) -> str:
    global _lemmatizer
    if _lemmatizer is None:
        try:
            from nltk.stem import WordNetLemmatizer
            _lemmatizer = WordNetLemmatizer()
            _lemmatizer.lemmatize("test")
        except LookupError:
            _lemmatizer = False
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
      6. remove stopwords (but keep negations) and 1-letter tokens
      7. lemmatize (running -> running, cars -> car)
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
    return " ".join(tokens)


def word_frequencies(cleaned_docs: list[str], top_n: int = 25) -> pd.DataFrame:
    counts = Counter(w for doc in cleaned_docs for w in doc.split() if w not in NEGATIONS)
    return pd.DataFrame(counts.most_common(top_n), columns=["word", "count"])


# ---------------------------------------------------------------------------
# 4. Sentiment classifier:  TF-IDF -> LSA -> Logistic Regression
# ---------------------------------------------------------------------------
def load_training_data() -> pd.DataFrame:
    """NLTK 'sentence_polarity': 5,331 positive + 5,331 negative review sentences."""
    from nltk.corpus import sentence_polarity

    rows = []
    for label in ("pos", "neg"):
        for sent in sentence_polarity.sents(categories=label):
            rows.append((" ".join(sent), "Positive" if label == "pos" else "Negative"))
    return pd.DataFrame(rows, columns=["text", "label"])


def train_sentiment(n_components: int = 500, random_state: int = 42) -> dict:
    """Train the LSA sentiment classifier and return the model plus its evaluation."""
    df = load_training_data()
    df["clean"] = df["text"].apply(clean_text)

    X_train, X_test, y_train, y_test = train_test_split(
        df["clean"], df["label"], test_size=0.2, random_state=random_state,
        stratify=df["label"],
    )

    model = Pipeline([
        ("tfidf", TfidfVectorizer(min_df=2, sublinear_tf=True)),
        ("lsa", TruncatedSVD(n_components=n_components, random_state=random_state)),
        ("clf", LogisticRegression(max_iter=2000, C=2.0)),
    ])
    model.fit(X_train, y_train)
    # Not needed for prediction; removing it keeps the saved model small
    model.named_steps["tfidf"].stop_words_ = None
    lsa = model.named_steps["lsa"]
    lsa.components_ = lsa.components_.astype(np.float32)

    y_pred = model.predict(X_test)
    labels = ["Negative", "Positive"]
    report = classification_report(y_test, y_pred, output_dict=True)
    return {
        "model": model,
        "metrics": {
            "accuracy": round(float(accuracy_score(y_test, y_pred)), 4),
            "precision": {l: round(report[l]["precision"], 3) for l in labels},
            "recall": {l: round(report[l]["recall"], 3) for l in labels},
            "f1": {l: round(report[l]["f1-score"], 3) for l in labels},
            "confusion_matrix": confusion_matrix(y_test, y_pred, labels=labels).tolist(),
            "labels": labels,
            "n_train": int(len(X_train)),
            "n_test": int(len(X_test)),
            "lsa_components": n_components,
            "explained_variance": round(float(
                model.named_steps["lsa"].explained_variance_ratio_.sum()), 4),
        },
    }


def save_model(model, metrics: dict, path: str = MODEL_PATH):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    joblib.dump({"model": model, "metrics": metrics}, path, compress=3)


def load_model(path: str = MODEL_PATH) -> dict:
    return joblib.load(path)


def predict_sentiment(model, cleaned_docs: list[str], neutral_band: float = 0.1) -> pd.DataFrame:
    """
    Predict Positive / Negative with probabilities.
    If P(positive) is within +/- neutral_band of 0.5 we call it Neutral.
    """
    classes = list(model.classes_)
    proba = model.predict_proba(cleaned_docs)[:, classes.index("Positive")]
    labels = np.where(
        proba >= 0.5 + neutral_band, "Positive",
        np.where(proba <= 0.5 - neutral_band, "Negative", "Neutral"),
    )
    return pd.DataFrame({"lsa_label": labels, "lsa_pos_prob": proba.round(3)})


# ---------------------------------------------------------------------------
# 5. VADER (lexicon based) sentiment - used as a comparison
# ---------------------------------------------------------------------------
_vader = None


def vader_sentiment(raw_sentences: list[str]) -> pd.DataFrame:
    global _vader
    if _vader is None:
        from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
        _vader = SentimentIntensityAnalyzer()
    scores = [_vader.polarity_scores(s)["compound"] for s in raw_sentences]
    labels = ["Positive" if c >= 0.05 else "Negative" if c <= -0.05 else "Neutral"
              for c in scores]
    return pd.DataFrame({"vader_label": labels, "vader_compound": scores})


# ---------------------------------------------------------------------------
# 6. Topic modelling: LDA or LSA
# ---------------------------------------------------------------------------
def topic_model(cleaned_docs: list[str], method: str = "LDA",
                n_topics: int = 5, n_top_words: int = 10,
                random_state: int = 42) -> dict:
    """
    LDA : Bag-of-words counts  -> LatentDirichletAllocation (probabilistic topics)
    LSA : TF-IDF               -> TruncatedSVD (SVD of the term-document matrix)
    Returns the top words of every topic and the dominant topic of every document.
    """
    # For topics we drop negation words too - they carry no topic meaning
    docs = [" ".join(w for w in d.split() if w not in NEGATIONS) for d in cleaned_docs]
    keep = [i for i, d in enumerate(docs) if d.strip()]
    docs = [docs[i] for i in keep]

    min_df = 2 if len(docs) >= 40 else 1
    if method == "LDA":
        vectorizer = CountVectorizer(min_df=min_df, max_df=0.9)
    else:
        vectorizer = TfidfVectorizer(min_df=min_df, max_df=0.9, sublinear_tf=True)

    dtm = vectorizer.fit_transform(docs)
    vocab = np.array(vectorizer.get_feature_names_out())
    n_topics = max(2, min(n_topics, dtm.shape[0] - 1, dtm.shape[1] - 1))

    if method == "LDA":
        model = LatentDirichletAllocation(
            n_components=n_topics, learning_method="batch",
            max_iter=30, random_state=random_state,
        )
    else:
        model = TruncatedSVD(n_components=n_topics, random_state=random_state)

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
    strength = np.zeros(len(cleaned_docs))
    if method == "LDA":
        dominant[keep] = doc_topic.argmax(axis=1)
        strength[keep] = doc_topic.max(axis=1)
    else:
        dominant[keep] = np.abs(doc_topic).argmax(axis=1)
        strength[keep] = np.abs(doc_topic).max(axis=1)

    extra = {}
    if method == "LSA":
        extra["explained_variance"] = model.explained_variance_ratio_.sum()
    else:
        extra["perplexity"] = model.perplexity(dtm)

    return {
        "method": method,
        "n_topics": n_topics,
        "topics": topics,
        "dominant_topic": [f"Topic {t + 1}" if t >= 0 else "—" for t in dominant],
        "topic_strength": strength.round(3),
        "dtm_shape": dtm.shape,
        **extra,
    }
