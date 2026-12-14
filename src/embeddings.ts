import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({});
const EMBEDDING_MODEL = "gemini-embedding-001";

interface IndexedReceipt {
  id: string;
  text: string;
  embedding: number[];
}

// 1. Convert text into a 768-dimension vector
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

// 2. Measure semantic closeness between two vectors (-1.0 to 1.0)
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

async function main() {
  // Sample expense history (simulating past scanned receipts)
  const rawReceipts = [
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

  console.log("Indexing receipts into vector embeddings...");
  const index: IndexedReceipt[] = [];

  for (const item of rawReceipts) {
    const embedding = await embedText(item.text, "RETRIEVAL_DOCUMENT");
    index.push({ ...item, embedding });
  }

  // Natural-language query with ZERO overlapping keywords with rec_01
  const query = "How much did I spend on bicycle maintenance?";
  console.log(`\nQuery: "${query}"\n`);

  const queryEmbedding = await embedText(query, "RETRIEVAL_QUERY");

  const ranked = index
    .map((doc) => ({
      id: doc.id,
      text: doc.text,
      score: cosineSimilarity(queryEmbedding, doc.embedding),
    }))
    .sort((a, b) => b.score - a.score);

  for (const match of ranked) {
    console.log(
      `[Score: ${match.score.toFixed(4)}] ${match.id}: ${match.text}`,
    );
  }
}

main();
