import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({});
const EMBEDDING_MODEL = "gemini-embedding-001";
const GENERATION_MODEL = "gemini-3.5-flash-lite";

interface ReceiptRecord {
  id: string;
  text: string;
}

interface IndexedReceipt extends ReceiptRecord {
  embedding: number[];
}

interface SearchMatch {
  id: string;
  text: string;
  score: number;
}

async function embedText(
  text: string,
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
): Promise<number[]> {
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: text,
    config: {
      taskType,
      outputDimensionality: 768,
    },
  });

  const values = response.embeddings?.[0]?.values;
  if (!values) {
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

// Stage 1: Retrieve top matching receipts above the similarity threshold
async function retrieveRelevantReceipts(
  query: string,
  index: IndexedReceipt[],
  options: { topK?: number; minScore?: number } = {},
): Promise<SearchMatch[]> {
  const { topK = 2, minScore = 0.65 } = options;
  const queryEmbedding = await embedText(query, "RETRIEVAL_QUERY");

  return index
    .map((doc) => ({
      id: doc.id,
      text: doc.text,
      score: cosineSimilarity(queryEmbedding, doc.embedding),
    }))
    .filter((match) => match.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

// Stage 2 & 3: Augment prompt with retrieved records & generate grounded answer
async function askReceiptsRAG(
  question: string,
  index: IndexedReceipt[],
): Promise<string> {
  const matches = await retrieveRelevantReceipts(question, index);

  if (matches.length === 0) {
    return "I couldn't find any past receipts matching that question.";
  }

  const contextBlock = matches
    .map((m) => `[${m.id}] (similarity: ${m.score.toFixed(3)}): ${m.text}`)
    .join("\n");

  const response = await ai.models.generateContent({
    model: GENERATION_MODEL,
    contents: `Retrieved Receipts:\n${contextBlock}\n\nUser Question: ${question}`,
    config: {
      temperature: 0,
      systemInstruction:
        "You are a receipt assistant. Answer the user's question using ONLY the Retrieved Receipts provided. Cite the receipt ID in brackets (e.g., [rec_01]). If the receipts do not contain the answer, say so clearly.",
    },
  });

  return response.text ?? "No answer generated.";
}

async function main() {
  const receipts: ReceiptRecord[] = [
    {
      id: "rec_01",
      text: "East Repair Inc. — Front and rear brake cables ($100), New set of pedal arms ($30), Labor 3hrs ($15). Total: $154.06",
    },
    {
      id: "rec_02",
      text: "Fresh Mart Groceries — Organic milk ($4.50), Whole wheat bread ($3.25), Avocados ($6.00). Total: $13.75",
    },
    {
      id: "rec_03",
      text: "Blue Bottle Coffee — Iced oat latte ($6.50), Almond croissant ($5.25). Total: $11.75",
    },
    {
      id: "rec_04",
      text: "Shell Station — Unleaded fuel 12 gal ($44.80), Windshield washer fluid ($5.20). Total: $50.00",
    },
  ];

  console.log("Indexing receipts...");
  const index: IndexedReceipt[] = [];
  for (const receipt of receipts) {
    const embedding = await embedText(receipt.text, "RETRIEVAL_DOCUMENT");
    index.push({ ...receipt, embedding });
  }

  // Test 1: Semantic match (should cite [rec_01] and $154.06)
  const q1 = "How much did I spend on bicycle repairs and what was replaced?";
  console.log(`\nQ1: ${q1}`);
  console.log(`A1: ${await askReceiptsRAG(q1, index)}`);

  // Test 2: Negative test (no flight receipts exist—should refuse cleanly)
  const q2 = "How much did I spend on airline tickets?";
  console.log(`\nQ2: ${q2}`);
  console.log(`A2: ${await askReceiptsRAG(q2, index)}`);
}

main();
