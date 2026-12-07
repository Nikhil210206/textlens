<p align="center"><img src="public/favicon.svg" alt="textlens logo: an orange pixel speech bubble with a smile" width="88"></p>

<h1 align="center">textlens</h1>

<p align="center">
  <b>What are users saying about an app? Type its name or paste a Play Store or App Store link and find out.</b><br>
  textlens reads up to 250 reviews (50 for each star rating), labels each one positive, neutral or negative
  with a TF-IDF and logistic regression model, and weights the result by how many people gave each star.
</p>

<p align="center">
  <img alt="Python 3.12" src="https://img.shields.io/badge/python-3.12-3776AB?logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white">
  <img alt="scikit-learn" src="https://img.shields.io/badge/scikit--learn-F7931E?logo=scikitlearn&logoColor=white">
  <img alt="NLTK" src="https://img.shields.io/badge/NLTK-WordNet-154f5b">
  <img alt="Deployed on Vercel" src="https://img.shields.io/badge/deployed%20on-Vercel-000?logo=vercel&logoColor=white">
</p>

<p align="center">
  <a href="https://textlens-one.vercel.app"><b>Open the live site</b></a>
  &nbsp;·&nbsp;
  <a href="#screenshots">Screenshots</a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp;
  <a href="#run-it-locally">Run it locally</a>
</p>

<p align="center">
  <a href="https://textlens-one.vercel.app"><img src="docs/home.png" alt="textlens home page: the pixel speech-bubble logo beside the textlens name, the question 'what are users saying?', a search box and sample apps" width="900"></a>
</p>

> **Samsung Innovation Campus (SIC): Chapter 7, NLP and Text Mining. Mini project.**

## What it does

**Type an app's name** (a list of matching Google Play and App Store apps appears: pick yours), or paste a
**Google Play link** (or just its package name, like `com.whatsapp`), an **Apple App Store link**
(like `https://apps.apple.com/in/app/whatsapp-messenger/id310633997`), or your own reviews, even a single
line. textlens then:

1. **Fetches** the reviews: on Google Play the newest 50 for **each** star rating (up to 250), plus how
   many people gave each star
2. **Classifies** every review as **positive, neutral or negative** with a model
   (negation marking → TF-IDF → Logistic Regression), trained on 80,945 star-rated Google Play reviews
3. **Weights the result by the stars:** each star group counts as much as its share of all the app's
   ratings, so the headline describes every user, not just the reviews it happened to read
4. **Shows only the result**, nothing about the machinery. The preprocessing (cleaning, stopwords,
   lemmatizing) runs in the backend and is not shown.

## Screenshots

### 1. Find the app
Start typing and matching apps from **both stores** show up, with icon, name and developer. Pick one, or
paste a link, or switch to **Paste reviews** and drop in your own text.

<p align="center">
  <img src="docs/search.png" alt="Typing 'spotify' shows matching Play Store apps with icons and a Read reviews action" width="900">
</p>

### 2. The verdict
One block says it all, with no heading. The winning feeling is one giant dithered word across the page
(*POSITIVE*, *NEGATIVE*, *NEUTRAL*, or *MIXED* when nothing wins), with "Swiggy users feel mostly" or
"Swiggy users are leaning" above it ("people" for pasted reviews). Below it are two plain lines, e.g.
"From 229 reviews, scaled up to all 13,980,618 ratings on the Play Store." and "The model is 75% sure of
its labels.", then three
big numbers, one per feeling, each sized by its share and drawn with a pixel face (green smile, grey
face, orange frown). Every share appears once.

<p align="center">
  <img src="docs/results.png" alt="Results for Duolingo on the App Store: 'Duolingo users feel mostly' above a giant dithered green POSITIVE, two lines saying 160 reviews were scaled up to all 8,345,157 ratings in 12 App Stores and the model is 78% sure, then 74% positive, 17% neutral and 9% negative with pixel faces, and a dithered bar" width="900">
</p>

### 3. The split
One thick dithered bar under the three numbers shows the same split at a glance, without repeating the numbers.

<p align="center">
  <img src="docs/split.png" alt="The three big numbers for Duolingo (74% positive, 17% neutral, 9% negative) above one thick dithered bar with the same split, then the start of the review list" width="900">
</p>

### 4. Every review, labelled
Each review with its label, confidence and all three class probabilities. Filter by label, expand long
reviews, and **download everything as CSV**. This one is filtered to the positive reviews.

<p align="center">
  <img src="docs/reviews.png" alt="Positive reviews of Duolingo, each with a label pill such as 'Positive · 88% sure' and a three-colour probability bar" width="900">
</p>

### 5. The word wall
The glass footer shows the most-used words of the app you just analysed, seen through a WebGL lens.

