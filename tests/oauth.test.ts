import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  constantTimeEqual,
  escapeHtml,
  getBaseUrl,
  parseFlexibleBody,
  setCorsHeaders,
  sha256,
  signToken,
  verifyPkceS256,
  verifyToken,
} from "../lib/oauth.js";
import { createMockReq, createMockRes } from "./helpers.js";

const SECRET = "super-secret-test-key";

describe("lib/oauth", () => {
  it("encodes and decodes base64url strings and buffers cleanly", () => {
    const original = "hello+world/foo=bar 🌍";
    const encoded = base64UrlEncode(original);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(base64UrlDecode(encoded).toString("utf8")).toBe(original);

    const buf = Buffer.from([0, 255, 128, 1]);
    expect(base64UrlDecode(base64UrlEncode(buf))).toEqual(buf);
  });

  it("hashes with sha256 and compares strings in constant time", () => {
    expect(sha256("abc")).toHaveLength(32);
    expect(constantTimeEqual("same-token", "same-token")).toBe(true);
    expect(constantTimeEqual("same-token", "diff-token")).toBe(false);
    expect(constantTimeEqual("short", "much-longer-token")).toBe(false);
  });

  it("signs and verifies valid HMAC-SHA256 tokens", () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const token = signToken({ typ: "access", exp, scope: "github:commit" }, SECRET);

    const verified = verifyToken(token, SECRET, "access");
    expect(verified).toMatchObject({ typ: "access", exp, scope: "github:commit" });
  });

  it("rejects malformed, tampered, wrong-secret, expired, and wrong-type tokens", () => {
    const now = Math.floor(Date.now() / 1000);
    const valid = signToken({ typ: "access", exp: now + 60 }, SECRET);
    const [data, sig] = valid.split(".");

    expect(verifyToken("no-dot", SECRET)).toBeNull();
    expect(verifyToken(".", SECRET)).toBeNull();
    expect(verifyToken(`${data}.${sig}x`, SECRET)).toBeNull();
    expect(verifyToken(valid, "wrong-secret")).toBeNull();
    expect(verifyToken(valid, SECRET, "refresh")).toBeNull();

    const expired = signToken({ typ: "access", exp: now - 1 }, SECRET);
    expect(verifyToken(expired, SECRET, "access")).toBeNull();

    const nonJsonToken = signToken({ typ: "access", exp: now + 60 }, SECRET);
    const badData = base64UrlEncode("not-json");
    expect(verifyToken(`${badData}.${nonJsonToken.split(".")[1]}`, SECRET)).toBeNull();
  });

  it("verifies PKCE S256 challenges", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = base64UrlEncode(
      createHash("sha256").update(verifier, "ascii").digest()
    );

    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256("wrong-verifier", challenge)).toBe(false);
    expect(verifyPkceS256("", challenge)).toBe(false);
    expect(verifyPkceS256(verifier, "")).toBe(false);
  });

  it("derives base URL from forwarded headers or host", () => {
    expect(
      getBaseUrl(
        createMockReq({
          headers: { "x-forwarded-proto": "https, http", "x-forwarded-host": "gh-mcp.patmac.ca" },
        })
      )
    ).toBe("https://gh-mcp.patmac.ca");

    expect(getBaseUrl(createMockReq({ headers: { host: "localhost:3000" } }))).toBe(
      "https://localhost:3000"
    );
    expect(getBaseUrl(createMockReq())).toBe("https://localhost");
  });

  it("sets CORS headers and echoes access-control-request-headers", () => {
    const req = createMockReq({
      headers: { "access-control-request-headers": "Authorization, X-Custom" },
    });
    const { res, state } = createMockRes();
    setCorsHeaders(req, res, "POST, OPTIONS");

    expect(state.headers["access-control-allow-origin"]).toBe("*");
    expect(state.headers["access-control-allow-methods"]).toBe("POST, OPTIONS");
    expect(state.headers["access-control-allow-headers"]).toBe("Authorization, X-Custom");
  });

  it("parses JSON, form-urlencoded, Buffer, object, and raw stream bodies", async () => {
    expect(
      await parseFlexibleBody(
        createMockReq({
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ grant_type: "authorization_code", code: "abc" }),
        })
      )
    ).toEqual({ grant_type: "authorization_code", code: "abc" });

    expect(
      await parseFlexibleBody(
        createMockReq({
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "grant_type=refresh_token&refresh_token=xyz",
        })
      )
    ).toEqual({ grant_type: "refresh_token", refresh_token: "xyz" });

    expect(
      await parseFlexibleBody(
        createMockReq({
          headers: { "content-type": "application/json" },
          body: Buffer.from(JSON.stringify({ a: 1 })),
        })
      )
    ).toEqual({ a: "1" });

    expect(
      await parseFlexibleBody(
        createMockReq({ body: { key: "val", skip: null } })
      )
    ).toEqual({ key: "val" });

    expect(
      await parseFlexibleBody(
        createMockReq({
          headers: { "content-type": "application/x-www-form-urlencoded" },
          rawBody: "foo=bar&baz=1",
        })
      )
    ).toEqual({ foo: "bar", baz: "1" });

    expect(await parseFlexibleBody(createMockReq({ rawBody: "" }))).toEqual({});
  });

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>"a"&'b'</script>`)).toBe(
      "&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;"
    );
  });
});
