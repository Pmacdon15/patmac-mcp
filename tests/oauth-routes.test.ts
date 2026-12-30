import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import authorizationServerHandler from '../api/oauth/authorization-server.js'
import authorizeHandler from '../api/oauth/authorize.js'
import protectedResourceHandler from '../api/oauth/protected-resource.js'
import registerHandler from '../api/oauth/register.js'
import tokenHandler from '../api/oauth/token.js'
import { base64UrlEncode, signToken } from '../lib/oauth.js'
import { createMockReq, createMockRes } from './helpers.js'

const AUTH_SECRET = 'test-mcp-auth-token'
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
		it('renders HTML approval form on GET and rejects invalid redirect_uri', async () => {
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
			)
			expect(ok.state.statusCode).toBe(200)
			expect(ok.state.headers['content-type']).toContain('text/html')
			expect(String(ok.state.body)).toContain('Gemini &lt;Test&gt;')
			expect(String(ok.state.body)).toContain('name="passphrase"')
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
						passphrase: AUTH_SECRET,
					}).toString(),
				}),
				post.res,
			)
			expect(post.state.statusCode).toBe(400)
			expect(post.state.headers.location).toBeUndefined()
		})

		it('rejects wrong passphrase with 401 and redirects 302 with signed code on success', async () => {
			const wrong = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'POST',
					headers: {
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams({
						client_id: 'mcp-123',
						redirect_uri: 'https://gemini.google.com/callback',
						state: 'st-1',
						code_challenge: 'chal',
						code_challenge_method: 'S256',
						passphrase: 'wrong',
					}).toString(),
				}),
				wrong.res,
			)
			expect(wrong.state.statusCode).toBe(401)
			expect(String(wrong.state.body)).toContain('Invalid passphrase')
			expect(wrong.state.headers['x-frame-options']).toBe('DENY')

			const ok = createMockRes()
			await authorizeHandler(
				createMockReq({
					method: 'POST',
					headers: {
						'content-type': 'application/x-www-form-urlencoded',
					},
					body: new URLSearchParams({
						client_id: 'mcp-123',
						redirect_uri: 'https://gemini.google.com/callback',
						state: 'st-1',
						code_challenge: 'chal',
						code_challenge_method: 'S256',
						scope: 'github:commit offline_access',
						passphrase: AUTH_SECRET,
					}).toString(),
				}),
				ok.res,
			)
			expect(ok.state.statusCode).toBe(302)
			const loc = new URL(String(ok.state.headers.location))
			expect(loc.origin + loc.pathname).toBe(
				'https://gemini.google.com/callback',
			)
			expect(loc.searchParams.get('state')).toBe('st-1')
			expect(loc.searchParams.get('code')).toBeTruthy()
		})

		it('fails closed with 500 when MCP_AUTH_TOKEN is missing', async () => {
			delete process.env.MCP_AUTH_TOKEN
			const res = createMockRes()
			await authorizeHandler(createMockReq({ method: 'GET' }), res.res)
			expect(res.state.statusCode).toBe(500)
		})
	})

	describe('token', () => {
		it('exchanges authorization_code with valid PKCE S256 and supports reusable refresh_token', async () => {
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
})