<p align="center">
  <img src="docs/footer.png" alt="Glass footer with 'Got another app in mind?' and a wall of the app's most-used words: duolingo, language, learning, lesson, good" width="900">
</p>

### On a phone
The whole page works on small screens: the giant word still fills the width, and the three feelings stack with their faces on the left.

<p align="center">
  <img src="docs/mobile.png" alt="Three phone screenshots: the home page, the giant POSITIVE verdict for Duolingo with its three numbers stacked beside pixel faces, and the reviews filtered to positive" width="760">
</p>

### The logo
An orange pixel speech bubble with a smile: people talking about an app, read by textlens. It is drawn by
the same dithered pixel renderer as the faces and the split bar (the `talk` shape in `pixelart.js`), so it
stirs when you hover over it. The favicon files in `public/` are flat, crisp pixel versions of the same shape.

## Tech at a glance

| Part | Details |
|---|---|
| **Sentiment model** | Negation marking (`not_good`) → TF-IDF (1–2 grams, 60,000 terms) → Logistic Regression, 3 classes (2 MB) |
| **Accuracy** | 62.3% on an even test set from 10 unseen apps (guessing: 33%), 80.8% on their real mix of reviews |
| **Backend** | Python, FastAPI, scikit-learn, NLTK (WordNet), google-play-scraper, Apple's iTunes lookup and review pages |
| **Frontend** | Plain HTML, CSS and JavaScript. A WebGL glass lens over a word wall (footer), 2D-canvas pixel art for the logo, the face and the dithered split bar, GSAP and Lenis for scrolling |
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
├── app.py              FastAPI backend: /api/analyze, /api/search, /api/model, /api/health, serves the site
├── nlp_pipeline.py     All the NLP: find apps, get reviews, clean (backend only), sentiment classifier
├── train_model.py      Downloads the training reviews, trains the model, saves it
├── model/
│   └── sentiment.joblib   the trained model (+ its test metrics)
├── nltk_data/          WordNet, for lemmatizing and the English-language check
├── public/             The website
│   ├── index.html
│   ├── styles.css
│   ├── app.js          search box, suggestions, calls the API, draws the results
│   ├── glass.js        the WebGL glass lens over the footer's word wall
│   ├── dither.js       WebGL dither shader (the glass lens)
│   ├── pixelart.js     dithered pixel art: the logo, the faces and the split bar
│   ├── motion.js       smooth scrolling, custom cursor, count-ups, moods
│   └── favicon.svg     the logo (also favicon.ico, apple-touch-icon.png, icon-512.png)
├── docs/               README screenshots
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

Open http://127.0.0.1:8000, type an app name and pick it from the list, click one of the sample apps
(WhatsApp, Swiggy, Duolingo or Spotify on iOS), or paste a link such as
`https://play.google.com/store/apps/details?id=com.whatsapp` (or just `com.whatsapp`), or an App Store
link such as `https://apps.apple.com/in/app/spotify-music-and-podcasts/id324684580`.

Use **Python 3.12**: the pinned numpy and scikit-learn versions (needed to load the saved model) have no
wheels for newer Pythons. With [uv](https://docs.astral.sh/uv/): `uv venv --python 3.12` then
`uv pip install -r requirements.txt`.

## Retrain the model (optional)

The trained model is already in `model/`. To retrain it (fetches about 180,000 Google Play reviews
into `data/`, which takes about 10 minutes the first time, then trains in under a minute):

```bash
pip install "pyarrow<18"
```

(Newer `pyarrow` versions need NumPy 2; the project is pinned to NumPy 1.26.)

```bash
python3 train_model.py
```

## How it works

### 1. Finding the app and getting the reviews
- **Search by name** (`search_apps`, `GET /api/search`): the name goes to Google Play's search (via
  `google-play-scraper`) and to Apple's public iTunes **search**, both in parallel; up to four apps from each
  store come back with icon, name and developer. If one store fails, the other's results still show.
  Choosing one fills in its link and runs the analysis.
- **Google Play** (`play_reviews`): the link's `id=` part is the app's package name (`com.whatsapp`). The
  `google-play-scraper` library asks Google Play for the app's details (name, rating, and how many
  people gave each star) and, in five parallel requests, the **newest English reviews for each star
  rating, 50 of each**. Reviews under three words ("good app") are skipped.
  An earlier version read the 200 "most relevant" reviews instead. Google ranks long complaints first,
  so Swiggy (rated 4.5, 89% of ratings 4–5 stars) came out **98% negative**: 94% of those 200 reviews
  were 1-star.
