import {
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";
import { generateContentResilient } from "../lib/gemini-client";
import { AppError, type Receipt } from "../schemas/receipt.schemas";

// Private module state (not exported directly—accessed via helper functions)
const monthlyBudgets: Record<string, number> = {
  groceries: 350,
  dining: 150,
  transport: 250,
};

export function getBudgetsSnapshot(): Record<string, number> {
  return { ...monthlyBudgets };
}

function getRemainingBudget(category: string) {
  const key = category.toLowerCase();
  return { category: key, remainingBudget: monthlyBudgets[key] ?? 0 };
}

function recordExpense(category: string, amount: number, merchant: string) {
  const key = category.toLowerCase();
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
      throw new AppError(500, `Unknown tool requested: ${name}`);
  }
}

export async function logReceiptWithAgent(receipt: Receipt): Promise<string> {
  const prompt = `A user scanned this receipt: ${JSON.stringify(receipt)}.
Choose the best matching budget category (groceries, dining, or transport), log the expense using recordExpense, and give a brief 1-2 sentence confirmation with the updated budget balance.`;

  const history: Content[] = [{ role: "user", parts: [{ text: prompt }] }];

  for (let turn = 1; turn <= 5; turn++) {
    const response = await generateContentResilient({
      operation: `budget.logReceipt.turn${turn}`,
      models: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
      timeoutMs: 10_000,
      contents: history,
      config: {
        temperature: 0.2,
        tools: [{ functionDeclarations: budgetTools }],
      },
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

      return { functionResponse: { name: toolName, response: result } };
    });

    history.push({ role: "user", parts: responseParts });
  }

  throw new AppError(502, "Agent exceeded maximum reasoning turns");
}
