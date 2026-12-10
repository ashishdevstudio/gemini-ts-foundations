import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { receiptsRoutes } from "./routes/receipts.routes";
import { getBudgetsSnapshot } from "./services/budget-agent.service";

const app = new Hono();

app.get("/health", (c) =>
  c.json({ status: "ok", budgets: getBudgetsSnapshot() }),
);

// Mount all receipt endpoints under /api/receipts
app.route("/api/receipts", receiptsRoutes);

const port = 3000;
console.log(`Server running at http://localhost:${port}`);
serve({ fetch: app.fetch, port });
