/*
 * Google Colab MCP bridge tools.
 *
 * Wraps Google's hosted Colab MCP endpoint (https://colaboratory.googleapis.com/mcp)
 * so MCP clients that cannot connect directly to it can manage Colab runtimes,
 * sessions, and Python execution through this server.
 *
 * Reuses the server's Google OAuth pattern from lib/search-console.ts:
 * - COLAB_CLIENT_ID (falls back to GOOGLE_CLIENT_ID)
 * - COLAB_CLIENT_SECRET (falls back to GOOGLE_CLIENT_SECRET)
 * - COLAB_REFRESH_TOKEN (falls back to GOOGLE_REFRESH_TOKEN)
 * - COLAB_QUOTA_PROJECT (required; sent as x-goog-user-project)
 *
 * The refresh token must include the https://www.googleapis.com/auth/colaboratory
 * scope, and colaboratory.googleapis.com must be enabled on COLAB_QUOTA_PROJECT.
 *
 * Subscribers pass their own Google access token (from the Google account they
 * connected to Clerk) as `accessToken`. Their calls never use the owner's
 * refresh token or send the owner's COLAB_QUOTA_PROJECT.
 */

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const COLAB_MCP_URL = 'https://colaboratory.googleapis.com/mcp'
const COLAB_SCOPE = 'https://www.googleapis.com/auth/colaboratory'
const USER_AGENT = 'patmac-mcp/1.1.0'
// Stay just under vercel.json's maxDuration (30s) so timed-out calls return a
// clean MCP error instead of hitting a hard platform kill.
const REQUEST_TIMEOUT_MS = 28_000

const READ_ONLY = {
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: true,
	readOnlyHint: true,
} as const

const MUTATING = {
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: true,
	readOnlyHint: false,
} as const

const DESTRUCTIVE = {
	destructiveHint: true,
	idempotentHint: false,
	openWorldHint: true,
	readOnlyHint: false,
} as const

const RUNTIME_PROPERTY = {
	description:
		'Runtime resource name, e.g. "runtimes/{runtime_id}", as returned by colab_list_runtimes or colab_create_runtime.',
	type: 'string',
} as const

const SESSION_PROPERTY = {
	description:
		'Session resource name, e.g. "runtimes/{runtime_id}/sessions/{session_id}", as returned by colab_create_session or colab_list_sessions.',
	type: 'string',
} as const

