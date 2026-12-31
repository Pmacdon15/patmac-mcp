import { createHash, createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	base64UrlEncode,
	CLIENT_NAME_MAX_LENGTH,
	isSignedClientIdFormat,
	legacyClientId,
	nameFromRedirectUri,
	sanitizeClientName,
	signClientId,
	signToken,
	verifyClientId,
	verifyToken,
} from '../lib/oauth'
import { type ClerkApproval, getSubscriberFeatures } from '../lib/subscriber'
import authorizeHandler from '../server/oauth/authorize'
import registerHandler from '../server/oauth/register'
import tokenHandler from '../server/oauth/token'
import { createMockReq, createMockRes } from './helpers'

vi.mock('../lib/subscriber', () => ({
	getSubscriberFeatures: vi.fn(),
	getSubscriberOauthToken: vi.fn(),
}))

const SECRET = 'client-id-test-secret'
const CLAUDE_REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const VERIFIER = 'client-id-verifier-1234567890'
const CHALLENGE = base64UrlEncode(
	createHash('sha256').update(VERIFIER, 'ascii').digest(),
)
const HEADERS = {
	'x-forwarded-proto': 'https',
	'x-forwarded-host': 'mcp.patmac.ca',
}
const PAYING: ClerkApproval = {
	userId: 'user_paid',
	email: 'owner@example.com',
	features: { github: true, vercel: true, search_console: true, colab: true },
}

function tamper(id: string): string {
	const last = id.at(-1) === 'A' ? 'B' : 'A'
	return `${id.slice(0, -1)}${last}`
}

