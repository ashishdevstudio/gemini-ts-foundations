import { z } from "zod";
import type { ContentfulStatusCode } from "hono/utils/http-status";

// 1. Incoming request contract (from SwiftUI URLSession)
export const scanRequestSchema = z.object({
  imageBase64: z.string().min(1, "imageBase64 is required"),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

// 2. Outgoing receipt contract (decoded by Swift Codable)
export const receiptSchema = z.object({
  merchant: z.string().min(1),
  items: z.array(
    z.object({
      name: z.string().min(1),
      price: z.number().refine((val) => val !== 0, {
        message: "Item price cannot be zero",
      }),
    }),
  ),
  total: z.number().positive(),
});

// Compile-time TypeScript types derived from Zod
export type ScanRequest = z.infer<typeof scanRequestSchema>;
export type Receipt = z.infer<typeof receiptSchema>;

// Typed domain error carrying the exact HTTP status code to return
export class AppError extends Error {
  constructor(
    public readonly statusCode: ContentfulStatusCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

// Append to src/schemas/receipt.schemas.ts

export const askRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Question must be at least 3 characters long"),
});

export type AskRequest = z.infer<typeof askRequestSchema>;
