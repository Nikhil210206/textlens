<h1 align="center">textlens</h1>

<p align="center">
  <b>What are users saying about an app? Paste a Google Play or App Store link and find out.</b><br>
  Review scraping, text cleaning, LSA sentiment classification and LDA topic modelling.
</p>

<p align="center">
  <a href="https://textlens-one.vercel.app"><img src="docs/hero.png" alt="textlens home page: a glass lens drifting over a wall of review words such as love, crash, okay, update" width="100%"></a>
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

Paste a **Google Play app link** (or just its package name, like `com.whatsapp`), an **Apple App Store
link** (like `https://apps.apple.com/in/app/whatsapp-messenger/id310633997`), or your own reviews, one per
line. textlens then:

1. **Fetches** up to 200 reviews, each with the reviewer's 1–5 star rating
2. **Cleans** the text (lowercase, remove noise and stopwords, lemmatize)
3. **Classifies** every review as **positive, neutral or negative** with an **LSA** model
   (TF-IDF → Truncated SVD → Logistic Regression), trained on 80,945 star-rated Google Play reviews
4. **Checks itself** against the reviewers' own star ratings
5. **Finds the topics** people talk about with **LDA**, and the sentiment of each topic

<p align="center">
  <img src="docs/home.png" alt="The form: paste a link, pick a sample app (WhatsApp, Swiggy, Duolingo, Spotify iOS), choose how many LDA topics, then Read the reviews. Beside it a dithered lens with an asterisk." width="100%">
</p>
<p align="center"><sub>Paste a link or pick a sample app, choose how many topics, and read the reviews.</sub></p>

## The results

Below: Khan Academy on Google Play, 200 reviews.

<p align="center">
  <img src="docs/feeling.png" alt="How it feels: 72% of 200 reviews are positive. Counts for each label, the model's average confidence, the reviewers' average stars, a green pixel smiley and a green capsule reading mostly positive." width="100%">
</p>
<p align="center"><sub><b>How it feels.</b> The biggest label, its share, and a verdict. The face and colours follow the result: a green smile for positive, a grey face for neutral, an orange frown for negative.</sub></p>

<p align="center">
  <img src="docs/bars.png" alt="Three stacked bars drawn as pixel dither: the classifier's split, the reviewers' own star ratings, and the model on the same reviews, with the agreement rate." width="49%">
  <img src="docs/reviews.png" alt="Every review with its label, confidence and the three class probabilities, plus a show 6 more button." width="49%">
</p>
<p align="center"><sub><b>Left:</b> the classifier's split, checked against the reviewers' own stars. <b>Right:</b> every review with its label and probabilities. Long lists show a few rows, then unfold more.</sub></p>

<p align="center">
  <img src="docs/cleaning.png" alt="What we cleaned: 56.6% of the words were removed, 11,349 words in and 4,921 out, and the cleaning steps." width="49%">
  <img src="docs/topics.png" alt="What they talk about: four LDA topics, such as download video course and like math learning, each with its own positive, neutral and negative bar." width="49%">
</p>
<p align="center"><sub><b>Left:</b> how much text the cleaning removed. <b>Right:</b> the LDA topics, each with the sentiment of its reviews.</sub></p>

<p align="center">
  <img src="docs/portal.png" alt="Scrolling zooms through the o of look closer into an orange dither field." width="49%">
  <img src="docs/method.png" alt="How it works, on a dark page: 62.1% accuracy on a balanced test set, 80.8% on the real mix, against 33.3% for guessing." width="49%">
</p>
<p align="center"><sub>Scrolling zooms through the "o" of <i>look closer</i> into the <b>Method</b> page: how the model was trained and how well it does.</sub></p>

<p align="center">
  <img src="docs/mobile.png" alt="The site on a phone: the home page, the feeling section and the topics." width="100%">
</p>
<p align="center"><sub>It works on phones too.</sub></p>

| Part | Details |
|---|---|
| **Sentiment model** | TF-IDF (1–2 grams, 15,000 terms) → LSA (400 dimensions) → Logistic Regression, 3 classes |
| **Accuracy** | 62.1% on an even test set from 10 unseen apps (guessing: 33%), 80.8% on their real mix of reviews |
| **Topics** | LDA on word counts, 2–10 topics, with perplexity |
| **Backend** | Python, FastAPI, scikit-learn, NLTK (WordNet), google-play-scraper, Apple's iTunes lookup and review pages |
| **Frontend** | Plain HTML, CSS and JavaScript. WebGL shaders for the glass lens and the dither fields, 2D-canvas pixel art, GSAP ScrollTrigger and Lenis for scrolling |
| **Hosting** | Vercel |

### Why app stores and not Amazon?
Amazon (and Flipkart, Trustpilot, Yelp...) block requests that come from cloud servers like
Vercel's, so on the hosted site an Amazon link always fails. Google Play answers from anywhere, gives
every review a 1–5 star rating, and has hundreds of reviews per app instead of Amazon's 8–10 per page.
The App Store works too: Apple's public lookup and review pages need no key and answer cloud servers.
Other links still go through a general review scraper, which works for sites that don't block it
(Amazon.in works when you run the app on your own laptop).

## Project structure

