import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signToken } from '../lib/oauth'
import { SEARCH_CONSOLE_SCOPES } from '../lib/search-console'
import { getSubscriberOauthToken, userHasPaidFeature } from '../lib/subscriber'
import mcpHandler from '../server/mcp'
import { createMockReq, createMockRes, makeFetchResponse } from './helpers'

vi.mock('../lib/subscriber', () => ({
	userHasPaidFeature: vi.fn(),
	getSubscriberOauthToken: vi.fn(),
}))

const AUTH_SECRET = 'static-mcp-secret'
const BASE_HEADERS = {
	'x-forwarded-proto': 'https',
	'x-forwarded-host': 'gh-mcp.patmac.ca',
}

function authHeaders(token = AUTH_SECRET) {
	return {
		...BASE_HEADERS,
		authorization: `Bearer ${token}`,
		'content-type': 'application/json',
	}
}

describe('api/mcp', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		process.env.MCP_AUTH_TOKEN = AUTH_SECRET
		process.env.GITHUB_TOKEN = 'ghp_test_token'
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	it('handles OPTIONS preflight and rejects non-POST methods', async () => {
		const pre = createMockRes()
		await mcpHandler(createMockReq({ method: 'OPTIONS' }), pre.res)
		expect(pre.state.statusCode).toBe(204)
		expect(pre.state.headers['access-control-allow-origin']).toBe('*')

		const getRes = createMockRes()
		await mcpHandler(createMockReq({ method: 'GET' }), getRes.res)
		expect(getRes.state.statusCode).toBe(405)
	})

	it('returns 500 when MCP_AUTH_TOKEN is missing', async () => {
		delete process.env.MCP_AUTH_TOKEN
		const res = createMockRes()
		await mcpHandler(createMockReq({ method: 'POST', body: {} }), res.res)
		expect(res.state.statusCode).toBe(500)
	})

	it('returns 401 with WWW-Authenticate resource_metadata when missing or invalid token', async () => {
		const missing = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: BASE_HEADERS,
				body: { jsonrpc: '2.0', id: 1, method: 'ping' },
			}),
			missing.res,
		)
		expect(missing.state.statusCode).toBe(401)
		expect(String(missing.state.headers['www-authenticate'])).toContain(
			'resource_metadata="https://gh-mcp.patmac.ca/.well-known/oauth-protected-resource"',
		)
		expect(String(missing.state.headers['www-authenticate'])).not.toContain(
			'invalid_token',
		)

		const invalid = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders('bad-token'),
				body: { jsonrpc: '2.0', id: 1, method: 'ping' },
			}),
			invalid.res,
		)
		expect(invalid.state.statusCode).toBe(401)
		expect(String(invalid.state.headers['www-authenticate'])).toContain(
			'error="invalid_token"',
		)
	})

	it('accepts both raw MCP_AUTH_TOKEN and signed OAuth access_token', async () => {
		const rawRes = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(AUTH_SECRET),
				body: { jsonrpc: '2.0', id: 1, method: 'ping' },
			}),
			rawRes.res,
		)
		expect(rawRes.state.statusCode).toBe(200)
		expect(rawRes.state.body).toEqual({ jsonrpc: '2.0', id: 1, result: {} })

		const oauthToken = signToken(
			{ typ: 'access', exp: Math.floor(Date.now() / 1000) + 300 },
			AUTH_SECRET,
		)
		const oauthRes = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(oauthToken),
				body: { jsonrpc: '2.0', id: 2, method: 'initialize' },
			}),
			oauthRes.res,
		)
		expect(oauthRes.state.statusCode).toBe(200)
		expect(oauthRes.state.body).toMatchObject({
			jsonrpc: '2.0',
			id: 2,
			result: { serverInfo: { name: 'github-signed-commit-mcp' } },
		})
	})

	it('handles notifications/initialized, batch requests, tools/list, and errors', async () => {
		const notif = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: { jsonrpc: '2.0', method: 'notifications/initialized' },
			}),
			notif.res,
		)
		expect(notif.state.statusCode).toBe(202)

		const batch = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: [
					{ jsonrpc: '2.0', id: 1, method: 'ping' },
					{ jsonrpc: '2.0', method: 'notifications/initialized' },
				],
			}),
			batch.res,
		)
		expect(batch.state.statusCode).toBe(200)
		expect(batch.state.body).toEqual([
			{ jsonrpc: '2.0', id: 1, result: {} },
		])

		const badJson = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: '{bad',
			}),
			badJson.res,
		)
		expect(badJson.state.statusCode).toBe(400)

		const list = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
			}),
			list.res,
		)
		const toolNames = (
			list.state.body as { result: { tools: Array<{ name: string }> } }
		).result.tools.map((t) => t.name)
		expect(toolNames).toContain('commit_signed_files')
		expect(toolNames).toContain('get_branch_head')
		expect(toolNames).toContain('vercel_list_projects')
		expect(toolNames).toContain('archive_repository')
		expect(toolNames).toContain('unarchive_repository')
		expect(toolNames).toContain('search_console_list_sites')
		expect(toolNames).toContain('colab_get_subscription')
		expect(toolNames).toContain('colab_execute_code')
		expect(toolNames).toHaveLength(38)

		const unknownTool = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 4,
					method: 'tools/call',
					params: { name: 'nonexistent_tool', arguments: {} },
				},
			}),
			unknownTool.res,
		)
		expect(unknownTool.state.body).toMatchObject({
			error: { code: -32602 },
		})

		const unknownMethod = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: { jsonrpc: '2.0', id: 5, method: 'nope/method' },
			}),
			unknownMethod.res,
		)
		expect(unknownMethod.state.body).toMatchObject({
			error: { code: -32601 },
		})
	})

	it('executes get_branch_head via mocked GitHub GraphQL', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			makeFetchResponse({
				data: {
					repository: {
						ref: {
							name: 'main',
							target: {
								oid: 'abc123',
								message: 'Initial commit',
								committedDate: '2026-12-18T00:00:00Z',
								url: 'https://github.com/Pmacdon15/patmac-mcp/commit/abc123',
							},
						},
					},
				},
			}),
		)

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 5,
					method: 'tools/call',
					params: {
						name: 'get_branch_head',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac-mcp',
							branch: 'main',
						},
					},
				},
			}),
			res.res,
		)

		const text = (
			res.state.body as { result: { content: Array<{ text: string }> } }
		).result.content[0].text
		expect(JSON.parse(text)).toMatchObject({
			oid: 'abc123',
			branch: 'main',
		})
	})

	it('executes commit_signed_files with auto head lookup, UTF-8 base64, deletions, and signature field', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					data: {
						repository: {
							ref: {
								name: 'feat/test',
								target: {
									oid: 'head-oid-1',
									message: 'prev',
									committedDate: '2026-12-18T00:00:00Z',
									url: 'https://github.com/Pmacdon15/patmac-mcp/commit/head-oid-1',
								},
							},
						},
					},
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					data: {
						createCommitOnBranch: {
							commit: {
								oid: 'new-oid-2',
								url: 'https://github.com/Pmacdon15/patmac-mcp/commit/new-oid-2',
								signature: {
									isValid: true,
									state: 'VALID',
									wasSignedByGitHub: true,
								},
							},
						},
					},
				}),
			)

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 6,
					method: 'tools/call',
					params: {
						name: 'commit_signed_files',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac-mcp',
							branch: 'refs/heads/feat/test',
							message: 'Headline line\n\nBody text',
							additions: [
								{ path: 'hello.txt', content: 'héllo 🌍' },
							],
							deletions: [{ path: 'old.txt' }],
						},
					},
				},
			}),
			res.res,
		)

		const mutationCall = fetchMock.mock.calls[1]
		const sentBody = JSON.parse(String(mutationCall[1]?.body))
		expect(sentBody.query).toContain('signature {')
		expect(sentBody.query).not.toContain('verification')
		expect(sentBody.variables.input.expectedHeadOid).toBe('head-oid-1')
		expect(sentBody.variables.input.branch.branchName).toBe('feat/test')
		expect(sentBody.variables.input.message).toEqual({
			headline: 'Headline line',
			body: 'Body text',
		})
		expect(sentBody.variables.input.fileChanges.additions[0].contents).toBe(
			Buffer.from('héllo 🌍', 'utf8').toString('base64'),
		)
		expect(sentBody.variables.input.fileChanges.deletions).toEqual([
			{ path: 'old.txt' },
		])

		const text = (
			res.state.body as { result: { content: Array<{ text: string }> } }
		).result.content[0].text
		expect(JSON.parse(text)).toMatchObject({
			oid: 'new-oid-2',
			signature: {
				isValid: true,
				state: 'VALID',
				wasSignedByGitHub: true,
			},
		})
	})

	it('explains GitHub token permission errors clearly', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({
				errors: [
					{
						message:
							'Resource not accessible by personal access token',
					},
				],
			}),
		)

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 9,
					method: 'tools/call',
					params: {
						name: 'get_branch_head',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac-mcp',
							branch: 'main',
						},
					},
				},
			}),
			res.res,
		)

		const body = res.state.body as {
			result: { isError: boolean; content: { text: string }[] }
		}
		expect(body.result.isError).toBe(true)
		expect(body.result.content[0].text).toContain(
			'GITHUB_TOKEN lacks permission',
		)
		expect(body.result.content[0].text).toContain(
			'Contents: Read and write',
		)
	})

	it('surfaces GraphQL errors and missing GITHUB_TOKEN as MCP tool isError results', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({
				errors: [{ message: 'Bad credentials' }],
			}),
		)

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 7,
					method: 'tools/call',
					params: {
						name: 'get_branch_head',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac-mcp',
							branch: 'main',
						},
					},
				},
			}),
			res.res,
		)

		expect(res.state.body).toMatchObject({
			result: {
				isError: true,
				content: [
					{
						type: 'text',
						text: 'GitHub GraphQL error: Bad credentials',
					},
				],
			},
		})

		delete process.env.GITHUB_TOKEN
		const noToken = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 8,
					method: 'tools/call',
					params: {
						name: 'get_branch_head',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac-mcp',
							branch: 'main',
						},
					},
				},
			}),
			noToken.res,
		)
		expect(noToken.state.body).toMatchObject({
			result: { isError: true },
		})
	})

	it('executes archive_repository through tools/call with GITHUB_TOKEN', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					full_name: 'Pmacdon15/patmac.org',
					html_url: 'https://github.com/Pmacdon15/patmac.org',
					archived: false,
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					full_name: 'Pmacdon15/patmac.org',
					html_url: 'https://github.com/Pmacdon15/patmac.org',
					archived: true,
				}),
			)

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 9,
					method: 'tools/call',
					params: {
						name: 'archive_repository',
						arguments: {
							owner: 'Pmacdon15',
							repo: 'patmac.org',
							confirm: 'Pmacdon15/patmac.org',
						},
					},
				},
			}),
			res.res,
		)

		const body = res.state.body as {
			result: { isError?: boolean; content: Array<{ text: string }> }
		}
		expect(body.result.isError).toBeFalsy()
		expect(JSON.parse(body.result.content[0].text)).toEqual({
			repository: 'Pmacdon15/patmac.org',
			url: 'https://github.com/Pmacdon15/patmac.org',
			archived: true,
			changed: true,
		})
		const patchInit = fetchMock.mock.calls[1][1] ?? {}
		expect(
			(patchInit.headers as Record<string, string>).Authorization,
		).toBe('Bearer ghp_test_token')
	})

	it('routes search_console_* tools without needing GITHUB_TOKEN', async () => {
		delete process.env.GITHUB_TOKEN
		delete process.env.GOOGLE_CLIENT_ID
		delete process.env.GOOGLE_CLIENT_SECRET
		delete process.env.GOOGLE_REFRESH_TOKEN

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 10,
					method: 'tools/call',
					params: {
						name: 'search_console_list_sites',
						arguments: {},
					},
				},
			}),
			res.res,
		)

		const body = res.state.body as {
			result: { isError?: boolean; content: Array<{ text: string }> }
		}
		expect(body.result.isError).toBe(true)
		expect(body.result.content[0].text).toContain(
			'Search Console is not configured: set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN',
		)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('routes colab_* tools without needing GITHUB_TOKEN', async () => {
		delete process.env.GITHUB_TOKEN
		delete process.env.GOOGLE_CLIENT_ID
		delete process.env.GOOGLE_CLIENT_SECRET
		delete process.env.GOOGLE_REFRESH_TOKEN
		delete process.env.COLAB_CLIENT_ID
		delete process.env.COLAB_CLIENT_SECRET
		delete process.env.COLAB_REFRESH_TOKEN
		delete process.env.COLAB_QUOTA_PROJECT

		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(),
				body: {
					jsonrpc: '2.0',
					id: 11,
					method: 'tools/call',
					params: {
						name: 'colab_get_subscription',
						arguments: {},
					},
				},
			}),
			res.res,
		)

		const body = res.state.body as {
			result: { isError?: boolean; content: Array<{ text: string }> }
		}
		expect(body.result.isError).toBe(true)
		expect(body.result.content[0].text).toContain(
			'Google Colab is not configured:',
		)
		expect(fetch).not.toHaveBeenCalled()
	})
})

