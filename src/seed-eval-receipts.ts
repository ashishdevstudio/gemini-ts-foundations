import { execFile } from "node:child_process";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Receipt } from "./schemas/receipt.schemas";

const execFileAsync = promisify(execFile);

export interface EvalCase {
  id: string;
  description: string;
  imageFile: string;
  mimeType: "image/jpeg" | "image/png";
  expected: Receipt;
}

interface SyntheticReceiptSpec {
  id: string;
  description: string;
  headerLines: string[];
  bodyLines: string[];
  footerLines: string[];
  expected: Receipt;
}

const SYNTHETIC_SPECS: SyntheticReceiptSpec[] = [
  {
    id: "rec_02",
    description: "Coffee shop with tax and tip",
    headerLines: [
      "BLUE BOTTLE COFFEE",
      "315 Linden St, San Francisco",
      "Order #408 - 03/14/2026",
    ],
    bodyLines: [
      "1x Gibraltar Coffee         4.50",
      "1x Almond Croissant         5.25",
      "1x Matcha Latte             6.00",
    ],
    footerLines: [
      "Subtotal: 15.75",
      "Sales Tax: 1.36",
      "Tip: 2.00",
      "TOTAL: $19.11",
    ],
    expected: {
      merchant: "Blue Bottle Coffee",
      items: [
        { name: "Gibraltar Coffee", price: 4.5 },
        { name: "Almond Croissant", price: 5.25 },
        { name: "Matcha Latte", price: 6.0 },
      ],
      total: 19.11,
    },
  },
  {
    id: "rec_03",
    description: "Grocery receipt with multi-item produce",
    headerLines: [
      "TRADER JOE'S #142",
      "555 9th St, Oakland CA",
      "Cashier: M. Chen",
    ],
    bodyLines: [
      "Organic Bananas             1.99",
      "Sourdough Boule             4.49",
      "Avocados Hass 4ct           5.99",
      "Extra Virgin Olive Oil      9.99",
      "Greek Yogurt Plain          3.79",
    ],
    footerLines: ["ITEMS: 5", "TAX: 0.00", "BALANCE DUE: $26.25"],
    expected: {
      merchant: "Trader Joe's",
      items: [
        { name: "Organic Bananas", price: 1.99 },
        { name: "Sourdough Boule", price: 4.49 },
        { name: "Avocados Hass 4ct", price: 5.99 },
        { name: "Extra Virgin Olive Oil", price: 9.99 },
        { name: "Greek Yogurt Plain", price: 3.79 },
      ],
      total: 26.25,
    },
  },
  {
    id: "rec_04",
    description: "Pharmacy receipt with coupon discount",
    headerLines: [
      "CVS PHARMACY #8821",
      "1020 Market Street",
      "ExtraCare Member #9910",
    ],
    bodyLines: [
      "Ibuprofen 200mg 100ct      11.49",
      "Band-Aid Flexible 30ct      4.79",
      "ExtraCare Coupon           -2.00",
    ],
    footerLines: ["Subtotal: 14.28", "Tax 8.5%: 1.21", "TOTAL PAID: $15.49"],
    expected: {
      merchant: "CVS Pharmacy",
      items: [
        { name: "Ibuprofen 200mg 100ct", price: 11.49 },
        { name: "Band-Aid Flexible 30ct", price: 4.79 },
        { name: "ExtraCare Coupon", price: -2.0 },
      ],
      total: 15.49,
    },
  },
  {
    id: "rec_05",
    description: "Hardware store supplies",
    headerLines: ["ACE HARDWARE", "740 Valencia St", "Invoice #A-77219"],
    bodyLines: [
      "Wood Screws 1lb Box         8.99",
      "Painter's Tape 2in          6.49",
      "9in Roller Frame            7.99",
      "LED Bulbs 4-Pack           12.99",
    ],
    footerLines: ["Subtotal: 36.46", "CA Tax: 3.14", "TOTAL: $39.60"],
    expected: {
      merchant: "Ace Hardware",
      items: [
        { name: "Wood Screws 1lb Box", price: 8.99 },
        { name: "Painter's Tape 2in", price: 6.49 },
        { name: "9in Roller Frame", price: 7.99 },
        { name: "LED Bulbs 4-Pack", price: 12.99 },
      ],
      total: 39.6,
    },
  },
  {
    id: "rec_06",
    description: "Fuel station receipt",
    headerLines: [
      "SHELL SERVICE STATION",
      "Pump #04 - Regular Unleaded",
      "Auth #883920",
    ],
    bodyLines: [
      "Unleaded Fuel 11.42 Gal    46.82",
      "Car Wash Basic              8.00",
    ],
    footerLines: ["Tax Included", "TOTAL CHARGE: $54.82"],
    expected: {
      merchant: "Shell Service Station",
      items: [
        { name: "Unleaded Fuel 11.42 Gal", price: 46.82 },
        { name: "Car Wash Basic", price: 8.0 },
      ],
      total: 54.82,
    },
  },
  {
    id: "rec_07",
    description: "Dinner restaurant bill with gratuity",
    headerLines: ["OSTERIA BELLA", "Table 12 - Server: Elena", "Guests: 2"],
    bodyLines: [
      "Margherita Pizza           18.00",
      "Rigatoni Bolognese         22.50",
      "Tiramisu                   10.00",
    ],
    footerLines: [
      "Food Total: 50.50",
      "Tax: 4.42",
      "Gratuity: 10.00",
      "GRAND TOTAL: $64.92",
    ],
    expected: {
      merchant: "Osteria Bella",
      items: [
        { name: "Margherita Pizza", price: 18.0 },
        { name: "Rigatoni Bolognese", price: 22.5 },
        { name: "Tiramisu", price: 10.0 },
      ],
      total: 64.92,
    },
  },
  {
    id: "rec_08",
    description: "Bookstore purchase",
    headerLines: [
      "CITY LIGHTS BOOKSELLERS",
      "261 Columbus Ave",
      "Thank you for reading!",
    ],
    bodyLines: [
      "Designing Data-Intensive   44.99",
      "Clean Architecture         34.50",
    ],
    footerLines: ["Subtotal: 79.49", "Tax: 6.86", "TOTAL: $86.35"],
    expected: {
      merchant: "City Lights Booksellers",
      items: [
        { name: "Designing Data-Intensive", price: 44.99 },
        { name: "Clean Architecture", price: 34.5 },
      ],
      total: 86.35,
    },
  },
  {
    id: "rec_09",
    description: "Electronics cables and adapter",
    headerLines: ["BEST BUY #0419", "1717 Harrison St", "Reg 03 Trans 9012"],
    bodyLines: [
      "USB-C Braided Cable 6ft    19.99",
      "65W GaN Wall Charger       39.99",
      "HDMI 2.1 Cable             14.99",
    ],
    footerLines: ["Subtotal: 74.97", "Sales Tax: 6.47", "TOTAL: $81.44"],
    expected: {
      merchant: "Best Buy",
      items: [
        { name: "USB-C Braided Cable 6ft", price: 19.99 },
        { name: "65W GaN Wall Charger", price: 39.99 },
        { name: "HDMI 2.1 Cable", price: 14.99 },
      ],
      total: 81.44,
    },
  },
  {
    id: "rec_10",
    description: "Transit / commuter pass reload",
    headerLines: [
      "METRO TRANSIT KIOSK",
      "Station: Civic Center",
      "Card #4410-8821",
    ],
    bodyLines: [
      "Monthly Clipper Pass       81.00",
      "New Card Fee                3.00",
    ],
    footerLines: ["Tax: 0.00", "TOTAL PAID: $84.00"],
    expected: {
      merchant: "Metro Transit Kiosk",
      items: [
        { name: "Monthly Clipper Pass", price: 81.0 },
        { name: "New Card Fee", price: 3.0 },
      ],
      total: 84.0,
    },
  },
  {
    id: "rec_11",
    description: "Bakery single-item receipt",
    headerLines: ["TARTINE BAKERY", "600 Guerrero St", "Ticket #89"],
    bodyLines: ["Country Loaf               12.50"],
    footerLines: ["Tax: 0.00", "TOTAL: $12.50"],
    expected: {
      merchant: "Tartine Bakery",
      items: [{ name: "Country Loaf", price: 12.5 }],
      total: 12.5,
    },
  },
  {
    id: "rec_12",
    description: "Pet supply store with tax",
    headerLines: ["PETCO ANIMAL SUPPLIES", "Store #1104", "Rewards ID: 551290"],
    bodyLines: [
      "Grain-Free Dog Kibble 5lb  24.99",
      "Squeaky Rope Toy            7.49",
      "Dental Chews 12pk          11.99",
    ],
    footerLines: ["Subtotal: 44.47", "Tax: 3.84", "TOTAL: $48.31"],
    expected: {
      merchant: "Petco Animal Supplies",
      items: [
        { name: "Grain-Free Dog Kibble 5lb", price: 24.99 },
        { name: "Squeaky Rope Toy", price: 7.49 },
        { name: "Dental Chews 12pk", price: 11.99 },
      ],
      total: 48.31,
    },
  },
];

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function buildReceiptSvg(spec: SyntheticReceiptSpec): string {
  const allLines = [
    ...spec.headerLines,
    "------------------------------------",
    ...spec.bodyLines,
    "------------------------------------",
    ...spec.footerLines,
  ];

  const lineHeight = 26;
  const height = 80 + allLines.length * lineHeight;

  const textNodes = allLines
    .map((line, index) => {
      const y = 50 + index * lineHeight;
      const isBold =
        index === 0 ||
        line.startsWith("TOTAL") ||
        line.startsWith("GRAND") ||
        line.startsWith("BALANCE");
      return `<text x="28" y="${y}" font-family="Courier, monospace" font-size="16" font-weight="${
        isBold ? "bold" : "normal"
      }" fill="#111111">${escapeXml(line)}</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="${height}">
  <rect width="100%" height="100%" fill="#ffffff" />
  ${textNodes}
</svg>`;
}

export async function seedEvalDataset() {
  const outDir = path.resolve("test-data/receipts");
  await mkdir(outDir, { recursive: true });

  const dataset: EvalCase[] = [
    {
      id: "rec_01",
      description: "Real repair shop receipt (sample-receipt.jpg)",
      imageFile: "rec_01.jpg",
      mimeType: "image/jpeg",
      expected: {
        merchant: "East Repair Inc.",
        items: [
          { name: "Front and rear brake cables", price: 100.0 },
          { name: "New set of pedal arms", price: 30.0 },
          { name: "Labor 3hrs", price: 15.0 },
        ],
        total: 154.06,
      },
    },
  ];

  await copyFile(
    path.resolve("sample-receipt.jpg"),
    path.join(outDir, "rec_01.jpg"),
  );

  for (const spec of SYNTHETIC_SPECS) {
    const svgPath = path.join(outDir, `${spec.id}.svg`);
    const generatedPngPath = path.join(outDir, `${spec.id}.svg.png`);
    const finalPngPath = path.join(outDir, `${spec.id}.png`);

    await writeFile(svgPath, buildReceiptSvg(spec), "utf8");
    await execFileAsync("qlmanage", ["-t", "-s", "800", "-o", outDir, svgPath]);
    await copyFile(generatedPngPath, finalPngPath);
    await rm(svgPath, { force: true });
    await rm(generatedPngPath, { force: true });

    dataset.push({
      id: spec.id,
      description: spec.description,
      imageFile: `${spec.id}.png`,
      mimeType: "image/png",
      expected: spec.expected,
    });
  }

  await writeFile(
    path.join(outDir, "dataset.json"),
    JSON.stringify(dataset, null, 2),
    "utf8",
  );

  console.log(`Seeded ${dataset.length} receipt test cases in ${outDir}`);
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  seedEvalDataset().catch((err) => {
    console.error("Failed to seed eval dataset:", err);
    process.exit(1);
  });
}
