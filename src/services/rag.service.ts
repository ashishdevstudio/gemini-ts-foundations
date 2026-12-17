import {
  embedContentResilient,
  generateContentResilient,
  generateContentStreamResilient,
} from "../lib/gemini-client";
import type { Receipt } from "../schemas/receipt.schemas";

interface IndexedReceipt {
  id: string;
  receipt: Receipt;
  text: string;
  embedding: number[];
}

export interface ReceiptSource {
  id: string;
  merchant: string;
  total: number;
  score: number;
}

export interface AskReceiptsResponse {
  answer: string;
  sources: ReceiptSource[];
}

// In-memory vector store (persists for the lifetime of the server process)
const receiptIndex: IndexedReceipt[] = [];

function formatReceiptForIndex(receipt: Receipt): string {
  const itemsList = receipt.items
    .map((item) => `${item.name} ($${item.price.toFixed(2)})`)
    .join(", ");

  return [
    `Merchant: ${receipt.merchant}`,
    `Items: ${itemsList}`,
    `Total: $${receipt.total.toFixed(2)}`,
  ].join(" | ");
}

async function embedText(
  text: string,
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
): Promise<number[]> {
  const [values] = await embedContentResilient({
    operation:
      taskType === "RETRIEVAL_DOCUMENT"
        ? "rag.embedDocument"
        : "rag.embedQuery",
    contents: text,
    timeoutMs: 8_000,
    config: {
      taskType,
      outputDimensionality: 768,
    },
  });

  if (!values || values.length === 0) {
    throw new Error("No embedding values returned from Gemini");
  }
  return values;
}

function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) {
    throw new Error(`Vector length mismatch: ${vecA.length} vs ${vecB.length}`);
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i] ?? 0;
    const b = vecB[i] ?? 0;
    dotProduct += a * b;
    normA += a * a;
    normB += b * b;
  }

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Called automatically after a receipt is extracted & logged
export async function indexReceipt(receipt: Receipt): Promise<string> {
  const id = `rec_${String(receiptIndex.length + 1).padStart(2, "0")}`;
  const text = formatReceiptForIndex(receipt);
  const embedding = await embedText(text, "RETRIEVAL_DOCUMENT");

  receiptIndex.push({ id, receipt, text, embedding });
  return id;
}

// Called by POST /api/receipts/ask
export async function askReceipts(
  question: string,
  options: { topK?: number; minScore?: number } = {},
): Promise<AskReceiptsResponse> {
  const { topK = 3, minScore = 0.62 } = options;

  if (receiptIndex.length === 0) {
    return {
      answer:
        "No receipts have been scanned yet. Scan a receipt first to ask questions.",
      sources: [],
    };
  }

  const queryEmbedding = await embedText(question, "RETRIEVAL_QUERY");

  const matches = receiptIndex
    .map((doc) => ({
      doc,
      score: cosineSimilarity(queryEmbedding, doc.embedding),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (matches.length === 0) {
    return {
      answer: "I couldn't find any past receipts matching that question.",
      sources: [],
    };
  }

  const contextBlock = matches
    .map(
      (m) => `[${m.doc.id}] (similarity: ${m.score.toFixed(3)}): ${m.doc.text}`,
    )
    .join("\n");

  const response = await generateContentResilient({
    operation: "rag.askReceipts",
    models: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
    timeoutMs: 10_000,
    contents: `Retrieved Receipts:\n${contextBlock}\n\nUser Question: ${question}`,
    config: {
      temperature: 0,
      systemInstruction:
        "You are a receipt assistant. Answer the user's question using ONLY the Retrieved Receipts provided. Cite the receipt ID in brackets (e.g., [rec_01]). If the provided receipts do not contain the answer, state clearly that you don't have information about it and do NOT include any [rec_XX] citations.",
    },
  });

  return {
    answer: response.text ?? "No answer generated.",
    sources: matches.map((m) => ({
      id: m.doc.id,
      merchant: m.doc.receipt.merchant,
      total: m.doc.receipt.total,
      score: Number(m.score.toFixed(4)),
    })),
  };
}

export type AskStreamEvent =
  | { type: "sources"; sources: ReceiptSource[] }
  | { type: "chunk"; text: string }
  | { type: "done" };

export async function* askReceiptsStream(
  question: string,
  options: { topK?: number; minScore?: number; abortSignal?: AbortSignal } = {},
): AsyncGenerator<AskStreamEvent, void, unknown> {
  const { topK = 3, minScore = 0.62, abortSignal } = options;

  if (receiptIndex.length === 0) {
    yield { type: "sources", sources: [] };
    yield {
      type: "chunk",
      text: "No receipts have been scanned yet. Scan a receipt first to ask questions.",
    };
    yield { type: "done" };
    return;
  }

  const queryEmbedding = await embedText(question, "RETRIEVAL_QUERY");

  const matches = receiptIndex
    .map((doc) => ({
      doc,
      score: cosineSimilarity(queryEmbedding, doc.embedding),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const sources: ReceiptSource[] = matches.map((m) => ({
    id: m.doc.id,
    merchant: m.doc.receipt.merchant,
    total: m.doc.receipt.total,
    score: Number(m.score.toFixed(4)),
  }));

  // Emit retrieved sources immediately so SwiftUI can render badges before text finishes
  yield { type: "sources", sources };

  if (matches.length === 0) {
    yield {
      type: "chunk",
      text: "I couldn't find any past receipts matching that question.",
    };
    yield { type: "done" };
    return;
  }

  const contextBlock = matches
    .map(
      (m) => `[${m.doc.id}] (similarity: ${m.score.toFixed(3)}): ${m.doc.text}`,
    )
    .join("\n");

  const tokenStream = generateContentStreamResilient({
    operation: "rag.askReceiptsStream",
    models: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
    timeoutMs: 15_000,
    contents: `Retrieved Receipts:\n${contextBlock}\n\nUser Question: ${question}`,
    config: {
      temperature: 0,
      ...(abortSignal ? { abortSignal } : {}),
      systemInstruction:
        "You are a receipt assistant. Answer the user's question using ONLY the Retrieved Receipts provided. Cite the receipt ID in brackets (e.g., [rec_01]). If the receipts do not contain the answer, say so clearly.",
    },
  });

  for await (const text of tokenStream) {
    yield { type: "chunk", text };
  }

  yield { type: "done" };
}
