import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  AppError,
  askRequestSchema,
  scanRequestSchema,
} from "../schemas/receipt.schemas";
import { extractReceipt } from "../services/vision.service";
import {
  getBudgetsSnapshot,
  logReceiptWithAgent,
} from "../services/budget-agent.service";
import { askReceipts, indexReceipt } from "../services/rag.service";
import { streamSSE } from "hono/streaming";
import { askReceiptsStream } from "../services/rag.service";

export const receiptsRoutes = new Hono();

function handleError(c: any, error: unknown) {
  if (error instanceof AppError) {
    return c.json(
      { error: error.message },
      error.statusCode as ContentfulStatusCode,
    );
  }
  console.error("Unexpected route error:", error);
  return c.json({ error: "Internal server error" }, 500);
}

receiptsRoutes.post("/scan", async (c) => {
  try {
    const body = await c.req.json();
    const parsed = scanRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? "Invalid request",
      );
    }

    const receipt = await extractReceipt(parsed.data);
    return c.json({ receipt }, 200);
  } catch (error) {
    return handleError(c, error);
  }
});

receiptsRoutes.post("/process", async (c) => {
  try {
    const body = await c.req.json();
    const parsed = scanRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? "Invalid request",
      );
    }

    const receipt = await extractReceipt(parsed.data);
    const agentMessage = await logReceiptWithAgent(receipt);
    const receiptId = await indexReceipt(receipt);

    return c.json(
      {
        receiptId,
        receipt,
        summary: agentMessage,
        budgets: getBudgetsSnapshot(),
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
});

receiptsRoutes.post("/ask", async (c) => {
  try {
    const body = await c.req.json();
    const parsed = askRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues[0]?.message ?? "Invalid question",
      );
    }

    const result = await askReceipts(parsed.data.question);
    return c.json(result, 200);
  } catch (error) {
    return handleError(c, error);
  }
});

receiptsRoutes.post("/ask/stream", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = askRequestSchema.safeParse(body);

  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request body" },
      400,
    );
  }

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => {
      abortController.abort();
    });

    try {
      for await (const event of askReceiptsStream(parsed.data.question, {
        abortSignal: abortController.signal,
      })) {
        if (event.type === "sources") {
          await stream.writeSSE({
            event: "sources",
            data: JSON.stringify({ sources: event.sources }),
          });
        } else if (event.type === "chunk") {
          await stream.writeSSE({
            event: "chunk",
            data: JSON.stringify({ text: event.text }),
          });
        } else if (event.type === "done") {
          await stream.writeSSE({
            event: "done",
            data: "[DONE]",
          });
        }
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Streaming failed";
      await stream.writeSSE({
        event: "error",
        data: JSON.stringify({ error: message }),
      });
    }
  });
});
