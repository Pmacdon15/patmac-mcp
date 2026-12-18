import * as Sentry from "@sentry/node";
import type { VercelRequest, VercelResponse } from "@vercel/node";

/*
 * Sentry for the Vercel functions: errors, tracing and logs.
 *
 * Nothing is sent unless SENTRY_DSN is set, so local dev and deployments
 * without the variable behave exactly as before.
 *
 * Import this module before anything else in each api/ handler so Sentry
 * is initialized before other modules (and global fetch) are used.
 */

const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.VERCEL_ENV || "development",
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    tracesSampleRate: parseSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE, 1.0),
    // Requests carry bearer tokens, OAuth codes and commit file contents,
    // and local variables hold GITHUB_TOKEN / VERCEL_TOKEN: collect none of it.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: scrubEvent,
  });
}

function parseSampleRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

const SENSITIVE_KEY = /authorization|cookie|token|secret|password|passphrase|code_verifier|^code$/i;

function scrubEvent<T extends Sentry.Event>(event: T): T {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    if (event.request.headers) {
      for (const key of Object.keys(event.request.headers)) {
        if (SENSITIVE_KEY.test(key)) delete event.request.headers[key];
      }
    }
    // Query strings can hold OAuth codes and state.
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split("?")[0];
  }
  return event;
}

export const sentryEnabled = Boolean(dsn);

type Handler = (req: VercelRequest, res: VercelResponse) => unknown | Promise<unknown>;

/**
 * Wraps a Vercel handler in a Sentry span, reports anything it throws
 * (and 5xx responses) and flushes before the function is frozen.
 */
export function withSentry(name: string, handler: Handler): Handler {
  if (!dsn) return handler;

  return async (req, res) => {
    const path = (req.url ?? "").split("?")[0];
    try {
      return await Sentry.withIsolationScope(() =>
        Sentry.startSpan(
          {
            name: `${req.method ?? "GET"} ${path || name}`,
            op: "http.server",
            forceTransaction: true,
            attributes: {
              "http.request.method": req.method ?? "GET",
              "url.path": path,
              "vercel.function": name,
            },
          },
          async (span) => {
            try {
              const result = await handler(req, res);
              span.setAttribute("http.response.status_code", res.statusCode);
              if (res.statusCode >= 500) {
                span.setStatus({ code: 2, message: "internal_error" });
              }
              return result;
            } catch (err) {
              span.setStatus({ code: 2, message: "internal_error" });
              Sentry.captureException(err, { tags: { "vercel.function": name } });
              throw err;
            }
          }
        )
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: "server_error", error_description: "Internal server error." });
      }
      return undefined;
    } finally {
      await Sentry.flush(2000);
    }
  };
}

/** Report a handled error (e.g. a failed MCP tool call) without throwing. */
export function captureError(err: unknown, context?: Record<string, string>): void {
  if (!dsn) return;
  Sentry.captureException(err, context ? { tags: context } : undefined);
}

export { Sentry };