export const COLAB_TOOLS = [
	{
		annotations: { ...READ_ONLY, title: 'Get Colab subscription' },
		description:
			"Gets the owner's Google Colab subscription tier (free, Pro, or Pro+).",
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: 'object',
		},
		name: 'colab_get_subscription',
	},
	{
		annotations: { ...READ_ONLY, title: 'List Colab runtime specs' },
		description:
			'Lists available Colab runtime specs (variant, accelerator, and shape) and whether the account is eligible for each. Call this before colab_create_runtime.',
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: 'object',
		},
		name: 'colab_list_runtime_specs',
	},
	{
		annotations: { ...READ_ONLY, title: 'List Colab runtimes' },
		description:
			"Lists the owner's active Colab runtimes with their specs and connectionInfo. Check here for a runtime to reuse before calling colab_create_runtime.",
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: 'object',
		},
		name: 'colab_list_runtimes',
	},
	{
		annotations: { ...READ_ONLY, title: 'Get Colab runtime' },
		description:
			'Gets details for one Colab runtime ("runtimes/{runtime_id}"), including its spec and connectionInfo (URL and short-lived proxy token for file transfers).',
		inputSchema: {
			additionalProperties: false,
			properties: {
				runtime: RUNTIME_PROPERTY,
			},
			required: ['runtime'],
			type: 'object',
		},
		name: 'colab_get_runtime',
	},
	{
		annotations: { ...MUTATING, title: 'Create Colab runtime' },
		description:
			'Creates a Colab runtime and waits until it is ready. Reuse an existing runtime from colab_list_runtimes when possible. Pass a new UUID as requestId for each runtime; repeating the identical call after DEADLINE_EXCEEDED waits for it instead of creating another.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				requestId: {
					description:
						'Optional UUID for idempotent runtime creation.',
					type: 'string',
				},
				runtime: {
					additionalProperties: true,
					description:
						'Runtime configuration object containing runtimeSpec from colab_list_runtime_specs.',
					type: 'object',
				},
			},
			required: ['runtime'],
			type: 'object',
		},
		name: 'colab_create_runtime',
	},
	{
		annotations: { ...DESTRUCTIVE, title: 'Delete Colab runtime' },
		description:
			'Deletes a Colab runtime ("runtimes/{runtime_id}") and everything on it (files, sessions, and state). Cannot be undone. Delete only when explicitly asked.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				runtime: RUNTIME_PROPERTY,
			},
			required: ['runtime'],
			type: 'object',
		},
		name: 'colab_delete_runtime',
	},
	{
		annotations: { ...READ_ONLY, title: 'List Colab sessions' },
		description:
			'Lists open Jupyter kernel sessions on a Colab runtime ("runtimes/{runtime_id}"), including user notebooks. Close only sessions you opened.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				runtime: RUNTIME_PROPERTY,
			},
			required: ['runtime'],
			type: 'object',
		},
		name: 'colab_list_sessions',
	},
	{
		annotations: { ...MUTATING, title: 'Create Colab session' },
		description:
			'Opens a Jupyter kernel session on a Colab runtime and returns its resource name ("runtimes/{runtime_id}/sessions/{session_id}"). Reuse a session you opened and close it with colab_delete_session when done.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				runtime: RUNTIME_PROPERTY,
				sessionId: {
					description:
						'Optional session ID. Opening an existing open ID returns that session.',
					type: 'string',
				},
			},
			required: ['runtime'],
			type: 'object',
		},
		name: 'colab_create_session',
	},
	{
		annotations: { ...DESTRUCTIVE, title: 'Delete Colab session' },
		description:
			'Closes a Colab kernel session ("runtimes/{runtime_id}/sessions/{session_id}"), discarding its kernel state and aborting any running execution. Files written stay on the runtime.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				session: SESSION_PROPERTY,
			},
			required: ['session'],
			type: 'object',
		},
		name: 'colab_delete_session',
	},
	{
		annotations: { ...MUTATING, title: 'Execute Python in Colab' },
		description:
			'Runs Python code in a Colab runtime Jupyter kernel and returns text output (stdout, stderr, last expression result, executionError). Provide exactly one of session or runtime, never both. Pass a new UUID as executionId for idempotent reattachment if a call times out. Note: this serverless endpoint caps requests at ~28s.',
		inputSchema: {
			additionalProperties: false,
			properties: {
				code: {
					description: 'Python source code to execute.',
					type: 'string',
				},
				executionId: {
					description:
						'Optional UUID for the execution. Required for safe retry/reattach after timeouts.',
					type: 'string',
				},
				runtime: RUNTIME_PROPERTY,
				session: SESSION_PROPERTY,
			},
			required: ['code'],
			type: 'object',
		},
		name: 'colab_execute_code',
	},
] as const

export const COLAB_TOOL_NAMES: ReadonlySet<string> = new Set(
	COLAB_TOOLS.map((t) => t.name),
)

// ------------------------------------------------------------ validation

function requireString(value: unknown, field: string, max = 4096): string {
	if (typeof value !== 'string' || value.trim().length === 0) {
		throw new Error(`Invalid or missing required string field: ${field}`)
	}
	const trimmed = value.trim()
	if (trimmed.length > max) {
		throw new Error(`Field '${field}' is longer than ${max} characters.`)
	}
	return trimmed
}

function optionalString(
	value: unknown,
	field: string,
	max = 4096,
): string | undefined {
	if (value === undefined || value === null || value === '') return undefined
	return requireString(value, field, max)
}

function requireObject(value: unknown, field: string): Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`Invalid or missing required object field: ${field}`)
	}
	return value as Record<string, unknown>
}

// ---------------------------------------------------------- Google access

let cachedAccess: { token: string; expiresAt: number } | null = null

/** Forgets the cached Colab Google access token (used by tests). */
export function resetColabTokenCache() {
	cachedAccess = null
}

function colabCredentials() {
	const clientId = (
		process.env.COLAB_CLIENT_ID || process.env.GOOGLE_CLIENT_ID
	)?.trim()
	const clientSecret = (
		process.env.COLAB_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET
	)?.trim()
	const refreshToken = (
		process.env.COLAB_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN
	)?.trim()
	const quotaProject = process.env.COLAB_QUOTA_PROJECT?.trim()

	const missing: string[] = []
	if (!clientId) missing.push('COLAB_CLIENT_ID (or GOOGLE_CLIENT_ID)')
	if (!clientSecret)
		missing.push('COLAB_CLIENT_SECRET (or GOOGLE_CLIENT_SECRET)')
	if (!refreshToken)
		missing.push('COLAB_REFRESH_TOKEN (or GOOGLE_REFRESH_TOKEN)')
	if (!quotaProject) missing.push('COLAB_QUOTA_PROJECT')

	if (missing.length > 0) {
		throw new Error(
			`Google Colab is not configured: set ${missing.join(', ')} in the Vercel project's environment variables and redeploy.`,
		)
	}

	return {
		clientId: clientId as string,
		clientSecret: clientSecret as string,
		quotaProject: quotaProject as string,
		refreshToken: refreshToken as string,
	}
}

