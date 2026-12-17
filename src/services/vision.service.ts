import { Type } from "@google/genai";
import { generateContentResilient } from "../lib/gemini-client";
import {
  AppError,
  receiptSchema,
  type Receipt,
  type ScanRequest,
} from "../schemas/receipt.schemas";

const EXTRACTION_PROMPT =
  "Extract the merchant name, every purchased line item with price, and the final grand total paid (including any tax, VAT, IVA, or tip—never the pre-tax subtotal). Include discounts or coupons as line items with a negative price (e.g., -2.00).";

const receiptResponseJsonSchema = {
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
};

export async function extractReceipt(input: ScanRequest): Promise<Receipt> {
  const response = await generateContentResilient({
    operation: "vision.extractReceipt",
    models: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
    timeoutMs: 15_000,
    maxRetriesPerModel: 2,
    contents: [
      { inlineData: { data: input.imageBase64, mimeType: input.mimeType } },
      EXTRACTION_PROMPT,
    ],
    config: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: receiptResponseJsonSchema,
    },
  });

  if (!response.text) {
    throw new AppError(502, "Empty response from Gemini Vision");
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(response.text);
  } catch {
    throw new AppError(502, "Malformed JSON returned from Gemini Vision");
  }

  const parsed = receiptSchema.safeParse(rawJson);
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
