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

### Vision Extraction (`src/eval.ts` — 15-receipt dev set)

> **Note:** These 15 receipts are a **dev / regression set** (`n = 15`; each receipt swings the score by ~6.7 percentage points) used to tune prompts and verify guardrails—not a frozen held-out generalization score.

| Metric                    | Result            | Notes                                                                                                                            |
| ------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Composite Accuracy**    | **93.3%**         | Weighted: 40% total, 30% merchant, 30% line items (14/15 passed)                                                                 |
| **Merchant Accuracy**     | **93.3%**         | 14/15 passed                                                                                                                     |
| **Exact Total Accuracy**  | **93.3%**         | 14/15 passed                                                                                                                     |
| **Line-Item Accuracy**    | **80.7% (46/57)** | 46/46 on the 14 completed receipts; `rec_14` (11 items) was rejected by the 422 math guard                                       |
| **Average Latency**       | **2,364 ms**      | Includes retries on transient 503s                                                                                               |
| **Avg Cost / Scan**       | **~$0.000131**    | ~$0.13 per 1,000 scans (`$0.001958` total across all 15 API calls; script prints `$0.000140` when dividing by 14 non-error rows) |
| **Avg Tokens (in / out)** | **~1,202 / 144**  | Primary model: `gemini-3.5-flash-lite`                                                                                           |

#### What Failed & Why

| Receipt              | Failure                                                         | Root Cause                                                                                                                                                                                              | Fix / Takeaway                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`rec_14`** (Run 1) | `total` returned `31.45` instead of `34.60` (items: 11/11 PASS) | On an 11-item Spanish supermarket receipt with coupons and 10% IVA, the model summed the line items (pre-tax subtotal) instead of reading the final printed tax-inclusive total.                        | Updated `EXTRACTION_PROMPT` in `src/services/vision.service.ts` to forbid summing line items and added a field-level `description` on `total` in `receiptResponseJsonSchema`. |
| **`rec_14`** (Run 2) | HTTP `422` (`Receipt line items exceed total`)                  | After the prompt/schema update, the integer-cent math guard rejected the parsed JSON because the extracted item sum exceeded `total` (likely a missed negative sign on a coupon or misread item price). | Kept the guard in place—failing loudly with `422` is preferable to saving silently corrupted totals.                                                                          |
| **`rec_04`** (Run 1) | `AbortError` after `59.7s`                                      | Primary `gemini-3.5-flash-lite` returned three transient `503`s; fallback `gemini-3.5-flash` hit the 15s timeout three times, pulling composite accuracy to `90.7%` and avg latency to `8.4s`.          | Recovered automatically on attempt 2 in Run 2 (`5.4s`, 100%). Highlights the need to tune fallback timeouts alongside retries.                                                |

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
