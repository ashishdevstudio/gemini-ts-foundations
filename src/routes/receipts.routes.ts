import { Hono, type Context } from "hono";
import { AppError, scanRequestSchema } from "../schemas/receipt.schemas";
import { extractReceipt } from "../services/vision.service";
import {
  getBudgetsSnapshot,
  logReceiptWithAgent,
} from "../services/budget-agent.service";

export const receiptsRoutes = new Hono();

// POST /api/receipts/scan
receiptsRoutes.post("/scan", async (c) => {
  try {
    const parsed = scanRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json(
        { error: "Invalid request", issues: parsed.error.issues },
        400,
      );
    }

    const receipt = await extractReceipt(parsed.data);
    return c.json({ receipt }, 200);
  } catch (error) {
    return handleError(c, error);
  }
});

// POST /api/receipts/process
receiptsRoutes.post("/process", async (c) => {
  try {
    const parsed = scanRequestSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json(
        { error: "Invalid request", issues: parsed.error.issues },
        400,
      );
    }

    const receipt = await extractReceipt(parsed.data);
    const summary = await logReceiptWithAgent(receipt);

    return c.json(
      {
        receipt,
        summary,
        budgets: getBudgetsSnapshot(),
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
});

function handleError(c: Context, error: unknown) {
  if (error instanceof AppError) {
    return c.json({ error: error.message }, error.statusCode);
  }
  console.error("Unexpected server error:", error);
  return c.json({ error: "Internal server error" }, 500);
}
