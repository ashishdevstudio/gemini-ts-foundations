import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EvalCase } from "./seed-eval-receipts";
import { askReceipts, indexReceipt } from "./services/rag.service";

interface RagEvalCase {
  id: string;
  question: string;
  kind: "answerable" | "unanswerable";
  /** Receipt IDs that should appear in retrieved sources and answer citations. */
  expectedReceiptIds: string[];
  /** Case-insensitive substrings expected in the final answer (for answerable cases). */
  expectedFacts: string[];
  /** Used when kind === "unanswerable" to verify the model refused to guess. */
  refusalKeywords?: string[];
}

interface RagCaseResult {
  id: string;
  kind: RagEvalCase["kind"];
  question: string;
  retrievalHit: boolean;
  citationHit: boolean;
  factScore: number;
  passed: boolean;
  latencyMs: number;
  retrievedIds: string[];
  answer?: string;
  error?: string;
}

const DEFAULT_REFUSAL_KEYWORDS = [
  "don't have",
  "do not have",
  "do not contain",
  "don't contain",
  "no receipt",
  "not found",
  "couldn't find",
  "could not find",
  "unable to find",
  "no matching",
  "no record",
  "no information",
];

const RAG_CASES: RagEvalCase[] = [
  {
    id: "rag_01",
    kind: "answerable",
    question:
      "How much did I spend on bicycle repairs and what parts were replaced?",
    expectedReceiptIds: ["rec_01"],
    expectedFacts: ["154.06", "brake", "pedal"],
  },
  {
    id: "rag_02",
    kind: "answerable",
    question:
      "Where did I buy an almond croissant and matcha latte, and what was the total?",
    expectedReceiptIds: ["rec_02"],
    expectedFacts: ["blue bottle", "19.11"],
  },
  {
    id: "rag_03",
    kind: "answerable",
    question:
      "Did I use any coupon at the pharmacy and how much was the discount?",
    expectedReceiptIds: ["rec_04"],
    expectedFacts: ["extracare", "2.00"],
  },
  {
    id: "rag_04",
    kind: "answerable",
    question: "How much did I pay for gas and a car wash?",
    expectedReceiptIds: ["rec_06"],
    expectedFacts: ["shell", "54.82"],
  },
  {
    id: "rag_05",
    kind: "answerable",
    question: "What was the total of my Spanish supermarket receipt?",
    expectedReceiptIds: ["rec_14"],
    expectedFacts: ["34.60", "el sol"],
  },
  {
    id: "rag_06",
    kind: "answerable",
    question:
      "What was the total of my Katsu Curry lunch receipt at Kitchen Tokyo?",
    expectedReceiptIds: ["rec_15"],
    expectedFacts: ["20.57", "kitchen tokyo"],
  },
  {
    id: "rag_07",
    kind: "unanswerable",
    question: "How much did I spend on flight tickets to London?",
    expectedReceiptIds: [],
    expectedFacts: [],
  },
  {
    id: "rag_08",
    kind: "unanswerable",
    question: "What was my monthly Netflix subscription charge?",
    expectedReceiptIds: [],
    expectedFacts: [],
  },
];

function evaluateAnswer(
  testCase: RagEvalCase,
  answer: string,
  retrievedIds: string[],
) {
  const lowerAnswer = answer.toLowerCase();

  if (testCase.kind === "unanswerable") {
    const keywords = testCase.refusalKeywords ?? DEFAULT_REFUSAL_KEYWORDS;
    const refused = keywords.some((kw) =>
      lowerAnswer.includes(kw.toLowerCase()),
    );

    // Ensure it did not fabricate a citation for an unanswerable question
    const citedAnyReceipt = /\[rec_\d+\]/i.test(answer);
    const passed = refused && !citedAnyReceipt;

    return {
      retrievalHit: true,
      citationHit: !citedAnyReceipt,
      factScore: refused ? 100 : 0,
      passed,
    };
  }

  const retrievalHit = testCase.expectedReceiptIds.every((id) =>
    retrievedIds.includes(id),
  );
  const citationHit = testCase.expectedReceiptIds.every((id) =>
    lowerAnswer.includes(`[${id.toLowerCase()}]`),
  );

  const factHits = testCase.expectedFacts.filter((fact) =>
    lowerAnswer.includes(fact.toLowerCase()),
  ).length;
  const factScore =
    testCase.expectedFacts.length === 0
      ? 100
      : Math.round((factHits / testCase.expectedFacts.length) * 100);

  const passed = retrievalHit && citationHit && factScore >= 66;

  return { retrievalHit, citationHit, factScore, passed };
}

