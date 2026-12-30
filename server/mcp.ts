import type { VercelRequest, VercelResponse } from '@vercel/node'
import { COLAB_TOOL_NAMES, COLAB_TOOLS, handleColabTool } from '../lib/colab'
import {
	GITHUB_REPO_TOOL_NAMES,
	GITHUB_REPO_TOOLS,
	handleGithubRepoTool,
} from '../lib/github-repos'
import {
	constantTimeEqual,
	getBaseUrl,
	setCorsHeaders,
	verifyToken,
} from '../lib/oauth'
import {
	handleSearchConsoleTool,
	SEARCH_CONSOLE_SCOPES,
	SEARCH_CONSOLE_TOOL_NAMES,
	SEARCH_CONSOLE_TOOLS,
} from '../lib/search-console'
import { captureError, Sentry, withSentry } from '../lib/sentry'
import { getSubscriberOauthToken, userHasPaidFeature } from '../lib/subscriber'
import {
	handleVercelTool,
	VERCEL_TOOL_NAMES,
	VERCEL_TOOLS,
} from '../lib/vercel'

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql'
const MCP_PROTOCOL_VERSION = '2025-03-26'
const SERVER_NAME = 'github-signed-commit-mcp'
const SERVER_VERSION = '1.1.0'

interface JsonRpcRequest {
	jsonrpc: '2.0'
	id?: string | number | null
	method: string
	params?: Record<string, unknown>
}

interface JsonRpcResponse {
	jsonrpc: '2.0'
	id: string | number | null
	result?: unknown
	error?: {
		code: number
		message: string
		data?: unknown
	}
}

interface FileAddition {
	path: string
	content: string
}

interface FileDeletion {
	path: string
}

interface GraphQLResponse<T> {
	data?: T
	errors?: Array<{ message: string; type?: string; path?: string[] }>
}

interface BranchHeadResult {
	repository: {
		ref: {
			name: string
			target: {
				oid: string
				message: string
				committedDate: string
				url: string
			} | null
		} | null
	} | null
}

interface CreateCommitResult {
	createCommitOnBranch: {
		commit: {
			oid: string
			url: string
			signature: {
				isValid: boolean
				state: string
				wasSignedByGitHub: boolean
			} | null
		}
	}
}

const GITHUB_TOOLS = [
	{
		name: 'commit_signed_files',
		description:
			"Creates a GitHub-signed (Verified) commit on a branch via GitHub's GraphQL createCommitOnBranch mutation. Automatically resolves expectedHeadOid if omitted.",
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['owner', 'repo', 'branch', 'message'],
			properties: {
				owner: {
					type: 'string',
					description:
						'Repository owner (user or organization login).',
				},
				repo: {
					type: 'string',
					description: 'Repository name.',
				},
				branch: {
					type: 'string',
					description:
						'Target branch name (with or without refs/heads/ prefix).',
				},
				message: {
					type: 'string',
					description:
						'Commit message. Multi-line messages are automatically split into headline and body.',
				},
				additions: {
					type: 'array',
					description:
						'Files to add or update with UTF-8 text content.',
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['path', 'content'],
						properties: {
							path: {
								type: 'string',
								description: 'Repository-relative file path.',
							},
							content: {
								type: 'string',
								description:
									'UTF-8 file content (base64-encoded automatically).',
							},
						},
					},
				},
				deletions: {
					type: 'array',
					description: 'Files to delete from the repository.',
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['path'],
						properties: {
							path: {
								type: 'string',
								description:
									'Repository-relative file path to delete.',
							},
						},
					},
				},
				expectedHeadOid: {
					type: 'string',
					description:
						'Optional expected branch HEAD commit SHA. If omitted, the current branch head OID is fetched automatically.',
				},
			},
		},
	},
	{
		name: 'get_branch_head',
		description:
			'Returns the current HEAD commit OID and commit message for a repository branch.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['owner', 'repo', 'branch'],
			properties: {
				owner: {
					type: 'string',
					description:
						'Repository owner (user or organization login).',
				},
				repo: {
					type: 'string',
					description: 'Repository name.',
				},
				branch: {
					type: 'string',
					description:
						'Branch name (with or without refs/heads/ prefix).',
				},
			},
		},
	},
] as const

