import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseFlexibleBody, signToken, verifyToken } from '../lib/oauth'
import { getSubscriberFeatures } from '../lib/subscriber'
import { handleVercelTool } from '../lib/vercel'
import mcpHandler from '../server/mcp'
import registerHandler from '../server/oauth/register'
import { createMockReq, createMockRes, makeFetchResponse } from './helpers'

vi.mock('../lib/subscriber', () => ({
	getSubscriberFeatures: vi.fn(),
	getSubscriberOauthToken: vi.fn(),
}))

// server/mcp reads the clerk-tools flag; keep the Flags SDK (and its
// server-only import) out of these tests. The flag stays off.
vi.mock('../lib/flags', () => ({
	clerkToolsEnabled: vi.fn(async () => false),
}))

const CREDS = { token: 'vcp_test_token', teamId: null }

describe('lib/oauth parseFlexibleBody', () => {
	it('parses JSON and form-encoded Buffer bodies', async () => {
		expect(
			await parseFlexibleBody(
				createMockReq({
					headers: { 'content-type': 'application/json' },
					body: Buffer.from(
						'{"grant_type":"refresh_token","n":1,"skip":null}',
					),
				}),
			),
		).toEqual({ grant_type: 'refresh_token', n: '1' })

		expect(
			await parseFlexibleBody(
				createMockReq({ body: Buffer.from('code=abc&state=xyz') }),
			),
		).toEqual({ code: 'abc', state: 'xyz' })

		expect(
			await parseFlexibleBody(
				createMockReq({ body: Buffer.from('   ') }),
			),
		).toEqual({})
	})

	it('parses plain object bodies, dropping null values', async () => {
		expect(
			await parseFlexibleBody(
				createMockReq({ body: { a: '1', b: 2, c: null } }),
			),
		).toEqual({ a: '1', b: '2' })
	})

	it('falls back to the raw request stream', async () => {
		expect(
			await parseFlexibleBody(
				createMockReq({ rawBody: '{"code":"from-stream"}' }),
			),
		).toEqual({ code: 'from-stream' })

		expect(
			await parseFlexibleBody(
				createMockReq({ rawBody: 'code=form&x=1' }),
			),
		).toEqual({ code: 'form', x: '1' })

		expect(await parseFlexibleBody(createMockReq({ rawBody: '' }))).toEqual(
			{},
		)
	})
})

describe('lib/oauth verifyToken', () => {
	it('rejects tokens whose payload is not a JSON object', () => {
		const secret = 's3cret'
		const valid = signToken(
			{ typ: 'code', exp: Math.floor(Date.now() / 1000) + 60 },
			secret,
		)
		expect(verifyToken(valid, secret, 'code')).not.toBeNull()
		expect(verifyToken(valid, secret, 'refresh')).toBeNull()
	})
})

describe('api/oauth/register body formats', () => {
	const uris = { redirect_uris: ['https://example.com/cb'] }

	it('accepts JSON string, Buffer and streamed bodies', async () => {
		for (const req of [
			createMockReq({ method: 'POST', body: JSON.stringify(uris) }),
			createMockReq({
				method: 'POST',
				body: Buffer.from(JSON.stringify(uris)),
			}),
			createMockReq({ method: 'POST', rawBody: JSON.stringify(uris) }),
		]) {
			const { res, state } = createMockRes()
			await registerHandler(req, res)
			expect(state.statusCode).toBe(201)
		}
	})

	it('handles OPTIONS and rejects an empty streamed body', async () => {
		const pre = createMockRes()
		await registerHandler(createMockReq({ method: 'OPTIONS' }), pre.res)
		expect(pre.state.statusCode).toBe(204)

		const empty = createMockRes()
		await registerHandler(
			createMockReq({ method: 'POST', rawBody: '' }),
			empty.res,
		)
		expect(empty.state.statusCode).toBe(400)
	})
})

