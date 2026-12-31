import * as Sentry from '@sentry/node'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { after } from 'next/server'

/*
 * Sentry for the Vercel functions: errors, tracing and logs.
 *
 * Nothing is sent unless SENTRY_DSN is set, so local dev and deployments
 * without the variable behave exactly as before.
 *
 * Import this module before anything else in each server/ handler so Sentry
 * is initialized before other modules (and global fetch) are used.
 */

/** How long a flush may wait for Sentry's ingest after a response. */
export const FLUSH_TIMEOUT_MS = 2000

const dsn = process.env.SENTRY_DSN?.trim()

if (dsn) {
	Sentry.init({
		dsn,
		environment:
			process.env.SENTRY_ENVIRONMENT ||
			process.env.VERCEL_ENV ||
			'development',
		release: process.env.VERCEL_GIT_COMMIT_SHA,
		tracesSampleRate: parseSampleRate(
			process.env.SENTRY_TRACES_SAMPLE_RATE,
			1.0,
		),
		// Requests carry bearer tokens, OAuth codes and commit file contents,
		// and local variables hold users' GitHub, Google and Vercel tokens: collect none of it.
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
		integrations: [
			Sentry.httpIntegration({
				// withSentry already makes one transaction per handled request.
				// Sentry's own incoming-request spans doubled every MCP call and
				// also traced Vercel's internal /_vercel/ping health checks
				// (2,855 of them in 14 days, more than all MCP calls together).
				disableIncomingRequestSpans: true,
				// Release-health sessions mean nothing for short-lived functions.
				sessions: false,
			}),
		],
	})
}

function parseSampleRate(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw.trim() === '') return fallback
	const value = Number(raw)
	return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback
}

const SENSITIVE_KEY =
	/authorization|cookie|token|secret|password|passphrase|code_verifier|^code$/i

function scrubEvent<T extends Sentry.Event>(event: T): T {
	if (event.request) {
		delete event.request.cookies
		delete event.request.data
		if (event.request.headers) {
			for (const key of Object.keys(event.request.headers)) {
				if (SENSITIVE_KEY.test(key)) delete event.request.headers[key]
			}
		}
		// Query strings can hold OAuth codes and state.
		delete event.request.query_string
		if (event.request.url)
			event.request.url = event.request.url.split('?')[0]
	}
	return event
}

export const sentryEnabled = Boolean(dsn)

type Handler<Extra extends unknown[] = []> = (
	req: VercelRequest,
	res: VercelResponse,
	...extra: Extra
) => unknown | Promise<unknown>

/**
 * Sends what Sentry has queued without holding up the response.
 *
 * Inside a Next.js request the flush runs through `after()`, which Vercel
 * keeps alive (waitUntil) until it finishes, so the client gets its answer
 * straight away instead of waiting up to FLUSH_TIMEOUT_MS on Sentry's
 * ingest. Outside a request scope (tests, scripts) it flushes inline. A
 * flush never throws.
 */
export function flushAfterResponse(): Promise<void> {
	const flush = () =>
		Sentry.flush(FLUSH_TIMEOUT_MS).then(
			() => undefined,
			() => undefined,
		)
	try {
		after(flush)
		return Promise.resolve()
	} catch {
		return flush()
	}
}

/**
 * Wraps a Vercel handler in a Sentry span, reports anything it throws
 * (and 5xx responses) and flushes once the response is sent.
 */
export function withSentry<Extra extends unknown[] = []>(
	name: string,
	handler: Handler<Extra>,
): Handler<Extra> {
	if (!dsn) return handler

	return async (req, res, ...extra) => {
		const path = (req.url ?? '').split('?')[0]
		try {
			return await Sentry.withIsolationScope(() =>
				Sentry.startSpan(
					{
						name: `${req.method ?? 'GET'} ${path || name}`,
						op: 'http.server',
						forceTransaction: true,
						attributes: {
							'http.request.method': req.method ?? 'GET',
							'url.path': path,
							'vercel.function': name,
						},
					},
					async (span) => {
						try {
							const result = await handler(req, res, ...extra)
							span.setAttribute(
								'http.response.status_code',
								res.statusCode,
							)
							if (res.statusCode >= 500) {
								span.setStatus({
									code: 2,
									message: 'internal_error',
								})
							}
							return result
						} catch (err) {
							span.setStatus({
								code: 2,
								message: 'internal_error',
							})
							Sentry.captureException(err, {
								tags: { 'vercel.function': name },
							})
							throw err
						}
					},
				),
			)
		} catch (_err) {
			if (!res.headersSent) {
				res.status(500).json({
					error: 'server_error',
					error_description: 'Internal server error.',
				})
			}
			return undefined
		} finally {
			await flushAfterResponse()
		}
	}
}

/** Report a handled error (e.g. a failed MCP tool call) without throwing. */
export function captureError(
	err: unknown,
	context?: Record<string, string>,
): void {
	if (!dsn) return
	Sentry.captureException(err, context ? { tags: context } : undefined)
}

export { Sentry }
