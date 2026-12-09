import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";
import { z } from "zod";

const app = new Hono();
const ai = new GoogleGenAI({});
const model = "gemini-3.5-flash-lite";

// --- 1. SCHEMAS (API Contracts) ---

const scanRequestSchema = z.object({
  imageBase64: z.string().min(1, "imageBase64 is required"),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

const receiptSchema = z.object({
  merchant: z.string().min(1),
  items: z.array(
    z.object({
      name: z.string().min(1),
      price: z.number().positive(),
    }),
  ),
  total: z.number().positive(),
});

export type Receipt = z.infer<typeof receiptSchema>;

// --- 2. IN-MEMORY BUDGET STATE & LOCAL TOOLS ---

const monthlyBudgets: Record<string, number> = {
  groceries: 350,
  dining: 150,
  transport: 250,
};

function getRemainingBudget(category: string) {
  const key = category.toLowerCase();
  return { category: key, remainingBudget: monthlyBudgets[key] ?? 0 };
}

function recordExpense(category: string, amount: number, merchant: string) {
  const key = category.toLowerCase();
  // Integer-cent subtraction avoids floating-point drift (e.g., 250 - 154.06 = 95.94)
  const currentCents = Math.round((monthlyBudgets[key] ?? 0) * 100);
  const amountCents = Math.round(amount * 100);
  monthlyBudgets[key] = (currentCents - amountCents) / 100;

  return {
    recorded: true,
    category: key,
    merchant,
    amount,
    newRemainingBudget: monthlyBudgets[key],
  };
}

const budgetTools: FunctionDeclaration[] = [
  {
    name: "getRemainingBudget",
    description: "Returns the remaining monthly budget in USD for a category.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: "Expense category: groceries, dining, or transport.",
        },
      },
      required: ["category"],
    },
  },
  {
    name: "recordExpense",
    description:
      "Categorizes and deducts a receipt total from a monthly budget (groceries, dining, or transport).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description:
            "Best matching category: groceries, dining, or transport.",
        },
        amount: {
          type: Type.NUMBER,
          description: "Total amount spent in USD.",
        },
        merchant: { type: Type.STRING, description: "Merchant or store name." },
      },
      required: ["category", "amount", "merchant"],
    },
  },
];

function executeTool(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "getRemainingBudget":
      return getRemainingBudget(args.category as string);
    case "recordExpense":
      return recordExpense(
        args.category as string,
        args.amount as number,
        args.merchant as string,
      );
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// --- 3. STAGE 1 HELPER: VISION EXTRACTION ---

async function extractReceipt(
  imageBase64: string,
  mimeType: "image/jpeg" | "image/png" | "image/webp",
): Promise<Receipt> {
  const response = await ai.models.generateContent({
    model,
    contents: [
      { inlineData: { data: imageBase64, mimeType } },
      "Extract the merchant name, every purchased line item with price, and the final total from this receipt image.",
    ],
    config: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          merchant: { type: Type.STRING },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                price: { type: Type.NUMBER },
              },
              required: ["name", "price"],
            },
          },
          total: { type: Type.NUMBER },
        },
        required: ["merchant", "items", "total"],
      },
    },
  });

  if (!response.text) {
    throw new Error("EMPTY_MODEL_RESPONSE");
  }

  const parsed = receiptSchema.safeParse(JSON.parse(response.text));
  if (!parsed.success) {
    throw new Error("SCHEMA_VALIDATION_FAILED");
  }

  const itemsCents = parsed.data.items.reduce(
    (sum, item) => sum + Math.round(item.price * 100),
    0,
  );
  const totalCents = Math.round(parsed.data.total * 100);

  if (itemsCents > totalCents) {
    throw new Error("RECEIPT_MATH_MISMATCH");
  }

  return parsed.data;
}

// --- 4. STAGE 2 HELPER: BUDGET AGENT LOOP ---

async function logReceiptWithAgent(receipt: Receipt): Promise<string> {
  const prompt = `A user scanned this receipt: ${JSON.stringify(receipt)}. 
Choose the best matching budget category (groceries, dining, or transport), log the expense using recordExpense, and give a brief 1-2 sentence confirmation with the updated budget balance.`;

  const history: Content[] = [{ role: "user", parts: [{ text: prompt }] }];

  for (let turn = 1; turn <= 5; turn++) {
    const response = await ai.models.generateContent({
      model,
      contents: history,
      config: { tools: [{ functionDeclarations: budgetTools }] },
    });

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      return response.text ?? "Expense recorded.";
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) history.push(modelContent);

    const responseParts: Part[] = calls.map((call) => {
      const toolName = call.name ?? "";
      const toolArgs = (call.args ?? {}) as Record<string, unknown>;
      const result = executeTool(toolName, toolArgs);
      console.log(`[Agent Turn ${turn}] ${toolName}:`, toolArgs, "->", result);

      return {
        functionResponse: { name: toolName, response: result },
      };
    });

    history.push({ role: "user", parts: responseParts });
  }

  throw new Error("AGENT_MAX_TURNS_EXCEEDED");
}

// --- 5. HTTP ROUTES ---

app.get("/health", (c) => c.json({ status: "ok", budgets: monthlyBudgets }));

// Original scan-only endpoint
app.post("/api/receipts/scan", async (c) => {
  try {
    const parsedReq = scanRequestSchema.safeParse(await c.req.json());
    if (!parsedReq.success) {
      return c.json(
        { error: "Invalid request", issues: parsedReq.error.issues },
        400,
      );
    }

    const receipt = await extractReceipt(
      parsedReq.data.imageBase64,
      parsedReq.data.mimeType,
    );
    return c.json({ receipt }, 200);
  } catch (error) {
    return handleRouteError(c, error);
  }
});

// Unified end-to-end endpoint: Scan Receipt + Auto-Log to Budget
app.post("/api/receipts/process", async (c) => {
  try {
    const parsedReq = scanRequestSchema.safeParse(await c.req.json());
    if (!parsedReq.success) {
      return c.json(
        { error: "Invalid request", issues: parsedReq.error.issues },
        400,
      );
    }

    // Stage 1: Pixels -> Validated Receipt
    const receipt = await extractReceipt(
      parsedReq.data.imageBase64,
      parsedReq.data.mimeType,
    );

    // Stage 2: Validated Receipt -> Agentic Budget Deduction
    const summary = await logReceiptWithAgent(receipt);

    return c.json(
      {
        receipt,
        summary,
        budgets: monthlyBudgets,
      },
      200,
    );
  } catch (error) {
    return handleRouteError(c, error);
  }
});

// Centralized error mapper (similar to mapping Swift Error enums to HTTP status codes)
function handleRouteError(c: any, error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown error";
  if (message === "RECEIPT_MATH_MISMATCH") {
    return c.json({ error: "Receipt line items exceed total" }, 422);
  }
  if (
    message === "EMPTY_MODEL_RESPONSE" ||
    message === "SCHEMA_VALIDATION_FAILED"
  ) {
    return c.json(
      { error: "Upstream AI validation failed", details: message },
      502,
    );
  }
  console.error("Server error:", error);
  return c.json({ error: "Internal server error" }, 500);
}

const port = 3000;
console.log(`Server running at http://localhost:${port}`);
serve({ fetch: app.fetch, port });
