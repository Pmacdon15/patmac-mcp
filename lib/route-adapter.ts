import { Readable } from 'node:stream'
import type { VercelRequest, VercelResponse } from '@vercel/node'

/**
 * The MCP and OAuth endpoints were written as plain Vercel functions
 * (`(req, res) => …` with Node-style request and response objects). This
 * adapter lets the same handlers run unchanged as Next.js route handlers, so
 * their tests and behaviour stay exactly as they were.
 */
export type NodeStyleHandler<Extra extends unknown[] = []> = (
	req: VercelRequest,
	res: VercelResponse,
	...extra: Extra
) => unknown | Promise<unknown>

function toQuery(url: URL): Record<string, string | string[]> {
	const query: Record<string, string | string[]> = {}
	for (const key of new Set(url.searchParams.keys())) {
		const values = url.searchParams.getAll(key)
		query[key] = values.length === 1 ? values[0] : values
	}
	return query
}

function toHeaders(request: Request): Record<string, string> {
	const headers: Record<string, string> = {}
	request.headers.forEach((value, key) => {
		headers[key.toLowerCase()] = value
	})
	return headers
}

export async function toNodeRequest(request: Request): Promise<VercelRequest> {
	const url = new URL(request.url)
	const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
	const bytes = hasBody ? Buffer.from(await request.arrayBuffer()) : null
	const stream = Readable.from(bytes && bytes.length > 0 ? [bytes] : [])
	return Object.assign(stream, {
		method: request.method,
		url: `${url.pathname}${url.search}`,
		headers: toHeaders(request),
		query: toQuery(url),
		cookies: {},
		body: undefined,
	}) as unknown as VercelRequest
}

/**
 * Headers the platform sets itself. A handler-set length or transfer
 * encoding that disagrees with the body the Web Response really carries
 * makes the proxy in front of the function drop the response, so they never
 * pass through.
 */
const HOP_BY_HOP_HEADERS = new Set([
	'connection',
	'content-length',
	'keep-alive',
	'transfer-encoding',
])

interface CapturedResponse {
	res: VercelResponse
	toResponse: () => Response
}

export function createNodeResponse(): CapturedResponse {
	let statusCode = 200
	let body: string | Buffer | null = null
	let ended = false
	const headers = new Map<string, string>()

	const setHeader = (
		name: string,
		value: string | number | readonly string[],
	) => {
		headers.set(
			name.toLowerCase(),
			Array.isArray(value) ? value.join(', ') : String(value),
		)
	}

	const res = {
		get statusCode() {
			return statusCode
		},
		set statusCode(code: number) {
			statusCode = code
		},
		get headersSent() {
			return ended
		},
		status(code: number) {
			statusCode = code
			return res
		},
		setHeader(name: string, value: string | number | readonly string[]) {
			setHeader(name, value)
			return res
		},
		getHeader(name: string) {
			return headers.get(name.toLowerCase())
		},
		removeHeader(name: string) {
			headers.delete(name.toLowerCase())
			return res
		},
		json(payload: unknown) {
			if (!headers.has('content-type')) {
				setHeader('content-type', 'application/json; charset=utf-8')
			}
			body = JSON.stringify(payload)
			ended = true
			return res
		},
		send(payload: unknown) {
			if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
				if (!headers.has('content-type')) {
					setHeader('content-type', 'text/html; charset=utf-8')
				}
				body = payload
			} else if (payload !== undefined && payload !== null) {
				return res.json(payload)
			}
			ended = true
			return res
		},
		end(payload?: unknown) {
			if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
				body = payload
			}
			ended = true
			return res
		},
	} as unknown as VercelResponse

	return {
		res,
		toResponse: () => {
			const noBody = statusCode === 204 || statusCode === 304
			const payload =
				noBody || body === null
					? null
					: typeof body === 'string'
						? body
						: new Uint8Array(body)
			const outgoing = new Headers()
			for (const [name, value] of headers) {
				if (!HOP_BY_HOP_HEADERS.has(name)) outgoing.set(name, value)
			}
			return new Response(payload, {
				status: statusCode,
				headers: outgoing,
			})
		},
	}
}

/**
 * Next.js and React signal control flow (redirects, dynamic usage, postpone)
 * by throwing objects that carry a `digest` or a React `$$typeof`. Those must
 * reach Next.js untouched.
 */
function isFrameworkSignal(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		('digest' in err || '$$typeof' in err)
	)
}

/**
 * Runs a Node-style handler for a Web `Request` and returns a Web `Response`.
 *
 * It always answers: if the handler throws before it has sent anything, the
 * client gets a JSON 500 (what the handlers send for their own errors)
 * rather than Next.js's HTML error page; if it throws after sending, what it
 * sent stands.
 */
export async function runNodeHandler<Extra extends unknown[]>(
	handler: NodeStyleHandler<Extra>,
	request: Request,
	...extra: Extra
): Promise<Response> {
	const { res, toResponse } = createNodeResponse()
	try {
		const req = await toNodeRequest(request)
		await handler(req, res, ...extra)
	} catch (err) {
		if (isFrameworkSignal(err)) throw err
		console.error('Route handler failed:', err)
		if (!res.headersSent) {
			res.status(500).json({
				error: 'server_error',
				error_description: 'Internal server error.',
			})
		}
	}
	return toResponse()
}

/** Route handler exports for every method, all served by one Node-style handler. */
export function routeFor(handler: NodeStyleHandler) {
	const serve = (request: Request) => runNodeHandler(handler, request)
	return {
		GET: serve,
		POST: serve,
		PUT: serve,
		PATCH: serve,
		DELETE: serve,
		OPTIONS: serve,
	}
}
