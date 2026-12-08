import "dotenv/config";
import { GoogleGenAI, Type, type FunctionDeclaration } from "@google/genai";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

// 1. Your local backend data & function (Gemini never runs this directly)
const monthlyBudgets: Record<string, number> = {
  groceries: 350,
  dining: 150,
  transport: 100,
};

function getRemainingBudget(category: string): number {
  const key = category.toLowerCase();
  return monthlyBudgets[key] ?? 0;
}

// 2. Tool contract exposed to Gemini (like a Swift protocol signature)
const getRemainingBudgetDeclaration: FunctionDeclaration = {
  name: "getRemainingBudget",
  description:
    "Returns the remaining monthly budget in USD for a specific expense category (groceries, dining, or transport).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      category: {
        type: Type.STRING,
        description:
          "The expense category to check, e.g. groceries, dining, transport.",
      },
    },
    required: ["category"],
  },
};

async function main() {
  const userPrompt =
    "I just spent $42 at Trader Joe's on groceries. How much of my monthly groceries budget is left?";

  // const userPrompt = "What is the capital of France?";

  try {
    // TURN 1: Send user prompt + tool definitions
    const firstResponse = await ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        tools: [{ functionDeclarations: [getRemainingBudgetDeclaration] }],
      },
    });

    const call = firstResponse.functionCalls?.[0];

    // If Gemini didn't need any tool, print its direct answer and stop
    if (!call) {
      console.log("Direct answer:", firstResponse.text ?? "No response");
      return;
    }

    console.log("1. Gemini requested tool:", call.name, call.args);

    // Execute your real TypeScript function locally
    const args = call.args as { category: string };
    const currentRemaining = getRemainingBudget(args.category);
    console.log("2. Local DB returned:", currentRemaining);

    // TURN 2: Send conversation history + tool output back to Gemini
    const modelToolCallContent = firstResponse.candidates?.[0]?.content;
    if (!modelToolCallContent) {
      throw new Error("Missing model content from first turn");
    }

    const finalResponse = await ai.models.generateContent({
      model,
      contents: [
        { role: "user", parts: [{ text: userPrompt }] },
        modelToolCallContent,
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                name: call.name ?? "getRemainingBudget",
                response: { remainingBudget: currentRemaining },
              },
            },
          ],
        },
      ],
      config: {
        tools: [{ functionDeclarations: [getRemainingBudgetDeclaration] }],
      },
    });

    console.log("3. Final answer:", finalResponse.text);
  } catch (error) {
    console.error("Tool execution failed:", error);
    process.exitCode = 1;
  }
}

main();
