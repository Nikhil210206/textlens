# textlens: web sentiment and topic analyzer

NLP and Text Mining mini project. Paste a link, and the app:

1. **Scrapes** the page (requests + BeautifulSoup)
2. **Cleans** the text (lowercase, remove noise, stopwords, lemmatize)
3. **Classifies sentiment** for every sentence with an **LSA** model
   (TF-IDF → Truncated SVD → Logistic Regression), with VADER as a second opinion
4. **Finds topics** with **LDA** or **LSA**, plus the sentiment of each topic

The backend is FastAPI, the frontend is plain HTML/CSS/JS, and it deploys to Vercel.

## Project structure

```
ch7_sic/
├── app.py              FastAPI backend: /api/analyze, /api/model, serves the site
├── nlp_pipeline.py     All the NLP: scrape, split, clean, LSA classifier, VADER, LDA/LSA topics
├── train_model.py      Trains the sentiment model once and saves it
├── model/
│   └── sentiment_lsa.joblib   the trained model (+ its test metrics)
├── nltk_data/          WordNet (for lemmatizing) and the training corpus, bundled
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

Open http://127.0.0.1:8000

## Retrain the model (optional)

The trained model is already in `model/`. To retrain it:

```bash
python3 train_model.py
```

On macOS, if NLTK downloads fail with `CERTIFICATE_VERIFY_FAILED`, run
`export SSL_CERT_FILE=$(python3 -m certifi)` first.

## How it works

### 1. Scraping (`scrape_url`)
- Downloads the page with a browser-like User-Agent.
- Removes `script`, `style`, `nav`, `header`, `footer`, `aside`, `form`, plus citations and reference lists.
- Prefers the `<article>` or `<main>` area, then keeps headings, paragraphs and list items with 4+ words.

### 2. Cleaning (`clean_text`)
| Step | Example |
|---|---|
| Lowercase | `The Movie` → `the movie` |
| Expand negations | `wasn't` → `was not` |
| Remove URLs, e-mails, numbers, punctuation | `visit https://x.com!` → `visit` |
| Remove stopwords, **keep negations** | `this is not good` → `not good` |
| Lemmatize (WordNet) | `reviews` → `review` |

Negations (`not`, `no`, `never`) are kept on purpose: removing them would turn "not good" into "good".

### 3. Sentiment classification with LSA
- **Training data:** NLTK `sentence_polarity`: 5,331 positive + 5,331 negative review sentences.
- **TF-IDF:** turns each sentence into a weighted word vector.
- **LSA (Truncated SVD, 500 components):** reduces the sparse TF-IDF matrix to dense "concept"
  dimensions, so related words (great, excellent, superb) end up close together.
- **Logistic Regression:** classifies each LSA vector. If P(positive) is between 0.4 and 0.6,
  the sentence is labelled **Neutral**.
- **Result:** about **74% accuracy** on 2,133 held-out sentences (the confusion matrix is shown in the app).
- **VADER** (rule-based lexicon) runs on the raw sentences as a comparison; the app shows how often the two agree.

### 4. Topic modelling: LDA or LSA
- **LDA (Latent Dirichlet Allocation):** works on word counts. Each sentence is a mixture of topics, and each
  topic is a probability distribution over words. The app reports perplexity (lower is better).
- **LSA:** runs SVD on the TF-IDF matrix. Each component is a topic, described by its highest-weighted words.
  The app reports explained variance.
- Each sentence gets its dominant topic, and the app shows the sentiment split per topic.

## API

`POST /api/analyze`

```json
{ "url": "https://example.com/article", "topic_method": "LDA", "n_topics": 5, "n_top_words": 8 }
```

Send `"text": "..."` instead of `url` to analyze pasted text (useful when a site blocks scrapers).

`GET /api/model` returns the classifier's test metrics.

## Deploy to Vercel

Vercel runs FastAPI apps as Python functions with zero configuration: it finds `app.py` and
installs `requirements.txt`. The `public/` folder is served from Vercel's CDN.

**Option A: from GitHub (recommended)**
1. Push this folder to a GitHub repository.
2. On vercel.com: **Add New → Project**, import the repository, keep the defaults, then **Deploy**.

**Option B: from the terminal**

```bash
npm i -g vercel
```

```bash
vercel
```

```bash
vercel --prod
```

Notes:
- The model and WordNet data ship with the code, because a Vercel function can't download
  files at runtime. The training corpus and `train_model.py` are excluded in `.vercelignore`.
- `scikit-learn==1.6.1` and `numpy==1.26.4` are pinned to the versions used to train the
  model, so the saved model loads correctly.
- Some websites block requests from cloud servers. If a link fails on the deployed site,
  use **Paste text**.

## Limitations
- The classifier was trained on movie-review sentences, so it is best at opinionated text;
  news and technical pages mostly come out neutral.
- Pages that load their content with JavaScript (single-page apps) have little HTML text to scrape.
- About 74% accuracy is typical for LSA features on this dataset; that's the trade-off of compressing
  thousands of words into 500 concepts.
