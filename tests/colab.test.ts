import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	COLAB_TOOL_NAMES,
	COLAB_TOOLS,
	type ColabContext,
	ColabRateLimitError,
	handleColabTool,
} from '../lib/colab'
import { makeFetchResponse } from './helpers'

const CTX: ColabContext = { accessToken: 'ya29.colab-access' }

function callColab(
	name: string,
	args: Record<string, unknown>,
	ctx: ColabContext = CTX,
) {
	return handleColabTool(name, args, ctx)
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
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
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

	it("calls Colab MCP with the user's access token and no quota project", async () => {
		vi.stubEnv('COLAB_QUOTA_PROJECT', 'env-quota-project')
		vi.stubEnv('COLAB_REFRESH_TOKEN', 'env-refresh')
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(mcpJsonResult({ tier: 'PRO' }))
			.mockResolvedValueOnce(mcpJsonResult({ runtimes: [] }))

		const sub = await callColab('colab_get_subscription', {})
		expect(sub).toEqual({ tier: 'PRO' })

		expect(fetchMock.mock.calls[0][0]).toBe(
			'https://colaboratory.googleapis.com/mcp',
		)
		const rpcHeaders = callInit(0).headers as Record<string, string>
		expect(rpcHeaders.Authorization).toBe('Bearer ya29.colab-access')
		expect('x-goog-user-project' in rpcHeaders).toBe(false)
		expect(rpcHeaders.Accept).toBe('application/json, text/event-stream')
		expect(JSON.parse(String(callInit(0).body))).toEqual({
			id: 1,
			jsonrpc: '2.0',
			method: 'tools/call',
			params: {
				arguments: {},
				name: 'get_subscription',
			},
		})

		const runtimes = await callColab('colab_list_runtimes', {})
		expect(runtimes).toEqual({ runtimes: [] })
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('refuses a call without a Google token and calls nothing', async () => {
		await expect(
			callColab('colab_list_runtimes', {}, { accessToken: '' }),
		).rejects.toThrow(/No Google account connected/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('routes runtime and session tools cleanly', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(mcpJsonResult({ specs: ['cpu'] }))
			.mockResolvedValueOnce(mcpJsonResult({ name: 'runtimes/r1' }))
			.mockResolvedValueOnce(mcpJsonResult({ name: 'runtimes/r2' }))
			.mockResolvedValueOnce(mcpJsonResult({}))
			.mockResolvedValueOnce(mcpJsonResult({ sessions: [] }))
			.mockResolvedValueOnce(
				mcpJsonResult({ name: 'runtimes/r1/sessions/s1' }),
			)
			.mockResolvedValueOnce(mcpJsonResult({}))

		expect(await callColab('colab_list_runtime_specs', {})).toEqual({
			specs: ['cpu'],
		})
		expect(
			await callColab('colab_get_runtime', {
				runtime: 'runtimes/r1',
			}),
		).toEqual({ name: 'runtimes/r1' })
		expect(
			await callColab('colab_create_runtime', {
				requestId: 'req-123',
				runtime: { runtimeSpec: 'T4' },
			}),
		).toEqual({ name: 'runtimes/r2' })
		expect(
			await callColab('colab_delete_runtime', {
				runtime: 'runtimes/r2',
			}),
		).toEqual({})
		expect(
			await callColab('colab_list_sessions', {
				runtime: 'runtimes/r1',
			}),
		).toEqual({ sessions: [] })
		expect(
			await callColab('colab_create_session', {
				runtime: 'runtimes/r1',
				sessionId: 's1',
			}),
		).toEqual({ name: 'runtimes/r1/sessions/s1' })
		expect(
			await callColab('colab_delete_session', {
				session: 'runtimes/r1/sessions/s1',
			}),
		).toEqual({})

		expect(JSON.parse(String(callInit(1).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r1',
			},
			name: 'get_runtime',
		})
		expect(JSON.parse(String(callInit(2).body)).params).toEqual({
			arguments: {
				requestId: 'req-123',
				runtime: { runtimeSpec: 'T4' },
			},
			name: 'create_runtime',
		})
		expect(JSON.parse(String(callInit(3).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r2',
			},
			name: 'delete_runtime',
		})
		expect(JSON.parse(String(callInit(4).body)).params).toEqual({
			arguments: {
				parent: 'runtimes/r1',
			},
			name: 'list_sessions',
		})
		expect(JSON.parse(String(callInit(5).body)).params).toEqual({
			arguments: {
				parent: 'runtimes/r1',
				sessionId: 's1',
			},
			name: 'create_session',
		})
		expect(JSON.parse(String(callInit(6).body)).params).toEqual({
			arguments: {
				name: 'runtimes/r1/sessions/s1',
			},
			name: 'delete_session',
		})
	})

	it('explains upstream timeouts clearly', async () => {
		vi.mocked(fetch).mockRejectedValueOnce(
			new DOMException(
				'The operation was aborted due to timeout',
				'TimeoutError',
			),
		)
		await expect(
			callColab('colab_execute_code', {
				code: 'import time; time.sleep(60)',
				runtime: 'runtimes/r1',
			}),
		).rejects.toThrow(/did not respond within 28s.*executionId/)
	})

	it('validates colab_execute_code targets and supports both session and runtime', async () => {
		const fetchMock = vi.mocked(fetch)
		await expect(
			callColab('colab_execute_code', { code: '' }),
		).rejects.toThrow(/code/)
		await expect(
			callColab('colab_execute_code', { code: 'print(1)' }),
		).rejects.toThrow(/exactly one/)
		await expect(
			callColab('colab_execute_code', {
				code: 'print(1)',
				runtime: 'runtimes/r1',
				session: 'runtimes/r1/sessions/s1',
			}),
		).rejects.toThrow(/exactly one/)
		expect(fetchMock).not.toHaveBeenCalled()

		fetchMock
			.mockResolvedValueOnce(mcpJsonResult({ stdout: '1\n' }))
			.mockResolvedValueOnce(mcpJsonResult({ stdout: '2\n' }))

		expect(
			await callColab('colab_execute_code', {
				code: 'print(1)',
				executionId: 'exec-1',
				session: 'runtimes/r1/sessions/s1',
			}),
		).toEqual({ stdout: '1\n' })
		expect(JSON.parse(String(callInit(0).body)).params).toEqual({
			arguments: {
				code: 'print(1)',
				executionId: 'exec-1',
				session: 'runtimes/r1/sessions/s1',
			},
			name: 'execute_code',
		})

		expect(
			await callColab('colab_execute_code', {
				code: 'print(2)',
				runtime: 'runtimes/r1',
			}),
		).toEqual({ stdout: '2\n' })
		expect(JSON.parse(String(callInit(1).body)).params).toEqual({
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

		expect(await callColab('colab_get_subscription', {})).toEqual({
			tier: 'PRO+',
		})
		expect(await callColab('colab_list_runtimes', {})).toBe('plain output')
		await expect(callColab('colab_list_runtimes', {})).rejects.toThrow(
			/empty event stream/,
		)
	})

	it('handles HTTP errors, RPC errors, and tool isError', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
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
				makeFetchResponse('upstream down', { status: 502 }),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					error: { code: -32602, message: 'Bad param' },
					id: 1,
					jsonrpc: '2.0',
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({ error: {}, id: 1, jsonrpc: '2.0' }),
			)
			.mockResolvedValueOnce(mcpJsonResult('Kernel crashed', true))

		await expect(callColab('colab_get_subscription', {})).rejects.toThrow(
			/HTTP 403: Permission denied\. Your connected Google account may not allow Colab access/,
		)

		await expect(callColab('colab_get_subscription', {})).rejects.toThrow(
			/HTTP 401: unauthorized\. Your connected Google account/,
		)

		const plain = await callColab('colab_get_subscription', {}).catch(
			(e: Error) => e,
		)
		expect(String(plain)).toContain('HTTP 502: upstream down.')
		expect(String(plain)).not.toContain('connected Google account')

		await expect(callColab('colab_get_subscription', {})).rejects.toThrow(
			/MCP error \(-32602\): Bad param/,
		)

		await expect(callColab('colab_get_subscription', {})).rejects.toThrow(
			/MCP error \(-32000\): Unknown error/,
		)

		await expect(callColab('colab_get_subscription', {})).rejects.toThrow(
			/Kernel crashed/,
		)
	})

	it('explains a 429 quota error with a typed, readable message', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			new Response(
				'event: message\ndata: {"id":1,"jsonrpc":"2.0","result":{"content":[{"text":"Quota exceeded for Execute Code requests per minute.","type":"text"}],"isError":true}}\n\n',
				{
					headers: { 'content-type': 'text/event-stream' },
					status: 429,
				},
			),
		)
		const err = await callColab('colab_get_subscription', {}).catch(
			(e: Error) => e,
		)
		expect(err).toBeInstanceOf(ColabRateLimitError)
		expect(String(err)).toContain('rate limit reached (HTTP 429)')
		expect(String(err)).toContain('Quota exceeded for Execute Code')
		expect(String(err)).not.toContain('event: message')
		expect(String(err)).toContain('try again')
	})

	it('requires runtimeSpec and explains upstream 400 payload errors', async () => {
		await expect(
			callColab('colab_create_runtime', { runtime: {} }),
		).rejects.toThrow(/runtimeSpec is required/)
		vi.mocked(fetch).mockResolvedValueOnce(
			new Response(
				'Invalid JSON payload received. Unknown name "key" at runtime.runtime_spec',
				{ status: 400 },
			),
		)
		await expect(
			callColab('colab_create_runtime', {
				runtime: { runtimeSpec: { key: 'x' } },
			}),
		).rejects.toThrow(/Copy runtimeSpec exactly/)
	})

	it('rejects invalid input types and unknown tool names', async () => {
		await expect(
			callColab('colab_create_runtime', { runtime: 'bad' }),
		).rejects.toThrow(/object field: runtime/)
		await expect(
			callColab('colab_get_runtime', { runtime: '   ' }),
		).rejects.toThrow(/runtime/)
		await expect(
			callColab('colab_get_runtime', { runtime: 'x'.repeat(4097) }),
		).rejects.toThrow(/longer than/)
		await expect(callColab('colab_unknown', {})).rejects.toThrow(
			/Unknown Colab tool/,
		)
	})
})