describe('api/mcp streamed bodies', () => {
	const originalEnv = { ...process.env }
	const headers = {
		'x-forwarded-proto': 'https',
		'x-forwarded-host': 'gh-mcp.patmac.ca',
		authorization: `Bearer ${signToken(
			{
				typ: 'access',
				sub: 'user_paid',
				role: 'subscriber',
				exp: Math.floor(Date.now() / 1000) + 3600,
			},
			'static-secret',
		)}`,
		'content-type': 'application/json',
	}

	beforeEach(() => {
		process.env.MCP_AUTH_TOKEN = 'static-secret'
		vi.mocked(getSubscriberFeatures).mockResolvedValue({
			github: true,
			vercel: false,
			search_console: false,
			colab: false,
			clerk: false,
		})
	})

	afterEach(() => {
		process.env = { ...originalEnv }
	})

	it('reads JSON-RPC from the request stream', async () => {
		const { res, state } = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers,
				rawBody: JSON.stringify({
					jsonrpc: '2.0',
					id: 1,
					method: 'ping',
				}),
			}),
			res,
		)
		expect(state.statusCode).toBe(200)
		expect(state.body).toMatchObject({ jsonrpc: '2.0', id: 1 })
	})

	it('returns a parse error for malformed streamed JSON', async () => {
		const { res, state } = createMockRes()
		await mcpHandler(
			createMockReq({ method: 'POST', headers, rawBody: '{nope' }),
			res,
		)
		expect(state.statusCode).toBe(400)
		expect(state.body).toMatchObject({ error: { code: -32700 } })
	})
})

describe('lib/vercel optional fields', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('sends every optional field when creating a project', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			makeFetchResponse({ id: 'prj_9', name: 'full' }),
		)

		await handleVercelTool(
			'vercel_create_project',
			{
				name: 'full',
				framework: 'nextjs',
				gitRepository: { type: 'github', repo: 'o/r' },
				buildCommand: 'bun run build',
				installCommand: 'bun install',
				outputDirectory: '.next',
				rootDirectory: 'app',
			},
			CREDS,
		)

		const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
		expect(body).toEqual({
			name: 'full',
			framework: 'nextjs',
			gitRepository: { type: 'github', repo: 'o/r' },
			buildCommand: 'bun run build',
			installCommand: 'bun install',
			outputDirectory: '.next',
			rootDirectory: 'app',
		})
	})

	it('validates and sends optional fields when adding an env var', async () => {
		const base = {
			projectIdOrName: 'prj_1',
			key: 'API_KEY',
			type: 'encrypted',
		}
		await expect(
			handleVercelTool(
				'vercel_add_env_var',
				{
					...base,
					target: ['production'],
				},
				CREDS,
			),
		).rejects.toThrow(/value/)
		await expect(
			handleVercelTool(
				'vercel_add_env_var',
				{
					...base,
					value: 'v',
					target: [],
				},
				CREDS,
			),
		).rejects.toThrow(/target/)

		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			makeFetchResponse({ id: 'env_1', key: 'API_KEY' }),
		)
		await handleVercelTool(
			'vercel_add_env_var',
			{
				...base,
				value: 'secret-value',
				target: ['preview'],
				gitBranch: 'feature',
				comment: 'note',
				upsert: true,
			},
			CREDS,
		)
		const [url, init] = fetchMock.mock.calls[0]
		expect(String(url)).toContain('upsert=true')
		expect(JSON.parse(String(init?.body))).toMatchObject({
			gitBranch: 'feature',
			comment: 'note',
		})
	})

	it('sends every editable field and rejects an empty edit', async () => {
		const ids = { projectIdOrName: 'prj_1', envId: 'env_1' }
		await expect(
			handleVercelTool('vercel_edit_env_var', ids, CREDS),
		).rejects.toThrow(/at least one/)

		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			makeFetchResponse({ id: 'env_1', key: 'NEW' }),
		)
		await handleVercelTool(
			'vercel_edit_env_var',
			{
				...ids,
				key: 'NEW',
				value: 'v2',
				type: 'plain',
				target: ['production'],
				gitBranch: null,
				comment: 'updated',
			},
			CREDS,
		)
		expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
			key: 'NEW',
			value: 'v2',
			type: 'plain',
			target: ['production'],
			gitBranch: null,
			comment: 'updated',
		})
	})
})
