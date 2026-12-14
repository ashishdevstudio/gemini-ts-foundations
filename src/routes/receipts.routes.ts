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
