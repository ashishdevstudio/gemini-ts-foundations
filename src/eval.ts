import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Receipt } from "./schemas/receipt.schemas";
import type { EvalCase } from "./seed-eval-receipts";
import { extractReceipt } from "./services/vision.service";

interface CaseResult {
  id: string;
  description: string;
  passedSchema: boolean;
  merchantMatch: boolean;
  totalMatch: boolean;
  itemsMatched: number;
  itemsExpected: number;
  compositeScore: number;
  latencyMs: number;
  expected?: Receipt;
  actual?: Receipt;
  error?: string;
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(
      (token) =>
        token.length > 1 ||
        /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(token),
    );
}

function tokenOverlapRatio(expectedText: string, actualText: string): number {
  const expectedTokens = normalizeTokens(expectedText);
  const actualSet = new Set(normalizeTokens(actualText));
  if (expectedTokens.length === 0) return 0;

  const hits = expectedTokens.filter((t) => actualSet.has(t)).length;
  return hits / expectedTokens.length;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function scoreReceipt(expected: Receipt, actual: Receipt) {
  const merchantMatch =
    tokenOverlapRatio(expected.merchant, actual.merchant) >= 0.6;
  const totalMatch = toCents(expected.total) === toCents(actual.total);

  const usedActualIndices = new Set<number>();
  let itemsMatched = 0;

  for (const expItem of expected.items) {
    const matchIdx = actual.items.findIndex((actItem, idx) => {
      if (usedActualIndices.has(idx)) return false;
      const priceMatches = toCents(expItem.price) === toCents(actItem.price);
      const nameMatches = tokenOverlapRatio(expItem.name, actItem.name) >= 0.5;
      return priceMatches && nameMatches;
    });

    if (matchIdx !== -1) {
      usedActualIndices.add(matchIdx);
      itemsMatched += 1;
    }
  }

  const itemRatio =
    expected.items.length === 0 ? 1 : itemsMatched / expected.items.length;

  const compositeScore =
    (merchantMatch ? 0.3 : 0) + (totalMatch ? 0.4 : 0) + itemRatio * 0.3;

  return {
    merchantMatch,
    totalMatch,
    itemsMatched,
    itemsExpected: expected.items.length,
    compositeScore: Number((compositeScore * 100).toFixed(1)),
  };
}

async function runEvaluation() {
  const baseDir = path.resolve("test-data/receipts");
  const rawDataset = await readFile(path.join(baseDir, "dataset.json"), "utf8");
  const cases = JSON.parse(rawDataset) as EvalCase[];

  console.log(`Running extraction benchmark on ${cases.length} receipts...\n`);

  const results: CaseResult[] = [];

  for (const testCase of cases) {
    const imageBuffer = await readFile(path.join(baseDir, testCase.imageFile));
    const imageBase64 = imageBuffer.toString("base64");
    const start = performance.now();

    try {
      const actual = await extractReceipt({
        imageBase64,
        mimeType: testCase.mimeType,
      });
      const latencyMs = Math.round(performance.now() - start);
      const scored = scoreReceipt(testCase.expected, actual);

      results.push({
        id: testCase.id,
        description: testCase.description,
        passedSchema: true,
        ...scored,
        latencyMs,
        ...(scored.compositeScore < 100
          ? { expected: testCase.expected, actual }
          : {}),
      });

      console.log(
        `[${testCase.id}] Score: ${scored.compositeScore}% | Merchant: ${
          scored.merchantMatch ? "PASS" : "FAIL"
        } | Total: ${scored.totalMatch ? "PASS" : "FAIL"} | Items: ${
          scored.itemsMatched
        }/${scored.itemsExpected} (${latencyMs}ms)`,
      );
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      const message = error instanceof Error ? error.message : String(error);

      results.push({
        id: testCase.id,
        description: testCase.description,
        passedSchema: false,
        merchantMatch: false,
        totalMatch: false,
        itemsMatched: 0,
        itemsExpected: testCase.expected.items.length,
        compositeScore: 0,
        latencyMs,
        expected: testCase.expected,
        error: message,
      });

      console.log(`[${testCase.id}] ERROR (${latencyMs}ms): ${message}`);
    }
  }

  const count = results.length;
  const avgScore =
    results.reduce((sum, r) => sum + r.compositeScore, 0) / Math.max(count, 1);
  const exactTotalRate =
    (results.filter((r) => r.totalMatch).length / Math.max(count, 1)) * 100;
  const merchantRate =
    (results.filter((r) => r.merchantMatch).length / Math.max(count, 1)) * 100;
  const avgLatency =
    results.reduce((sum, r) => sum + r.latencyMs, 0) / Math.max(count, 1);

  const summary = {
    timestamp: new Date().toISOString(),
    totalReceipts: count,
    compositeAccuracyPct: Number(avgScore.toFixed(1)),
    merchantAccuracyPct: Number(merchantRate.toFixed(1)),
    exactTotalAccuracyPct: Number(exactTotalRate.toFixed(1)),
    avgLatencyMs: Math.round(avgLatency),
    results,
  };

  console.log("\n=== BENCHMARK SUMMARY ===");
  console.log(`Composite Accuracy:   ${summary.compositeAccuracyPct}%`);
  console.log(`Merchant Accuracy:    ${summary.merchantAccuracyPct}%`);
  console.log(`Exact Total Accuracy: ${summary.exactTotalAccuracyPct}%`);
  console.log(`Average Latency:      ${summary.avgLatencyMs}ms`);

  const reportPath = path.resolve("test-data/eval-report.json");
  await writeFile(reportPath, JSON.stringify(summary, null, 2), "utf8");
  console.log(`\nSaved detailed report to ${reportPath}`);
}

runEvaluation().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
