import type { VercelRequest, VercelResponse } from '@vercel/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sentryMock = vi.hoisted(() => {
	const span = { setAttribute: vi.fn(), setStatus: vi.fn() }
	return {
		span,
		init: vi.fn(),
		captureException: vi.fn(),
		flush: vi.fn(async () => true),
		withIsolationScope: vi.fn((cb: () => unknown) => cb()),
		startSpan: vi.fn((_opts: unknown, cb: (s: typeof span) => unknown) =>
			cb(span),
		),
		logger: { warn: vi.fn() },
		httpIntegration: vi.fn((opts: unknown) => ({ name: 'Http', opts })),
	}
})

// next/server's after() throws outside a Next.js request scope, as it does
// in tests by default; individual tests make it queue the task instead.
const nextMock = vi.hoisted(() => ({
	after: vi.fn((_task: () => unknown): void => {
		throw new Error('`after` was called outside a request scope.')
	}),
}))

vi.mock('@sentry/node', () => sentryMock)
vi.mock('next/server', () => nextMock)

type SentryModule = typeof import('../lib/sentry')

async function loadSentry(
	env: Record<string, string | undefined>,
): Promise<SentryModule> {
	for (const [k, v] of Object.entries(env)) {
		if (v === undefined) delete process.env[k]
		else process.env[k] = v
	}
	vi.resetModules()
	return import('../lib/sentry')
}

function mockRes() {
	const res = {
		statusCode: 200,
		headersSent: false,
		body: undefined as unknown,
		status(code: number) {
			res.statusCode = code
			return res
		},
		json(payload: unknown) {
			res.body = payload
			res.headersSent = true
			return res
		},
	}
	return res
}

const req = (url = '/api/mcp?code=abc') =>
	({ method: 'POST', url }) as unknown as VercelRequest

