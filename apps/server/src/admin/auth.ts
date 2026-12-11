import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Env } from "../env.js";

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function sessionSecret(env: Env): string {
  if (env.ADMIN_SESSION_SECRET) return env.ADMIN_SESSION_SECRET;
  return createHash("sha256").update(`techjumper:${env.ADMIN_PASSWORD ?? ""}`).digest("hex");
}

function base64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function sign(env: Env, payload: string): string {
  return createHmac("sha256", sessionSecret(env)).update(payload, "utf8").digest("base64url");
}

export function createAdminToken(env: Env, now = Date.now()): string {
  const payload = base64url(JSON.stringify({ exp: now + TOKEN_TTL_MS, iat: now }));
  return `${payload}.${sign(env, payload)}`;
}

export function verifyAdminToken(env: Env, token: string, now = Date.now()): boolean {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;
  const expected = sign(env, payload);
  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(signature, "utf8");
  if (expectedBuffer.length !== actualBuffer.length) return false;
  if (!timingSafeEqual(expectedBuffer, actualBuffer)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof parsed.exp === "number" && parsed.exp > now;
  } catch {
    return false;
  }
}

export function requireAdmin(env: Env) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!env.ADMIN_PASSWORD) {
      res.status(503).json({ error: "admin API disabled: ADMIN_PASSWORD is not set" });
      return;
    }
    const header = req.header("authorization") ?? "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match || !verifyAdminToken(env, match[1] ?? "")) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}

export function passwordMatches(env: Env, password: string): boolean {
  if (!env.ADMIN_PASSWORD) return false;
  const expected = Buffer.from(env.ADMIN_PASSWORD, "utf8");
  const actual = Buffer.from(password, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
