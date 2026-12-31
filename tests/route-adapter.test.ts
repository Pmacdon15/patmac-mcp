import type { VercelRequest, VercelResponse } from '@vercel/node'
import { describe, expect, it, vi } from 'vitest'
import {
	createNodeResponse,
	routeFor,
	runNodeHandler,
	toNodeRequest,
} from '../lib/route-adapter'

async function readStream(req: VercelRequest): Promise<string> {
	const chunks: Buffer[] = []
	for await (const chunk of req as unknown as AsyncIterable<Buffer>) {
		chunks.push(Buffer.from(chunk))
	}
	return Buffer.concat(chunks).toString('utf8')
}

describe('toNodeRequest', () => {
	it('copies method, path with query string, and parses the query', async () => {
		const req = await toNodeRequest(
			new Request(
				'https://example.test/api/oauth/authorize?a=1&b=2&b=3&c=',
			),
		)
		expect(req.method).toBe('GET')
		expect(req.url).toBe('/api/oauth/authorize?a=1&b=2&b=3&c=')
		expect(req.query).toEqual({ a: '1', b: ['2', '3'], c: '' })
		expect(req.cookies).toEqual({})
		expect(req.body).toBeUndefined()
	})

	it('gives an empty query and a bare path without a query string', async () => {
		const req = await toNodeRequest(
			new Request('https://example.test/api/mcp'),
		)
		expect(req.url).toBe('/api/mcp')
		expect(req.query).toEqual({})
	})

	it('lowercases header names', async () => {
		const req = await toNodeRequest(
			new Request('https://example.test/', {
				headers: {
					Authorization: 'Bearer abc',
					'X-Forwarded-Host': 'mcp.example.test',
					'Content-Type': 'application/json',
				},
			}),
		)
		expect(req.headers).toMatchObject({
			authorization: 'Bearer abc',
			'x-forwarded-host': 'mcp.example.test',
			'content-type': 'application/json',
		})
		for (const key of Object.keys(req.headers)) {
			expect(key).toBe(key.toLowerCase())
		}
	})

	it('streams a POST body', async () => {
		const payload = JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'ping',
		})
		const req = await toNodeRequest(
			new Request('https://example.test/api/mcp', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: payload,
			}),
		)
		expect(req.method).toBe('POST')
		expect(await readStream(req)).toBe(payload)
	})

	it('streams nothing for a POST with an empty body', async () => {
		const req = await toNodeRequest(
			new Request('https://example.test/api/mcp', {
				method: 'POST',
				body: '',
			}),
		)
		expect(await readStream(req)).toBe('')
	})

	it('streams nothing for a POST with no body at all', async () => {
		const req = await toNodeRequest(
			new Request('https://example.test/api/mcp', { method: 'POST' }),
		)
		expect(await readStream(req)).toBe('')
	})

	it('does not read a body for GET or HEAD', async () => {
		const get = await toNodeRequest(new Request('https://example.test/'))
		expect(await readStream(get)).toBe('')
		const head = await toNodeRequest(
			new Request('https://example.test/', { method: 'HEAD' }),
		)
		expect(head.method).toBe('HEAD')
		expect(await readStream(head)).toBe('')
	})

	it('keeps binary bodies intact', async () => {
		const bytes = new Uint8Array([0, 1, 2, 250, 255])
		const req = await toNodeRequest(
			new Request('https://example.test/', {
				method: 'PUT',
				body: bytes,
			}),
		)
		const chunks: Buffer[] = []
		for await (const chunk of req as unknown as AsyncIterable<Buffer>) {
			chunks.push(Buffer.from(chunk))
		}
		expect([...Buffer.concat(chunks)]).toEqual([...bytes])
	})
})

