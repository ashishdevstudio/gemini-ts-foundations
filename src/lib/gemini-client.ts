import "dotenv/config";
import {
  GoogleGenAI,
  type ContentListUnion,
  type EmbedContentConfig,
  type GenerateContentConfig,
  type GenerateContentResponse,
} from "@google/genai";

export const ai = new GoogleGenAI({});

// Estimated USD per 1M tokens (input / output) for telemetry & budget tracking
const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> =
  {
    "gemini-3.5-flash": { input: 0.15, output: 0.6 },
    "gemini-2.5-flash-lite": { input: 0.075, output: 0.3 },
    "gemini-3.5-flash": { input: 0.15, output: 0.6 },
    "gemini-3.5-flash-lite": { input: 0.075, output: 0.3 },
    "text-embedding-004": { input: 0.005, output: 0 },
    "gemini-embedding-001": { input: 0.005, output: 0 },
  };

export interface UsageTotals {
  calls: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

const sessionStats: UsageTotals = {
  calls: 0,
  promptTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCostUsd: 0,
};

export function getSessionUsageStats(): UsageTotals {
  return { ...sessionStats };
}

export interface ResilientGenerateOptions {
  operation: string;
  models: string[];
  contents: ContentListUnion;
  config?: GenerateContentConfig;
  timeoutMs?: number;
  maxRetriesPerModel?: number;
  baseDelayMs?: number;
}

export interface ResilientEmbedOptions {
  operation: string;
  model?: string;
  contents: string | string[];
  config?: EmbedContentConfig;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
}

function extractHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;

  const record = error as Record<string, unknown>;
  if (typeof record.status === "number") return record.status;
  if (typeof record.code === "number") return record.code;

  if (typeof record.error === "object" && record.error !== null) {
    const nested = record.error as Record<string, unknown>;
    if (typeof nested.code === "number") return nested.code;
  }

  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/\b(408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function isRetryableError(error: unknown): boolean {
  const status = extractHttpStatus(error);
  if (status && [408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }

  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return true;
    }
    const msg = error.message.toUpperCase();
    if (
      msg.includes("UNAVAILABLE") ||
      msg.includes("RESOURCE_EXHAUSTED") ||
      msg.includes("DEADLINE_EXCEEDED") ||
      msg.includes("ECONNRESET") ||
      msg.includes("FETCH FAILED")
    ) {
      return true;
    }
  }

  return false;
}

function computeBackoffMs(attempt: number, baseDelayMs: number): number {
  const exponential = baseDelayMs * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(exponential + jitter, 10_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logTokenCost(params: {
  operation: string;
  model: string;
  attempt: number;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}) {
  const pricing = MODEL_PRICING_PER_1M[params.model] ?? {
    input: 0.15,
    output: 0.6,
  };
  const costUsd =
    (params.promptTokens / 1_000_000) * pricing.input +
    (params.outputTokens / 1_000_000) * pricing.output;

  sessionStats.calls += 1;
  sessionStats.promptTokens += params.promptTokens;
  sessionStats.outputTokens += params.outputTokens;
  sessionStats.totalTokens += params.totalTokens;
  sessionStats.estimatedCostUsd = Number(
    (sessionStats.estimatedCostUsd + costUsd).toFixed(6),
  );

  console.log(
    `[Gemini] op=${params.operation} model=${params.model} attempt=${params.attempt} ` +
      `latency=${params.latencyMs}ms tokens=${params.promptTokens}in/${params.outputTokens}out ` +
      `(${params.totalTokens} total) estCost=$${costUsd.toFixed(6)}`,
  );
}

export async function generateContentResilient(
  options: ResilientGenerateOptions,
): Promise<GenerateContentResponse> {
  const {
    operation,
    models,
    contents,
    config,
    timeoutMs = 12_000,
    maxRetriesPerModel = 2,
    baseDelayMs = 600,
  } = options;

  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx]!;
    const hasFallback = mIdx < models.length - 1;

    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt += 1) {
      const start = performance.now();
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const mergedSignal = config?.abortSignal
        ? AbortSignal.any([config.abortSignal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            ...config,
            abortSignal: mergedSignal,
          },
        });

        const latencyMs = Math.round(performance.now() - start);
        const usage = response.usageMetadata;

        logTokenCost({
          operation,
          model,
          attempt: attempt + 1,
          latencyMs,
          promptTokens: usage?.promptTokenCount ?? 0,
          outputTokens: usage?.candidatesTokenCount ?? 0,
          totalTokens: usage?.totalTokenCount ?? 0,
        });

        return response;
      } catch (error) {
        lastError = error;
        const latencyMs = Math.round(performance.now() - start);
        const status = extractHttpStatus(error);
        const retryable = isRetryableError(error);

        console.warn(
          `[Gemini][Warn] op=${operation} model=${model} attempt=${attempt + 1}/${
            maxRetriesPerModel + 1
          } latency=${latencyMs}ms status=${status ?? "ERR"} retryable=${retryable}`,
        );

        // Do not retry non-transient errors (e.g., 400 Bad Request, 401 Invalid Key)
        if (!retryable) {
          throw error;
        }

        if (attempt < maxRetriesPerModel) {
          const delayMs = computeBackoffMs(attempt, baseDelayMs);
          await sleep(delayMs);
        } else if (hasFallback) {
          console.warn(
            `[Gemini][Fallback] op=${operation} switching from ${model} -> ${models[mIdx + 1]}`,
          );
        }
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        `Gemini operation '${operation}' failed after retries and fallbacks`,
      );
}

