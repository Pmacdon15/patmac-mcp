import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mcpHandler from '../api/mcp.js'
import { signToken } from '../lib/oauth.js'
import { createMockReq, createMockRes, makeFetchResponse } from './helpers.js'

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