async function seedIndexFromDataset(): Promise<Record<string, string>> {
  const datasetPath = path.resolve("test-data/receipts/dataset.json");
  const raw = await readFile(datasetPath, "utf8");
  const cases = JSON.parse(raw) as EvalCase[];

  const idMap: Record<string, string> = {};
  console.log(`Indexing ${cases.length} ground-truth receipts for RAG eval...`);
  for (const c of cases) {
    const assignedId = await indexReceipt(c.expected);
    idMap[c.id] = assignedId;
  }
  console.log("Index ready.\n");
  return idMap;
}

async function runRagEvaluation() {
  const idMap = await seedIndexFromDataset();

  console.log(`Running RAG evaluation on ${RAG_CASES.length} questions...\n`);

  const results: RagCaseResult[] = [];

  for (const testCase of RAG_CASES) {
    const resolvedCase: RagEvalCase = {
      ...testCase,
      expectedReceiptIds: testCase.expectedReceiptIds.map(
        (id) => idMap[id] ?? id,
      ),
    };

    const start = performance.now();

    try {
      const response = await askReceipts(testCase.question);
      const latencyMs = Math.round(performance.now() - start);
      const retrievedIds = response.sources.map((s) => s.id);
      const scored = evaluateAnswer(testCase, response.answer, retrievedIds);

      results.push({
        id: testCase.id,
        kind: testCase.kind,
        question: testCase.question,
        ...scored,
        latencyMs,
        retrievedIds,
        ...(scored.passed ? {} : { answer: response.answer }),
      });

      const status = scored.passed ? "PASS" : "FAIL";
      console.log(
        `[${testCase.id}] ${status} | Kind: ${testCase.kind} | Retrieval: ${
          scored.retrievalHit ? "PASS" : "FAIL"
        } | Citation: ${scored.citationHit ? "PASS" : "FAIL"} | Facts: ${
          scored.factScore
        }% | Retrieved: [${retrievedIds.join(", ")}] (${latencyMs}ms)`,
      );
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      const message = error instanceof Error ? error.message : String(error);

      results.push({
        id: testCase.id,
        kind: testCase.kind,
        question: testCase.question,
        retrievalHit: false,
        citationHit: false,
        factScore: 0,
        passed: false,
        latencyMs,
        retrievedIds: [],
        error: message,
      });

      console.log(`[${testCase.id}] ERROR (${latencyMs}ms): ${message}`);
    }
  }

  const total = results.length;
  const answerable = results.filter((r) => r.kind === "answerable");
  const unanswerable = results.filter((r) => r.kind === "unanswerable");

  const passRate =
    (results.filter((r) => r.passed).length / Math.max(total, 1)) * 100;
  const retrievalRecall =
    (answerable.filter((r) => r.retrievalHit).length /
      Math.max(answerable.length, 1)) *
    100;
  const citationAccuracy =
    (answerable.filter((r) => r.citationHit).length /
      Math.max(answerable.length, 1)) *
    100;
  const refusalAccuracy =
    (unanswerable.filter((r) => r.passed).length /
      Math.max(unanswerable.length, 1)) *
    100;
  const avgLatencyMs = Math.round(
    results.reduce((sum, r) => sum + r.latencyMs, 0) / Math.max(total, 1),
  );

  const summary = {
    timestamp: new Date().toISOString(),
    totalQuestions: total,
    overallPassRatePct: Number(passRate.toFixed(1)),
    retrievalRecallPct: Number(retrievalRecall.toFixed(1)),
    citationAccuracyPct: Number(citationAccuracy.toFixed(1)),
    refusalAccuracyPct: Number(refusalAccuracy.toFixed(1)),
    avgLatencyMs,
    results,
  };

  console.log("\n=== RAG BENCHMARK SUMMARY ===");
  console.log(`Overall Pass Rate:   ${summary.overallPassRatePct}%`);
  console.log(`Retrieval Recall:    ${summary.retrievalRecallPct}%`);
  console.log(`Citation Accuracy:   ${summary.citationAccuracyPct}%`);
  console.log(`Refusal Accuracy:    ${summary.refusalAccuracyPct}%`);
  console.log(`Average Latency:     ${summary.avgLatencyMs}ms`);

  const reportPath = path.resolve("test-data/eval-rag-report.json");
  await writeFile(reportPath, JSON.stringify(summary, null, 2), "utf8");
  console.log(`\nSaved detailed RAG report to ${reportPath}`);
}

runRagEvaluation().catch((err) => {
  console.error("RAG evaluation failed:", err);
  process.exit(1);
});