describe('api/mcp for subscribers', () => {
	const originalEnv = { ...process.env }
	const USER = 'user_paid'
	const SUBSCRIBER_TOOLS = [
		'commit_signed_files',
		'get_branch_head',
		'archive_repository',
		'unarchive_repository',
		'search_console_list_sites',
		'search_console_search_analytics',
		'search_console_inspect_url',
		'search_console_list_sitemaps',
	]

	function subscriberToken(claims: Record<string, unknown> = {}) {
		return signToken(
			{
				typ: 'access',
				client_id: 'mcp-sub',
				scope: 'github:commit offline_access',
				sub: USER,
				role: 'subscriber',
				exp: Math.floor(Date.now() / 1000) + 300,
				...claims,
			},
			AUTH_SECRET,
		)
	}

	async function call(
		body: unknown,
		token = subscriberToken(),
	): Promise<{
		statusCode: number
		headers: Record<string, unknown>
		body: unknown
	}> {
		const res = createMockRes()
		await mcpHandler(
			createMockReq({
				method: 'POST',
				headers: authHeaders(token),
				body,
			}),
			res.res,
		)
		return res.state
	}

	function toolCall(name: string, args: Record<string, unknown> = {}) {
		return {
			jsonrpc: '2.0',
			id: 7,
			method: 'tools/call',
			params: { name, arguments: args },
		}
	}

	function toolText(body: unknown) {
		const result = (
			body as {
				result: { isError?: boolean; content: Array<{ text: string }> }
			}
		).result
		return {
			isError: result.isError === true,
			text: result.content[0].text,
		}
	}

	beforeEach(() => {
		process.env.MCP_AUTH_TOKEN = AUTH_SECRET
		process.env.GITHUB_TOKEN = 'ghp_owner_token'
		process.env.GOOGLE_CLIENT_ID = 'owner-client'
		process.env.GOOGLE_CLIENT_SECRET = 'owner-secret'
		process.env.GOOGLE_REFRESH_TOKEN = 'owner-refresh'
		vi.stubGlobal('fetch', vi.fn())
		vi.mocked(userHasPaidFeature).mockResolvedValue(true)
		vi.mocked(getSubscriberOauthToken).mockImplementation(
			async (_userId, provider) =>
				provider === 'github' ? 'gho_subscriber' : 'ya29.subscriber',
		)
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	it('lists only the subscriber tools, worded for their own accounts', async () => {
		const res = await call({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
		expect(res.statusCode).toBe(200)
		const tools = (
			res.body as {
				result: { tools: Array<{ name: string; description: string }> }
			}
		).result.tools
		expect(tools.map((t) => t.name).sort()).toEqual(
			[...SUBSCRIBER_TOOLS].sort(),
		)
		for (const tool of tools) {
			expect(tool.description).not.toContain('GITHUB_TOKEN')
			expect(tool.description).not.toContain("owner's Google account")
		}
		expect(userHasPaidFeature).toHaveBeenCalledWith(USER)
	})

	it('refuses owner-only Vercel and Colab tools as unknown', async () => {
		for (const name of ['vercel_list_projects', 'colab_get_subscription']) {
			const res = await call(toolCall(name))
			expect(res.body).toMatchObject({
				error: { code: -32602, message: `Unknown tool: ${name}` },
			})
		}
		expect(fetch).not.toHaveBeenCalled()
		expect(getSubscriberOauthToken).not.toHaveBeenCalled()
	})

	it('returns 403 insufficient_scope when the subscription is not active', async () => {
		vi.mocked(userHasPaidFeature).mockResolvedValue(false)
		const res = await call({ jsonrpc: '2.0', id: 1, method: 'ping' })
		expect(res.statusCode).toBe(403)
		expect(String(res.headers['www-authenticate'])).toContain(
			'error="insufficient_scope"',
		)
		expect(String(res.headers['www-authenticate'])).toContain(
			'subscription is not active',
		)
		expect(res.body).toMatchObject({
			jsonrpc: '2.0',
			id: null,
			error: { code: -32003 },
		})
		expect(
			(res.body as { error: { message: string } }).error.message,
		).toContain('https://gh-mcp.patmac.ca/pricing')
		expect(fetch).not.toHaveBeenCalled()
	})

	it('refuses tokens that claim a subscriber without naming one', async () => {
		for (const token of [
			subscriberToken({ sub: undefined }),
			subscriberToken({ sub: '' }),
			subscriberToken({ sub: 42 }),
		]) {
			const res = await call(
				{ jsonrpc: '2.0', id: 1, method: 'ping' },
				token,
			)
			expect(res.statusCode).toBe(401)
			expect(String(res.headers['www-authenticate'])).toContain(
				'error="invalid_token"',
			)
		}
		expect(userHasPaidFeature).not.toHaveBeenCalled()
	})

	it('treats a token with a subject but no role as a subscriber', async () => {
		const res = await call(
			{ jsonrpc: '2.0', id: 1, method: 'tools/list' },
			subscriberToken({ role: undefined }),
		)
		const tools = (res.body as { result: { tools: unknown[] } }).result
			.tools
		expect(tools).toHaveLength(SUBSCRIBER_TOOLS.length)
	})

	it("runs get_branch_head with the subscriber's GitHub token, never GITHUB_TOKEN", async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({
				data: {
					repository: {
						ref: {
							name: 'main',
							target: {
								oid: 'abc123',
								message: 'm',
								committedDate: '2026-01-01T00:00:00Z',
								url: 'https://github.com/o/r/commit/abc123',
							},
						},
					},
				},
			}),
		)
		const res = await call(
			toolCall('get_branch_head', {
				owner: 'o',
				repo: 'r',
				branch: 'main',
			}),
		)
		expect(toolText(res.body)).toMatchObject({ isError: false })
		expect(toolText(res.body).text).toContain('abc123')
		expect(getSubscriberOauthToken).toHaveBeenCalledWith(USER, 'github')
		const init = vi.mocked(fetch).mock.calls[0][1] ?? {}
		expect((init.headers as Record<string, string>).Authorization).toBe(
			'Bearer gho_subscriber',
		)
	})

	it("commits and archives with the subscriber's GitHub token", async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			makeFetchResponse({
				data: {
					createCommitOnBranch: {
						commit: {
							oid: 'def456',
							url: 'https://github.com/o/r/commit/def456',
							signature: null,
						},
					},
				},
			}),
		)
		const commit = await call(
			toolCall('commit_signed_files', {
				owner: 'o',
				repo: 'r',
				branch: 'main',
				message: 'hi',
				expectedHeadOid: 'abc',
				additions: [{ path: 'a.txt', content: 'x' }],
			}),
		)
		expect(toolText(commit.body).text).toContain('def456')

		fetchMock.mockResolvedValueOnce(
			makeFetchResponse('forbidden', { status: 403 }),
		)
		const archive = await call(
			toolCall('archive_repository', {
				owner: 'o',
				repo: 'r',
				confirm: 'o/r',
			}),
		)
		const result = toolText(archive.body)
		expect(result.isError).toBe(true)
		expect(result.text).toContain('your connected GitHub account needs')
		expect(result.text).not.toContain('GITHUB_TOKEN')

		for (const [, init] of fetchMock.mock.calls) {
			expect(
				(init?.headers as Record<string, string> | undefined)
					?.Authorization,
			).toBe('Bearer gho_subscriber')
		}
	})

	it("explains GitHub permission errors in terms of the subscriber's account", async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({
				errors: [{ message: 'Resource not accessible by integration' }],
			}),
		)
		const res = await call(
			toolCall('get_branch_head', {
				owner: 'o',
				repo: 'r',
				branch: 'main',
			}),
		)
		const result = toolText(res.body)
		expect(result.isError).toBe(true)
		expect(result.text).toContain('Resource not accessible by integration')
		expect(result.text).toContain('Your connected GitHub account')
		expect(result.text).toContain('https://gh-mcp.patmac.ca/account')
		expect(result.text).not.toContain('GITHUB_TOKEN')
	})

	it("runs Search Console tools with the subscriber's Google token only", async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({
				siteEntry: [
					{
						siteUrl: 'sc-domain:sub.example',
						permissionLevel: 'siteOwner',
					},
				],
			}),
		)
		const res = await call(toolCall('search_console_list_sites'))
		expect(toolText(res.body)).toMatchObject({ isError: false })
		expect(toolText(res.body).text).toContain('sc-domain:sub.example')
		expect(getSubscriberOauthToken).toHaveBeenCalledWith(
			USER,
			'google',
			SEARCH_CONSOLE_SCOPES,
		)
		expect(fetch).toHaveBeenCalledTimes(1)
		const [url, init] = vi.mocked(fetch).mock.calls[0]
		expect(String(url)).toContain('searchconsole.googleapis.com')
		expect(
			(init?.headers as Record<string, string> | undefined)
				?.Authorization,
		).toBe('Bearer ya29.subscriber')
	})

	it('asks the subscriber to connect accounts that are missing', async () => {
		vi.mocked(getSubscriberOauthToken).mockResolvedValue(null)

		const github = toolText(
			(
				await call(
					toolCall('get_branch_head', {
						owner: 'o',
						repo: 'r',
						branch: 'main',
					}),
				)
			).body,
		)
		expect(github.isError).toBe(true)
		expect(github.text).toContain('No GitHub account is connected')
		expect(github.text).toContain('https://gh-mcp.patmac.ca/account')

		const google = toolText(
			(await call(toolCall('search_console_list_sites'))).body,
		)
		expect(google.isError).toBe(true)
		expect(google.text).toContain('Search Console')
		expect(google.text).toContain('https://gh-mcp.patmac.ca/account')

		expect(fetch).not.toHaveBeenCalled()
	})

	it('unarchives a repository with the subscriber token', async () => {
		vi.mocked(fetch)
			.mockResolvedValueOnce(
				makeFetchResponse({
					full_name: 'o/r',
					html_url: 'https://github.com/o/r',
					archived: true,
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					full_name: 'o/r',
					html_url: 'https://github.com/o/r',
					archived: false,
				}),
			)
		const res = await call(
			toolCall('unarchive_repository', {
				owner: 'o',
				repo: 'r',
				confirm: 'o/r',
			}),
		)
		expect(toolText(res.body)).toMatchObject({ isError: false })
		expect(JSON.parse(toolText(res.body).text)).toMatchObject({
			archived: false,
			changed: true,
		})
	})

	it('reports Clerk failures as tool errors', async () => {
		vi.mocked(getSubscriberOauthToken).mockRejectedValue(
			new Error('Clerk is down'),
		)
		const result = toolText(
			(await call(toolCall('archive_repository', { owner: 'o' }))).body,
		)
		expect(result).toEqual({ isError: true, text: 'Clerk is down' })
	})

	it('serves batches for subscribers', async () => {
		const res = await call([
			{ jsonrpc: '2.0', id: 1, method: 'ping' },
			{ jsonrpc: '2.0', id: 2, method: 'tools/list' },
		])
		expect(res.statusCode).toBe(200)
		expect(res.body).toHaveLength(2)
		expect(userHasPaidFeature).toHaveBeenCalledTimes(1)
	})
})
