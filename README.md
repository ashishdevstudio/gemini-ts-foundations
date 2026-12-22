# AI Receipt Tracker — TypeScript & Gemini Backend

A modular TypeScript backend built with **Hono** and the **Google Gemini API** that extracts structured expense data from receipt images, updates category budgets via tool-calling agent logic, indexes receipts with **768-dimensional vector embeddings**, persists state to disk, and streams grounded natural-language answers using **Server-Sent Events (SSE)** and Retrieval-Augmented Generation (RAG).

> **Companion iOS Client:** [ReceiptScanner-iOS](https://github.com/ashishdevstudio/ReceiptScanner-iOS) (SwiftUI, `@Observable` MVVM, `URLSession.bytes` SSE streaming, Swift Testing)

## Demo

<p align="center">
  <img src="docs/demo.gif" alt="AI Receipt Tracker iOS Demo" width="320" />
</p>

---

## Core Capabilities

- **Multimodal Vision Extraction (`POST /api/receipts/process`):** Converts uploaded receipt images into strict Zod-validated JSON (`merchant`, line `items` including negative coupon discounts, and `total`) with Unicode-safe normalization.
- **Automated Budget Agent:** Categorizes expenses and updates remaining monthly category budgets (`groceries`, `dining`, `transport`, etc.) with a natural-language summary.
- **Disk Persistence (`data/store.json`):** Persists indexed receipts, embeddings, and updated category budgets across server restarts.
- **Semantic Receipt Search & RAG (`POST /api/receipts/ask` & `/stream`):** Generates 768-dim vector embeddings (`gemini-embedding-001`) for every indexed receipt, retrieves top-_k_ cosine-similarity matches, and synthesizes grounded answers with `[rec_XX]` source citations—explicitly refusing unanswerable questions without fabricating citations.
- **Real-Time SSE Streaming (`POST /api/receipts/ask/stream`):** Streams `sources`, incremental `chunk` tokens, and a terminal `done` event directly to clients.
- **Cost-Effective Resilience & Telemetry:**
  - Uses `gemini-3.5-flash-lite` as primary model with automatic fallback to `gemini-3.5-flash`.
  - **Pre-chunk-only retries:** Retries failed stream requests _only_ before the first chunk is flushed to the client, avoiding duplicate or corrupted partial text.
  - Logs per-operation latency, attempt count, input/output token counts, and estimated cost.
- **Automated Benchmarks (`src/eval.ts` & `src/eval-rag.ts`):** Evaluates both vision extraction (15 receipt archetypes) and end-to-end RAG (retrieval recall, citation accuracy, refusal behavior).

---

## Tech Stack

- **Runtime & Framework:** Node.js, TypeScript (strict), Hono
- **AI & Embeddings:** Google Gemini API (`@google/genai`) — `gemini-3.5-flash-lite`, `gemini-3.5-flash` (fallback), `gemini-embedding-001`
- **Validation & Persistence:** Zod, JSON file store (`data/store.json`)
- **Tooling:** `tsx` for execution, macOS `qlmanage` for synthetic receipt rendering

---

## Benchmarks

### Vision Extraction (`src/eval.ts`)

Both sets are evaluated with the same prompt, schema, and `gemini-3.5-flash-lite` primary model (`gemini-3.5-flash` fallback):

- **Dev set (`n = 15`, `test-data/receipts`):** Synthetic renders used for iterative prompt tuning and regression checks. Each receipt shifts the score by ~6.7 percentage points.
- **Held-out set (`n = 7`, `test-data/held-out`):** Frozen, unseen synthetic receipts run **once without re-tuning prompts afterward**, testing generalization across tips, split taxes (CGST/SGST, MwSt, TVA, VAT), bottle deposits, and multi-coupon layouts. Each receipt shifts the score by ~14.3 percentage points.
- **Real vs. synthetic note:** All 22 benchmark receipts (15 dev + 7 held-out) are synthetic renders generated via `qlmanage`—crisp typography and flat lighting, without crumpled paper, glare, or camera skew. Real-world phone photos will likely score lower.

| Metric                                                                                               | Dev Set (`n = 15`)                   | Held-Out Set (`n = 7`, frozen)                       |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------- |
| **Composite Accuracy** _(mean per-receipt score: 40% total, 30% merchant, 30% receipt's item ratio)_ | **93.3%** (14/15)                    | **85.7%** (6/7)                                      |
| **Merchant Accuracy**                                                                                | **93.3%** (14/15)                    | **85.7%** (6/7)                                      |
| **Exact Total Accuracy**                                                                             | **93.3%** (14/15)                    | **85.7%** (6/7)                                      |
| **Line-Item Accuracy** _(micro-average across all items)_                                            | **80.7%** (46/57)                    | **84.4%** (27/32)                                    |
| **Average Latency**                                                                                  | **2,364 ms**                         | **8,187 ms** _(incl. 503 retries & ~10s API spikes)_ |
| **Avg Tokens (in / out)**                                                                            | **~1,202 / 144**                     | **1,202 / 162**                                      |
| **Avg Cost / Scan**                                                                                  | **~$0.000131** _(~$0.13 / 1k scans)_ | **$0.000139** _(~$0.14 / 1k scans)_                  |
| **Total Eval Cost**                                                                                  | **$0.001958**                        | **$0.000972**                                        |

_Composite Accuracy averages each receipt equally (macro), so `rec_14` (11 items) and `ho_02` (5 items) each count as 1 receipt, while Line-Item Accuracy pools all items together (micro). On completed receipts (excluding guard/schema rejections), line-item accuracy was **46/46** on dev and **27/27** on held-out._

#### What Failed & Why

| Set / Receipt            | Failure                                                         | Root Cause                                                                                                                                                | Fix / Takeaway                                                                                                                            |
| ------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Dev `rec_14`** (Run 1) | `total` returned `31.45` instead of `34.60` (items: 11/11 PASS) | On an 11-item Spanish receipt with coupons and 10% IVA, the model summed line items (pre-tax subtotal) instead of reading the printed grand total.        | Updated `EXTRACTION_PROMPT` to forbid summing line items and added a field-level `description` on `total` in `receiptResponseJsonSchema`. |
| **Dev `rec_14`** (Run 2) | HTTP `422` (`Receipt line items exceed total`)                  | After the prompt update, the integer-cent math guard rejected the output because extracted item sum exceeded `total`.                                     | Kept the guard active—failing loudly with `422` prevents storing corrupted totals.                                                        |
| **Dev `rec_04`** (Run 1) | `AbortError` after `59.7s`                                      | Three transient `503`s on `gemini-3.5-flash-lite` followed by three 15s timeouts on fallback `gemini-3.5-flash`.                                          | Recovered on attempt 2 in Run 2 (`5.4s`).                                                                                                 |
| **Held-out `ho_02`**     | `Model output failed receipt schema validation`                 | Rejected by Zod `receiptSchema.safeParse` after Gemini returned output on a grocery receipt with a negative loyalty discount and positive bottle deposit. | Left frozen and un-tuned. Schema validation caught the bad payload cleanly instead of propagating invalid data.                           |

_Note: Composite Accuracy averages each receipt equally (macro), so `rec_14` (11 items) and `ho_02` (5 items) each count as 1 receipt, while Line-Item Accuracy pools all items together (micro)._

---

## Known Limits

- **Localhost-only setup:** Bound to `http://localhost:3000` for local development—no TLS, rate limiting, or production CORS hardening.
- **No authentication:** Designed as a single-user portfolio app; there are no API keys, user accounts, or multi-tenant isolation.
- **Plain JSON persistence:** Indexed receipts, budgets, and embeddings are stored in `data/store.json` rather than SQLite/Postgres. Fine for local testing, but not concurrency-safe across multiple server instances.
- **Single-turn RAG:** Each question is embedded independently without conversation history or multi-turn query rewriting.
- **Synthetic eval baseline:** The 15-receipt extraction and 8-question RAG benchmarks validate core accuracy and refusal logic, not noisy real-world edge cases (crumpled thermal paper, low lighting, handwritten totals).

---

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Create a `.env` file in the project root:

```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=3000
```

### 3. Start the Development Server

```bash
npx tsx src/server.ts
```

The server starts on `http://localhost:3000` and loads persisted state from `data/store.json`.

### 4. Run the Evaluation Suites

```bash
# Generate the 15-receipt test dataset (test-data/receipts/)
npx tsx src/seed-eval-receipts.ts

# Run the vision extraction benchmark
npx tsx src/eval.ts

# Run the RAG retrieval, citation & refusal benchmark
npx tsx src/eval-rag.ts
```

---

## API Endpoints

### `POST /api/receipts/process`

Extracts structured items, logs the expense against category budgets, indexes the receipt embedding, and persists to `data/store.json`.

**Request:**

```json
{
  "imageBase64": "<base64-encoded-jpeg-or-png>",
  "mimeType": "image/jpeg"
}
```

**Response (`200 OK`):**

```json
{
  "receiptId": "rec_01",
  "receipt": {
    "merchant": "East Repair Inc.",
    "items": [
      { "name": "Front and rear brake cables", "price": 100.0 },
      { "name": "New set of pedal arms", "price": 30.0 },
      { "name": "Labor 3hrs", "price": 15.0 }
    ],
    "total": 154.06
  },
  "summary": "I've logged the $154.06 expense from East Repair Inc. under transport. Your updated remaining transport budget is $95.94.",
  "budgets": {
    "groceries": 350.0,
    "dining": 150.0,
    "transport": 95.94
  }
}
```

### `POST /api/receipts/ask`

Queries indexed receipts using semantic similarity and returns a grounded answer with source attribution.

**Request:**

```json
{
  "question": "How much did I spend on bicycle repairs?"
}
```

**Response (`200 OK`):**

```json
{
  "answer": "You spent $154.06 at East Repair Inc. on front and rear brake cables, new pedal arms, and 3 hours of labor [rec_01].",
  "sources": [
    {
      "id": "rec_01",
      "merchant": "East Repair Inc.",
      "total": 154.06,
      "score": 0.89
    }
  ]
}
```

### `POST /api/receipts/ask/stream` (SSE)

Same request body as `/api/receipts/ask`, returning a `text/event-stream` response with ordered events:

```text
event: sources
data: [{"id":"rec_01","merchant":"East Repair Inc.","total":154.06,"score":0.89}]

event: chunk
data: {"text":"You spent $154.06 "}

event: chunk
data: {"text":"at East Repair Inc. [rec_01]."}

event: done
data: {}
```