```
textlens/
├── app.py              FastAPI backend: /api/analyze, /api/model, serves the site
├── nlp_pipeline.py     All the NLP: get reviews, clean, LSA classifier, LDA topics
├── train_model.py      Downloads the training reviews, trains the model, saves it
├── model/
│   └── sentiment_lsa.joblib   the trained model (+ its test metrics)
├── nltk_data/          WordNet, for lemmatizing and the English-language check
├── docs/               Screenshots for this README
├── public/             The website
│   ├── index.html
│   ├── styles.css
│   ├── app.js          calls the API and draws the results
│   ├── glass.js        the WebGL glass lens over the word wall
│   ├── dither.js       WebGL dither shader: the hero lens, the capsule, the page backgrounds
│   ├── pixelart.js     dithered pixel pictures and the dithered stacked bars
│   └── motion.js       smooth scrolling, the scroll-through-the-"o" portal, cursor and moods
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

### 1. Getting the reviews
- **Google Play** (`play_reviews`): the link's `id=` part is the app's package name (`com.whatsapp`). The
  `google-play-scraper` library asks Google Play for the app's details (name, rating) and its **200 most
  relevant English reviews**, each with the reviewer's **1–5 stars**. "Most relevant" reviews are longer
  (about 65 words on average) than the newest ones (about 6 words, mostly "good app"), so they give the
  model and the topics more to work with.
- **App Store** (`appstore_reviews`): the `id` number and the country from the link go to Apple's public
  iTunes **lookup** (name, rating) and its **customer-reviews feed** (most helpful first, up to 200).
  Since late 2026 that feed returns few or no reviews for most apps, so when it gives fewer than 100,
  textlens also reads the reviews shown on the app's own page in **12 English-speaking App Stores**
  (US, UK, India, Canada, Australia...). Each store shows about 10 different ones, so big apps get
  about 120–160 reviews. Each review's headline is kept in front of its text, because the headline is
  part of the opinion ("Worst update ever").
- **Whatever is there gets analysed:** an app with only a handful of reviews still gets a result, with a
  note to read it loosely.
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
  model almost never says "neutral"; with full weights it says it three times too often.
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

**The verdict** is "mostly positive/negative" at 60% or more, "mostly neutral" when at least half the
reviews are neutral, "leaning positive/negative" when one side is 15 points ahead, and "mixed" otherwise.

### 4. Topic modelling with LDA
- **LDA (Latent Dirichlet Allocation)** treats every review as a mixture of a few hidden topics, and
  every topic as a probability distribution over words. It works on plain **word counts** (a
  review × word matrix), learns the topics over 30 passes, and reports **perplexity** (lower means the
  topics fit the reviews better). The seed is fixed, so the same reviews always give the same topics.
- Each topic is shown by its **8 strongest words**, sized by weight. Each review is assigned to the
  topic with the biggest share in it, so every topic gets its own positive / neutral / negative split.
- Words found in more than half the reviews (usually the app's own name) are left out, so the topics
  show what differs (login vs ads vs lessons). With 40 or more reviews, words used only once are left
  out too, and negations ("not") are removed because they carry feeling, not subject.
- You choose 2–10 topics, but textlens uses at most about **one topic per three reviews**, so a
  9-review app gets 3 topics and a 1-review app gets 1.

## API

`POST /api/analyze`

```json
{ "url": "https://play.google.com/store/apps/details?id=com.whatsapp", "n_topics": 4 }
```

Send `"text": "review one\nreview two\n..."` instead of `url` to classify pasted reviews (one per line).

`GET /api/model` returns the classifier's test metrics and confusion matrix.

## Deploy to Vercel

Vercel runs FastAPI apps as Python functions with zero configuration: it finds `app.py` and
installs `requirements.txt`. The `public/` folder is served from Vercel's CDN. Every push to `main`
redeploys.

Notes:
- The model and WordNet data ship with the code, because a Vercel function can't download files at
  runtime. The training data (`data/`), `train_model.py` and `docs/` are excluded in `.vercelignore`.
- `scikit-learn==1.6.1` and `numpy==1.26.4` are pinned to the versions used to train the model.
- The first request after the site has been idle takes a few extra seconds while the server starts
  and loads the model.
- The site's files are sent with `Cache-Control: no-cache` and versioned (`app.js?v=17`), so a new
  deploy shows up on the next page load.

## Limitations
- The model reads words, not meaning: sarcasm ("great, another update that breaks login") fools it,
  and so do complaint words in a happy review ("support fixed my issue" comes out negative).
- **Neutral is the hardest class.** The model finds only about a quarter of 3-star reviews, so neutral
  rarely leads for a real app, even when many reviews sound lukewarm.
- Only English reviews are classified.
- **App Store:** Apple's review feed now returns few or no reviews for most apps, so big apps get about
  120–160 reviews from the store pages instead of 200. Many "most helpful" App Store reviews are also
  long-time users who left 5 stars years ago and later added a complaint, so the model disagrees with
  the stars more often there. Reading those reviews, the model is usually right and the stars are stale.
- `google-play-scraper` reads Google Play's own web endpoints, not an official API, and the App Store
  pages can change their layout, so a change on Google's or Apple's side can break fetching until the
  code is updated.
