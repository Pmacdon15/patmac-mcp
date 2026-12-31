import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	COLAB_TOOL_NAMES,
	COLAB_TOOLS,
	handleColabTool,
	resetColabTokenCache,
} from '../lib/colab'
import { makeFetchResponse } from './helpers'

const COLAB_SCOPE = 'https://www.googleapis.com/auth/colaboratory'

function tokenResponse(
	overrides: Record<string, unknown> = {},
	status = 200,
): Response {
	return makeFetchResponse(
		{
			access_token: 'ya29.colab-access',
			expires_in: 3599,
			scope: COLAB_SCOPE,
			token_type: 'Bearer',
			...overrides,
		},
		{ status },
	)
}

function mcpJsonResult(data: unknown, isError = false): Response {
	return makeFetchResponse({
		id: 1,
		jsonrpc: '2.0',
		result: {
			content: [
				{
					text:
						typeof data === 'string' ? data : JSON.stringify(data),
					type: 'text',
				},
			],
			...(isError ? { isError: true } : {}),
		},
	})
}

function callInit(index: number): RequestInit {
	return vi.mocked(fetch).mock.calls[index][1] ?? {}
}

describe('lib/colab', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		process.env.GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com'
		process.env.GOOGLE_CLIENT_SECRET = 'client-secret'
		process.env.GOOGLE_REFRESH_TOKEN = '1//refresh'
		process.env.COLAB_QUOTA_PROJECT = 'mcp-servers-for-pmacdon15'
		delete process.env.COLAB_CLIENT_ID
		delete process.env.COLAB_CLIENT_SECRET
		delete process.env.COLAB_REFRESH_TOKEN
		resetColabTokenCache()
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	it('exposes the 10 colab_* tools with expected annotations', () => {
		expect(COLAB_TOOLS.map((t) => t.name)).toEqual([
			'colab_get_subscription',
			'colab_list_runtime_specs',
			'colab_list_runtimes',
			'colab_get_runtime',
			'colab_create_runtime',
			'colab_delete_runtime',
			'colab_list_sessions',
			'colab_create_session',
			'colab_delete_session',
			'colab_execute_code',
		])
		for (const tool of COLAB_TOOLS) {
			expect(COLAB_TOOL_NAMES.has(tool.name)).toBe(true)
		}
		const byName = Object.fromEntries(COLAB_TOOLS.map((t) => [t.name, t]))
		expect(byName.colab_get_subscription.annotations.readOnlyHint).toBe(
			true,
		)
		expect(byName.colab_delete_runtime.annotations.destructiveHint).toBe(
			true,
		)
		expect(byName.colab_delete_session.annotations.destructiveHint).toBe(
			true,
		)
		expect(byName.colab_execute_code.annotations.readOnlyHint).toBe(false)
	})

	it('reports missing env vars without calling fetch', async () => {
		delete process.env.GOOGLE_CLIENT_SECRET
		delete process.env.GOOGLE_REFRESH_TOKEN
		delete process.env.COLAB_QUOTA_PROJECT
		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(
			/not configured: set COLAB_CLIENT_SECRET \(or GOOGLE_CLIENT_SECRET\), COLAB_REFRESH_TOKEN \(or GOOGLE_REFRESH_TOKEN\), COLAB_QUOTA_PROJECT/,
		)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('prefers COLAB_* OAuth overrides over GOOGLE_* defaults and caches token', async () => {
		process.env.COLAB_CLIENT_ID = 'colab-client-id'
		process.env.COLAB_CLIENT_SECRET = 'colab-client-secret'
		process.env.COLAB_REFRESH_TOKEN = '1//colab-refresh'

		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(mcpJsonResult({ tier: 'PRO' }))
			.mockResolvedValueOnce(mcpJsonResult({ runtimes: [] }))

		const sub = await handleColabTool('colab_get_subscription', {})
		expect(sub).toEqual({ tier: 'PRO' })

		const tokenBody = new URLSearchParams(String(callInit(0).body))
		expect(Object.fromEntries(tokenBody)).toEqual({
			client_id: 'colab-client-id',
			client_secret: 'colab-client-secret',
			grant_type: 'refresh_token',
			refresh_token: '1//colab-refresh',
		})

		expect(fetchMock.mock.calls[1][0]).toBe(
			'https://colaboratory.googleapis.com/mcp',
		)
		const rpcHeaders = callInit(1).headers as Record<string, string>
		expect(rpcHeaders.Authorization).toBe('Bearer ya29.colab-access')
		expect(rpcHeaders['x-goog-user-project']).toBe(
			'mcp-servers-for-pmacdon15',
		)
		expect(rpcHeaders.Accept).toBe('application/json, text/event-stream')
		expect(JSON.parse(String(callInit(1).body))).toEqual({
			id: 1,
			jsonrpc: '2.0',
			method: 'tools/call',
			params: {
				arguments: {},
				name: 'get_subscription',
			},
		})

		const runtimes = await handleColabTool('colab_list_runtimes', {})
		expect(runtimes).toEqual({ runtimes: [] })
		expect(fetchMock).toHaveBeenCalledTimes(3)
	})

	it('explains refused tokens, bad client, generic token errors, and missing scope', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{ access_token: undefined, error: 'invalid_grant' },
				400,
			),
		)
		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/refused the Colab refresh token/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{ access_token: undefined, error: 'invalid_client' },
				401,
			),
		)
		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/refused the Colab OAuth client/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{
					access_token: undefined,
					error: 'unauthorized_client',
					error_description: 'Unauthorized',
				},
				400,
			),
		)
		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/token exchange failed \(HTTP 400\): Unauthorized/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse({
				scope: 'https://www.googleapis.com/auth/webmasters.readonly',
			}),
		)
		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/missing the Colab scope/)
	})

	it('routes runtime and session tools cleanly', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(mcpJsonResult({ specs: ['cpu'] }))
			.mockResolvedValueOnce(mcpJsonResult({ name: 'runtimes/r1' }))
			.mockResolvedValueOnce(mcpJsonResult({ name: 'runtimes/r2' }))
			.mockResolvedValueOnce(mcpJsonResult({}))
			.mockResolvedValueOnce(mcpJsonResult({ sessions: [] }))
			.mockResolvedValueOnce(
				mcpJsonResult({ name: 'runtimes/r1/sessions/s1' }),
			)
			.mockResolvedValueOnce(mcpJsonResult({}))

		expect(await handleColabTool('colab_list_runtime_specs', {})).toEqual({
			specs: ['cpu'],
		})
		expect(
			await handleColabTool('colab_get_runtime', {
				runtime: 'runtimes/r1',
			}),
		).toEqual({ name: 'runtimes/r1' })
		expect(
			await handleColabTool('colab_create_runtime', {
				requestId: 'req-123',
				runtime: { runtimeSpec: 'T4' },
			}),
		).toEqual({ name: 'runtimes/r2' })
		expect(
			await handleColabTool('colab_delete_runtime', {
				runtime: 'runtimes/r2',
			}),
		).toEqual({})
		expect(
			await handleColabTool('colab_list_sessions', {
				runtime: 'runtimes/r1',
			}),
		).toEqual({ sessions: [] })
		expect(
			await handleColabTool('colab_create_session', {
				runtime: 'runtimes/r1',
				sessionId: 's1',
			}),
		).toEqual({ name: 'runtimes/r1/sessions/s1' })
		expect(
			await handleColabTool('colab_delete_session', {
				session: 'runtimes/r1/sessions/s1',
			}),
		).toEqual({})

		expect(JSON.parse(String(callInit(2).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r1',
			},
			name: 'get_runtime',
		})
		expect(JSON.parse(String(callInit(3).body)).params).toEqual({
			arguments: {
				requestId: 'req-123',
				runtime: { runtimeSpec: 'T4' },
			},
			name: 'create_runtime',
		})
		expect(JSON.parse(String(callInit(4).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r2',
			},
			name: 'delete_runtime',
		})
		expect(JSON.parse(String(callInit(5).body)).params).toEqual({
			arguments: {
				parent: 'runtimes/r1',
			},
			name: 'list_sessions',
		})
		expect(JSON.parse(String(callInit(6).body)).params).toEqual({
			arguments: {
				parent: 'runtimes/r1',
				sessionId: 's1',
			},
			name: 'create_session',
		})
		expect(JSON.parse(String(callInit(7).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r1/sessions/s1',
			},
			name: 'delete_session',
		})
	})

	it('validates colab_execute_code targets and supports both session and runtime', async () => {
		const fetchMock = vi.mocked(fetch)
		await expect(
			handleColabTool('colab_execute_code', { code: '' }),
		).rejects.toThrow(/code/)
		await expect(
			handleColabTool('colab_execute_code', { code: 'print(1)' }),
		).rejects.toThrow(/exactly one/)
		await expect(
			handleColabTool('colab_execute_code', {
				code: 'print(1)',
				runtime: 'runtimes/r1',
				session: 'runtimes/r1/sessions/s1',
			}),
		).rejects.toThrow(/exactly one/)
		expect(fetchMock).not.toHaveBeenCalled()

		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(mcpJsonResult({ stdout: '1\n' }))
			.mockResolvedValueOnce(mcpJsonResult({ stdout: '2\n' }))

		expect(
			await handleColabTool('colab_execute_code', {
				code: 'print(1)',
				executionId: 'exec-1',
				session: 'runtimes/r1/sessions/s1',
			}),
		).toEqual({ stdout: '1\n' })
		expect(JSON.parse(String(callInit(1).body)).params).toEqual({
			arguments: {
				code: 'print(1)',
				executionId: 'exec-1',
				session: 'runtimes/r1/sessions/s1',
			},
			name: 'execute_code',
		})

		expect(
			await handleColabTool('colab_execute_code', {
				code: 'print(2)',
				runtime: 'runtimes/r1',
			}),
		).toEqual({ stdout: '2\n' })
		expect(JSON.parse(String(callInit(2).body)).params).toEqual({
			arguments: {
				code: 'print(2)',
				runtime: 'runtimes/r1',
			},
			name: 'execute_code',
		})
	})

	it('parses SSE event-stream responses, structuredContent, and plain text', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(
				makeFetchResponse(
					'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"tier":"PRO+"}}}\n\ndata: [DONE]\n',
					{ contentType: 'text/event-stream' },
				),
			)
			.mockResolvedValueOnce(mcpJsonResult('plain output'))
			.mockResolvedValueOnce(
				makeFetchResponse('event: ping\n\n', {
					contentType: 'text/event-stream',
				}),
			)

		expect(await handleColabTool('colab_get_subscription', {})).toEqual({
			tier: 'PRO+',
		})
		expect(await handleColabTool('colab_list_runtimes', {})).toBe(
			'plain output',
		)
		await expect(
			handleColabTool('colab_list_runtimes', {}),
		).rejects.toThrow(/empty event stream/)
	})

	it('handles HTTP errors, 401 cache invalidation, RPC errors, and tool isError', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse({ expires_in: undefined }))
			.mockResolvedValueOnce(
				makeFetchResponse(
					{ error: { message: 'Permission denied' } },
					{ status: 403 },
				),
			)
			.mockResolvedValueOnce(
				makeFetchResponse('unauthorized', { status: 401 }),
			)
			.mockResolvedValueOnce(
				tokenResponse({ access_token: 'ya29.fresh' }),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					error: { code: -32602, message: 'Bad param' },
					id: 1,
					jsonrpc: '2.0',
				}),
			)
			.mockResolvedValueOnce(mcpJsonResult('Kernel crashed', true))

		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(
			/HTTP 403: Permission denied\. Check that colaboratory\.googleapis\.com is enabled on mcp-servers-for-pmacdon15/,
		)

		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/HTTP 401: unauthorized/)

		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/MCP error \(-32602\): Bad param/)

		expect(
			(callInit(4).headers as Record<string, string>).Authorization,
		).toBe('Bearer ya29.fresh')

		await expect(
			handleColabTool('colab_get_subscription', {}),
		).rejects.toThrow(/Kernel crashed/)
	})

	it('rejects invalid input types and unknown tool names', async () => {
		await expect(
			handleColabTool('colab_create_runtime', { runtime: 'bad' }),
		).rejects.toThrow(/object field: runtime/)
		await expect(
			handleColabTool('colab_get_runtime', { runtime: '   ' }),
		).rejects.toThrow(/runtime/)
		await expect(
			handleColabTool('colab_get_runtime', { runtime: 'x'.repeat(4097) }),
		).rejects.toThrow(/longer than/)
		await expect(handleColabTool('colab_unknown', {})).rejects.toThrow(
			/Unknown Colab tool/,
		)
	})

	it('runs with a subscriber access token: no owner env, no quota project', async () => {
		delete process.env.GOOGLE_CLIENT_ID
		delete process.env.GOOGLE_REFRESH_TOKEN
		delete process.env.COLAB_QUOTA_PROJECT
		vi.mocked(fetch).mockResolvedValueOnce(mcpJsonResult({ tier: 'pro' }))
		await expect(
			handleColabTool(
				'colab_get_subscription',
				{},
				{
					accessToken: 'ya29.subscriber',
				},
			),
		).resolves.toEqual({ tier: 'pro' })
		expect(fetch).toHaveBeenCalledTimes(1)
		const headers = callInit(0).headers as Record<string, string>
		expect(headers.Authorization).toBe('Bearer ya29.subscriber')
		expect('x-goog-user-project' in headers).toBe(false)
	})

	it("explains a subscriber's refused Google token without owner hints", async () => {
		for (const status of [401, 403]) {
			vi.mocked(fetch).mockResolvedValueOnce(
				makeFetchResponse({ error: { message: 'denied' } }, { status }),
			)
			const err = await handleColabTool(
				'colab_list_runtimes',
				{},
				{ accessToken: 'ya29.subscriber' },
			).catch((e: Error) => e)
			expect(String(err)).toContain(`HTTP ${status}: denied`)
			expect(String(err)).toContain('Your connected Google account')
			expect(String(err)).not.toContain('mcp-servers-for-pmacdon15')
		}
		// The owner's cached token is untouched by a subscriber's 401.
		vi.mocked(fetch)
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(mcpJsonResult([]))
		await handleColabTool('colab_list_runtimes', {})
		const ownerHeaders = callInit(3).headers as Record<string, string>
		expect(ownerHeaders['x-goog-user-project']).toBe(
			'mcp-servers-for-pmacdon15',
		)
	})
})