async function colabAccessToken(now = Date.now()): Promise<{
	quotaProject: string
	token: string
}> {
	const creds = colabCredentials()
	if (cachedAccess && cachedAccess.expiresAt > now) {
		return { quotaProject: creds.quotaProject, token: cachedAccess.token }
	}

	const response = await fetch(GOOGLE_TOKEN_URL, {
		body: new URLSearchParams({
			client_id: creds.clientId,
			client_secret: creds.clientSecret,
			grant_type: 'refresh_token',
			refresh_token: creds.refreshToken,
		}).toString(),
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/x-www-form-urlencoded',
			'User-Agent': USER_AGENT,
		},
		method: 'POST',
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})

	const json = (await response.json().catch(() => ({}))) as {
		access_token?: string
		error?: string
		error_description?: string
		expires_in?: number
		scope?: string
	}

	if (!response.ok || !json.access_token) {
		if (json.error === 'invalid_grant') {
			throw new Error(
				`Google refused the Colab refresh token (revoked or expired). Issue a new refresh token with ${COLAB_SCOPE} and update COLAB_REFRESH_TOKEN (or GOOGLE_REFRESH_TOKEN).`,
			)
		}
		if (json.error === 'invalid_client') {
			throw new Error(
				'Google refused the Colab OAuth client ID / secret. Check COLAB_CLIENT_ID / COLAB_CLIENT_SECRET (or GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
			)
		}
		throw new Error(
			`Google token exchange failed (HTTP ${response.status}): ${json.error_description ?? json.error ?? response.statusText}`,
		)
	}

	const scopes = (json.scope ?? '').split(/\s+/)
	if (json.scope !== undefined && !scopes.includes(COLAB_SCOPE)) {
		throw new Error(
			`The Google refresh token is missing the Colab scope (${COLAB_SCOPE}). Re-authorize with that scope and update COLAB_REFRESH_TOKEN (or GOOGLE_REFRESH_TOKEN).`,
		)
	}

	const lifetime =
		typeof json.expires_in === 'number' ? json.expires_in : 3600
	cachedAccess = {
		// Refresh a minute early so a token never expires mid-call.
		expiresAt: now + Math.max(0, lifetime - 60) * 1000,
		token: json.access_token,
	}
	return { quotaProject: creds.quotaProject, token: json.access_token }
}

// --------------------------------------------------------- MCP RPC client

interface UpstreamContentItem {
	text?: string
	type?: string
}

interface UpstreamRpcResponse {
	error?: { code?: number; message?: string }
	id?: number | string | null
	jsonrpc?: string
	result?: {
		content?: UpstreamContentItem[]
		isError?: boolean
		structuredContent?: unknown
	}
}

function parseUpstreamPayload(
	raw: string,
	contentType: string,
): UpstreamRpcResponse {
	if (contentType.includes('text/event-stream')) {
		const dataLines = raw
			.split(/\r?\n/)
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice('data:'.length).trim())
			.filter((line) => line.length > 0 && line !== '[DONE]')
		if (dataLines.length === 0) {
			throw new Error('Colab MCP returned an empty event stream.')
		}
		return JSON.parse(
			dataLines[dataLines.length - 1],
		) as UpstreamRpcResponse
	}
	return JSON.parse(raw) as UpstreamRpcResponse
}

function unwrapToolResult(result: UpstreamRpcResponse['result']): unknown {
	if (!result) return {}
	const textItems = (result.content ?? [])
		.filter((item) => item.type === 'text' && typeof item.text === 'string')
		.map((item) => item.text as string)

	if (result.isError) {
		throw new Error(
			textItems.join('\n') || 'Colab MCP tool returned an error.',
		)
	}
	if (result.structuredContent !== undefined) {
		return result.structuredContent
	}
	if (textItems.length === 1) {
		try {
			return JSON.parse(textItems[0])
		} catch {
			return textItems[0]
		}
	}
	if (textItems.length > 1) {
		return textItems.join('\n')
	}
	return result
}

/** Whose Google account a call uses: a subscriber's token, or the owner's. */
export interface ColabContext {
	/** A subscriber's Google OAuth access token. Leave out for the owner. */
	accessToken?: string
}

