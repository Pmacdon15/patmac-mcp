import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getClerkPlatformKeyForUser } from '../lib/clerk-platform-keys'
import { CLERK_TOOLS, handleClerkTool } from '../lib/clerk-tools'
import { COLAB_TOOLS, ColabRateLimitError, handleColabTool } from '../lib/colab'
import {
	ENV_DIFF_TOOL_NAMES,
	ENV_DIFF_TOOLS,
	handleEnvDiffTool,
} from '../lib/env-diff'
import { clerkToolsEnabled } from '../lib/flags'
import {
	GITHUB_REPO_TOOL_NAMES,
	GITHUB_REPO_TOOLS,
	handleGithubRepoTool,
} from '../lib/github-repos'
import { getBaseUrl, setCorsHeaders, verifyToken } from '../lib/oauth'
import {
	handleSearchConsoleTool,
	SEARCH_CONSOLE_TOOLS,
} from '../lib/search-console'
import { captureError, Sentry, withSentry } from '../lib/sentry'
import {
	COLAB_SCOPE,
	GITHUB_SCOPES,
	hasAnyFeature,
	SEARCH_CONSOLE_SCOPE,
	SERVICE_IDS,
	SERVICES,
	type ServiceFeatures,
	type ServiceId,
} from '../lib/services'
import {
	getSubscriberFeatures,
	getSubscriberOauthToken,
} from '../lib/subscriber'
import { handleVercelTool, VERCEL_TOOLS } from '../lib/vercel'
import {
	handleSecretTool,
	SECRET_TOOL_NAMES,
	SECRET_TOOLS,
} from '../lib/vercel-secrets'
import { getVercelTokenForUser } from '../lib/vercel-tokens'

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql'
const MCP_PROTOCOL_VERSION = '2025-03-26'
const SERVER_NAME = 'patmac-mcp'
const SERVER_TITLE = 'Patmac MCP'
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

type Tool =
	| (typeof GITHUB_TOOLS)[number]
	| (typeof GITHUB_REPO_TOOLS)[number]
	| (typeof VERCEL_TOOLS)[number]
	| (typeof SEARCH_CONSOLE_TOOLS)[number]
	| (typeof COLAB_TOOLS)[number]
	| (typeof CLERK_TOOLS)[number]
	| (typeof ENV_DIFF_TOOLS)[number]
	| (typeof SECRET_TOOLS)[number]

/**
 * Every tool belongs to one service. A user sees and can call a service's
 * tools only while their Clerk plan includes that service's feature, and the
 * tools run with the account the user connected for it (GitHub and Google
 * through Clerk, Vercel through the token they saved). There are no
 * server-wide credentials.
 */
const SERVICE_TOOLS: Record<ServiceId, readonly Tool[]> = {
	github: [...GITHUB_TOOLS, ...GITHUB_REPO_TOOLS],
	vercel: [...VERCEL_TOOLS, ...ENV_DIFF_TOOLS, ...SECRET_TOOLS],
	search_console: SEARCH_CONSOLE_TOOLS,
	colab: COLAB_TOOLS,
	clerk: CLERK_TOOLS,
}

const TOOL_SERVICE: ReadonlyMap<string, ServiceId> = new Map(
	SERVICE_IDS.flatMap((service) =>
		SERVICE_TOOLS[service].map((tool) => [tool.name, service] as const),
	),
)

function toolsFor(features: ServiceFeatures): Tool[] {
	return SERVICE_IDS.flatMap((service) =>
		features[service] ? [...SERVICE_TOOLS[service]] : [],
	)
}

const INACTIVE_SUBSCRIPTION = 'Your Patmac MCP subscription is not active.'

interface RequestContext {
	/** The Clerk user id the access token was issued to. */
	userId: string
	baseUrl: string
	/**
	 * Services the user's plan unlocks, re-checked on every request, before
	 * feature flags. Only for services that no flag hides; anything that
	 * lists or gates the Clerk service goes through `features`.
	 */
	plan: ServiceFeatures
	/** The plan's services with feature flags applied (see flaggedFeatures). */
	features: () => Promise<ServiceFeatures>
}