- **App Store** (`appstore_reviews`): the `id` number and the country from the link go to Apple's public
  iTunes **lookup** (name, rating) and its **customer-reviews feed** (most helpful first, up to 200).
  Since late 2026 that feed returns few or no reviews for most apps, so when it gives fewer than 100,
  textlens also reads the reviews shown on the app's own page in **12 English-speaking App Stores**
  (US, UK, India, Canada, Australia...). Each store shows about 10 different ones, so big apps get
  about 120–160 reviews. Each review's headline is kept in front of its text, because the headline is
  part of the opinion ("Worst update ever").
  How many people gave each star comes from the app's own App Store page. When reviews come from
  several countries' stores, their star counts are added up, so the weighting describes the same
  people the reviews come from.
- **Whatever is there gets analysed:** an app with only a handful of reviews still gets a result, with a
  note to read it loosely. Pasted text works from a single line: one line is one review (a long paragraph of
  40+ words is split into sentences).
- Reviews not written in English are skipped: a review counts as English when it uses Latin letters
  and at least 60% of its words are in the WordNet dictionary.

### 2. Cleaning (`clean_text`, backend only)
| Step | Example |
|---|---|
| Lowercase | `Great Phone` → `great phone` |
| Expand negations | `wasn't` → `was not` |
| Remove URLs, e-mails, numbers, punctuation, emoji | `5 stars!!! ⭐` → `stars` |
| Remove stopwords, **keep negations** (word counts only) | `this is not good` → `not good` |
| Lemmatize (WordNet) | `batteries` → `battery` |
| Mark negations (sentiment model only) | `not good at all` → `not good at all not_good not_at not_all` |

The sentiment model keeps the stopwords: words like "but", "only" and "too" are exactly what makes a
review neutral ("good but the battery is weak"). It also gets a `not_` copy of the three words after
*not, no, never, without, nothing...*, so "not good" can count against a review while "good" counts for it.

### 3. Sentiment classification (3 classes)
- **Training data:** 80,945 English Google Play reviews of 60 popular apps (shopping, payments,
  travel, social, games, learning...), fetched by `train_model.py`. Labels come from the stars:
  1–2★ = **Negative**, 3★ = **Neutral**, 4–5★ = **Positive**.
- App reviews are mostly 1★ or 5★ (only 6,480 are 3★), so the rarer classes are **weighted up** by the
  square root of how rare they are (neutral ×2.0, positive ×1.1, negative ×0.7). Without weights the
  model almost never says "neutral"; with full weights it says it three times too often.
- **Negation marking** adds `not_good`-style words after a negation (see cleaning above).
- **TF-IDF** (words and word pairs, the 60,000 most frequent) turns each review into a weighted vector.
- **Logistic Regression** gives each review a probability for each class; the highest wins and is
  shown as the confidence.
- **Tested on 10 apps the model never saw** (WhatsApp, Instagram, Swiggy, Duolingo, Flipkart...):
  - **62.3% accuracy** on an even set of 3,741 reviews (the same number of each class; random
    guessing gets 33%). Most mistakes are one step away (neutral vs positive or negative).
  - **80.8% accuracy** on the real mix of 14,993 reviews from those apps, which is what real traffic looks like.
- Per class, on the even test set:

  | Class | Precision | Recall | F1 |
  |---|---|---|---|
  | Positive | 0.72 | 0.74 | 0.73 |
  | Neutral | 0.62 | 0.21 | 0.32 |
  | Negative | 0.56 | 0.92 | 0.70 |

  When it says neutral it is usually right, but it finds only about a fifth of the neutral reviews; most
  of the rest are called negative.