const TOOLS = [
	...GITHUB_TOOLS,
	...GITHUB_REPO_TOOLS,
	...VERCEL_TOOLS,
	...SEARCH_CONSOLE_TOOLS,
	...COLAB_TOOLS,
] as const

/**
 * Subscribers get the GitHub and Search Console tools, run with their own
 * connected accounts. Vercel and Colab act on the owner's accounts, so they
 * stay owner-only: not listed, and refused as unknown tools.
 */
function forSubscribers(text: string): string {
	return text
		.replace(/GITHUB_TOKEN/g, 'your connected GitHub account')
		.replace(/the owner's Google account/g, 'your connected Google account')
}

const SUBSCRIBER_TOOLS = [
	...GITHUB_TOOLS,
	...GITHUB_REPO_TOOLS,
	...SEARCH_CONSOLE_TOOLS,
].map((tool) => ({ ...tool, description: forSubscribers(tool.description) }))

const SUBSCRIBER_TOOL_NAMES: ReadonlySet<string> = new Set(
	SUBSCRIBER_TOOLS.map((t) => t.name),
)

const INACTIVE_SUBSCRIPTION = 'Your Patmac MCP subscription is not active.'

type Principal = { kind: 'owner' } | { kind: 'subscriber'; userId: string }

interface RequestContext {
	principal: Principal
	baseUrl: string
}

type AuthResult =
	| { state: 'missing' }
	| { state: 'invalid' }
	| { state: 'valid'; principal: Principal }

function checkAuth(req: VercelRequest, expectedToken: string): AuthResult {
	const header = req.headers.authorization
	if (typeof header !== 'string') {
		return { state: 'missing' }
	}

	const match = header.match(/^Bearer\s+(.+)$/i)
	if (!match) {
		return { state: 'invalid' }
	}

	const providedToken = match[1].trim()
	if (!providedToken) {
		return { state: 'missing' }
	}

	// Accept raw static MCP_AUTH_TOKEN (CLI/curl compatibility)
	if (constantTimeEqual(providedToken, expectedToken)) {
		return { state: 'valid', principal: { kind: 'owner' } }
	}

	// Accept valid HMAC-signed OAuth access_token
	const oauthPayload = verifyToken(providedToken, expectedToken, 'access')
	if (oauthPayload) {
		// Owner tokens carry no subject; subscriber tokens carry the Clerk
		// user id. A token that claims to be a subscriber's without one is
		// refused rather than treated as the owner's.
		if (oauthPayload.sub === undefined && oauthPayload.role === undefined) {
			return { state: 'valid', principal: { kind: 'owner' } }
		}
		if (typeof oauthPayload.sub === 'string' && oauthPayload.sub) {
			return {
				state: 'valid',
				principal: { kind: 'subscriber', userId: oauthPayload.sub },
			}
		}
	}

	return { state: 'invalid' }
}

function normalizeBranch(branch: string): string {
	const trimmed = branch.trim()
	return trimmed.startsWith('refs/heads/')
		? trimmed.slice('refs/heads/'.length)
		: trimmed
}

function toBase64Utf8(content: string): string {
	return Buffer.from(content, 'utf8').toString('base64')
}

function splitCommitMessage(message: string): {
	headline: string
	body?: string
} {
	const normalized = message.replace(/\r\n/g, '\n')
	const newlineIndex = normalized.indexOf('\n')
	if (newlineIndex === -1) {
		return { headline: normalized }
	}
	const headline = normalized.slice(0, newlineIndex)
	const body = normalized.slice(newlineIndex + 1).replace(/^\n+/, '')
	return body ? { headline, body } : { headline }
}

function assertNonEmptyString(value: unknown, fieldName: string): string {
	if (typeof value !== 'string' || value.trim().length === 0) {
		throw new Error(
			`Invalid or missing required string field: ${fieldName}`,
		)
	}
	return value.trim()
}

class GithubPermissionError extends Error {
	constructor(
		message: string,
		readonly githubMessages: string,
	) {
		super(message)
	}
}

function permissionHint(messages: string): string | null {
	if (!/resource not accessible/i.test(messages)) {
		return null
	}
	return `GitHub GraphQL error: ${messages}. The server's GITHUB_TOKEN lacks permission for this request. Grant the token access to the target repository with "Contents: Read and write" (and "Metadata: Read") for fine-grained tokens, or the "repo" scope for classic tokens, then retry.`
}

async function githubGraphQL<T>(
	query: string,
	variables: Record<string, unknown>,
	token: string,
): Promise<T> {
	const response = await fetch(GITHUB_GRAPHQL_URL, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json',
			Accept: 'application/vnd.github+json',
			'User-Agent': `${SERVER_NAME}/${SERVER_VERSION}`,
		},
		body: JSON.stringify({ query, variables }),
	})

	if (!response.ok) {
		const errorText = await response.text()
		throw new Error(
			`GitHub GraphQL HTTP ${response.status}: ${errorText || response.statusText}`,
		)
	}

	const payload = (await response.json()) as GraphQLResponse<T>
	if (payload.errors && payload.errors.length > 0) {
		const messages = payload.errors.map((e) => e.message).join('; ')
		const hint = permissionHint(messages)
		if (hint) {
			throw new GithubPermissionError(hint, messages)
		}
		throw new Error(`GitHub GraphQL error: ${messages}`)
	}

	if (!payload.data) {
		throw new Error('GitHub GraphQL response did not include data.')
	}

	return payload.data
}

