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
			return new Response(payload, {
				status: statusCode,
				headers: Object.fromEntries(headers),
			})
		},
	}
}

/** Runs a Node-style handler for a Web `Request` and returns a Web `Response`. */
export async function runNodeHandler<Extra extends unknown[]>(
	handler: NodeStyleHandler<Extra>,
	request: Request,
	...extra: Extra
): Promise<Response> {
	const req = await toNodeRequest(request)
	const { res, toResponse } = createNodeResponse()
	await handler(req, res, ...extra)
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
