"""
Train the review sentiment classifier once, locally, and save it to model/sentiment.joblib.

    pip install "pyarrow<18"   # only needed for training (saves the reviews as .parquet);
                               # newer versions need NumPy 2, the project uses 1.26
    python3 train_model.py

Data:     English Google Play reviews with 1-5 stars, fetched with google-play-scraper
          from 60 popular apps (India and US stores)
Test:     Google Play reviews of 10 *other* apps the model never saw while training:
          an even set (same number of each class) and the real mix (mostly 1 and 5 stars)
Labels:   1-2 stars -> Negative,  3 stars -> Neutral,  4-5 stars -> Positive
Pipeline: clean text -> mark negations (not_good) -> TF-IDF (1-2 grams) -> Logistic Regression
"""

import json
import os

import pandas as pd
from google_play_scraper import Sort, reviews

from sklearn.metrics import accuracy_score

from nlp_pipeline import (BASE_DIR, MODEL_PATH, _looks_english, clean_for_sentiment, save_model,
                          stars_to_label, train_sentiment)

DATA_DIR = os.path.join(BASE_DIR, "data")

# Apps whose reviews train the model ...
TRAIN_APPS = [
    "com.ubercab", "com.olacabs.customer", "com.amazon.mShop.android.shopping", "com.myntra.android",
    "com.meesho.supply", "com.ajio.android", "com.nykaa.android", "com.bigbasket.android",
    "com.grofers.customerapp", "com.zeptoconsumerapp", "net.one97.paytm", "com.google.android.apps.nbu.paisa.user",
    "com.dreamplug.androidapp", "com.csam.icici.bank.imobile", "com.sbi.lotusintouch", "com.snapchat.android",
    "com.facebook.katana", "com.twitter.android", "com.linkedin.android", "org.telegram.messenger",
    "com.pinterest", "com.reddit.frontpage", "com.discord", "com.google.android.youtube",
    "com.jio.media.jiobeats", "com.spotify.lite", "in.startv.hotstar", "com.amazon.avod.thirdpartyclient",
    "com.google.android.gm", "com.microsoft.teams", "us.zoom.videomeetings", "com.google.android.apps.docs",
    "com.microsoft.office.outlook", "com.truecaller", "com.makemytrip", "com.goibibo",
    "com.ixigo.train.ixitrain", "in.redbus.android", "com.irctc.railconnect", "com.airbnb.android",
    "com.booking", "com.kiloo.subwaysurf", "com.supercell.clashofclans", "com.king.candycrushsaga",
    "com.dts.freefireth", "com.pubg.imobile", "com.mojang.minecraftpe", "com.byjus.thelearningapp",
    "com.unacademyapp", "org.khanacademy.android", "com.coursera.app", "com.healthifyme.basic",
    "com.fitbit.FitbitMobile", "com.calm.android", "com.canva.editor", "com.adobe.lrmobile",
    "com.picsart.studio", "com.lenskart.app", "com.urbanclap.urbanclap", "com.dominos",
]
# ... and the apps it is tested on. Kept apart, so the test shows how it does on apps it never saw.
TEST_APPS = [
    "com.whatsapp", "com.instagram.android", "com.spotify.music", "in.swiggy.android",
    "com.application.zomato", "com.phonepe.app", "com.duolingo", "com.flipkart.android",
    "com.google.android.apps.maps", "com.netflix.mediaclient",
]


def load_play(apps: list[str], name: str, per_app: int = 1500) -> pd.DataFrame:
    """English Google Play reviews (India and US stores), cached in data/."""
    path = os.path.join(DATA_DIR, f"play_{name}.parquet")
    if os.path.exists(path):
        return pd.read_parquet(path)
    rows = []
    for i, pkg in enumerate(apps, 1):
        for country in ("in", "us"):
            try:
                found, _ = reviews(pkg, lang="en", country=country, sort=Sort.MOST_RELEVANT, count=per_app)
            except Exception as e:
                print(f"  {pkg} ({country}): {e}")
                continue
            rows += [{"app": pkg, "text": r["content"], "stars": r["score"]} for r in found if r["content"]]
        print(f"  {i}/{len(apps)} {pkg}: {len(rows):,} reviews so far")
    df = pd.DataFrame(rows).drop_duplicates("text")
    df = df[df.text.str.split().str.len() >= 3]
    df = df[df.text.map(_looks_english)]
    df["label"] = df.stars.map(stars_to_label)
    os.makedirs(DATA_DIR, exist_ok=True)
    df.to_parquet(path)
    return df


def even(df: pd.DataFrame, seed: int = 0) -> pd.DataFrame:
    """The same number of reviews of each label (as many as the rarest label has)."""
    n = df.label.value_counts().min()
    return pd.concat([g.sample(n, random_state=seed) for _, g in df.groupby("label")])[["text", "label"]]


if __name__ == "__main__":
    print("Fetching Google Play reviews ...")
    train = load_play(TRAIN_APPS, "train")[["text", "label"]]
    real = load_play(TEST_APPS, "test")
    test = even(real)
    print("train:", train.label.value_counts().to_dict(), " test:", test.label.value_counts().to_dict())

    print(f"Training negation marking -> TF-IDF -> Logistic Regression on {len(train):,} reviews, "
          f"testing on {len(test):,} reviews of {len(TEST_APPS)} unseen apps ...")
    result = train_sentiment(train, test)
    real_pred = result["model"].predict(real.text.map(clean_for_sentiment))
    result["metrics"]["real_mix"] = {"accuracy": round(float(accuracy_score(real.label, real_pred)), 4),
                                     "n": int(len(real)),
                                     "neutral_share": round(float((real.label == "Neutral").mean()), 3),
                                     "predicted_neutral_share": round(float((real_pred == "Neutral").mean()), 3)}
    result["metrics"]["train_apps"] = len(TRAIN_APPS)
    result["metrics"]["test_apps"] = len(TEST_APPS)
    save_model(result["model"], result["metrics"])
    print(json.dumps(result["metrics"], indent=2))
    print(f"\nSaved model to {MODEL_PATH}")