describe('signed client ids (lib/oauth)', () => {
	const client = { name: 'Claude', redirect_uris: [CLAUDE_REDIRECT] }

	it('round-trips a signed client_id and is deterministic', () => {
		const id = signClientId(client, SECRET)
		expect(id).toMatch(/^mcp_[\w-]+\.[\w-]+$/)
		expect(id).toBe(signClientId(client, SECRET))
		expect(isSignedClientIdFormat(id as string)).toBe(true)
		expect(verifyClientId(id as string, SECRET)).toEqual(client)
		// Short enough to sit comfortably in a URL.
		expect((id as string).length).toBeLessThan(200)
	})

	it('ignores tampered, foreign-secret, legacy and malformed ids', () => {
		const id = signClientId(client, SECRET) as string
		expect(verifyClientId(tamper(id), SECRET)).toBeNull()
		expect(verifyClientId(id, 'another-secret')).toBeNull()

		// Swapping in another payload keeps the old signature, so it fails.
		const [, sig] = id.slice(4).split('.')
		const forged = base64UrlEncode(
			JSON.stringify({ n: 'Evil', r: ['https://evil.example/cb'] }),
		)
		expect(verifyClientId(`mcp_${forged}.${sig}`, SECRET)).toBeNull()

		const legacy = legacyClientId('Claude', [CLAUDE_REDIRECT])
		expect(legacy).toMatch(/^mcp-[0-9a-f]{24}$/)
		expect(isSignedClientIdFormat(legacy)).toBe(false)
		expect(verifyClientId(legacy, SECRET)).toBeNull()

		for (const bad of [
			'mcp_',
			'mcp_abc',
			'mcp_.sig',
			'mcp_abc.',
			'mcp_a.b.c',
			`mcp_${'x'.repeat(2000)}.sig`,
		]) {
			expect(verifyClientId(bad, SECRET), bad).toBeNull()
		}
	})

	it('rejects correctly signed payloads with the wrong shape', () => {
		// Sign raw data the same way signClientId does.
		const signed = (data: string) =>
			`mcp_${data}.${base64UrlEncode(
				createHmac('sha256', SECRET)
					.update(`client_id:${data}`, 'utf8')
					.digest()
					.subarray(0, 16),
			)}`
		const encode = (value: unknown) =>
			base64UrlEncode(JSON.stringify(value))

		expect(
			verifyClientId(
				signed(encode({ n: 'Ok', r: ['https://a.b/c'] })),
				SECRET,
			),
		).toEqual({ name: 'Ok', redirect_uris: ['https://a.b/c'] })
		for (const data of [
			base64UrlEncode('not json'),
			encode(null),
			encode('string'),
			encode({ n: 1, r: [] }),
			encode({ n: 'x', r: 'https://a.b/c' }),
			encode({ n: 'x', r: [1] }),
		]) {
			expect(verifyClientId(signed(data), SECRET), data).toBeNull()
		}
	})

	it('refuses to sign oversized registrations', () => {
		const many = Array.from(
			{ length: 6 },
			(_, i) => `https://example.com/cb/${i}`,
		)
		expect(signClientId({ name: 'X', redirect_uris: many }, SECRET)).toBe(
			null,
		)
		const long = [`https://example.com/${'a'.repeat(1200)}`]
		expect(signClientId({ name: 'X', redirect_uris: long }, SECRET)).toBe(
			null,
		)
	})

	it('sanitizes client names for display', () => {
		expect(sanitizeClientName(undefined)).toBe('')
		expect(sanitizeClientName(42)).toBe('')
		expect(sanitizeClientName('   ')).toBe('')
		expect(sanitizeClientName('  Claude\n\tDesktop\u0000 ')).toBe(
			'Claude Desktop',
		)
		// Bidi overrides could make the name read differently than it is.
		expect(sanitizeClientName('Good\u202Eppa\u202C App')).toBe(
			'Good ppa App',
		)
		const long = sanitizeClientName('a'.repeat(200))
		expect(Array.from(long)).toHaveLength(CLIENT_NAME_MAX_LENGTH)
		expect(long.endsWith('…')).toBe(true)
		// Emoji are not split in half by the cut.
		const emoji = sanitizeClientName('🙂'.repeat(100))
		expect(Array.from(emoji)).toHaveLength(CLIENT_NAME_MAX_LENGTH)
		expect(emoji).not.toContain('\uFFFD')
	})

	it('names well-known apps from the redirect host', () => {
		expect(nameFromRedirectUri(CLAUDE_REDIRECT)).toBe('Claude')
		expect(nameFromRedirectUri('https://claude.com/cb')).toBe('Claude')
		expect(nameFromRedirectUri('https://app.claude.ai/cb')).toBe('Claude')
		expect(nameFromRedirectUri('https://chatgpt.com/connector/cb')).toBe(
			'ChatGPT',
		)
		expect(nameFromRedirectUri('https://chat.openai.com/cb')).toBe(
			'ChatGPT',
		)
		expect(nameFromRedirectUri('https://gemini.google.com/cb')).toBe(
			'Gemini',
		)
		expect(nameFromRedirectUri('http://localhost:6274/cb')).toBe(
			'A local app',
		)
		expect(nameFromRedirectUri('http://127.0.0.1:33418/cb')).toBe(
			'A local app',
		)
		expect(nameFromRedirectUri('https://www.Example.com:8443/cb')).toBe(
			'example.com',
		)
		// Look-alikes are not the real app.
		expect(nameFromRedirectUri('https://notclaude.ai/cb')).toBe(
			'notclaude.ai',
		)
		expect(nameFromRedirectUri('not a url')).toBe('')
	})
})

