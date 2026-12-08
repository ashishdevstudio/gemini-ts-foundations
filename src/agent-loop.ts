import "dotenv/config";
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

const monthlyBudgets: Record<string, number> = {
  groceries: 350,
  dining: 150,
  transport: 100,
};

// Local tools
function getRemainingBudget(category: string) {
  const key = category.toLowerCase();
  return { category: key, remainingBudget: monthlyBudgets[key] ?? 0 };
}

function recordExpense(category: string, amount: number, merchant: string) {
  const key = category.toLowerCase();
  monthlyBudgets[key] = (monthlyBudgets[key] ?? 0) - amount;
  return {
    recorded: true,
    merchant,
    amount,
    newRemainingBudget: monthlyBudgets[key],
  };
}

// Tool declarations
const getRemainingBudgetDecl: FunctionDeclaration = {
  name: "getRemainingBudget",
  description: "Returns the remaining monthly budget in USD for a category.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      category: { type: Type.STRING },
    },
    required: ["category"],
  },
};

const recordExpenseDecl: FunctionDeclaration = {
  name: "recordExpense",
  description:
    "Deducts a spent amount from a category budget and returns the updated balance.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      category: {
        type: Type.STRING,
        description: "Expense category: groceries, dining, or transport.",
      },
      amount: {
        type: Type.NUMBER,
        description: "Amount spent in USD.",
      },
      merchant: {
        type: Type.STRING,
        description: "Store or vendor name.",
      },
    },
    required: ["category", "amount", "merchant"],
  },
};

// Dispatcher (Swift enum switch equivalent)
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

async function main() {
  const userPrompt =
    "I just spent $42 at Trader Joe's on groceries. Log it and check my groceries and dining budgets.";

  const history: Content[] = [{ role: "user", parts: [{ text: userPrompt }] }];

  try {
    for (let turn = 1; turn <= 5; turn++) {
      console.log(`--- Turn ${turn} ---`);

      const response = await ai.models.generateContent({
        model,
        contents: history,
        config: {
          tools: [
            {
              functionDeclarations: [getRemainingBudgetDecl, recordExpenseDecl],
            },
          ],
        },
      });

      const calls = response.functionCalls;

      if (!calls || calls.length === 0) {
        console.log("\nFinal Answer:\n", response.text);
        return;
      }

      // 1. Save the model's tool-call turn to conversation history
      const modelContent = response.candidates?.[0]?.content;
      if (modelContent) {
        history.push(modelContent);
      }

      // 2. Execute every tool Gemini requested in this turn
      const responseParts: Part[] = calls.map((call) => {
        const toolName = call.name ?? "";
        const toolArgs = (call.args ?? {}) as Record<string, unknown>;
        const result = executeTool(toolName, toolArgs);

        console.log(`Executed ${toolName}:`, toolArgs, "->", result);

        return {
          functionResponse: {
            name: toolName,
            response: result,
          },
        };
      });

      // 3. Send all tool results back together as a single user turn
      history.push({
        role: "user",
        parts: responseParts,
      });
    }

    console.warn("Reached max turns without a final response.");
  } catch (error) {
    console.error("Agent loop failed:", error);
    process.exitCode = 1;
  }
}

main();
