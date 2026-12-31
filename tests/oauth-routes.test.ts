import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64UrlEncode, signToken, verifyToken } from '../lib/oauth'
import { type ClerkApproval, getSubscriberFeatures } from '../lib/subscriber'
import authorizationServerHandler from '../server/oauth/authorization-server'
import authorizeHandler from '../server/oauth/authorize'
import protectedResourceHandler from '../server/oauth/protected-resource'
import registerHandler from '../server/oauth/register'
import tokenHandler from '../server/oauth/token'
import { createMockReq, createMockRes } from './helpers'

vi.mock('../lib/subscriber', () => ({
	getSubscriberFeatures: vi.fn(),
	getSubscriberOauthToken: vi.fn(),
}))

const AUTH_SECRET = 'test-mcp-auth-token'
const ALL_FEATURES = {
	github: true,
	vercel: true,
	search_console: true,
	colab: true,
}
const NO_FEATURES = {
	github: false,
	vercel: false,
	search_console: false,
	colab: false,
}
const BASE_HEADERS = {
	'x-forwarded-proto': 'https',
	'x-forwarded-host': 'gh-mcp.patmac.ca',
}

describe('api/oauth/*', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		process.env.MCP_AUTH_TOKEN = AUTH_SECRET
	})

	afterEach(() => {
		process.env = { ...originalEnv }
	})

	describe('protected-resource metadata', () => {
		it('returns RFC 9728 metadata on GET and handles OPTIONS/405', () => {
			const pre = createMockRes()
			protectedResourceHandler(
				createMockReq({ method: 'OPTIONS' }),
				pre.res,
			)
			expect(pre.state.statusCode).toBe(204)

			const bad = createMockRes()
			protectedResourceHandler(createMockReq({ method: 'POST' }), bad.res)
			expect(bad.state.statusCode).toBe(405)

			const ok = createMockRes()
			protectedResourceHandler(
				createMockReq({ method: 'GET', headers: BASE_HEADERS }),
				ok.res,
			)
			expect(ok.state.statusCode).toBe(200)
			expect(ok.state.headers['access-control-allow-origin']).toBe('*')
			expect(ok.state.body).toEqual({
				resource: 'https://gh-mcp.patmac.ca/api/mcp',
				authorization_servers: ['https://gh-mcp.patmac.ca'],
				bearer_methods_supported: ['header'],
				scopes_supported: ['github:commit', 'offline_access'],
			})
		})
	})

	describe('authorization-server metadata', () => {
		it('returns RFC 8414 metadata on GET and handles OPTIONS/405', () => {
			const pre = createMockRes()
			authorizationServerHandler(
				createMockReq({ method: 'OPTIONS' }),
				pre.res,
			)
			expect(pre.state.statusCode).toBe(204)

			const bad = createMockRes()
			authorizationServerHandler(
				createMockReq({ method: 'POST' }),
				bad.res,
			)
			expect(bad.state.statusCode).toBe(405)

			const ok = createMockRes()
			authorizationServerHandler(
				createMockReq({ method: 'GET', headers: BASE_HEADERS }),
				ok.res,
			)
			expect(ok.state.statusCode).toBe(200)
			expect(ok.state.body).toMatchObject({
				issuer: 'https://gh-mcp.patmac.ca',
				authorization_endpoint:
					'https://gh-mcp.patmac.ca/api/oauth/authorize',
				token_endpoint: 'https://gh-mcp.patmac.ca/api/oauth/token',
				registration_endpoint:
					'https://gh-mcp.patmac.ca/api/oauth/register',
				code_challenge_methods_supported: ['S256'],
			})
		})
	})

	describe('register (RFC 7591)', () => {
		it('registers a stateless client and validates redirect_uris', async () => {
			const badMethod = createMockRes()
			await registerHandler(
				createMockReq({ method: 'GET' }),
				badMethod.res,
			)
			expect(badMethod.state.statusCode).toBe(405)

			const badJson = createMockRes()
			await registerHandler(
				createMockReq({ method: 'POST', body: '{invalid' }),
				badJson.res,
			)
			expect(badJson.state.statusCode).toBe(400)

			const missingUri = createMockRes()
			await registerHandler(
				createMockReq({
					method: 'POST',
					body: { client_name: 'Gemini' },
				}),
				missingUri.res,
			)
			expect(missingUri.state.statusCode).toBe(400)

			const ok = createMockRes()
			await registerHandler(
				createMockReq({
					method: 'POST',
					body: {
						client_name: 'Gemini',
						redirect_uris: ['https://gemini.google.com/callback'],
					},
				}),
				ok.res,
			)
			expect(ok.state.statusCode).toBe(201)
			expect(ok.state.body).toMatchObject({
				client_name: 'Gemini',
				redirect_uris: ['https://gemini.google.com/callback'],
				token_endpoint_auth_method: 'none',
			})
			expect((ok.state.body as { client_id: string }).client_id).toMatch(
				/^mcp-/,
			)
		})
	})

	describe('authorize', () => {
		it('names the app from the redirect host when no client_name is sent', async () => {
			const { res, state } = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'GET',
					query: {
						client_id: 'mcp-cd0205d2fd6654712ded44b0',
						redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
						state: 'xyz',
						code_challenge: 'abc',
					},
				}),
				res,
				null,
			)
			const body = String(state.body)
			expect(body).toContain('Claude wants to connect to Patmac MCP')
			expect(body).not.toContain('<strong>mcp-cd0205')
		})

		it('renders the approval page on GET and rejects invalid redirect_uri', async () => {
			const bad = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'GET',
					query: { redirect_uri: 'javascript:alert(1)' },
				}),
				bad.res,
			)
			expect(bad.state.statusCode).toBe(400)

			const ok = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'GET',
					query: {
						client_id: 'mcp-123',
						client_name: 'Gemini <Test>',
						redirect_uri: 'https://gemini.google.com/callback',
						state: 'xyz',
						code_challenge: 'abc',
						code_challenge_method: 'S256',
						scope: 'github:commit',
					},
				}),
				ok.res,
				null,
			)
			expect(ok.state.statusCode).toBe(200)
			expect(ok.state.headers['content-type']).toContain('text/html')
			expect(String(ok.state.body)).toContain('Gemini &lt;Test&gt;')
			expect(String(ok.state.body)).toContain(
				'Sign in or create an account',
			)
			expect(String(ok.state.body)).not.toContain('passphrase')
			expect(String(ok.state.body)).not.toContain('MCP_AUTH_TOKEN')
			expect(String(ok.state.body)).toContain('gemini.google.com')
			expect(ok.state.headers['x-frame-options']).toBe('DENY')
			expect(ok.state.headers['content-security-policy']).toBe(
				"frame-ancestors 'none'",
			)
			expect(ok.state.headers['referrer-policy']).toBe('no-referrer')
		})

		it('requires PKCE with S256 on GET and POST', async () => {
			const query = {
				client_id: 'mcp-123',
				redirect_uri: 'https://gemini.google.com/callback',
				state: 'xyz',
			}

			const missing = createMockRes()
			await authorizeHandler(
				createMockReq({ method: 'GET', query }),
				missing.res,
			)
			expect(missing.state.statusCode).toBe(400)
			expect(missing.state.body).toMatchObject({
				error: 'invalid_request',
			})

			const plain = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'GET',
					query: {
						...query,
						code_challenge: 'abc',
						code_challenge_method: 'plain',
					},
				}),
				plain.res,
			)
			expect(plain.state.statusCode).toBe(400)

			const post = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'POST',
					headers: {
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams({
						...query,
						approval_token: 'anything',
					}).toString(),
				}),
				post.res,
				null,
			)
			expect(post.state.statusCode).toBe(400)
			expect(post.state.headers.location).toBeUndefined()
		})

		it('fails closed with 500 when the signing secret (MCP_AUTH_TOKEN) is missing', async () => {
			delete process.env.MCP_AUTH_TOKEN
			const res = createMockRes()
			await authorizeHandler(createMockReq({ method: 'GET' }), res.res)
			expect(res.state.statusCode).toBe(500)
			expect(JSON.stringify(res.state.body)).toContain('signing secret')
		})

		it('answers OPTIONS and refuses other methods', async () => {
			const pre = createMockRes()
			await authorizeHandler(
				createMockReq({ method: 'OPTIONS' }),
				pre.res,
			)
			expect(pre.state.statusCode).toBe(204)

			const put = createMockRes()
			await authorizeHandler(createMockReq({ method: 'PUT' }), put.res)
			expect(put.state.statusCode).toBe(405)
			expect(put.state.headers.allow).toBe('GET, POST, OPTIONS')

			const badBody = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: '{bad',
				}),
				badBody.res,
			)
			expect(badBody.state.statusCode).toBe(400)
		})
	})

	describe('token', () => {
		it('handles OPTIONS, wrong methods, a missing signing secret and bad bodies', async () => {
			const pre = createMockRes()
			await tokenHandler(createMockReq({ method: 'OPTIONS' }), pre.res)
			expect(pre.state.statusCode).toBe(204)

			const get = createMockRes()
			await tokenHandler(createMockReq({ method: 'GET' }), get.res)
			expect(get.state.statusCode).toBe(405)

			const badBody = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: '{bad',
				}),
				badBody.res,
			)
			expect(badBody.state.statusCode).toBe(400)

			for (const body of [
				{ grant_type: 'authorization_code' },
				{ grant_type: 'refresh_token' },
			]) {
				const missing = createMockRes()
				await tokenHandler(
					createMockReq({ method: 'POST', body }),
					missing.res,
				)
				expect(missing.state.statusCode).toBe(400)
				expect(missing.state.body).toMatchObject({
					error: 'invalid_request',
				})
			}

			const badRefresh = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'refresh_token',
						refresh_token: 'not.a-token',
					},
				}),
				badRefresh.res,
			)
			expect(badRefresh.state.statusCode).toBe(400)
			expect(badRefresh.state.body).toMatchObject({
				error: 'invalid_grant',
			})

			delete process.env.MCP_AUTH_TOKEN
			const noSecret = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: { grant_type: 'refresh_token' },
				}),
				noSecret.res,
			)
			expect(noSecret.state.statusCode).toBe(500)
			expect(JSON.stringify(noSecret.state.body)).toContain(
				'signing secret',
			)
		})

		it('exchanges authorization_code with valid PKCE S256 and supports reusable refresh_token', async () => {
			vi.mocked(getSubscriberFeatures).mockResolvedValue(ALL_FEATURES)
			const verifier = 'verifier-1234567890-abcdef'
			const challenge = base64UrlEncode(
				createHash('sha256').update(verifier, 'ascii').digest(),
			)
			const code = signToken(
				{
					typ: 'code',
					client_id: 'mcp-123',
					redirect_uri: 'https://gemini.google.com/callback',
					code_challenge: challenge,
					code_challenge_method: 'S256',
					scope: 'github:commit offline_access',
					sub: 'user_paid',
					role: 'subscriber',
					exp: Math.floor(Date.now() / 1000) + 600,
				},
				AUTH_SECRET,
			)

			const ok = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					headers: {
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams({
						grant_type: 'authorization_code',
						code,
						redirect_uri: 'https://gemini.google.com/callback',
						code_verifier: verifier,
					}).toString(),
				}),
				ok.res,
			)
			expect(ok.state.statusCode).toBe(200)
			const tokens = ok.state.body as {
				access_token: string
				refresh_token: string
				token_type: string
				expires_in: number
			}
			expect(tokens.token_type).toBe('Bearer')
			expect(tokens.expires_in).toBe(86400)

			const refresh = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: {
						grant_type: 'refresh_token',
						refresh_token: tokens.refresh_token,
					},
				}),
				refresh.res,
			)
			expect(refresh.state.statusCode).toBe(200)
			expect(
				(refresh.state.body as { refresh_token: string }).refresh_token,
			).toBe(tokens.refresh_token)
		})

		it('rejects bad or missing PKCE, expired code, redirect mismatch, and unsupported grants', async () => {
			const challenge = base64UrlEncode(
				createHash('sha256').update('good-verifier', 'ascii').digest(),
			)
			const code = signToken(
				{
					typ: 'code',
					client_id: 'mcp-123',
					redirect_uri: 'https://gemini.google.com/callback',
					code_challenge: challenge,
					code_challenge_method: 'S256',
					scope: 'github:commit',
					sub: 'user_paid',
					exp: Math.floor(Date.now() / 1000) + 600,
				},
				AUTH_SECRET,
			)

			const badPkce = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'authorization_code',
						code,
						code_verifier: 'wrong',
					},
				}),
				badPkce.res,
			)
			expect(badPkce.state.statusCode).toBe(400)

			const badRedirect = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'authorization_code',
						code,
						redirect_uri: 'https://evil.example/cb',
						code_verifier: 'good-verifier',
					},
				}),
				badRedirect.res,
			)
			expect(badRedirect.state.statusCode).toBe(400)

			const noPkce = signToken(
				{
					typ: 'code',
					client_id: 'mcp-123',
					redirect_uri: 'https://gemini.google.com/callback',
					scope: 'github:commit',
					sub: 'user_paid',
					exp: Math.floor(Date.now() / 1000) + 600,
				},
				AUTH_SECRET,
			)
			const noPkceRes = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: { grant_type: 'authorization_code', code: noPkce },
				}),
				noPkceRes.res,
			)
			expect(noPkceRes.state.statusCode).toBe(400)
			expect(noPkceRes.state.body).toMatchObject({
				error: 'invalid_grant',
			})

			const expired = signToken(
				{ typ: 'code', exp: Math.floor(Date.now() / 1000) - 5 },
				AUTH_SECRET,
			)
			const expiredRes = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: { grant_type: 'authorization_code', code: expired },
				}),
				expiredRes.res,
			)
			expect(expiredRes.state.statusCode).toBe(400)

			const unsupported = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: { grant_type: 'client_credentials' },
				}),
				unsupported.res,
			)
			expect(unsupported.state.statusCode).toBe(400)
			expect(unsupported.state.body).toMatchObject({
				error: 'unsupported_grant_type',
			})
		})
	})

	describe('Clerk users', () => {
		const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
		const VERIFIER = 'subscriber-verifier-1234567890'
		const CHALLENGE = base64UrlEncode(
			createHash('sha256').update(VERIFIER, 'ascii').digest(),
		)
		const oauthParams = {
			client_id: 'mcp-sub',
			redirect_uri: REDIRECT,
			state: 'st-sub',
			code_challenge: CHALLENGE,
			code_challenge_method: 'S256',
			scope: 'github:commit offline_access',
		}
		const paying: ClerkApproval = {
			userId: 'user_paid',
			email: 'sub<x>@example.com',
			features: ALL_FEATURES,
		}
		const unpaid: ClerkApproval = {
			userId: 'user_free',
			email: 'free@example.com',
			features: NO_FEATURES,
		}

		beforeEach(() => {
			vi.mocked(getSubscriberFeatures).mockResolvedValue(ALL_FEATURES)
		})

		async function getPage(approval: ClerkApproval | null | undefined) {
			const res = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'GET',
					headers: BASE_HEADERS,
					query: oauthParams,
				}),
				res.res,
				approval,
			)
			return res.state
		}

		async function postForm(
			form: Record<string, string>,
			approval: ClerkApproval | null | undefined,
		) {
			const res = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'POST',
					headers: {
						...BASE_HEADERS,
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams(form).toString(),
				}),
				res.res,
				approval,
			)
			return res.state
		}

		function approvalTokenFrom(html: string): string {
			const match = html.match(/name="approval_token" value="([^"]+)"/)
			if (!match) throw new Error('no approval_token on the page')
			return match[1]
		}

		function approvalToken(overrides: Record<string, unknown> = {}) {
			return signToken(
				{
					typ: 'approval',
					sub: paying.userId,
					client_id: oauthParams.client_id,
					redirect_uri: REDIRECT,
					code_challenge: CHALLENGE,
					exp: Math.floor(Date.now() / 1000) + 600,
					...overrides,
				},
				AUTH_SECRET,
			)
		}

		it("says sign-in isn't set up, with no form, when Clerk is not configured", async () => {
			const page = await getPage(undefined)
			const html = String(page.body)
			expect(page.statusCode).toBe(503)
			expect(page.headers['x-frame-options']).toBe('DENY')
			expect(page.headers['cache-control']).toBe('no-store')
			expect(html).toContain("Sign-in isn't set up on this server yet")
			expect(html).not.toContain('<form')
			expect(html).not.toContain('passphrase')
			expect(html).not.toContain('Sign in or create an account')
			expect(html).not.toContain('approval_token')

			const post = await postForm(
				{ ...oauthParams, approval_token: approvalToken() },
				undefined,
			)
			expect(post.statusCode).toBe(503)
			expect(post.headers.location).toBeUndefined()
			expect(String(post.body)).not.toContain('<form')
		})

		it('offers sign-in back to the full authorize URL when signed out', async () => {
			const page = await getPage(null)
			const html = String(page.body)
			expect(page.statusCode).toBe(200)
			expect(page.headers['x-frame-options']).toBe('DENY')
			expect(html).toContain('Sign in or create an account')
			const back = new URL('https://gh-mcp.patmac.ca/api/oauth/authorize')
			for (const [k, v] of Object.entries(oauthParams)) {
				back.searchParams.set(k, v)
			}
			expect(html).toContain(
				escapeAttr(
					`/sign-in?redirect_url=${encodeURIComponent(back.toString())}`,
				),
			)
			expect(html).not.toContain('passphrase')
			expect(html).not.toContain('<form')
			expect(html).not.toContain('approval_token')
		})

		it('points a signed-in user without the paid feature to /pricing', async () => {
			const page = await getPage(unpaid)
			const html = String(page.body)
			expect(html).toContain('free@example.com')
			expect(html).toContain('href="/pricing"')
			expect(html).not.toContain('approval_token')
			expect(html).not.toContain('<form')
		})

		it('shows "Approve as" with a signed approval_token for a paying subscriber', async () => {
			const page = await getPage(paying)
			const html = String(page.body)
			expect(html).toContain('Approve as sub&lt;x&gt;@example.com')
			const payload = verifyToken(
				approvalTokenFrom(html),
				AUTH_SECRET,
				'approval',
			)
			expect(payload).toMatchObject({
				sub: 'user_paid',
				client_id: 'mcp-sub',
				redirect_uri: REDIRECT,
				code_challenge: CHALLENGE,
			})

			const noEmail = await getPage({ ...paying, email: null })
			expect(String(noEmail.body)).toContain('Approve as your account')
			expect(html).toContain(
				'Your plan includes GitHub, Vercel, Google Search Console, Google Colab.',
			)
			expect(html).toContain('href="/connections"')
		})

		it('lets a subscriber with any one service approve, and names it', async () => {
			const vercelOnly = {
				...paying,
				features: { ...NO_FEATURES, vercel: true },
			}
			const page = await getPage(vercelOnly)
			const html = String(page.body)
			expect(html).toContain('Your plan includes Vercel.')
			const res = await postForm(
				{ ...oauthParams, approval_token: approvalTokenFrom(html) },
				vercelOnly,
			)
			expect(res.statusCode).toBe(302)
		})

		it('issues a subscriber code for a valid approval and the live session', async () => {
			const page = await getPage(paying)
			const res = await postForm(
				{
					...oauthParams,
					approval_token: approvalTokenFrom(String(page.body)),
				},
				paying,
			)
			expect(res.statusCode).toBe(302)
			const loc = new URL(String(res.headers.location))
			expect(loc.origin + loc.pathname).toBe(REDIRECT)
			expect(loc.searchParams.get('state')).toBe('st-sub')
			const code = verifyToken(
				String(loc.searchParams.get('code')),
				AUTH_SECRET,
				'code',
			)
			expect(code).toMatchObject({
				sub: 'user_paid',
				role: 'subscriber',
				client_id: 'mcp-sub',
				code_challenge: CHALLENGE,
			})
		})

		it('refuses approvals that do not match the live session', async () => {
			const cases: Array<{
				form: Record<string, string>
				approval: ClerkApproval | null
				message: string
			}> = [
				{
					form: { ...oauthParams },
					approval: paying,
					message: 'expired',
				},
				{
					form: { ...oauthParams, approval_token: approvalToken() },
					approval: null,
					message: 'signed out',
				},
				{
					form: { ...oauthParams, approval_token: approvalToken() },
					approval: { ...paying, features: NO_FEATURES },
					message: 'active Patmac MCP subscription',
				},
				{
					form: {
						...oauthParams,
						approval_token: `${approvalToken()}x`,
					},
					approval: paying,
					message: 'expired',
				},
				{
					form: {
						...oauthParams,
						approval_token: approvalToken({
							exp: Math.floor(Date.now() / 1000) - 1,
						}),
					},
					approval: paying,
					message: 'expired',
				},
				{
					form: {
						...oauthParams,
						approval_token: approvalToken({ typ: 'code' }),
					},
					approval: paying,
					message: 'expired',
				},
				{
					form: { ...oauthParams, approval_token: '' },
					approval: paying,
					message: 'expired',
				},
				{
					form: { ...oauthParams, approval_token: approvalToken() },
					approval: { ...paying, userId: 'user_other' },
					message: 'does not match',
				},
				{
					form: {
						...oauthParams,
						redirect_uri: 'https://evil.example/callback',
						approval_token: approvalToken(),
					},
					approval: paying,
					message: 'does not match',
				},
				{
					form: {
						...oauthParams,
						client_id: 'other-client',
						approval_token: approvalToken(),
					},
					approval: paying,
					message: 'does not match',
				},
				{
					form: {
						...oauthParams,
						code_challenge: 'another-challenge',
						approval_token: approvalToken(),
					},
					approval: paying,
					message: 'does not match',
				},
			]

			for (const { form, approval, message } of cases) {
				const res = await postForm(form, approval)
				expect(res.statusCode, message).toBe(403)
				expect(res.headers.location).toBeUndefined()
				expect(res.headers['x-frame-options']).toBe('DENY')
				expect(String(res.body)).toContain(message)
			}
		})

		it('ignores a passphrase, even the signing secret itself', async () => {
			for (const [approval, message] of [
				[null, 'signed out'],
				[unpaid, 'active Patmac MCP subscription'],
				[paying, 'expired'],
			] as const) {
				const res = await postForm(
					{ ...oauthParams, passphrase: AUTH_SECRET },
					approval,
				)
				expect(res.statusCode).toBe(403)
				expect(res.headers.location).toBeUndefined()
				expect(String(res.body)).toContain(message)
				expect(String(res.body)).not.toContain('passphrase')
			}
		})

		function subscriberCode(claims: Record<string, unknown>) {
			return signToken(
				{
					typ: 'code',
					client_id: 'mcp-sub',
					redirect_uri: REDIRECT,
					code_challenge: CHALLENGE,
					code_challenge_method: 'S256',
					scope: 'github:commit offline_access',
					exp: Math.floor(Date.now() / 1000) + 600,
					...claims,
				},
				AUTH_SECRET,
			)
		}

		async function exchange(code: string) {
			const res = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'authorization_code',
						code,
						redirect_uri: REDIRECT,
						code_verifier: VERIFIER,
					},
				}),
				res.res,
			)
			return res.state
		}

		async function refresh(refreshToken: string) {
			const res = createMockRes()
			await tokenHandler(
				createMockReq({
					method: 'POST',
					body: {
						grant_type: 'refresh_token',
						refresh_token: refreshToken,
					},
				}),
				res.res,
			)
			return res.state
		}

		it('carries sub and role into subscriber access and refresh tokens', async () => {
			const res = await exchange(
				subscriberCode({ sub: 'user_paid', role: 'subscriber' }),
			)
			expect(res.statusCode).toBe(200)
			const body = res.body as {
				access_token: string
				refresh_token: string
			}
			expect(
				verifyToken(body.access_token, AUTH_SECRET, 'access'),
			).toMatchObject({ sub: 'user_paid', role: 'subscriber' })
			expect(
				verifyToken(body.refresh_token, AUTH_SECRET, 'refresh'),
			).toMatchObject({ sub: 'user_paid', role: 'subscriber' })

			const refreshed = await refresh(body.refresh_token)
			expect(refreshed.statusCode).toBe(200)
			expect(getSubscriberFeatures).toHaveBeenCalledWith('user_paid')
			expect(
				verifyToken(
					(refreshed.body as { access_token: string }).access_token,
					AUTH_SECRET,
					'access',
				),
			).toMatchObject({ sub: 'user_paid', role: 'subscriber' })
		})

		it('refuses to refresh once the subscription is not active', async () => {
			const res = await exchange(
				subscriberCode({ sub: 'user_paid', role: 'subscriber' }),
			)
			const { refresh_token } = res.body as { refresh_token: string }
			vi.mocked(getSubscriberFeatures).mockResolvedValue(NO_FEATURES)
			const refused = await refresh(refresh_token)
			expect(refused.statusCode).toBe(400)
			expect(refused.body).toEqual({
				error: 'invalid_grant',
				error_description:
					'Your Patmac MCP subscription is not active.',
			})
		})

		it('refuses grants that name no Clerk user', async () => {
			const noSub = await exchange(subscriberCode({ role: 'subscriber' }))
			expect(noSub.statusCode).toBe(400)
			expect(noSub.body).toMatchObject({ error: 'invalid_grant' })

			// An old owner-style code carries neither sub nor role.
			const ownerStyle = await exchange(subscriberCode({}))
			expect(ownerStyle.statusCode).toBe(400)
			expect(ownerStyle.body).toMatchObject({ error: 'invalid_grant' })

			const numericSub = await exchange(subscriberCode({ sub: 42 }))
			expect(numericSub.statusCode).toBe(400)

			const emptySub = await exchange(subscriberCode({ sub: '' }))
			expect(emptySub.statusCode).toBe(400)

			const badRefresh = signToken(
				{
					typ: 'refresh',
					client_id: 'mcp-sub',
					scope: 'github:commit',
					role: 'subscriber',
					exp: Math.floor(Date.now() / 1000) + 600,
				},
				AUTH_SECRET,
			)
			const refused = await refresh(badRefresh)
			expect(refused.statusCode).toBe(400)
			expect(refused.body).toMatchObject({ error: 'invalid_grant' })

			const ownerRefresh = signToken(
				{
					typ: 'refresh',
					client_id: 'mcp-sub',
					scope: 'github:commit',
					exp: Math.floor(Date.now() / 1000) + 600,
				},
				AUTH_SECRET,
			)
			const ownerRefused = await refresh(ownerRefresh)
			expect(ownerRefused.statusCode).toBe(400)
			expect(ownerRefused.body).toMatchObject({ error: 'invalid_grant' })
			expect(getSubscriberFeatures).not.toHaveBeenCalled()
		})
	})
})

function escapeAttr(value: string): string {
	return value.replace(/&/g, '&amp;')
}
