import "dotenv/config";
import { GoogleGenAI, Type } from "@google/genai";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

const systemInstruction = `Extract the merchant name, purchased items with prices, and final total from the receipt.`;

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
    const response = await ai.models.generateContent({
      model,
      contents: sampleReceipt,
      config: {
        systemInstruction,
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
      throw new Error("Model returned an empty response");
    }

    const json = JSON.parse(response.text);
    console.log("json = ", json);
  } catch (error) {
    console.error("Structured extraction failed:", error);
    process.exitCode = 1;
  }
}

main();