describe('createNodeResponse', () => {
	it('defaults to 200 with no body and no headers', async () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.statusCode).toBe(200)
		expect(res.headersSent).toBe(false)
		const response = toResponse()
		expect(response.status).toBe(200)
		expect(response.body).toBeNull()
		expect([...response.headers]).toEqual([])
	})

	it('supports the statusCode getter and setter', () => {
		const { res, toResponse } = createNodeResponse()
		res.statusCode = 418
		expect(res.statusCode).toBe(418)
		expect(toResponse().status).toBe(418)
	})

	it('status() sets the code and chains', () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.status(201)).toBe(res)
		expect(res.statusCode).toBe(201)
		expect(toResponse().status).toBe(201)
	})

	it('json() sets a JSON content type, serializes and ends', async () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.status(400).json({ error: 'invalid_request' })).toBe(res)
		expect(res.headersSent).toBe(true)
		const response = toResponse()
		expect(response.status).toBe(400)
		expect(response.headers.get('content-type')).toBe(
			'application/json; charset=utf-8',
		)
		expect(await response.json()).toEqual({ error: 'invalid_request' })
	})

	it('json() keeps a content type that was already set', async () => {
		const { res, toResponse } = createNodeResponse()
		res.setHeader('Content-Type', 'application/problem+json')
		res.json({ title: 'nope' })
		const response = toResponse()
		expect(response.headers.get('content-type')).toBe(
			'application/problem+json',
		)
		expect(await response.text()).toBe('{"title":"nope"}')
	})

	it('send() with a string defaults to HTML', async () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.send('<h1>Approve</h1>')).toBe(res)
		expect(res.headersSent).toBe(true)
		const response = toResponse()
		expect(response.headers.get('content-type')).toBe(
			'text/html; charset=utf-8',
		)
		expect(await response.text()).toBe('<h1>Approve</h1>')
	})

	it('send() with a string keeps an existing content type', async () => {
		const { res, toResponse } = createNodeResponse()
		res.setHeader('content-type', 'text/plain')
		res.send('ok')
		const response = toResponse()
		expect(response.headers.get('content-type')).toBe('text/plain')
		expect(await response.text()).toBe('ok')
	})

	it('send() with a Buffer returns the same bytes', async () => {
		const { res, toResponse } = createNodeResponse()
		res.setHeader('content-type', 'application/octet-stream')
		res.send(Buffer.from([1, 2, 3, 255]))
		const response = toResponse()
		expect(response.headers.get('content-type')).toBe(
			'application/octet-stream',
		)
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
			1, 2, 3, 255,
		])
	})

	it('send() with an object delegates to json()', async () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.send({ ok: true })).toBe(res)
		expect(res.headersSent).toBe(true)
		const response = toResponse()
		expect(response.headers.get('content-type')).toBe(
			'application/json; charset=utf-8',
		)
		expect(await response.json()).toEqual({ ok: true })
	})

	it('send() with undefined or null ends without a body', () => {
		for (const payload of [undefined, null]) {
			const { res, toResponse } = createNodeResponse()
			res.send(payload)
			expect(res.headersSent).toBe(true)
			const response = toResponse()
			expect(response.body).toBeNull()
			expect(response.headers.get('content-type')).toBeNull()
		}
	})

	it('end() with a string sets the body without adding a content type', async () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.end('done')).toBe(res)
		expect(res.headersSent).toBe(true)
		expect(res.getHeader('content-type')).toBeUndefined()
		expect(await toResponse().text()).toBe('done')
	})

	it('end() with a Buffer sets the body', async () => {
		const { res, toResponse } = createNodeResponse()
		res.end(Buffer.from('bytes'))
		expect(await toResponse().text()).toBe('bytes')
	})

	it('end() with nothing (or a non-string value) leaves no body', () => {
		const { res, toResponse } = createNodeResponse()
		res.end()
		expect(res.headersSent).toBe(true)
		expect(toResponse().body).toBeNull()

		const other = createNodeResponse()
		other.res.end(42 as unknown as string)
		expect(other.toResponse().body).toBeNull()
	})

	it('end() after a write keeps the earlier body', async () => {
		const { res, toResponse } = createNodeResponse()
		res.send('first')
		res.end()
		expect(await toResponse().text()).toBe('first')
	})

	it('gives 204 and 304 a null body even when one was written', () => {
		for (const status of [204, 304]) {
			const { res, toResponse } = createNodeResponse()
			res.status(status).send('ignored')
			const response = toResponse()
			expect(response.status).toBe(status)
			expect(response.body).toBeNull()
		}
	})

	it('lowercases header names and stringifies values', () => {
		const { res, toResponse } = createNodeResponse()
		expect(res.setHeader('Cache-Control', 'no-store')).toBe(res)
		res.setHeader('Content-Length', 12)
		res.setHeader('Vary', ['Origin', 'Accept'])
		expect(res.getHeader('cache-control')).toBe('no-store')
		expect(res.getHeader('CACHE-CONTROL')).toBe('no-store')
		expect(res.getHeader('content-length')).toBe('12')
		expect(res.getHeader('vary')).toBe('Origin, Accept')
		const headers = toResponse().headers
		expect(headers.get('cache-control')).toBe('no-store')
		expect(headers.get('vary')).toBe('Origin, Accept')
	})

	it('never passes handler-set hop-by-hop headers to the Web Response', async () => {
		const { res, toResponse } = createNodeResponse()
		res.setHeader('Content-Length', 999)
		res.setHeader('Transfer-Encoding', 'chunked')
		res.setHeader('Connection', 'close')
		res.setHeader('Keep-Alive', 'timeout=5')
		res.setHeader('Cache-Control', 'no-store')
		res.status(200).send('short')
		const response = toResponse()
		for (const name of [
			'content-length',
			'transfer-encoding',
			'connection',
			'keep-alive',
		]) {
			expect(response.headers.get(name)).toBeNull()
		}
		expect(response.headers.get('cache-control')).toBe('no-store')
		expect(await response.text()).toBe('short')
	})

	it('overwrites a header set twice', () => {
		const { res } = createNodeResponse()
		res.setHeader('X-Test', 'one')
		res.setHeader('x-test', 'two')
		expect(res.getHeader('X-Test')).toBe('two')
	})

	it('removeHeader() deletes a header case-insensitively and chains', () => {
		const { res, toResponse } = createNodeResponse()
		res.setHeader('X-Remove-Me', 'yes')
		expect(res.removeHeader('x-REMOVE-me')).toBe(res)
		expect(res.getHeader('x-remove-me')).toBeUndefined()
		expect(toResponse().headers.get('x-remove-me')).toBeNull()
	})

	it('getHeader() returns undefined for a header never set', () => {
		const { res } = createNodeResponse()
		expect(res.getHeader('www-authenticate')).toBeUndefined()
	})
})

