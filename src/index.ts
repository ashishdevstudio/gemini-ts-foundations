import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

async function main() {
  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: "Explain what a token is in an LLM, in 3 sentences.",
    });
    console.log(response.text ?? "No text returned");
    console.log(response.usageMetadata ?? "no Metadata");
  } catch (error) {
    console.error("Gemini request failed: ", error);
    process.exitCode = 1;
  }
}

main();
