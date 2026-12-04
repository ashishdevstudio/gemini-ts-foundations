import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

const systemInstruction = `You are a strict receipt parser. Extract ONLY the item names and their prices as a bulleted list (e.g., "- Item Name: $0.00"). Do not include greetings, totals, taxes, or any extra commentary.`;

const sampleReceipt = `
TRADER JOE'S #142
12/04/2026 14:32
ORGANIC BANANAS        1.99
ALMOND MILK UNSWEET    3.49
SOURDOUGH BREAD        4.99
SUBTOTAL              10.47
TAX (8.25%)            0.86
TOTAL                 11.33
THANK YOU FOR SHOPPING!
`;

async function main() {
  try {
    const response = await ai.models.generateContentStream({
      model: model,
      contents: sampleReceipt,
      config: {
        systemInstruction: systemInstruction,
      },
    });
    for await (const chunk of response) {
      process.stdout.write(chunk.text ?? "");
    }
    console.log();
  } catch (error) {
    console.error("Gemini request failed: ", error);
    process.exitCode = 1;
  }
}

main();
