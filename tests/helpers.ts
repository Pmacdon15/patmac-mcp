import { Readable } from "node:stream";
import type { VercelRequest, VercelResponse } from "@vercel/node";

export interface MockRequestOptions {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  rawBody?: string;
}

export interface MockResponseState {
  statusCode: number;
  headers: Record<string, string | number | readonly string[]>;
  body: unknown;
  ended: boolean;
}

export function createMockReq(options: MockRequestOptions = {}): VercelRequest {
  const lowerHeaders: Record<string, string | string[] | undefined> = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    lowerHeaders[k.toLowerCase()] = v;
  }

  const stream = Readable.from(
    options.rawBody !== undefined ? [Buffer.from(options.rawBody, "utf8")] : []
  );

  return Object.assign(stream, {
    method: options.method ?? "GET",
    headers: lowerHeaders,
    query: options.query ?? {},
    cookies: {},
    body: options.body,
  }) as unknown as VercelRequest;
}

export function createMockRes(): {
  res: VercelResponse;
  state: MockResponseState;
} {
  const state: MockResponseState = {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
  };

  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader(name: string) {
      return state.headers[name.toLowerCase()];
    },
    json(payload: unknown) {
      state.body = payload;
      state.ended = true;
      return res;
    },
    send(payload: unknown) {
      state.body = payload;
      state.ended = true;
      return res;
    },
    end(payload?: unknown) {
      if (payload !== undefined) {
        state.body = payload;
      }
      state.ended = true;
      return res;
    },
  } as unknown as VercelResponse;

  return { res, state };
}

export function makeFetchResponse(
  body: unknown,
  init: { status?: number; statusText?: string; contentType?: string } = {}
): Response {
  const status = init.status ?? 200;
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    statusText: init.statusText ?? (status >= 200 && status < 300 ? "OK" : "Error"),
    headers: {
      "Content-Type": init.contentType ?? (typeof body === "string" ? "text/plain" : "application/json"),
    },
  });
}
