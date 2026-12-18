import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";

export function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  return Buffer.from(padded, "base64");
}

export function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function constantTimeEqual(a: string, b: string): boolean {
  // Hash both sides to fixed-length 32-byte digests so timingSafeEqual
  // never throws on length mismatch and does not leak secret length.
  return timingSafeEqual(sha256(a), sha256(b));
}

export function getBaseUrl(req: VercelRequest): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string" && protoHeader.trim()
      ? protoHeader.split(",")[0].trim()
      : "https";

  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host;
  const host =
    typeof hostHeader === "string" && hostHeader.trim()
      ? hostHeader.split(",")[0].trim()
      : "localhost";

  return `${proto}://${host}`;
}

export function setCorsHeaders(
  req: VercelRequest,
  res: VercelResponse,
  methods = "GET, POST, OPTIONS"
): void {
  const requestedHeaders = req.headers["access-control-request-headers"];
  const allowHeaders =
    typeof requestedHeaders === "string" && requestedHeaders.trim()
      ? requestedHeaders
      : "Authorization, Content-Type, Accept, Mcp-Session-Id";

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", methods);
  res.setHeader("Access-Control-Allow-Headers", allowHeaders);
  res.setHeader("Access-Control-Max-Age", "86400");
}

export interface SignedTokenPayload {
  typ: string;
  exp: number;
  [key: string]: unknown;
}

export function signToken(payload: SignedTokenPayload, secret: string): string {
  const data = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    createHmac("sha256", secret).update(data, "utf8").digest()
  );
  return `${data}.${sig}`;
}

export function verifyToken<T extends SignedTokenPayload>(
  token: string,
  secret: string,
  expectedType?: string
): T | null {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [data, sig] = parts;
  if (!data || !sig) {
    return null;
  }

  const expectedSig = base64UrlEncode(
    createHmac("sha256", secret).update(data, "utf8").digest()
  );
  if (!constantTimeEqual(sig, expectedSig)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlDecode(data).toString("utf8"));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") {
    return null;
  }

  const payload = parsed as T;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= now) {
    return null;
  }

  if (expectedType && payload.typ !== expectedType) {
    return null;
  }

  return payload;
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) {
    return false;
  }
  const computed = base64UrlEncode(
    createHash("sha256").update(verifier, "ascii").digest()
  );
  return constantTimeEqual(computed, challenge);
}

export async function readRawBody(req: VercelRequest): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function parseFlexibleBody(
  req: VercelRequest
): Promise<Record<string, string>> {
  const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
  const result: Record<string, string> = {};

  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") {
      const trimmed = req.body.trim();
      if (!trimmed) return result;
      if (contentType.includes("application/json") || trimmed.startsWith("{")) {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) {
          if (v !== undefined && v !== null) result[k] = String(v);
        }
        return result;
      }
      const params = new URLSearchParams(trimmed);
      for (const [k, v] of params.entries()) {
        result[k] = v;
      }
      return result;
    }

    if (Buffer.isBuffer(req.body)) {
      const raw = req.body.toString("utf8").trim();
      if (!raw) return result;
      if (contentType.includes("application/json") || raw.startsWith("{")) {
        const obj = JSON.parse(raw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) {
          if (v !== undefined && v !== null) result[k] = String(v);
        }
        return result;
      }
      const params = new URLSearchParams(raw);
      for (const [k, v] of params.entries()) {
        result[k] = v;
      }
      return result;
    }

    if (typeof req.body === "object") {
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) result[k] = String(v);
      }
      return result;
    }
  }

  const raw = (await readRawBody(req)).trim();
  if (!raw) return result;

  if (contentType.includes("application/json") || raw.startsWith("{")) {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== null) result[k] = String(v);
    }
    return result;
  }

  const params = new URLSearchParams(raw);
  for (const [k, v] of params.entries()) {
    result[k] = v;
  }
  return result;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