async function fetchBranchHead(
	owner: string,
	repo: string,
	branch: string,
	token: string,
): Promise<{
	owner: string
	repo: string
	branch: string
	oid: string
	message: string
	committedDate: string
	url: string
}> {
	const branchName = normalizeBranch(branch)
	const qualifiedName = `refs/heads/${branchName}`

	const query = `
    query GetBranchHead($owner: String!, $repo: String!, $qualifiedName: String!) {
      repository(owner: $owner, name: $repo) {
        ref(qualifiedName: $qualifiedName) {
          name
          target {
            ... on Commit {
              oid
              message
              committedDate
              url
            }
          }
        }
      }
    }
  `

	const data = await githubGraphQL<BranchHeadResult>(
		query,
		{ owner, repo, qualifiedName },
		token,
	)

	const target = data.repository?.ref?.target
	if (!data.repository) {
		throw new Error(
			`Repository not found or inaccessible: ${owner}/${repo}`,
		)
	}
	if (!data.repository.ref || !target?.oid) {
		throw new Error(`Branch not found: ${owner}/${repo}@${branchName}`)
	}

	return {
		owner,
		repo,
		branch: branchName,
		oid: target.oid,
		message: target.message,
		committedDate: target.committedDate,
		url: target.url,
	}
}

async function commitSignedFiles(
	args: Record<string, unknown>,
	token: string,
): Promise<{
	oid: string
	url: string
	signature: {
		isValid: boolean
		state: string
		wasSignedByGitHub: boolean
	} | null
}> {
	const owner = assertNonEmptyString(args.owner, 'owner')
	const repo = assertNonEmptyString(args.repo, 'repo')
	const branchName = normalizeBranch(
		assertNonEmptyString(args.branch, 'branch'),
	)
	const rawMessage = args.message
	if (typeof rawMessage !== 'string' || rawMessage.trim().length === 0) {
		throw new Error('Invalid or missing required string field: message')
	}

	const additionsInput = args.additions
	const deletionsInput = args.deletions

	const additions: Array<{ path: string; contents: string }> = []
	if (additionsInput !== undefined) {
		if (!Array.isArray(additionsInput)) {
			throw new Error("Field 'additions' must be an array.")
		}
		for (const item of additionsInput as FileAddition[]) {
			if (
				!item ||
				typeof item.path !== 'string' ||
				item.path.trim().length === 0 ||
				typeof item.content !== 'string'
			) {
				throw new Error(
					"Each addition must include a non-empty string 'path' and string 'content'.",
				)
			}
			additions.push({
				path: item.path.trim(),
				contents: toBase64Utf8(item.content),
			})
		}
	}

	const deletions: Array<{ path: string }> = []
	if (deletionsInput !== undefined) {
		if (!Array.isArray(deletionsInput)) {
			throw new Error("Field 'deletions' must be an array.")
		}
		for (const item of deletionsInput as FileDeletion[]) {
			if (
				!item ||
				typeof item.path !== 'string' ||
				item.path.trim().length === 0
			) {
				throw new Error(
					"Each deletion must include a non-empty string 'path'.",
				)
			}
			deletions.push({ path: item.path.trim() })
		}
	}

	if (additions.length === 0 && deletions.length === 0) {
		throw new Error(
			"At least one entry in 'additions' or 'deletions' is required.",
		)
	}

	let expectedHeadOid =
		typeof args.expectedHeadOid === 'string' &&
		args.expectedHeadOid.trim().length > 0
			? args.expectedHeadOid.trim()
			: ''

	if (!expectedHeadOid) {
		const head = await fetchBranchHead(owner, repo, branchName, token)
		expectedHeadOid = head.oid
	}

	const fileChanges: {
		additions?: Array<{ path: string; contents: string }>
		deletions?: Array<{ path: string }>
	} = {}
	if (additions.length > 0) fileChanges.additions = additions
	if (deletions.length > 0) fileChanges.deletions = deletions

	const mutation = `
    mutation CreateCommitOnBranch($input: CreateCommitOnBranchInput!) {
      createCommitOnBranch(input: $input) {
        commit {
          oid
          url
          signature {
            isValid
            state
            wasSignedByGitHub
          }
        }
      }
    }
  `

	// Intentionally omit author, committer, and signature fields so GitHub
	// signs the commit automatically with its verified key.
	const data = await githubGraphQL<CreateCommitResult>(
		mutation,
		{
			input: {
				branch: {
					repositoryNameWithOwner: `${owner}/${repo}`,
					branchName,
				},
				expectedHeadOid,
				message: splitCommitMessage(rawMessage),
				fileChanges,
			},
		},
		token,
	)

	const commit = data.createCommitOnBranch.commit
	return {
		oid: commit.oid,
		url: commit.url,
		signature: commit.signature,
	}
}