export async function embedContentResilient(
  options: ResilientEmbedOptions,
): Promise<number[][]> {
  const {
    operation,
    model = "gemini-embedding-001",
    contents,
    config,
    timeoutMs = 8_000,
    maxRetries = 2,
    baseDelayMs = 400,
  } = options;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const start = performance.now();

    try {
      const response = await ai.models.embedContent({
        model,
        contents,
        config: {
          ...config,
          httpOptions: {
            ...config?.httpOptions,
            timeout: timeoutMs,
          },
        },
      });

      const latencyMs = Math.round(performance.now() - start);
      const vectors = (response.embeddings ?? []).map((e) => e.values ?? []);

      // Estimate input tokens (~4 chars/token) since embedContent omits usageMetadata
      const rawText = Array.isArray(contents) ? contents.join(" ") : contents;
      const approxPromptTokens = Math.ceil(rawText.length / 4);

      logTokenCost({
        operation,
        model,
        attempt: attempt + 1,
        latencyMs,
        promptTokens: approxPromptTokens,
        outputTokens: 0,
        totalTokens: approxPromptTokens,
      });

      return vectors;
    } catch (error) {
      lastError = error;
      if (!isRetryableError(error) || attempt === maxRetries) {
        throw error;
      }
      await sleep(computeBackoffMs(attempt, baseDelayMs));
    }
  }

  throw lastError;
}

export async function* generateContentStreamResilient(
  options: ResilientGenerateOptions,
): AsyncGenerator<string, void, unknown> {
  const {
    operation,
    models,
    contents,
    config,
    timeoutMs = 15_000,
    maxRetriesPerModel = 2,
    baseDelayMs = 600,
  } = options;

  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx]!;
    const hasFallback = mIdx < models.length - 1;

    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt += 1) {
      const start = performance.now();
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const mergedSignal = config?.abortSignal
        ? AbortSignal.any([config.abortSignal, timeoutSignal])
        : timeoutSignal;

      let yieldedAnyChunk = false;
      let lastUsage: GenerateContentResponse["usageMetadata"];

      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents,
          config: {
            ...config,
            abortSignal: mergedSignal,
          },
        });

        for await (const chunk of stream) {
          if (chunk.usageMetadata) {
            lastUsage = chunk.usageMetadata;
          }
          if (chunk.text) {
            yieldedAnyChunk = true;
            yield chunk.text;
          }
        }

        const latencyMs = Math.round(performance.now() - start);
        logTokenCost({
          operation,
          model,
          attempt: attempt + 1,
          latencyMs,
          promptTokens: lastUsage?.promptTokenCount ?? 0,
          outputTokens: lastUsage?.candidatesTokenCount ?? 0,
          totalTokens: lastUsage?.totalTokenCount ?? 0,
        });

        return;
      } catch (error) {
        lastError = error;
        const latencyMs = Math.round(performance.now() - start);
        const status = extractHttpStatus(error);
        const retryable = !yieldedAnyChunk && isRetryableError(error);

        console.warn(
          `[Gemini][StreamWarn] op=${operation} model=${model} attempt=${
            attempt + 1
          }/${maxRetriesPerModel + 1} latency=${latencyMs}ms status=${
            status ?? "ERR"
          } yielded=${yieldedAnyChunk} retryable=${retryable}`,
        );

        // Never retry once partial text has already streamed to the client
        if (!retryable) {
          throw error;
        }

        if (attempt < maxRetriesPerModel) {
          await sleep(computeBackoffMs(attempt, baseDelayMs));
        } else if (hasFallback) {
          console.warn(
            `[Gemini][StreamFallback] op=${operation} switching from ${model} -> ${models[mIdx + 1]}`,
          );
        }
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        `Gemini stream '${operation}' failed after retries and fallbacks`,
      );
}
