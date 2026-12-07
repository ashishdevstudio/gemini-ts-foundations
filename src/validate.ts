import "dotenv/config";
import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";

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

const receiptItem = z.object({
  name: z.string().min(1),
  price: z.number().positive(),
});

const receiptSchema = z.object({
  merchant: z.string().min(1),
  items: z.array(receiptItem),
  total: z.number().positive(),
});

export type Receipt = z.infer<typeof receiptSchema>;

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

    const parsed = receiptSchema.safeParse(JSON.parse(response.text));
    if (!parsed.success) {
      console.error("Schema validation failed:", parsed.error.issues);
      process.exitCode = 1;
      return;
    }

    const itemsSum = parsed.data.items.reduce(
      (sum, item) => sum + item.price,
      0,
    );
    if (itemsSum > parsed.data.total) {
      throw new Error(
        `Item sum (${itemsSum}) exceeds receipt total (${parsed.data.total})`,
      );
    }

    const receipt: Receipt = parsed.data;
    console.log("Validated receipt:", receipt);
  } catch (error) {
    console.error("Structured extraction failed:", error);
    process.exitCode = 1;
  }
}

main();