function jsonRpcError(
	id: string | number | null,
	code: number,
	message: string,
	data?: unknown,
): JsonRpcResponse {
	return {
		jsonrpc: '2.0',
		id,
		error: data === undefined ? { code, message } : { code, message, data },
	}
}

function jsonRpcResult(
	id: string | number | null,
	result: unknown,
): JsonRpcResponse {
	return { jsonrpc: '2.0', id, result }
}

function toolTextResult(data: unknown, isError = false) {
	return {
		content: [
			{
				type: 'text',
				text:
					typeof data === 'string'
						? data
						: JSON.stringify(data, null, 2),
			},
		],
		...(isError ? { isError: true } : {}),
	}
}

async function handleRpcMessage(
	msg: JsonRpcRequest,
	ctx: RequestContext,
): Promise<JsonRpcResponse | null> {
	if (
		!msg ||
		typeof msg !== 'object' ||
		msg.jsonrpc !== '2.0' ||
		typeof msg.method !== 'string'
	) {
		return jsonRpcError(null, -32600, 'Invalid Request')
	}

	const isNotification = msg.id === undefined
	const id = msg.id ?? null

	switch (msg.method) {
		case 'initialize': {
			return jsonRpcResult(id, {
				protocolVersion: MCP_PROTOCOL_VERSION,
				capabilities: {
					tools: {},
				},
				serverInfo: {
					name: SERVER_NAME,
					version: SERVER_VERSION,
				},
			})
		}

		case 'notifications/initialized': {
			return null
		}

		case 'ping': {
			return jsonRpcResult(id, {})
		}

		case 'tools/list': {
			return jsonRpcResult(id, {
				tools:
					ctx.principal.kind === 'owner' ? TOOLS : SUBSCRIBER_TOOLS,
			})
		}

		case 'tools/call': {
			const params = msg.params ?? {}
			const toolName = String(params.name ?? '')
			const args =
				params.arguments && typeof params.arguments === 'object'
					? (params.arguments as Record<string, unknown>)
					: {}

			return Sentry.startSpan(
				{
					name: `tools/call ${toolName}`,
					op: 'mcp.tool',
					attributes: { 'mcp.tool.name': toolName },
				},
				() =>
					ctx.principal.kind === 'owner'
						? callTool(id, toolName, args)
						: callSubscriberTool(
								id,
								toolName,
								args,
								ctx.principal.userId,
								ctx.baseUrl,
							),
			)
		}

		default: {
			if (isNotification) {
				return null
			}
			return jsonRpcError(id, -32601, `Method not found: ${msg.method}`)
		}
	}
}

