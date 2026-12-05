<h1 align="center">textlens</h1>

<p align="center">
  <b>What are users saying about an app? Paste a Google Play or App Store link and find out.</b><br>
  Review scraping, text cleaning, LSA sentiment classification and LDA/LSA topic modelling.
</p>

<p align="center">
  <a href="https://textlens-one.vercel.app"><img src="docs/hero.png" alt="textlens home page: a glass lens over a wall of review words, with the heading what are users saying?" width="100%"></a>
</p>

<p align="center">
  <a href="https://textlens-one.vercel.app"><b>Open the live site</b></a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp;
  <a href="#run-it-locally">Run it locally</a>
</p>

> **Samsung Innovation Campus (SIC): Chapter 7, NLP and Text Mining. Mini project.**

## What it does

Paste a **Google Play app link** (or just its package name, like `com.whatsapp`) or an **Apple App Store
link** (like `https://apps.apple.com/in/app/whatsapp-messenger/id310633997`) and textlens:

1. **Scrapes** the app's 200 most relevant reviews from Google Play (or most helpful from the App Store),
   each with its star rating
2. **Cleans** the text (lowercase, remove noise, stopwords, lemmatize)
3. **Classifies** every review as **positive, neutral or negative** with an **LSA** model
   (TF-IDF → Truncated SVD → Logistic Regression), trained on 80,945 star-rated Google Play reviews
4. **Checks itself** against the reviewers' own star ratings
5. **Finds topics** with **LDA** or **LSA**, plus the sentiment of each topic

<p align="center">
  <img src="docs/results.png" alt="Results for WhatsApp: 59% of 200 reviews are negative, leaning negative, with the positive, neutral and negative split" width="49%">
  <img src="docs/topics.png" alt="Four LDA topics for WhatsApp reviews, such as phone, account, message, support, each with its own positive, neutral and negative split" width="49%">
</p>
<p align="center"><sub>WhatsApp's reviews: the overall feeling and the classifier's split (left), and the topics people talk about with the sentiment of each (right).</sub></p>

| Part | Details |
|---|---|
| **Sentiment model** | TF-IDF (1–2 grams) → LSA (400 dimensions) → Logistic Regression, 3 classes |
| **Accuracy** | 62.1% on an even test set from 10 unseen apps (guessing: 33%), 80.8% on their real mix of reviews |
| **Topics** | LDA (word counts, perplexity) or LSA (TF-IDF + SVD) |
| **Backend** | Python, FastAPI, scikit-learn, NLTK (WordNet), google-play-scraper, Apple's iTunes feeds |
| **Frontend** | Plain HTML, CSS and JavaScript, with a WebGL glass lens |
| **Hosting** | Vercel |

### Why app stores and not Amazon?
Amazon (and Flipkart, Trustpilot, Yelp...) block requests that come from cloud servers like
Vercel's, so on the hosted site an Amazon link always fails. Google Play answers from anywhere, gives
every review a 1–5 star rating, and has hundreds of reviews per app instead of Amazon's 8–10 per page.
The Apple App Store works the same way: Apple's public iTunes lookup and customer-reviews feeds need no
key and answer cloud servers too. Other links still go through a general review scraper, which works for sites that don't block it
(Amazon.in works when you run the app on your own laptop).

## Project structure

```
ch7_sic/
├── app.py              FastAPI backend: /api/analyze, /api/model, serves the site
├── nlp_pipeline.py     All the NLP: get reviews, clean, LSA classifier, LDA/LSA topics
├── train_model.py      Downloads the training reviews, trains the model, saves it
├── model/
│   └── sentiment_lsa.joblib   the trained model (+ its test metrics)
├── nltk_data/          WordNet, for lemmatizing and the English-language check
├── docs/               Screenshots for this README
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

Open http://127.0.0.1:8000 and click one of the sample apps, or paste a link such as
`https://play.google.com/store/apps/details?id=com.whatsapp` (or just `com.whatsapp`), or an App Store
link such as `https://apps.apple.com/in/app/spotify-music-and-podcasts/id324684580`.