describe('client names through register and authorize', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		process.env.MCP_AUTH_TOKEN = SECRET
		vi.mocked(getSubscriberFeatures).mockResolvedValue(PAYING.features)
	})

	afterEach(() => {
		process.env = { ...originalEnv }
	})

	async function register(body: Record<string, unknown>) {
		const { res, state } = createMockRes()
		await registerHandler(createMockReq({ method: 'POST', body }), res)
		return state
	}

	function query(clientId: string, extra: Record<string, string> = {}) {
		return {
			client_id: clientId,
			redirect_uri: CLAUDE_REDIRECT,
			state: 'st',
			code_challenge: CHALLENGE,
			code_challenge_method: 'S256',
			scope: 'github:commit offline_access',
			...extra,
		}
	}

	async function getPage(
		q: Record<string, string>,
		approval: ClerkApproval | null = null,
	) {
		const { res, state } = createMockRes()
		await authorizeHandler(
			createMockReq({ method: 'GET', headers: HEADERS, query: q }),
			res,
			approval,
		)
		return state
	}

	async function postForm(form: Record<string, string>) {
		const { res, state } = createMockRes()
		await authorizeHandler(
			createMockReq({
				method: 'POST',
				headers: {
					...HEADERS,
					'content-type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams(form).toString(),
			}),
			res,
			PAYING,
		)
		return state
	}

	function heading(html: string): string {
		return html.match(/<h1>([^<]*)<\/h1>/)?.[1] ?? ''
	}

	it('registers a signed id carrying the sanitized name and redirect_uris', async () => {
		const ok = await register({
			client_name: '  Claude\u0007 ',
			redirect_uris: [CLAUDE_REDIRECT, '  '],
		})
		expect(ok.statusCode).toBe(201)
		const body = ok.body as { client_id: string; client_name: string }
		expect(body.client_name).toBe('Claude')
		expect(verifyClientId(body.client_id, SECRET)).toEqual({
			name: 'Claude',
			redirect_uris: [CLAUDE_REDIRECT],
		})

		const again = await register({
			client_name: 'Claude',
			redirect_uris: [CLAUDE_REDIRECT],
		})
		expect((again.body as { client_id: string }).client_id).toBe(
			body.client_id,
		)

		const unnamed = await register({ redirect_uris: [CLAUDE_REDIRECT] })
		const unnamedBody = unnamed.body as {
			client_id: string
			client_name: string
		}
		expect(unnamedBody.client_name).toBe('MCP Client')
		expect(verifyClientId(unnamedBody.client_id, SECRET)?.name).toBe('')
	})

	it('falls back to the legacy hash id without a secret or for huge registrations', async () => {
		delete process.env.MCP_AUTH_TOKEN
		const noSecret = await register({
			client_name: 'Gemini',
			redirect_uris: ['https://gemini.google.com/callback'],
		})
		const expected = createHash('sha256')
			.update('Gemini|https://gemini.google.com/callback', 'utf8')
			.digest('hex')
			.slice(0, 24)
		expect((noSecret.body as { client_id: string }).client_id).toBe(
			`mcp-${expected}`,
		)

		process.env.MCP_AUTH_TOKEN = SECRET
		const huge = await register({
			client_name: 'Lots',
			redirect_uris: Array.from(
				{ length: 8 },
				(_, i) => `https://example.com/${i}`,
			),
		})
		expect(huge.statusCode).toBe(201)
		expect((huge.body as { client_id: string }).client_id).toMatch(
			/^mcp-[0-9a-f]{24}$/,
		)
	})

	it('shows the verified registered name, ahead of a client_name param', async () => {
		const id = signClientId(
			{ name: 'Claude <Desktop>', redirect_uris: [CLAUDE_REDIRECT] },
			SECRET,
		) as string
		const page = await getPage(query(id, { client_name: 'Spoofed' }))
		const html = String(page.body)
		expect(page.statusCode).toBe(200)
		expect(heading(html)).toBe(
			'Claude &lt;Desktop&gt; wants to connect to Patmac MCP',
		)
		expect(html).not.toContain('Spoofed wants')
		// The raw id is only in the small details line.
		expect(html).toContain(`<div class="client-id">`)
		expect(heading(html)).not.toContain('mcp_')
	})

	it('ignores a tampered signed id and names the app from its redirect host', async () => {
		const id = signClientId(
			{ name: 'Evil', redirect_uris: ['https://evil.example/cb'] },
			SECRET,
		) as string
		const page = await getPage(query(tamper(id)))
		expect(page.statusCode).toBe(200)
		expect(heading(String(page.body))).toBe(
			'Claude wants to connect to Patmac MCP',
		)
	})

	it('keeps legacy mcp-<hash> ids working, named from the redirect host', async () => {
		const legacy = 'mcp-cd0205d2fd6654712ded44b0'
		const page = await getPage(query(legacy), PAYING)
		const html = String(page.body)
		expect(page.statusCode).toBe(200)
		expect(heading(html)).toBe('Claude wants to connect to Patmac MCP')
		expect(heading(html)).not.toContain(legacy)
		expect(html).toContain(legacy)

		const token = html.match(/name="approval_token" value="([^"]+)"/)?.[1]
		const approved = await postForm({
			...query(legacy),
			approval_token: String(token),
		})
		expect(approved.statusCode).toBe(302)
		const code = new URL(
			String(approved.headers.location),
		).searchParams.get('code')
		expect(verifyToken(String(code), SECRET, 'code')).toMatchObject({
			client_id: legacy,
		})
	})

	it('uses the client_name param, then host names, for unnamed clients', async () => {
		const cases: Array<[Record<string, string>, string]> = [
			[{ client_name: 'Cursor' }, 'Cursor'],
			[{ redirect_uri: 'https://chatgpt.com/connector/cb' }, 'ChatGPT'],
			[{ redirect_uri: 'https://gemini.google.com/cb' }, 'Gemini'],
			[{ redirect_uri: 'http://localhost:6274/cb' }, 'A local app'],
			[{ redirect_uri: 'https://www.example.com/cb' }, 'example.com'],
		]
		for (const [extra, name] of cases) {
			const page = await getPage(
				query('mcp-0123456789abcdef01234567', extra),
			)
			expect(heading(String(page.body)), name).toBe(
				`${name} wants to connect to Patmac MCP`,
			)
		}
		const noId = await getPage(query(''))
		expect(heading(String(noId.body))).toBe(
			'Claude wants to connect to Patmac MCP',
		)
	})

	it('binds a signed id to the redirect_uris it registered', async () => {
		const id = signClientId(
			{ name: 'Claude', redirect_uris: [CLAUDE_REDIRECT] },
			SECRET,
		) as string
		const elsewhere = { redirect_uri: 'https://evil.example/cb' }

		const get = await getPage(query(id, elsewhere), PAYING)
		expect(get.statusCode).toBe(400)
		expect(get.body).toMatchObject({ error: 'invalid_request' })

		const approvalToken = signToken(
			{
				typ: 'approval',
				sub: PAYING.userId,
				client_id: id,
				redirect_uri: elsewhere.redirect_uri,
				code_challenge: CHALLENGE,
				exp: Math.floor(Date.now() / 1000) + 600,
			},
			SECRET,
		)
		const post = await postForm({
			...query(id, elsewhere),
			approval_token: approvalToken,
		})
		expect(post.statusCode).toBe(400)
		expect(post.headers.location).toBeUndefined()

		// Ids that don't verify, and legacy ids, carry no registration to bind.
		const tampered = await getPage(query(tamper(id), elsewhere))
		expect(tampered.statusCode).toBe(200)
		const legacy = await getPage(
			query('mcp-0123456789abcdef01234567', elsewhere),
		)
		expect(legacy.statusCode).toBe(200)
	})

	it('runs the full flow with a signed id: register, approve, token', async () => {
		const reg = await register({
			client_name: 'Claude',
			redirect_uris: [CLAUDE_REDIRECT],
		})
		const clientId = (reg.body as { client_id: string }).client_id

		const page = await getPage(query(clientId), PAYING)
		const html = String(page.body)
		expect(heading(html)).toBe('Claude wants to connect to Patmac MCP')
		const token = html.match(/name="approval_token" value="([^"]+)"/)?.[1]

		const approved = await postForm({
			...query(clientId),
			approval_token: String(token),
		})
		expect(approved.statusCode).toBe(302)
		const code = String(
			new URL(String(approved.headers.location)).searchParams.get('code'),
		)

		async function exchange(sentClientId?: string) {
			const { res, state } = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'authorization_code',
						code,
						redirect_uri: CLAUDE_REDIRECT,
						code_verifier: VERIFIER,
						...(sentClientId ? { client_id: sentClientId } : {}),
					},
				}),
				res,
			)
			return state
		}

		const wrong = await exchange('mcp-0123456789abcdef01234567')
		expect(wrong.statusCode).toBe(400)
		expect(wrong.body).toMatchObject({ error: 'invalid_grant' })

		const ok = await exchange(clientId)
		expect(ok.statusCode).toBe(200)
		const access = (ok.body as { access_token: string }).access_token
		expect(verifyToken(access, SECRET, 'access')).toMatchObject({
			client_id: clientId,
			sub: 'user_paid',
		})

		const without = await exchange()
		expect(without.statusCode).toBe(200)
	})
})
