# AI Receipt Tracker — TypeScript & Gemini Backend

A modular TypeScript backend built with **Hono** and the **Google Gemini API** that extracts structured expense data from receipt images, updates category budgets via tool-calling agent logic, indexes receipts with **768-dimensional vector embeddings**, and answers natural-language spending questions using Retrieval-Augmented Generation (RAG).

> **Companion iOS Client:** [ReceiptScanner-iOS](https://github.com/ashishdevstudio/ReceiptScanner-iOS) (SwiftUI, `@Observable` MVVM, Swift Testing)

---

## Core Capabilities

- **Multimodal Vision Extraction (`POST /api/receipts/process`):** Converts uploaded receipt images into strict Zod-validated JSON (`merchant`, line `items` including negative coupon discounts, and `total`).
- **Automated Budget Agent:** Categorizes expenses and updates remaining monthly category budgets (`groceries`, `dining`, `transport`, etc.) with a natural-language summary.
- **Semantic Receipt Search & RAG (`POST /api/receipts/ask`):** Generates 768-dim vector embeddings for every indexed receipt, retrieves top-_k_ cosine-similarity matches, and synthesizes grounded answers with source citations.
- **Automated Extraction Benchmark (`src/eval.ts`):** Evaluates vision extraction accuracy and latency across 12 receipt archetypes using integer-cent math and token-overlap scoring.

---

## Tech Stack

- **Runtime & Framework:** Node.js, TypeScript (strict), Hono
- **AI & Embeddings:** Google Gemini API (`@google/genai`)
- **Validation:** Zod
- **Tooling:** `tsx` for execution, macOS `qlmanage` for synthetic receipt rendering

---

## Extraction Accuracy Benchmark

Evaluated via `npx tsx src/eval.ts` across 12 receipt archetypes (multi-item grocery, tax + gratuity dining, negative coupon discounts, fuel, hardware, and real repair invoices):

| Metric                   | Score        | Notes                                                          |
| :----------------------- | :----------- | :------------------------------------------------------------- |
| **Composite Accuracy**   | **100.0%**   | Weighted score (40% exact total, 30% merchant, 30% line items) |
| **Merchant Accuracy**    | **100.0%**   | Strips store numbers, cashier IDs, and address noise           |
| **Exact Total Accuracy** | **100.0%**   | Integer-cent match (`Math.round(actual * 100)`)                |
| **Average Latency**      | **2,827 ms** | End-to-end Vision extraction + Zod schema validation           |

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

The server starts on `http://localhost:3000`.

### 4. Run the Extraction Evaluation Suite

```bash
# Generate the 12-receipt test dataset (test-data/receipts/)
npx tsx src/seed-eval-receipts.ts

# Run the accuracy & latency benchmark
npx tsx src/eval.ts
```

---

## API Endpoints

### `POST /api/receipts/process`

Extracts structured items, logs the expense against category budgets, and indexes the receipt embedding.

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
  "answer": "You spent $154.06 at East Repair Inc. on front and rear brake cables, new pedal arms, and 3 hours of labor.",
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