Use **Python 3.12**: the pinned numpy and scikit-learn versions (needed to load the saved model) have no
wheels for newer Pythons. With [uv](https://docs.astral.sh/uv/): `uv venv --python 3.12` then
`uv pip install -r requirements.txt`.

## Retrain the model (optional)

The trained model is already in `model/`. To retrain it (fetches about 180,000 Google Play reviews
into `data/`, which takes about 10 minutes the first time, then trains in under a minute):

```bash
pip install pyarrow
```

```bash
python3 train_model.py
```

## How it works

### 1. Getting the reviews (`play_reviews`)
- The link's `id=` part is the app's package name (`com.whatsapp`). The `google-play-scraper` library
  asks Google Play for the app's details (name, rating) and its **200 most relevant English reviews**
  from the Indian store, each with the reviewer's **1–5 stars**.
- "Most relevant" reviews are longer (about 65 words on average) than the newest ones (about 6 words,
  mostly "good app"), so they carry more for the model and the topics to work with.
- **App Store links** (`apps.apple.com/<country>/app/<name>/id<number>`): the `id` number and the country
  go to Apple's public iTunes **lookup** (name, rating) and **customer-reviews RSS feed** (JSON, 50 reviews a
  page), sorted by *most helpful*, 4 pages = 200 reviews. Each review's headline is kept in front of its text,
  because the headline is part of the opinion ("Worst update ever").
- Reviews not written in English are skipped: a review counts as English when it uses Latin letters
  and at least 60% of its words are in the WordNet dictionary.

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
- **Training data:** 80,945 English Google Play reviews of 60 popular apps (shopping, payments,
  travel, social, games, learning...), fetched by `train_model.py`. Labels come from the stars:
  1–2★ = **Negative**, 3★ = **Neutral**, 4–5★ = **Positive**.
- App reviews are mostly 1★ or 5★ (only 6,480 are 3★), so the rarer classes are **weighted up** by the
  square root of how rare they are (neutral ×2.0, positive ×1.1, negative ×0.7). Without weights the
  model almost never says "neutral"; with full weights it says it three times too often. With
  square-root weights it predicts neutral for 8.0% of reviews, and the real share is 8.4%.
- **TF-IDF** (words and word pairs, 15,000 terms) turns each review into a weighted vector.
- **LSA (Truncated SVD, 400 components)** compresses it into dense "concept" dimensions, so related
  words (great, excellent, superb) end up close together.
- **Logistic Regression** gives each review a probability for each class; the highest wins and is
  shown as the confidence.
- **Tested on 10 apps the model never saw** (WhatsApp, Instagram, Swiggy, Duolingo, Flipkart...):
  - **62.1% accuracy** on an even set of 3,795 reviews (the same number of each class; random
    guessing gets 33%). Most mistakes are one step away (neutral vs positive or negative).
  - **80.8% accuracy** on the real mix of 14,993 reviews from those apps, which is what the
    "checked against the real stars" figure on the site measures.
- Before this, the model was trained on Amazon product reviews. On the same even app-review test it
  got 58.6% and swapped positive and negative 8.5% of the time: training on the same kind of text helps.

### 4. Topic modelling: LDA or LSA
- **LDA (Latent Dirichlet Allocation):** works on word counts. Each review is a mixture of topics,
  and each topic is a probability distribution over words. The app reports perplexity.
- **LSA:** SVD on the TF-IDF matrix. Each component is a topic, described by its strongest words.
- Words found in more than half the reviews (usually the product's own name) are left out, so the
  topics show what differs (battery vs camera vs delivery).
- Generic words ("app", "use") are left out of the topics too.

## API

`POST /api/analyze`

```json
{ "url": "https://play.google.com/store/apps/details?id=com.whatsapp", "topic_method": "LDA", "n_topics": 4 }
```

Send `"text": "review one\nreview two\n..."` instead of `url` to classify pasted reviews (one per line).

`GET /api/model` returns the classifier's test metrics and confusion matrix.

## Deploy to Vercel

Vercel runs FastAPI apps as Python functions with zero configuration: it finds `app.py` and
installs `requirements.txt`. The `public/` folder is served from Vercel's CDN. Every push to `main`
redeploys.

Notes:
- The model and WordNet data ship with the code, because a Vercel function can't download files at
  runtime. The training data (`data/`) and `train_model.py` are excluded in `.vercelignore`.
- `scikit-learn==1.6.1` and `numpy==1.26.4` are pinned to the versions used to train the model.
- The first request after the site has been idle takes a few extra seconds while the server starts
  and loads the model.

## Limitations
- The model reads words, not meaning: sarcasm ("great, another update that breaks login") fools it.
- 3-star reviews are hard to classify for any model, because they mix praise and complaints.
- Only English reviews are classified.
- On the App Store, many "most helpful" reviews are long-time users who left 5 stars years ago and later
  added a complaint, so the model disagrees with the stars more often there (it swapped positive and negative
  on 26% of Spotify's App Store reviews, against 6% on Google Play). Reading those reviews, the model is
  usually right and the stars are stale.
- `google-play-scraper` reads Google Play's own web endpoints, not an official API, so a change on
  Google's side can break it until the library is updated.