describe('lib/sentry', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		vi.clearAllMocks()
	})

	afterEach(() => {
		process.env = { ...originalEnv }
	})

	describe('without SENTRY_DSN', () => {
		it('does not init and passes handlers and errors through untouched', async () => {
			const mod = await loadSentry({ SENTRY_DSN: undefined })
			const handler = vi.fn()
			expect(mod.sentryEnabled).toBe(false)
			expect(mod.withSentry('mcp', handler)).toBe(handler)
			mod.captureError(new Error('x'))
			expect(sentryMock.init).not.toHaveBeenCalled()
			expect(sentryMock.captureException).not.toHaveBeenCalled()
		})
	})

	describe('with SENTRY_DSN', () => {
		const DSN = 'https://key@o1.ingest.sentry.io/1'

		it('inits with data collection disabled and env-derived settings', async () => {
			const mod = await loadSentry({
				SENTRY_DSN: ` ${DSN} `,
				SENTRY_ENVIRONMENT: undefined,
				VERCEL_ENV: 'preview',
				VERCEL_GIT_COMMIT_SHA: 'abc123',
				SENTRY_TRACES_SAMPLE_RATE: '0.25',
			})
			expect(mod.sentryEnabled).toBe(true)
			const opts = sentryMock.init.mock.calls[0][0]
			expect(opts).toMatchObject({
				dsn: DSN,
				environment: 'preview',
				release: 'abc123',
				tracesSampleRate: 0.25,
				dataCollection: {
					httpHeaders: false,
					httpBodies: [],
					urlQueryParams: false,
					stackFrameVariables: false,
					mcp: { inputs: false, outputs: false },
				},
			})
			expect(sentryMock.httpIntegration).toHaveBeenCalledWith({
				disableIncomingRequestSpans: true,
				sessions: false,
			})
			expect(opts.integrations).toEqual([
				{
					name: 'Http',
					opts: {
						disableIncomingRequestSpans: true,
						sessions: false,
					},
				},
			])
		})

		it.each([
			[undefined, 1],
			['', 1],
			['abc', 1],
			['2', 1],
			['0', 0],
		])(
			'parses SENTRY_TRACES_SAMPLE_RATE=%s as %s',
			async (raw, expected) => {
				await loadSentry({
					SENTRY_DSN: DSN,
					SENTRY_TRACES_SAMPLE_RATE: raw,
				})
				expect(sentryMock.init.mock.calls[0][0].tracesSampleRate).toBe(
					expected,
				)
			},
		)

		it('prefers SENTRY_ENVIRONMENT and falls back to development', async () => {
			await loadSentry({ SENTRY_DSN: DSN, SENTRY_ENVIRONMENT: 'staging' })
			expect(sentryMock.init.mock.calls[0][0].environment).toBe('staging')
			sentryMock.init.mockClear()
			await loadSentry({
				SENTRY_DSN: DSN,
				SENTRY_ENVIRONMENT: undefined,
				VERCEL_ENV: undefined,
			})
			expect(sentryMock.init.mock.calls[0][0].environment).toBe(
				'development',
			)
		})

		it('scrubs cookies, bodies, sensitive headers and query strings in beforeSend', async () => {
			await loadSentry({ SENTRY_DSN: DSN })
			const beforeSend = sentryMock.init.mock.calls[0][0].beforeSend
			const event = beforeSend({
				request: {
					url: 'https://x/api/oauth/authorize?code=secret',
					query_string: 'code=secret',
					cookies: { a: 'b' },
					data: 'body',
					headers: {
						Authorization: 'Bearer t',
						'x-mcp-token': 't',
						accept: 'json',
					},
				},
			})
			expect(event.request).toEqual({
				url: 'https://x/api/oauth/authorize',
				headers: { accept: 'json' },
			})
			expect(beforeSend({ message: 'no request' })).toEqual({
				message: 'no request',
			})
			expect(beforeSend({ request: {} })).toEqual({ request: {} })
		})

		it('traces a successful request without the query string and flushes', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const res = mockRes()
			const wrapped = mod.withSentry('mcp', (_req, r) => {
				r.status(200)
				return 'ok'
			})
			await expect(
				wrapped(req(), res as unknown as VercelResponse),
			).resolves.toBe('ok')
			const [opts] = sentryMock.startSpan.mock.calls[0] as [
				{ name: string; attributes: Record<string, string> },
			]
			expect(opts.name).toBe('POST /api/mcp')
			expect(opts.attributes['url.path']).toBe('/api/mcp')
			expect(sentryMock.span.setAttribute).toHaveBeenCalledWith(
				'http.response.status_code',
				200,
			)
			expect(sentryMock.span.setStatus).not.toHaveBeenCalled()
			expect(sentryMock.flush).toHaveBeenCalled()
		})

		it('passes extra handler arguments through', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const inner = vi.fn(
				(_req: VercelRequest, _res: VercelResponse, who?: string) =>
					who,
			)
			const wrapped = mod.withSentry('oauth/authorize', inner)
			await expect(
				wrapped(
					req(),
					mockRes() as unknown as VercelResponse,
					'user_1',
				),
			).resolves.toBe('user_1')
			expect(inner.mock.calls[0][2]).toBe('user_1')
		})

		it('uses the function name when the request has no url or method', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const wrapped = mod.withSentry('oauth/token', () => undefined)
			await wrapped(
				{} as VercelRequest,
				mockRes() as unknown as VercelResponse,
			)
			const [opts] = sentryMock.startSpan.mock.calls[0] as [
				{ name: string },
			]
			expect(opts.name).toBe('GET oauth/token')
		})

		it('marks 5xx responses as errors', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const wrapped = mod.withSentry('mcp', (_req, r) => {
				r.status(503)
			})
			await wrapped(req(), mockRes() as unknown as VercelResponse)
			expect(sentryMock.span.setStatus).toHaveBeenCalledWith({
				code: 2,
				message: 'internal_error',
			})
		})

		it('reports thrown errors, returns a JSON 500 and flushes', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const err = new Error('boom')
			const res = mockRes()
			const wrapped = mod.withSentry('mcp', () => {
				throw err
			})
			await expect(
				wrapped(req(), res as unknown as VercelResponse),
			).resolves.toBeUndefined()
			expect(sentryMock.captureException).toHaveBeenCalledWith(err, {
				tags: { 'vercel.function': 'mcp' },
			})
			expect(res.statusCode).toBe(500)
			expect(res.body).toEqual({
				error: 'server_error',
				error_description: 'Internal server error.',
			})
			expect(sentryMock.flush).toHaveBeenCalled()
		})

		it('does not overwrite a response that was already sent before throwing', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const res = mockRes()
			const wrapped = mod.withSentry('mcp', (_req, r) => {
				r.status(200).json({ ok: true })
				throw new Error('late')
			})
			await wrapped(req(), res as unknown as VercelResponse)
			expect(res.statusCode).toBe(200)
			expect(res.body).toEqual({ ok: true })
		})

		it('flushes after the response inside a Next.js request', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const queued: Array<() => unknown> = []
			nextMock.after.mockImplementationOnce((task) => {
				queued.push(task)
			})
			const wrapped = mod.withSentry('mcp', (_req, r) => {
				r.status(200).json({ ok: true })
			})
			await wrapped(req(), mockRes() as unknown as VercelResponse)
			// The handler returned without waiting on Sentry's ingest.
			expect(sentryMock.flush).not.toHaveBeenCalled()
			expect(queued).toHaveLength(1)
			await queued[0]()
			expect(sentryMock.flush).toHaveBeenCalledWith(mod.FLUSH_TIMEOUT_MS)
		})

		it('flushes inline outside a request scope and never throws', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			sentryMock.flush.mockRejectedValueOnce(new Error('ingest down'))
			await expect(mod.flushAfterResponse()).resolves.toBeUndefined()
			expect(sentryMock.flush).toHaveBeenCalledWith(2000)
		})

		it('a failed flush does not fail the request', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			sentryMock.flush.mockRejectedValueOnce(new Error('ingest down'))
			const wrapped = mod.withSentry('mcp', () => 'ok')
			await expect(
				wrapped(req(), mockRes() as unknown as VercelResponse),
			).resolves.toBe('ok')
		})

		it('captureError forwards tags when given', async () => {
			const mod = await loadSentry({ SENTRY_DSN: DSN })
			const err = new Error('tool')
			mod.captureError(err, { 'mcp.tool.name': 'x' })
			mod.captureError(err)
			expect(sentryMock.captureException).toHaveBeenNthCalledWith(
				1,
				err,
				{ tags: { 'mcp.tool.name': 'x' } },
			)
			expect(sentryMock.captureException).toHaveBeenNthCalledWith(
				2,
				err,
				undefined,
			)
		})
	})
})
