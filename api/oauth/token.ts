import { withSentry } from "../../lib/sentry.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  parseFlexibleBody,
  setCorsHeaders,
  signToken,
  verifyPkceS256,
  verifyToken,
  type SignedTokenPayload,
} from "../../lib/oauth.js";

const ACCESS_TOKEN_TTL_SECONDS = 86400; // 1 day
const REFRESH_TOKEN_TTL_SECONDS = 31536000; // 1 year
const DEFAULT_SCOPE = "github:commit offline_access";

interface AuthCodePayload extends SignedTokenPayload {
  typ: "code";
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  scope: string;
}

interface RefreshTokenPayload extends SignedTokenPayload {
  typ: "refresh";
  client_id: string;
  scope: string;
}

async function handler(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(req, res, "POST, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const secret = process.env.MCP_AUTH_TOKEN;
  if (!secret) {
    return res.status(500).json({
      error: "server_error",
      error_description: "MCP_AUTH_TOKEN is not configured.",
    });
  }

  let body: Record<string, string>;
  try {
    body = await parseFlexibleBody(req);
  } catch {
    return res.status(400).json({
      error: "invalid_request",
      error_description: "Could not parse token request body.",
    });
  }

  const grantType = body.grant_type;
  const now = Math.floor(Date.now() / 1000);

  if (grantType === "authorization_code") {
    const code = body.code ?? "";
    if (!code) {
      return res.status(400).json({
        error: "invalid_request",
        error_description: "Missing authorization code.",
      });
    }

    const payload = verifyToken<AuthCodePayload>(code, secret, "code");
    if (!payload) {
      return res.status(400).json({
        error: "invalid_grant",
        error_description: "Invalid or expired authorization code.",
      });
    }

    if (body.redirect_uri && payload.redirect_uri && body.redirect_uri !== payload.redirect_uri) {
      return res.status(400).json({
        error: "invalid_grant",
        error_description: "redirect_uri mismatch.",
      });
    }

    if (payload.code_challenge) {
      if ((payload.code_challenge_method || "S256") !== "S256") {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "Only S256 PKCE code_challenge_method is supported.",
        });
      }
      const codeVerifier = body.code_verifier ?? "";
      if (!verifyPkceS256(codeVerifier, payload.code_challenge)) {
        return res.status(400).json({
          error: "invalid_grant",
          error_description: "PKCE code_verifier validation failed.",
        });
      }
    }

    const scope = payload.scope || DEFAULT_SCOPE;
    const accessToken = signToken(
      {
        typ: "access",
        client_id: payload.client_id,
        scope,
        exp: now + ACCESS_TOKEN_TTL_SECONDS,
      },
      secret
    );
    const refreshToken = signToken(
      {
        typ: "refresh",
        client_id: payload.client_id,
        scope,
        exp: now + REFRESH_TOKEN_TTL_SECONDS,
      },
      secret
    );

    return res.status(200).json({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope,
    });
  }

  if (grantType === "refresh_token") {
    const incomingRefresh = body.refresh_token ?? "";
    if (!incomingRefresh) {
      return res.status(400).json({
        error: "invalid_request",
        error_description: "Missing refresh_token.",
      });
    }

    const payload = verifyToken<RefreshTokenPayload>(incomingRefresh, secret, "refresh");
    if (!payload) {
      return res.status(400).json({
        error: "invalid_grant",
        error_description: "Invalid or expired refresh_token.",
      });
    }

    const scope = payload.scope || DEFAULT_SCOPE;
    const accessToken = signToken(
      {
        typ: "access",
        client_id: payload.client_id,
        scope,
        exp: now + ACCESS_TOKEN_TTL_SECONDS,
      },
      secret
    );

    // Return the same stateless refresh_token so concurrent refreshes never revoke the grant.
    return res.status(200).json({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: incomingRefresh,
      scope,
    });
  }

  return res.status(400).json({
    error: "unsupported_grant_type",
    error_description: "Supported grant types are authorization_code and refresh_token.",
  });
}

export default withSentry("oauth/token", handler);
