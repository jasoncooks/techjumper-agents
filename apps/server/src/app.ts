import { existsSync } from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import { adminRouter } from "./admin/routes.js";
import { connectRouter } from "./connect/routes.js";
import { inboundEmailRouter } from "./webhooks/inbound-email.js";
import { twilioWebhookRouter } from "./webhooks/twilio.js";
import type { ServerDeps } from "./engine/types.js";

function adminDist(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "apps/admin/dist"),
    path.resolve(process.cwd(), "../../apps/admin/dist"),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return null;
}

export function createApp(deps: ServerDeps): Express {
  const app = express();
  app.disable("x-powered-by");

  const health = (_req: express.Request, res: express.Response) => {
    res.json({ ok: true, service: "techjumper-agents" });
  };

  app.get("/healthz", health);
  app.get("/api/health", health);

  app.use("/twilio", twilioWebhookRouter(deps));
  app.use("/inbound/email", inboundEmailRouter(deps));
  app.use(connectRouter(deps));
  app.use("/api/admin", adminRouter(deps));

  const dist = adminDist();
  if (dist) {
    app.use("/admin", express.static(dist));
    app.get(["/admin", "/admin/*"], (_req, res) => {
      res.sendFile(path.join(dist, "index.html"));
    });
  } else {
    app.get("/admin", (_req, res) => {
      res.status(503).type("text/plain").send("Admin app is not built. Run pnpm build.");
    });
  }

  app.get("/", (_req, res) => {
    if (dist) {
      res.redirect("/admin");
      return;
    }
    res.json({ service: "TechJumper Agents", health: "/api/health" });
  });

  app.use((req, res) => {
    res.status(404).json({ error: `not found: ${req.method} ${req.path}` });
  });

  return app;
}