describe('runNodeHandler', () => {
	it('runs the handler with a Node request and returns its response', async () => {
		const handler = vi.fn(
			async (req: VercelRequest, res: VercelResponse) => {
				const body = await readStream(req)
				res.status(201)
					.setHeader('X-Method', req.method ?? '')
					.json({ query: req.query, body })
			},
		)
		const response = await runNodeHandler(
			handler,
			new Request('https://example.test/api/mcp?x=1', {
				method: 'POST',
				body: 'hello',
			}),
		)
		expect(handler).toHaveBeenCalledOnce()
		expect(response.status).toBe(201)
		expect(response.headers.get('x-method')).toBe('POST')
		expect(await response.json()).toEqual({
			query: { x: '1' },
			body: 'hello',
		})
	})

	it('passes extra arguments through to the handler', async () => {
		const handler = vi.fn(
			(
				_req: VercelRequest,
				res: VercelResponse,
				user: string,
				n: number,
			) => {
				res.send(`${user}:${n}`)
			},
		)
		const response = await runNodeHandler(
			handler,
			new Request('https://example.test/'),
			'user_123',
			7,
		)
		expect(handler).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			'user_123',
			7,
		)
		expect(await response.text()).toBe('user_123:7')
	})

	it('supports synchronous handlers', async () => {
		const response = await runNodeHandler(
			(_req, res) => {
				res.status(204).end()
			},
			new Request('https://example.test/', { method: 'OPTIONS' }),
		)
		expect(response.status).toBe(204)
		expect(response.body).toBeNull()
	})

	it('answers a JSON 500 when the handler throws before sending', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {})
		const err = new Error('boom')
		const response = await runNodeHandler(() => {
			throw err
		}, new Request('https://example.test/'))
		expect(response.status).toBe(500)
		expect(response.headers.get('content-type')).toBe(
			'application/json; charset=utf-8',
		)
		expect(await response.json()).toEqual({
			error: 'server_error',
			error_description: 'Internal server error.',
		})
		expect(log).toHaveBeenCalledWith('Route handler failed:', err)
	})

	it('keeps what was sent when the handler throws afterwards', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const response = await runNodeHandler(async (_req, res) => {
			res.status(200).json({ ok: true })
			throw new Error('late')
		}, new Request('https://example.test/'))
		expect(response.status).toBe(200)
		expect(await response.json()).toEqual({ ok: true })
	})

	it('answers a JSON 500 when the request body cannot be read', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const handler = vi.fn()
		const request = new Request('https://example.test/api/mcp', {
			method: 'POST',
			body: 'x',
		})
		vi.spyOn(request, 'arrayBuffer').mockRejectedValue(new Error('aborted'))
		const response = await runNodeHandler(handler, request)
		expect(handler).not.toHaveBeenCalled()
		expect(response.status).toBe(500)
	})

	it.each([
		[
			'a Next.js digest error',
			Object.assign(new Error('x'), { digest: 'NEXT_REDIRECT' }),
		],
		['a React postpone', { $$typeof: Symbol.for('react.postpone') }],
	])('rethrows %s untouched', async (_name, signal) => {
		await expect(
			runNodeHandler(() => {
				throw signal
			}, new Request('https://example.test/')),
		).rejects.toBe(signal)
	})
})

describe('routeFor', () => {
	const methods = [
		'GET',
		'POST',
		'PUT',
		'PATCH',
		'DELETE',
		'OPTIONS',
	] as const

	it('exports every method', () => {
		const route = routeFor(() => {})
		expect(Object.keys(route).sort()).toEqual([...methods].sort())
	})

	it.each(methods)('%s runs the shared handler', async (method) => {
		const handler = vi.fn((req: VercelRequest, res: VercelResponse) => {
			res.json({ method: req.method })
		})
		const route = routeFor(handler)
		const response = await route[method](
			new Request('https://example.test/api/oauth/token', { method }),
		)
		expect(handler).toHaveBeenCalledOnce()
		expect(await response.json()).toEqual({ method })
	})
})
