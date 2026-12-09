import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";

const app = new Hono();
const ai = new GoogleGenAI({});
const model = "gemini-3.5-flash-lite";

// 1. Incoming request contract (from SwiftUI URLSession)
const scanRequestSchema = z.object({
  imageBase64: z.string().min(1, "imageBase64 is required"),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

// 2. Outgoing response contract (decoded by Swift Codable)
const receiptSchema = z.object({
  merchant: z.string().min(1),
  items: z.array(
    z.object({
      name: z.string().min(1),
      price: z.number().positive(),
    }),
  ),
  total: z.number().positive(),
});

export type Receipt = z.infer<typeof receiptSchema>;

// Health check endpoint
app.get("/health", (c) => c.json({ status: "ok", model }));

// Receipt scanning endpoint
app.post("/api/receipts/scan", async (c) => {
  try {
    const rawBody = await c.req.json();
    const requestParsed = scanRequestSchema.safeParse(rawBody);

    if (!requestParsed.success) {
      return c.json(
        {
          error: "Invalid request payload",
          issues: requestParsed.error.issues,
        },
        400,
      );
    }

    const { imageBase64, mimeType } = requestParsed.data;

    const response = await ai.models.generateContent({
      model,
      contents: [
        { inlineData: { data: imageBase64, mimeType } },
        "Extract the merchant name, every purchased line item with price, and the final total from this receipt image.",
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
      return c.json({ error: "Empty response from Gemini" }, 502);
    }

    const receiptParsed = receiptSchema.safeParse(JSON.parse(response.text));
    if (!receiptParsed.success) {
      return c.json(
        {
          error: "Model output failed schema validation",
          issues: receiptParsed.error.issues,
        },
        502,
      );
    }

    // Integer-cent math guard (avoids JS floating-point precision bugs)
    const itemsCents = receiptParsed.data.items.reduce(
      (sum, item) => sum + Math.round(item.price * 100),
      0,
    );
    const totalCents = Math.round(receiptParsed.data.total * 100);

    if (itemsCents > totalCents) {
      return c.json(
        {
          error: "Receipt math mismatch",
          details: `Items sum (${(itemsCents / 100).toFixed(2)}) exceeds total (${(totalCents / 100).toFixed(2)})`,
        },
        422,
      );
    }

    const receipt: Receipt = receiptParsed.data;
    return c.json({ receipt }, 200);
  } catch (error) {
    console.error("Scan endpoint error:", error);
    return c.json({ error: "Internal server error" }, 500);
  }
});

const port = 3000;
console.log(`Server running at http://localhost:${port}`);
serve({ fetch: app.fetch, port });
