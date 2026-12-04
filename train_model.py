"""
Train the sentiment classifier once, locally, and save it to model/sentiment_lsa.joblib.

    python3 train_model.py

Pipeline:  clean text -> TF-IDF -> LSA (TruncatedSVD, 500 dims) -> Logistic Regression
Data:      NLTK sentence_polarity corpus (5,331 positive + 5,331 negative sentences)
"""

import json

from nlp_pipeline import MODEL_PATH, save_model, train_sentiment


if __name__ == "__main__":
    print("Training TF-IDF -> LSA -> Logistic Regression ...")
    result = train_sentiment(n_components=500)
    save_model(result["model"], result["metrics"])
    print(json.dumps(result["metrics"], indent=2))
    print(f"\nSaved model to {MODEL_PATH}")
