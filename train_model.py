"""
Train the review sentiment classifier once, locally, and save it to model/sentiment_lsa.joblib.

    pip install pyarrow        # only needed for training (reads the .parquet files)
    python3 train_model.py

Data:     Amazon product reviews with 1-5 star ratings (SetFit/amazon_reviews_multi_en on Hugging Face)
Labels:   1-2 stars -> Negative,  3 stars -> Neutral,  4-5 stars -> Positive
Pipeline: clean text -> TF-IDF (1-2 grams) -> LSA (TruncatedSVD, 400 dims) -> Logistic Regression
"""

import json
import os

import pandas as pd
import requests

from nlp_pipeline import BASE_DIR, MODEL_PATH, save_model, train_sentiment

DATA_DIR = os.path.join(BASE_DIR, "data")
SOURCE = "https://huggingface.co/api/datasets/SetFit/amazon_reviews_multi_en/parquet/default/{split}/0.parquet"
STARS_TO_LABEL = {0: "Negative", 1: "Negative", 2: "Neutral", 3: "Positive", 4: "Positive"}  # label 0 = 1 star


def load_split(split: str) -> pd.DataFrame:
    path = os.path.join(DATA_DIR, f"amazon_{split}.parquet")
    if not os.path.exists(path):
        os.makedirs(DATA_DIR, exist_ok=True)
        print(f"Downloading the {split} split ...")
        r = requests.get(SOURCE.format(split=split), timeout=300)
        r.raise_for_status()
        with open(path, "wb") as f:
            f.write(r.content)
    return pd.read_parquet(path)


def balanced(df: pd.DataFrame, per_class: int, seed: int = 0) -> pd.DataFrame:
    """Same number of Negative / Neutral / Positive reviews (1-2 and 4-5 stars split evenly)."""
    parts = [df[df.label == 2].sample(per_class, random_state=seed)]
    for stars in (0, 1, 3, 4):
        parts.append(df[df.label == stars].sample(per_class // 2, random_state=seed))
    out = pd.concat(parts)
    return pd.DataFrame({"text": out["text"], "label": out["label"].map(STARS_TO_LABEL)})


if __name__ == "__main__":
    train = balanced(load_split("train"), per_class=40000)   # 120,000 reviews
    test = balanced(load_split("test"), per_class=1000)      #  3,000 unseen reviews

    print(f"Training TF-IDF -> LSA -> Logistic Regression on {len(train):,} reviews ...")
    result = train_sentiment(train, test, n_components=400)
    save_model(result["model"], result["metrics"])
    print(json.dumps(result["metrics"], indent=2))
    print(f"\nSaved model to {MODEL_PATH}")
