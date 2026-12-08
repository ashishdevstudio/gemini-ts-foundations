import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";

const model = "gemini-3.5-flash-lite";
const ai = new GoogleGenAI({});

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

// Helper: Convert a local file into a Gemini inlineData part (like Swift Data -> base64EncodedString)
function fileToGenerativePart(filePath: string, mimeType: string) {
  const fileBuffer = fs.readFileSync(filePath);
  return {
    inlineData: {
      data: fileBuffer.toString("base64"),
      mimeType,
    },
  };
}

async function main() {
  try {
    const imagePath = path.resolve("sample-receipt.jpg");
    if (!fs.existsSync(imagePath)) {
      throw new Error(
        `Missing ${imagePath}. Drop any receipt photo into the project root as sample-receipt.jpg`,
      );
    }

    const imagePart = fileToGenerativePart(imagePath, "image/jpeg");

    const response = await ai.models.generateContent({
      model,
      // Pass both the image part and text instruction in contents
      contents: [
        imagePart,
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
      throw new Error("Model returned an empty response");
    }

    const parsed = receiptSchema.safeParse(JSON.parse(response.text));
    if (!parsed.success) {
      console.error("Schema validation failed:", parsed.error.issues);
      process.exitCode = 1;
      return;
    }

    const receipt: Receipt = parsed.data;
    console.log("Extracted receipt from image:", receipt);
  } catch (error) {
    console.error("Vision extraction failed:", error);
    process.exitCode = 1;
  }
}

main();
