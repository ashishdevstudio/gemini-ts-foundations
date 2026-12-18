import { execFile } from "node:child_process";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { EvalCase } from "./seed-eval-receipts";

const execFileAsync = promisify(execFile);

interface HeldOutSpec extends Omit<EvalCase, "imageFile" | "mimeType"> {
  currency: string;
  lines: Array<{ label: string; amount: string }>;
  footerLines: Array<{ label: string; amount: string; bold?: boolean }>;
  note?: string;
}

const HELD_OUT_SPECS: HeldOutSpec[] = [
  {
    id: "ho_01",
    description: "Café receipt with subtotal, 18% tip, and grand total",
    currency: "$",
    expected: {
      merchant: "Harbor Bean Roasters",
      items: [
        { name: "Flat White Oat", price: 5.75 },
        { name: "Almond Croissant", price: 4.5 },
        { name: "Cold Brew Growler", price: 14.0 },
      ],
      total: 30.69,
    },
    lines: [
      { label: "Flat White Oat", amount: "$5.75" },
      { label: "Almond Croissant", amount: "$4.50" },
      { label: "Cold Brew Growler", amount: "$14.00" },
    ],
    footerLines: [
      { label: "Subtotal", amount: "$24.25" },
      { label: "Sales Tax (8.5%)", amount: "$2.06" },
      { label: "Tip (18%)", amount: "$4.38" },
      { label: "TOTAL CHARGED", amount: "$30.69", bold: true },
    ],
  },
  {
    id: "ho_02",
    description: "Grocery receipt with loyalty discount and bottle deposit",
    currency: "$",
    expected: {
      merchant: "Meadowbrook Market",
      items: [
        { name: "Sourdough Boule", price: 6.49 },
        { name: "Greek Yogurt 32oz", price: 5.99 },
        { name: "Sparkling Water 12pk", price: 7.49 },
        { name: "Member Savings", price: -2.0 },
        { name: "Bottle Deposit", price: 0.6 },
      ],
      total: 18.57,
    },
    lines: [
      { label: "Sourdough Boule", amount: "$6.49" },
      { label: "Greek Yogurt 32oz", amount: "$5.99" },
      { label: "Sparkling Water 12pk", amount: "$7.49" },
      { label: "Member Savings", amount: "-$2.00" },
      { label: "Bottle Deposit", amount: "$0.60" },
    ],
    footerLines: [
      { label: "Tax", amount: "$0.00" },
      { label: "BALANCE DUE", amount: "$18.57", bold: true },
    ],
  },
  {
    id: "ho_03",
    description: "UK pharmacy receipt with 20% VAT already included",
    currency: "£",
    expected: {
      merchant: "Northgate Pharmacy",
      items: [
        { name: "Ibuprofen 200mg", price: 3.25 },
        { name: "Vitamin D3 Spray", price: 8.99 },
        { name: "Thermal Patches", price: 6.5 },
      ],
      total: 18.74,
    },
    lines: [
      { label: "Ibuprofen 200mg", amount: "£3.25" },
      { label: "Vitamin D3 Spray", amount: "£8.99" },
      { label: "Thermal Patches", amount: "£6.50" },
    ],
    footerLines: [
      { label: "Net (ex VAT)", amount: "£15.62" },
      { label: "VAT 20%", amount: "£3.12" },
      { label: "TOTAL TO PAY", amount: "£18.74", bold: true },
    ],
    note: "All prices include VAT where applicable.",
  },
  {
    id: "ho_04",
    description: "German bakery receipt with 7% MwSt added at bottom",
    currency: "€",
    expected: {
      merchant: "Bäckerei Lindenhof",
      items: [
        { name: "Laugenbrezel x2", price: 2.8 },
        { name: "Dinkelbrot 750g", price: 4.5 },
        { name: "Kaffee Crema", price: 3.2 },
      ],
      total: 11.24,
    },
    lines: [
      { label: "Laugenbrezel x2", amount: "2.80 €" },
      { label: "Dinkelbrot 750g", amount: "4.50 €" },
      { label: "Kaffee Crema", amount: "3.20 €" },
    ],
    footerLines: [
      { label: "Zwischensumme", amount: "10.50 €" },
      { label: "MwSt 7%", amount: "0.74 €" },
      { label: "SUMME EUR", amount: "11.24 €", bold: true },
    ],
  },
  {
    id: "ho_05",
    description: "Hardware store receipt with two negative promo lines and tax",
    currency: "$",
    expected: {
      merchant: "Oakridge Hardware",
      items: [
        { name: "LED Floodlight Bulb", price: 14.98 },
        { name: "Painter Tape 2in", price: 6.47 },
        { name: "Utility Knife", price: 9.99 },
        { name: "Hex Key Set", price: 12.5 },
        { name: "Bundle Discount", price: -3.5 },
        { name: "Instant Rebate", price: -2.0 },
      ],
      total: 41.52,
    },
    lines: [
      { label: "LED Floodlight Bulb", amount: "$14.98" },
      { label: "Painter Tape 2in", amount: "$6.47" },
      { label: "Utility Knife", amount: "$9.99" },
      { label: "Hex Key Set", amount: "$12.50" },
      { label: "Bundle Discount", amount: "-$3.50" },
      { label: "Instant Rebate", amount: "-$2.00" },
    ],
    footerLines: [
      { label: "Subtotal", amount: "$38.44" },
      { label: "Sales Tax (8%)", amount: "$3.08" },
      { label: "TOTAL", amount: "$41.52", bold: true },
    ],
  },
  {
    id: "ho_06",
    description: "Indian diner receipt with CGST/SGST and service charge",
    currency: "₹",
    expected: {
      merchant: "Saffron Spice Kitchen",
      items: [
        { name: "Paneer Tikka", price: 280 },
        { name: "Garlic Naan x2", price: 110 },
        { name: "Dal Tadka", price: 210 },
        { name: "Masala Chaas", price: 60 },
      ],
      total: 726,
    },
    lines: [
      { label: "Paneer Tikka", amount: "₹280.00" },
      { label: "Garlic Naan x2", amount: "₹110.00" },
      { label: "Dal Tadka", amount: "₹210.00" },
      { label: "Masala Chaas", amount: "₹60.00" },
    ],
    footerLines: [
      { label: "Subtotal", amount: "₹660.00" },
      { label: "CGST (2.5%)", amount: "₹16.50" },
      { label: "SGST (2.5%)", amount: "₹16.50" },
      { label: "Service Charge (5%)", amount: "₹33.00" },
      { label: "GRAND TOTAL", amount: "₹726.00", bold: true },
    ],
  },
  {
    id: "ho_07",
    description: "Long 8-item French bistro/market receipt with coupon and TVA",
    currency: "€",
    expected: {
      merchant: "Marché Saint-Paul",
      items: [
        { name: "Baguette Tradition", price: 1.3 },
        { name: "Camembert AOP", price: 3.9 },
        { name: "Beurre Demi-Sel", price: 2.85 },
        { name: "Tomates Cerises", price: 3.4 },
        { name: "Eau Gazeuse 1L", price: 1.2 },
        { name: "Yaourt Nature x4", price: 2.6 },
        { name: "Confiture Fraise", price: 4.15 },
        { name: "Bon de Réduction", price: -1.5 },
      ],
      total: 18.88,
    },
    lines: [
      { label: "Baguette Tradition", amount: "1.30 €" },
      { label: "Camembert AOP", amount: "3.90 €" },
      { label: "Beurre Demi-Sel", amount: "2.85 €" },
      { label: "Tomates Cerises", amount: "3.40 €" },
      { label: "Eau Gazeuse 1L", amount: "1.20 €" },
      { label: "Yaourt Nature x4", amount: "2.60 €" },
      { label: "Confiture Fraise", amount: "4.15 €" },
      { label: "Bon de Réduction", amount: "-1.50 €" },
    ],
    footerLines: [
      { label: "Sous-total HT", amount: "17.90 €" },
      { label: "TVA (5.5%)", amount: "0.98 €" },
      { label: "TOTAL À PAYER", amount: "18.88 €", bold: true },
    ],
  },
];

