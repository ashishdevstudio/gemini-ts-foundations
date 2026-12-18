import { Type } from "@google/genai";
import { generateContentResilient } from "../lib/gemini-client";
import {
  AppError,
  receiptSchema,
  type Receipt,
  type ScanRequest,
} from "../schemas/receipt.schemas";

const EXTRACTION_PROMPT = [
  "Extract the merchant name, every purchased line item with price, and the final grand total paid.",
  "Include discounts or coupons as line items with a negative price (e.g., -2.00).",
  "For `total`, read the final printed amount payable at the bottom of the receipt (e.g., TOTAL, TOTAL A PAGAR, IMPORTE TOTAL, BALANCE DUE), including any tax, VAT, IVA, or tip.",
  "Do not calculate `total` by summing the extracted line items, and do not return the pre-tax subtotal.",
].join(" ");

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
    total: {
      type: Type.NUMBER,
      description:
        "Final printed grand total payable at the bottom of the receipt (tax/VAT/IVA/tip included, after discounts). Never the pre-tax subtotal or sum of items.",
    },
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
