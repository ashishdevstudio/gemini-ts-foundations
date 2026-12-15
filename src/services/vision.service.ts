import { GoogleGenAI, Type } from "@google/genai";
import {
  AppError,
  receiptSchema,
  type Receipt,
  type ScanRequest,
} from "../schemas/receipt.schemas";

const ai = new GoogleGenAI({});
const MODEL = "gemini-3.5-flash-lite";

export async function extractReceipt(input: ScanRequest): Promise<Receipt> {
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      { inlineData: { data: input.imageBase64, mimeType: input.mimeType } },
      "Extract the merchant name, every purchased line item with price, and the final total from this receipt image. Include discounts or coupons as line items with a negative price (e.g., -2.00).",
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
    throw new AppError(502, "Empty response from Gemini Vision");
  }

  const parsed = receiptSchema.safeParse(JSON.parse(response.text));
  if (!parsed.success) {
    throw new AppError(502, "Model output failed receipt schema validation");
  }

  // Integer-cent math guard
  const itemsCents = parsed.data.items.reduce(
    (sum, item) => sum + Math.round(item.price * 100),
    0,
  );
  const totalCents = Math.round(parsed.data.total * 100);

  if (itemsCents > totalCents) {
    throw new AppError(422, "Receipt line items exceed total");
  }

  return parsed.data;
}