function buildReceiptHtml(spec: HeldOutSpec): string {
  const itemRows = spec.lines
    .map(
      (line) =>
        `<div class="row"><span>${line.label}</span><span>${line.amount}</span></div>`,
    )
    .join("\n");

  const footerRows = spec.footerLines
    .map(
      (line) =>
        `<div class="row ${line.bold ? "total" : ""}"><span>${line.label}</span><span>${line.amount}</span></div>`,
    )
    .join("\n");

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body {
      margin: 0;
      padding: 32px;
      background: #f3f3f3;
      font-family: "Courier New", Courier, monospace;
      display: flex;
      justify-content: center;
    }
    .receipt {
      width: 340px;
      background: #fff;
      padding: 24px 20px;
      border: 1px dashed #bdbdbd;
      color: #111;
    }
    .merchant {
      text-align: center;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.5px;
      margin-bottom: 12px;
      text-transform: uppercase;
    }
    .divider {
      border-top: 1px dashed #555;
      margin: 10px 0;
    }
    .row {
      display: flex;
      justify-content: space-between;
      font-size: 13px;
      line-height: 1.5;
    }
    .total {
      font-size: 15px;
      font-weight: 700;
      margin-top: 4px;
    }
    .note {
      margin-top: 12px;
      font-size: 11px;
      text-align: center;
      color: #444;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="merchant">${spec.expected.merchant}</div>
    <div class="divider"></div>
    ${itemRows}
    <div class="divider"></div>
    ${footerRows}
    ${spec.note ? `<div class="note">${spec.note}</div>` : ""}
  </div>
</body>
</html>`;
}

async function main() {
  const outDir = path.resolve("test-data/held-out");
  await mkdir(outDir, { recursive: true });

  const dataset: EvalCase[] = [];

  for (const spec of HELD_OUT_SPECS) {
    const htmlFile = path.join(outDir, `${spec.id}.html`);
    const renderedPng = path.join(outDir, `${spec.id}.html.png`);
    const finalPng = path.join(outDir, `${spec.id}.png`);

    await writeFile(htmlFile, buildReceiptHtml(spec), "utf8");
    await execFileAsync("qlmanage", [
      "-t",
      "-s",
      "1024",
      "-o",
      outDir,
      htmlFile,
    ]);
    await rename(renderedPng, finalPng);
    await unlink(htmlFile);

    dataset.push({
      id: spec.id,
      description: spec.description,
      imageFile: `${spec.id}.png`,
      mimeType: "image/png",
      expected: spec.expected,
    });

    console.log(`Generated ${spec.id}.png (${spec.expected.merchant})`);
  }

  await writeFile(
    path.join(outDir, "dataset.json"),
    JSON.stringify(dataset, null, 2),
    "utf8",
  );
  console.log(
    `\nSaved ${dataset.length} held-out cases to ${outDir}/dataset.json`,
  );
}

main().catch((err) => {
  console.error("Failed to seed held-out receipts:", err);
  process.exit(1);
});
