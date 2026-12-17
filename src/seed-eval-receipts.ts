import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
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
  paperColor?: string;
  inkColor?: string;
  rotateDeg?: number;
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
  {
    id: "rec_13",
    description: "Hard: tilted faded thermal receipt with discount",
    paperColor: "#efe9dc",
    inkColor: "#6e6a63",
    rotateDeg: -4,
    headerLines: [
      "MAMA'S KITCHEN & DINER",
      "Ticket #119 - Server: Sam",
      "04/02/2026 08:14 AM",
    ],
    bodyLines: [
      "Coffee Black                3.25",
      "Western Omelet             14.95",
      "Sub Toast Rye               1.50",
      "Pancake Short Stack        10.50",
      "Fresh Orange Juice          4.50",
      "Early Bird Discount        -3.00",
      "Blueberry Muffin            3.75",
    ],
    footerLines: ["Subtotal: 35.45", "Tax: 3.01", "TOTAL: $38.46"],
    expected: {
      merchant: "Mama's Kitchen & Diner",
      items: [
        { name: "Coffee Black", price: 3.25 },
        { name: "Western Omelet", price: 14.95 },
        { name: "Sub Toast Rye", price: 1.5 },
        { name: "Pancake Short Stack", price: 10.5 },
        { name: "Fresh Orange Juice", price: 4.5 },
        { name: "Early Bird Discount", price: -3.0 },
        { name: "Blueberry Muffin", price: 3.75 },
      ],
      total: 38.46,
    },
  },
  {
    id: "rec_14",
    description: "Hard: long 11-item Spanish supermarket receipt with coupons",
    paperColor: "#f7f5f0",
    inkColor: "#333333",
    rotateDeg: 3,
    headerLines: [
      "SUPERMERCADO EL SOL #42",
      "Av. Reforma 210 - Caja 03",
      "Ticket #99412",
    ],
    bodyLines: [
      "Pan de Trigo 400g           1.85",
      "Leche Entera 1L             2.40",
      "Café Molido 500g            4.60",
      "Aceite de Oliva 1L          8.50",
      "Arroz Integral 1kg          1.95",
      "Queso Manchego              6.40",
      "Manzanas Rojas 1kg          2.30",
      "Plátanos de Canarias        1.75",
      "Descuento Promo            -1.50",
      "Detergente Líquido          5.20",
      "Cupón Ahorro               -2.00",
    ],
    footerLines: ["Subtotal: 31.45", "IVA: 3.15", "TOTAL: $34.60"],
    expected: {
      merchant: "Supermercado El Sol",
      items: [
        { name: "Pan de Trigo 400g", price: 1.85 },
        { name: "Leche Entera 1L", price: 2.4 },
        { name: "Café Molido 500g", price: 4.6 },
        { name: "Aceite de Oliva 1L", price: 8.5 },
        { name: "Arroz Integral 1kg", price: 1.95 },
        { name: "Queso Manchego", price: 6.4 },
        { name: "Manzanas Rojas 1kg", price: 2.3 },
        { name: "Plátanos de Canarias", price: 1.75 },
        { name: "Descuento Promo", price: -1.5 },
        { name: "Detergente Líquido", price: 5.2 },
        { name: "Cupón Ahorro", price: -2.0 },
      ],
      total: 34.6,
    },
  },
  {
    id: "rec_15",
    description: "Hard: bilingual Japanese/English receipt with coupon",
    paperColor: "#f3f1ec",
    inkColor: "#444444",
    rotateDeg: -2,
    headerLines: [
      "KITCHEN TOKYO カレーハウス",
      "Shibuya-ku, Tokyo",
      "Receipt #7731",
    ],
    bodyLines: [
      "Katsu Curry カツカレー      12.50",
      "Cheese Topping チーズ        1.50",
      "Iced Coffee アイスコーヒー    3.50",
      "Salad Set サラダセット       2.20",
      "Lunch Discount ランチ割引   -1.00",
    ],
    footerLines: ["Subtotal: 18.70", "Tax: 1.87", "TOTAL: $20.57"],
    expected: {
      merchant: "Kitchen Tokyo",
      items: [
        { name: "Katsu Curry カツカレー", price: 12.5 },
        { name: "Cheese Topping チーズ", price: 1.5 },
        { name: "Iced Coffee アイスコーヒー", price: 3.5 },
        { name: "Salad Set サラダセット", price: 2.2 },
        { name: "Lunch Discount ランチ割引", price: -1.0 },
      ],
      total: 20.57,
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
  const width = 460;
  const height = 100 + allLines.length * lineHeight;
  const paperColor = spec.paperColor ?? "#ffffff";
  const inkColor = spec.inkColor ?? "#111111";
  const rotateDeg = spec.rotateDeg ?? 0;

  const textNodes = allLines
    .map((line, index) => {
      const y = 55 + index * lineHeight;
      const isBold =
        index === 0 ||
        line.startsWith("TOTAL") ||
        line.startsWith("GRAND") ||
        line.startsWith("BALANCE");
      return `<text x="34" y="${y}" font-family="Courier, monospace" font-size="16" font-weight="${
        isBold ? "bold" : "normal"
      }" fill="${inkColor}">${escapeXml(line)}</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect width="100%" height="100%" fill="${paperColor}" />
  <g transform="rotate(${rotateDeg} ${width / 2} ${height / 2})">
    ${textNodes}
  </g>
</svg>`;
}

async function discoverCustomHardCases(outDir: string): Promise<EvalCase[]> {
  const entries = await readdir(outDir);
  const customImages = entries
    .filter((f) => f.startsWith("hard_") && /\.(jpe?g|png)$/i.test(f))
    .sort();

  const customCases: EvalCase[] = [];

  for (const imageFile of customImages) {
    const ext = path.extname(imageFile);
    const baseName = path.basename(imageFile, ext);
    const expectedPath = path.join(outDir, `${baseName}.expected.json`);

    try {
      const rawExpected = await readFile(expectedPath, "utf8");
      const expected = JSON.parse(rawExpected) as Receipt;
      customCases.push({
        id: baseName,
        description: `Custom hard photo (${imageFile})`,
        imageFile,
        mimeType: /\.png$/i.test(ext) ? "image/png" : "image/jpeg",
        expected,
      });
    } catch {
      console.warn(
        `Skipping ${imageFile}: missing or invalid ${baseName}.expected.json`,
      );
    }
  }

  return customCases;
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

  const customHardCases = await discoverCustomHardCases(outDir);
  dataset.push(...customHardCases);

  await writeFile(
    path.join(outDir, "dataset.json"),
    JSON.stringify(dataset, null, 2),
    "utf8",
  );

  console.log(
    `Seeded ${dataset.length} receipt test cases (${customHardCases.length} custom hard photos) in ${outDir}`,
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  seedEvalDataset().catch((err) => {
    console.error("Failed to seed eval dataset:", err);
    process.exit(1);
  });
}