/**
 * The Clerk service sits behind the clerk-tools flag: while it is off, the
 * `clerk` feature counts for nothing, so its tools are neither listed nor
 * callable. The flag is evaluated at most once per HTTP request (a batch
 * shares it), only when something asks, and never for a plan without
 * `clerk`, whose answer is off anyway. clerkToolsEnabled never throws and
 * gives up quickly, so this can't stall the request.
 */
function flaggedFeatures(
	plan: ServiceFeatures,
): () => Promise<ServiceFeatures> {
	let pending: Promise<ServiceFeatures> | undefined
	return () => {
		pending ??= plan.clerk
			? clerkToolsEnabled().then((on) =>
					on ? plan : { ...plan, clerk: false },
				)
			: Promise.resolve(plan)
		return pending
	}
}

type AuthResult =
	| { state: 'missing' }
	| { state: 'invalid' }
	| { state: 'valid'; userId: string }

/**
 * Only HMAC-signed OAuth access tokens issued to a Clerk user are accepted.
 * The signing secret itself is never a bearer token, and a token without a
 * Clerk user id (`sub`) is refused.
 */
function checkAuth(req: VercelRequest, signingSecret: string): AuthResult {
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

	const payload = verifyToken(providedToken, signingSecret, 'access')
	if (payload && typeof payload.sub === 'string' && payload.sub) {
		return { state: 'valid', userId: payload.sub }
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
	return `GitHub GraphQL error: ${messages}. Your connected GitHub account can't do this on that repository.`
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
					title: SERVER_TITLE,
					version: SERVER_VERSION,
					websiteUrl: ctx.baseUrl,
					icons: [
						{
							src: `${ctx.baseUrl}/icon.svg`,
							mimeType: 'image/svg+xml',
							sizes: ['any'],
						},
						{
							src: `${ctx.baseUrl}/icon-512.png`,
							mimeType: 'image/png',
							sizes: ['512x512'],
						},
					],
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
				tools: toolsFor(await ctx.features()),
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
				() => callTool(id, toolName, args, ctx),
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

function toolFailure(
	id: string | number | null,
	toolName: string,
	err: unknown,
	message = err instanceof Error ? err.message : String(err),
): JsonRpcResponse {
	// A token missing permissions is a configuration problem that the tool
	// now explains to the caller; it is still logged below, but not reported
	// to Sentry as an unhandled bug.
	// Likewise a Colab quota (HTTP 429) is Google's per-user limit, and the
	// message already tells the caller to wait and retry.
	if (
		!(err instanceof GithubPermissionError) &&
		!(err instanceof ColabRateLimitError)
	) {
		captureError(err, { 'mcp.tool.name': toolName })
	}
	Sentry.logger.warn('MCP tool call failed', {
		tool: toolName,
		error: message,
	})
	return jsonRpcResult(id, toolTextResult(message, true))
}

function connectFirst(service: ServiceId, baseUrl: string): string {
	return `Connect ${SERVICES[service].name} on ${baseUrl}/connections first.`
}

/**
 * A tool call for a signed-in Clerk user. Each tool needs its service's
 * feature in the user's plan, and runs only with the account the user
 * connected for that service.
 */
async function callTool(
	id: string | number | null,
	toolName: string,
	args: Record<string, unknown>,
	{ userId, baseUrl, plan, features }: RequestContext,
): Promise<JsonRpcResponse> {
	const service = TOOL_SERVICE.get(toolName)
	// A service hidden by its flag answers exactly like a tool that doesn't
	// exist. Only a Clerk tool call evaluates the flag.
	if (!service || (service === 'clerk' && !(await features()).clerk)) {
		return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`)
	}
	if (!plan[service]) {
		return jsonRpcResult(
			id,
			toolTextResult(
				`Your Patmac MCP plan doesn't include ${SERVICES[service].name}. Add it at ${baseUrl}/pricing, then try again.`,
				true,
			),
		)
	}

	const connectionsUrl = `${baseUrl}/connections`
	try {
		if (service === 'search_console') {
			const accessToken = await getSubscriberOauthToken(
				userId,
				'google',
				[SEARCH_CONSOLE_SCOPE],
			)
			if (!accessToken) {
				return jsonRpcResult(
					id,
					toolTextResult(connectFirst(service, baseUrl), true),
				)
			}
			const result = await handleSearchConsoleTool(toolName, args, {
				accessToken,
			})
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (service === 'colab') {
			const accessToken = await getSubscriberOauthToken(
				userId,
				'google',
				[COLAB_SCOPE],
			)
			if (!accessToken) {
				return jsonRpcResult(
					id,
					toolTextResult(connectFirst(service, baseUrl), true),
				)
			}
			const result = await handleColabTool(toolName, args, {
				accessToken,
			})
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (service === 'clerk') {
			// The Clerk tools write into Vercel, so they also need Vercel in
			// the plan; the token itself is checked by the tools that use it.
			if (!plan.vercel) {
				return jsonRpcResult(
					id,
					toolTextResult(
						`${toolName} also writes to Vercel, and your Patmac MCP plan doesn't include Vercel. Add it at ${baseUrl}/pricing, then try again.`,
						true,
					),
				)
			}
			const platformKey = await getClerkPlatformKeyForUser(userId)
			if (!platformKey) {
				return jsonRpcResult(
					id,
					toolTextResult(
						`Save a Clerk Platform API key on ${connectionsUrl} first.`,
						true,
					),
				)
			}
			const vercel = await getVercelTokenForUser(userId)
			const result = await handleClerkTool(toolName, args, {
				platformKey,
				vercel,
			})
			return jsonRpcResult(id, toolTextResult(result))
		}

		if (service === 'vercel') {
			const credentials = await getVercelTokenForUser(userId)
			if (!credentials) {
				return jsonRpcResult(
					id,
					toolTextResult(connectFirst(service, baseUrl), true),
				)
			}
			if (SECRET_TOOL_NAMES.has(toolName)) {
				const result = await handleSecretTool(
					toolName,
					args,
					credentials,
				)
				return jsonRpcResult(id, toolTextResult(result))
			}
			if (ENV_DIFF_TOOL_NAMES.has(toolName)) {
				// The diff reads the repo too, with the user's GitHub account.
				if (!plan.github) {
					return jsonRpcResult(
						id,
						toolTextResult(
							`${toolName} reads your repository through GitHub, and your Patmac MCP plan doesn't include GitHub. Add it at ${baseUrl}/pricing, then try again.`,
							true,
						),
					)
				}
				const githubToken = await getSubscriberOauthToken(
					userId,
					'github',
					GITHUB_SCOPES,
				)
				if (!githubToken) {
					return jsonRpcResult(
						id,
						toolTextResult(connectFirst('github', baseUrl), true),
					)
				}
				const result = await handleEnvDiffTool(toolName, args, {
					vercel: credentials,
					githubToken,
				})
				return jsonRpcResult(id, toolTextResult(result))
			}
			const result = await handleVercelTool(toolName, args, credentials)
			return jsonRpcResult(id, toolTextResult(result))
		}

		const githubToken = await getSubscriberOauthToken(
			userId,
			'github',
			GITHUB_SCOPES,
		)
		if (!githubToken) {
			return jsonRpcResult(
				id,
				toolTextResult(connectFirst(service, baseUrl), true),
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

		const commit = await commitSignedFiles(args, githubToken)
		return jsonRpcResult(id, toolTextResult(commit))
	} catch (err) {
		const message =
			err instanceof GithubPermissionError
				? `GitHub GraphQL error: ${err.githubMessages}. Your connected GitHub account can't do this on that repository. Check it has access (reconnect GitHub at ${connectionsUrl} if needed), then retry.`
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

	// MCP_AUTH_TOKEN is only the secret that signs OAuth codes and tokens.
	const signingSecret = process.env.MCP_AUTH_TOKEN
	if (!signingSecret) {
		return res
			.status(500)
			.json(
				jsonRpcError(
					null,
					-32000,
					'Server misconfigured: the token signing secret (MCP_AUTH_TOKEN) is not set.',
				),
			)
	}

	const auth = checkAuth(req, signingSecret)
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

	// A token outlives a cancelled plan, so every request re-checks which
	// services the plan unlocks (cached per user).
	const plan = await getSubscriberFeatures(auth.userId)
	const features = flaggedFeatures(plan)
	// The flag is only evaluated here for a plan whose sole feature is a
	// flagged one: any other feature already makes the subscription active.
	const active =
		hasAnyFeature({ ...plan, clerk: false }) ||
		hasAnyFeature(await features())
	if (!active) {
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

	const ctx: RequestContext = {
		userId: auth.userId,
		baseUrl,
		plan,
		features,
	}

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
