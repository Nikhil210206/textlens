# textlens: Amazon review sentiment and topics

NLP and Text Mining mini project. Paste an **Amazon.in product link** and the app:

1. **Scrapes** the product's reviews (requests + BeautifulSoup), with their star ratings
2. **Cleans** the text (lowercase, remove noise, stopwords, lemmatize)
3. **Classifies** every review as **positive, neutral or negative** with an **LSA** model
   (TF-IDF → Truncated SVD → Logistic Regression), trained on 120,000 star-rated Amazon reviews
4. **Checks itself** against the reviewers' own star ratings
5. **Finds topics** with **LDA** or **LSA**, plus the sentiment of each topic

The backend is FastAPI, the frontend is plain HTML/CSS/JS, and it deploys to Vercel.

## Project structure

```
ch7_sic/
├── app.py              FastAPI backend: /api/analyze, /api/model, serves the site
├── nlp_pipeline.py     All the NLP: scrape reviews, clean, LSA classifier, LDA/LSA topics
├── train_model.py      Downloads the training reviews, trains the model, saves it
├── model/
│   └── sentiment_lsa.joblib   the trained model (+ its test metrics)
├── saved/              reviews of the sample products, for when a site blocks the hosted app
├── nltk_data/          WordNet, for lemmatizing and the English-language check
├── public/             The website
│   ├── index.html
│   ├── styles.css
│   ├── app.js          calls the API and draws the results
│   └── glass.js        the WebGL glass lens in the hero
├── requirements.txt
└── .vercelignore
```

## Run it locally

```bash
pip install -r requirements.txt
```

```bash
uvicorn app:app --reload
```

Open http://127.0.0.1:8000 and click one of the sample products, or paste an Amazon.in link
such as `https://www.amazon.in/dp/B0CHX1W1XY`.

## Retrain the model (optional)

The trained model is already in `model/`. To retrain it (downloads about 30 MB of reviews into `data/`):

```bash
pip install pyarrow
```

```bash
python3 train_model.py
```

## How it works

### 1. Scraping the reviews (`scrape_reviews`)
- Amazon tags every review card with `data-hook` attributes, so the scraper takes each card's
  **headline**, **text** and **star rating** (`review-star-rating`: "5 out of 5 stars"), and skips the
  author, date, "Helpful" and "Report" buttons.
- Other shop-review sites (e.g. ConsumerAffairs, Sitejabber) work too: the scraper reads schema.org
  structured data (JSON-LD or microdata) or finds repeating "review card" blocks.
- Reviews not written in English (Hindi, Hinglish...) are skipped: a review counts as English when it
  uses Latin letters and at least 60% of its words are in the WordNet dictionary.
- Amazon.in shows the **top 8–10 reviews** on a product page. Amazon.com hides reviews behind a sign-in.
- **Saved page:** Amazon blocks requests from cloud servers (like Vercel), but not your own browser.
  Save the product page (Ctrl+S / Cmd+S) and upload it: the same scraper reads its review cards and
  stars. The browser strips scripts and styles first, so the upload stays small.
- The three sample products have a copy of their reviews in `saved/`, scraped from a laptop on
  4 Dec 2026. When the live request is blocked, the app uses that copy and says so.

### 2. Cleaning (`clean_text`)
| Step | Example |
|---|---|
| Lowercase | `Great Phone` → `great phone` |
| Expand negations | `wasn't` → `was not` |
| Remove URLs, e-mails, numbers, punctuation, emoji | `5 stars!!! ⭐` → `stars` |
| Remove stopwords, **keep negations** (topics and word counts only) | `this is not good` → `not good` |
| Lemmatize (WordNet) | `batteries` → `battery` |

The sentiment model keeps the stopwords: words like "but", "only" and "too" are exactly what makes a
review neutral ("good but the battery is weak").

### 3. Sentiment classification with LSA (3 classes)
- **Training data:** 120,000 Amazon product reviews with star ratings
  (`SetFit/amazon_reviews_multi_en`). Labels come from the stars:
  1–2★ = **Negative**, 3★ = **Neutral**, 4–5★ = **Positive**, 40,000 of each.
- **TF-IDF** (words and word pairs, 15,000 terms) turns each review into a weighted vector.
- **LSA (Truncated SVD, 400 components)** compresses it into dense "concept" dimensions, so related
  words (great, excellent, superb) end up close together.
- **Logistic Regression** gives each review a probability for each class; the highest wins and is
  shown as the confidence.
- **Result: 65.1% accuracy** on 3,000 unseen reviews (random guessing gets 33%). Most mistakes are one
  step away (neutral vs positive, or neutral vs negative); positive and negative are swapped in only
  about 5% of reviews. On real Amazon.in product pages it usually matches the reviewers' stars on
  80–100% of reviews, because most real reviews are clearly positive or negative.

### 4. Topic modelling: LDA or LSA
- **LDA (Latent Dirichlet Allocation):** works on word counts. Each review is a mixture of topics,
  and each topic is a probability distribution over words. The app reports perplexity.
- **LSA:** SVD on the TF-IDF matrix. Each component is a topic, described by its strongest words.
- Words found in more than half the reviews (usually the product's own name) are left out, so the
  topics show what differs (battery vs camera vs delivery).
- With only 8–10 reviews per page, the app finds at most one topic per 3 reviews.

## API

`POST /api/analyze`

```json
{ "url": "https://www.amazon.in/dp/B0CHX1W1XY", "topic_method": "LDA", "n_topics": 4 }
```

Send `"text": "review one\nreview two\n..."` instead of `url` to classify pasted reviews (one per line).

`GET /api/model` returns the classifier's test metrics and confusion matrix.

## Deploy to Vercel

Vercel runs FastAPI apps as Python functions with zero configuration: it finds `app.py` and
installs `requirements.txt`. The `public/` folder is served from Vercel's CDN.

1. Push this folder to a GitHub repository.
2. On vercel.com: **Add New → Project**, import the repository, keep the defaults, then **Deploy**.

Notes:
- The model and WordNet data ship with the code, because a Vercel function can't download files at
  runtime. The training data (`data/`) and `train_model.py` are excluded in `.vercelignore`.
- `scikit-learn==1.6.1` and `numpy==1.26.4` are pinned to the versions used to train the model.
- Amazon and most review sites block requests from cloud servers, so on the hosted site a live link
  usually fails. The app says so and points to **Saved page** or **Paste reviews**; the sample
  buttons fall back to the copies in `saved/`. Run it locally to demo live scraping.

## Limitations
- The model reads words, not meaning. Phrases that mostly appear in complaints in the training data
  (for example "battery lasts") can pull a positive review toward negative.
- 3-star reviews are hard to classify for any model, because they mix praise and complaints.
- Only English reviews are classified.
