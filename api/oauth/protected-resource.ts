import { withSentry } from "../../lib/sentry.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getBaseUrl, setCorsHeaders } from "../../lib/oauth.js";

function handler(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(req, res, "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, OPTIONS");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const baseUrl = getBaseUrl(req);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=300");

  return res.status(200).json({
    resource: `${baseUrl}/api/mcp`,
    authorization_servers: [baseUrl],
    bearer_methods_supported: ["header"],
    scopes_supported: ["github:commit", "offline_access"],
  });
}

export default withSentry("oauth/protected-resource", handler);