**Why there is no LSA step any more.** The model used to squeeze the TF-IDF terms into 400 LSA
dimensions before the classifier. That blurred rare but telling phrases ("not good", "needs a better
design", "takes forever") into the common words around them ("good", "better"), so short complaints
came out positive. All versions were trained and tested on the same reviews:

| Model | Even test | Real mix | Neutral F1 | 30 short hand-written reviews | Size |
|---|---|---|---|---|---|
| TF-IDF → LSA (400) → Logistic Regression (before) | 62.7% | 80.8% | **0.37** | 60% | 22 MB |
| TF-IDF → Logistic Regression | 62.0% | 80.8% | 0.31 | 73% | 2 MB |
| **Negation marking → TF-IDF → Logistic Regression (now)** | 62.3% | 80.8% | 0.32 | **80%** | **2 MB** |

On whole apps they are equally accurate; without LSA the model gets "the app is not good", "not bad at
all, really useful" and "needs a better design" right, and is a tenth of the size. LSA was a little
better at spotting neutral reviews.
- Before this, the model was trained on Amazon product reviews. On the same even app-review test it
  got 58.6% and swapped positive and negative 8.5% of the time: training on the same kind of text helps.

### Weighting by stars (`star_weighted` in `app.py`)
The reviews read are rarely a fair mix: Google Play's "most relevant" reviews are mostly complaints,
Apple's "most helpful" ones mostly 1-star, and reading 50 of each star over-represents the rare ones. So
for app store links the headline is weighted like a poll:

1. The model labels every review from its **text alone** (stars play no part in this).
2. Reviews are grouped by the stars their writer gave.
3. Each group counts as much as its **share of all the app's ratings**, however many of it were read.

| Swiggy on Google Play | Share of all 14M ratings | Model: positive in that group |
|---|---|---|
| 1 star | 5% | 6% |
| 2 stars | 2% | 18% |
| 3 stars | 4% | 34% |
| 4 stars | 14% | 76% |
| 5 stars | 75% | 91% |
| **Weighted** | | **81% positive** (as read: 41%) |

- Text still matters: the model calls a third of Swiggy's 3-star reviews positive, and on WhatsApp it
  reads about a quarter of the 1-star reviews as positive (often people who tapped the wrong star).
- A star with fewer than 5 reviews read is pooled with its neighbour (1 with 2, 4 with 5), so two
  people never speak for millions. If the stars with no reviews read hold more than 20% of the ratings,
  there is nothing fair to weight and the result is the reviews as read.
- Pasted reviews have no star counts, so their result is the reviews as read.
- Averaging the model's probabilities instead of counting labels was tested too: the model is rarely
  more than 70% sure, so it pulled every app towards the middle and missed the stars by 6–12 points.

**The verdict** is "mostly positive/negative" at 60% or more, "mostly neutral" when at least half the
reviews are neutral, "leaning positive/negative" when one side is 15 points ahead, and "mixed" otherwise.

### 4. What the page shows
The classifier's output is all the page shows. LDA topic modelling, the cleaning statistics and the
comparison of each review with its writer's stars still exist in `nlp_pipeline.py` (`topic_model`,
`stars_to_label`) but the site no longer displays or computes them, so the page stays about sentiment.
The stars are used for one thing only: weighting the headline (above). The verdict picks the giant
word (MIXED when it is "mixed"); `fitHero` in `app.js` sizes it to the full width, and
`PixelArt.fillText` paints it with a dithered fill. Below it are three big numbers, one per feeling, each
growing with its share, and one dithered bar. For app stores the numbers are the star-weighted estimate
for all ratings; the per-star working is in the API response (`sentiment.weighting`), not on the page.

**The glass word wall** in the footer shows the app's most-used words. They come from the cleaned
reviews (`word_frequencies`); for very short pastes the words as typed are used instead.

## API

`POST /api/analyze`

```json
{ "url": "https://play.google.com/store/apps/details?id=com.whatsapp" }
```

Send `"text": "review one\nreview two\n..."` instead of `url` to classify pasted reviews (one per line).

In the answer, `sentiment.pct` is the headline (star-weighted for app store links), `sentiment.sample_pct`
is the reviews as read, and `sentiment.weighting` lists every star group with its share of the ratings,
how many reviews were read and what the model said (`null` when nothing was weighted).

`GET /api/search?q=whatsapp` finds apps by name on Google Play and the App Store (used by the search box).

`GET /api/model` returns the classifier's test metrics and confusion matrix (not shown on the page).

`GET /api/health` returns `{"status": "ok"}`, for uptime checks.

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
- The site's files are sent with `Cache-Control: no-cache` and versioned (for example `app.js?v=56`), so a new
  deploy shows up on the next page load. When you change a CSS or JS file, bump its `?v=` number in
  `index.html`.

## Limitations
- The model reads words, not meaning: sarcasm ("great, another update that breaks login") fools it.
- **Short complaints built on upbeat words** still fool it: in app reviews "fast" nearly always means
  something good, so "battery drains fast" comes out positive. Whole apps average this out; a single
  pasted line may not.
- **Neutral is the hardest class.** The model finds only about a fifth of 3-star reviews, so neutral
  rarely leads for a real app, even when many reviews sound lukewarm.
- Only English reviews are classified.
- **The star weighting assumes** people who only tapped stars feel like the people who wrote and gave the
  same stars. About 9 in 10 raters write nothing, and their stars are the only sign of what they think.
- **Busy apps:** the newest 50 reviews of a star can cover only a few hours, so the numbers move a
  little from day to day.
- **App Store:** Apple's review feed now returns few or no reviews for most apps, so big apps get about
  120–160 reviews from the store pages instead of 200. Many "most helpful" App Store reviews are also
  long-time users who left 5 stars years ago and later added a complaint, so the model disagrees with
  the stars more often there. Reading those reviews, the model is usually right and the stars are stale.
- `google-play-scraper` reads Google Play's own web endpoints, not an official API, and the App Store
  pages can change their layout, so a change on Google's or Apple's side can break fetching until the
  code is updated.