async function callTool(
	id: string | number | null,
	toolName: string,
	args: Record<string, unknown>,
): Promise<JsonRpcResponse> {
	try {
		if (VERCEL_TOOL_NAMES.has(toolName)) {
			const result = await handleVercelTool(toolName, args)
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (SEARCH_CONSOLE_TOOL_NAMES.has(toolName)) {
			const result = await handleSearchConsoleTool(toolName, args)
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (COLAB_TOOL_NAMES.has(toolName)) {
			const result = await handleColabTool(toolName, args)
			return jsonRpcResult(id, toolTextResult(result))
		}

		const githubToken = process.env.GITHUB_TOKEN
		if (!githubToken) {
			return jsonRpcResult(
				id,
				toolTextResult(
					'Server misconfigured: GITHUB_TOKEN is not set.',
					true,
				),
			)
		}

		if (toolName === 'get_branch_head') {
			const owner = assertNonEmptyString(args.owner, 'owner')
			const repo = assertNonEmptyString(args.repo, 'repo')
			const branch = assertNonEmptyString(args.branch, 'branch')
			const head = await fetchBranchHead(owner, repo, branch, githubToken)
			return jsonRpcResult(id, toolTextResult(head))
		}

		if (GITHUB_REPO_TOOL_NAMES.has(toolName)) {
			const result = await handleGithubRepoTool(
				toolName,
				args,
				githubToken,
			)
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (toolName === 'commit_signed_files') {
			const commit = await commitSignedFiles(args, githubToken)
			return jsonRpcResult(id, toolTextResult(commit))
		}

		return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`)
	} catch (err) {
		return toolFailure(id, toolName, err)
	}
}

function toolFailure(
	id: string | number | null,
	toolName: string,
	err: unknown,
	message = err instanceof Error ? err.message : String(err),
): JsonRpcResponse {
	// A token missing permissions is a configuration problem that the tool
	// now explains to the caller; it is still logged below, but not reported
	// to Sentry as an unhandled bug.
	if (!(err instanceof GithubPermissionError)) {
		captureError(err, { 'mcp.tool.name': toolName })
	}
	Sentry.logger.warn('MCP tool call failed', {
		tool: toolName,
		error: message,
	})
	return jsonRpcResult(id, toolTextResult(message, true))
}

/**
 * Tool calls for a paying subscriber. Every call runs with the GitHub or
 * Google account the subscriber connected to Clerk, and never falls back to
 * the owner's environment credentials.
 */
async function callSubscriberTool(
	id: string | number | null,
	toolName: string,
	args: Record<string, unknown>,
	userId: string,
	baseUrl: string,
): Promise<JsonRpcResponse> {
	if (!SUBSCRIBER_TOOL_NAMES.has(toolName)) {
		return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`)
	}

	const accountUrl = `${baseUrl}/account`
	try {
		if (SEARCH_CONSOLE_TOOL_NAMES.has(toolName)) {
			const accessToken = await getSubscriberOauthToken(
				userId,
				'google',
				SEARCH_CONSOLE_SCOPES,
			)
			if (!accessToken) {
				return jsonRpcResult(
					id,
					toolTextResult(
						`No Google account with Search Console access is connected. Connect Google (allowing the Search Console scope) at ${accountUrl}, then try again.`,
						true,
					),
				)
			}
			const result = await handleSearchConsoleTool(toolName, args, {
				accessToken,
			})
			return jsonRpcResult(id, toolTextResult(result))
		}

		const githubToken = await getSubscriberOauthToken(userId, 'github')
		if (!githubToken) {
			return jsonRpcResult(
				id,
				toolTextResult(
					`No GitHub account is connected. Connect GitHub at ${accountUrl}, then try again.`,
					true,
				),
			)
		}

		if (toolName === 'get_branch_head') {
			const owner = assertNonEmptyString(args.owner, 'owner')
			const repo = assertNonEmptyString(args.repo, 'repo')
			const branch = assertNonEmptyString(args.branch, 'branch')
			const head = await fetchBranchHead(owner, repo, branch, githubToken)
			return jsonRpcResult(id, toolTextResult(head))
		}

		if (GITHUB_REPO_TOOL_NAMES.has(toolName)) {
			const result = await handleGithubRepoTool(
				toolName,
				args,
				githubToken,
				{ tokenLabel: 'your connected GitHub account' },
			)
			return jsonRpcResult(id, toolTextResult(result))
		}

		const commit = await commitSignedFiles(args, githubToken)
		return jsonRpcResult(id, toolTextResult(commit))
	} catch (err) {
		const message =
			err instanceof GithubPermissionError
				? `GitHub GraphQL error: ${err.githubMessages}. Your connected GitHub account can't do this on that repository. Check it has access (reconnect GitHub at ${accountUrl} if needed), then retry.`
				: undefined
		return toolFailure(id, toolName, err, message)
	}
}

async function parseRequestBody(req: VercelRequest): Promise<unknown> {
	if (req.body !== undefined) {
		if (typeof req.body === 'string') {
			return JSON.parse(req.body)
		}
		return req.body
	}

	const chunks: Buffer[] = []
	for await (const chunk of req) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
	}
	const raw = Buffer.concat(chunks).toString('utf8').trim()
	if (!raw) {
		return undefined
	}
	return JSON.parse(raw)
}

async function handler(req: VercelRequest, res: VercelResponse) {
	setCorsHeaders(req, res, 'POST, OPTIONS')

	if (req.method === 'OPTIONS') {
		return res.status(204).end()
	}

	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST, OPTIONS')
		return res
			.status(405)
			.json(
				jsonRpcError(
					null,
					-32000,
					'Method Not Allowed. Use POST with JSON-RPC 2.0.',
				),
			)
	}

	const expectedToken = process.env.MCP_AUTH_TOKEN
	if (!expectedToken) {
		return res
			.status(500)
			.json(
				jsonRpcError(
					null,
					-32000,
					'Server misconfigured: MCP_AUTH_TOKEN is not set.',
				),
			)
	}

	const auth = checkAuth(req, expectedToken)
	const baseUrl = getBaseUrl(req)
	const baseChallenge = `Bearer realm="${SERVER_NAME}", resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`
	if (auth.state !== 'valid') {
		const wwwAuth =
			auth.state === 'invalid'
				? `${baseChallenge}, error="invalid_token"`
				: baseChallenge
		res.setHeader('WWW-Authenticate', wwwAuth)
		return res.status(401).json(jsonRpcError(null, -32001, 'Unauthorized'))
	}

	// A subscriber's token outlives a cancelled plan, so every request
	// re-checks the subscription (cached for a few minutes per user).
	if (
		auth.principal.kind === 'subscriber' &&
		!(await userHasPaidFeature(auth.principal.userId))
	) {
		res.setHeader(
			'WWW-Authenticate',
			`${baseChallenge}, error="insufficient_scope", error_description="${INACTIVE_SUBSCRIPTION}"`,
		)
		return res
			.status(403)
			.json(
				jsonRpcError(
					null,
					-32003,
					`${INACTIVE_SUBSCRIPTION} Subscribe or renew at ${baseUrl}/pricing.`,
				),
			)
	}

	const ctx: RequestContext = { principal: auth.principal, baseUrl }

	let body: unknown
	try {
		body = await parseRequestBody(req)
	} catch {
		return res.status(400).json(jsonRpcError(null, -32700, 'Parse error'))
	}

	if (Array.isArray(body)) {
		if (body.length === 0) {
			return res
				.status(400)
				.json(jsonRpcError(null, -32600, 'Invalid Request'))
		}
		const responses = (
			await Promise.all(
				body.map((item) =>
					handleRpcMessage(item as JsonRpcRequest, ctx),
				),
			)
		).filter((r): r is JsonRpcResponse => r !== null)

		if (responses.length === 0) {
			return res.status(202).end()
		}
		return res.status(200).json(responses)
	}

	const response = await handleRpcMessage(body as JsonRpcRequest, ctx)
	if (response === null) {
		return res.status(202).end()
	}

	return res.status(200).json(response)
}

export default withSentry('mcp', handler)