async function callColabMcp(
	upstreamTool: string,
	args: Record<string, unknown>,
	ctx: ColabContext = {},
): Promise<unknown> {
	const subscriberToken = ctx.accessToken
	const { quotaProject, token } = subscriberToken
		? { quotaProject: undefined, token: subscriberToken }
		: await colabAccessToken()
	const response = await fetch(COLAB_MCP_URL, {
		body: JSON.stringify({
			id: 1,
			jsonrpc: '2.0',
			method: 'tools/call',
			params: {
				arguments: args,
				name: upstreamTool,
			},
		}),
		headers: {
			Accept: 'application/json, text/event-stream',
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json',
			'User-Agent': USER_AGENT,
			...(quotaProject ? { 'x-goog-user-project': quotaProject } : {}),
		},
		method: 'POST',
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})

	const raw = await response.text()
	if (!response.ok) {
		if (response.status === 401 && !subscriberToken) cachedAccess = null
		let detail = raw.trim() || response.statusText
		try {
			const parsed = JSON.parse(raw) as {
				error?: { message?: string }
			}
			if (parsed.error?.message) {
				detail = parsed.error.message
			}
		} catch {
			// Keep raw text when response is not JSON.
		}
		let hint = ''
		if (
			subscriberToken &&
			(response.status === 401 || response.status === 403)
		) {
			hint = ` Your connected Google account may not allow Colab access. Reconnect Google and allow ${COLAB_SCOPE}.`
		} else if (response.status === 403) {
			hint = ` Check that colaboratory.googleapis.com is enabled on ${quotaProject} and the refresh token includes ${COLAB_SCOPE}.`
		}
		throw new Error(
			`Google Colab MCP HTTP ${response.status}: ${detail}.${hint}`,
		)
	}

	const rpc = parseUpstreamPayload(
		raw,
		response.headers.get('content-type') ?? '',
	)
	if (rpc.error) {
		throw new Error(
			`Google Colab MCP error (${rpc.error.code ?? -32000}): ${rpc.error.message ?? 'Unknown error'}`,
		)
	}
	return unwrapToolResult(rpc.result)
}

// ------------------------------------------------------------------ handler

export async function handleColabTool(
	toolName: string,
	args: Record<string, unknown>,
	ctx: ColabContext = {},
): Promise<unknown> {
	const callColab = (
		upstreamTool: string,
		upstreamArgs: Record<string, unknown>,
	) => callColabMcp(upstreamTool, upstreamArgs, ctx)
	switch (toolName) {
		case 'colab_get_subscription':
			return callColab('get_subscription', {})

		case 'colab_list_runtime_specs':
			return callColab('list_runtime_specs', {})

		case 'colab_list_runtimes':
			return callColab('list_runtimes', {})

		case 'colab_get_runtime':
			return callColab('get_runtime', {
				name: requireString(args.runtime, 'runtime'),
			})

		case 'colab_create_runtime': {
			const requestId = optionalString(args.requestId, 'requestId', 128)
			return callColab('create_runtime', {
				...(requestId ? { requestId } : {}),
				runtime: requireObject(args.runtime, 'runtime'),
			})
		}

		case 'colab_delete_runtime':
			return callColab('delete_runtime', {
				name: requireString(args.runtime, 'runtime'),
			})

		case 'colab_list_sessions':
			return callColab('list_sessions', {
				parent: requireString(args.runtime, 'runtime'),
			})

		case 'colab_create_session': {
			const sessionId = optionalString(args.sessionId, 'sessionId', 256)
			return callColab('create_session', {
				parent: requireString(args.runtime, 'runtime'),
				...(sessionId ? { sessionId } : {}),
			})
		}

		case 'colab_delete_session':
			return callColab('delete_session', {
				name: requireString(args.session, 'session'),
			})

		case 'colab_execute_code': {
			const code = args.code
			if (typeof code !== 'string' || code.trim().length === 0) {
				throw new Error(
					'Invalid or missing required string field: code',
				)
			}
			const hasSession = args.session !== undefined
			const hasRuntime = args.runtime !== undefined
			if (hasSession === hasRuntime) {
				throw new Error(
					'Provide exactly one of "session" or "runtime" (not both and not neither).',
				)
			}
			const executionId = optionalString(
				args.executionId,
				'executionId',
				128,
			)
			return callColab('execute_code', {
				code,
				...(executionId ? { executionId } : {}),
				...(hasSession
					? { session: requireString(args.session, 'session') }
					: { runtime: requireString(args.runtime, 'runtime') }),
			})
		}

		default:
			throw new Error(`Unknown Colab tool: ${toolName}`)
	}
}
