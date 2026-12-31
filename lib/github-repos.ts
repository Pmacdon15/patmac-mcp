const GITHUB_API_URL = 'https://api.github.com'
const USER_AGENT = 'patmac-mcp/1.1.0'

interface RepoState {
	full_name: string
	html_url: string
	archived: boolean
}

function requireString(value: unknown, field: string): string {
	if (typeof value !== 'string' || value.trim().length === 0) {
		throw new Error(`Invalid or missing required string field: ${field}`)
	}
	return value.trim()
}

const REPO_TOOL_INPUT_SCHEMA = {
	type: 'object',
	additionalProperties: false,
	required: ['owner', 'repo', 'confirm'],
	properties: {
		owner: {
			type: 'string',
			description: 'Repository owner (user or organization login).',
		},
		repo: {
			type: 'string',
			description: 'Repository name.',
		},
		confirm: {
			type: 'string',
			description:
				'Must be exactly "owner/repo" (the same owner and repo as above). Guards against acting on the wrong repository.',
		},
	},
} as const

export const GITHUB_REPO_TOOLS = [
	{
		name: 'archive_repository',
		description:
			'Archives a GitHub repository, making it read-only. Only call this when the user has explicitly asked to archive this exact repository. Reversible with unarchive_repository. Needs your connected GitHub account to have "Administration: Read and write" on the repository.',
		annotations: {
			title: 'Archive GitHub repository',
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: true,
		},
		inputSchema: REPO_TOOL_INPUT_SCHEMA,
	},
	{
		name: 'unarchive_repository',
		description:
			'Unarchives a GitHub repository so it can be written to again. Only call this when the user has explicitly asked to unarchive this exact repository. Needs your connected GitHub account to have "Administration: Read and write" on the repository.',
		annotations: {
			title: 'Unarchive GitHub repository',
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		},
		inputSchema: REPO_TOOL_INPUT_SCHEMA,
	},
] as const

export const GITHUB_REPO_TOOL_NAMES: ReadonlySet<string> = new Set(
	GITHUB_REPO_TOOLS.map((t) => t.name),
)

/** Named in error hints: every call runs on the user's own GitHub token. */
const TOKEN_LABEL = 'Your connected GitHub account'

async function githubRest<T>(
	method: 'GET' | 'PATCH',
	path: string,
	token: string,
	body?: unknown,
): Promise<T> {
	const response = await fetch(`${GITHUB_API_URL}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: 'application/vnd.github+json',
			'X-GitHub-Api-Version': '2022-11-28',
			'User-Agent': USER_AGENT,
			...(body !== undefined
				? { 'Content-Type': 'application/json' }
				: {}),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	})

	if (!response.ok) {
		const errorText = await response.text()
		let hint = ''
		if (response.status === 403) {
			hint = ` ${TOKEN_LABEL} needs "Administration: Read and write" on this repository to archive or unarchive it.`
		} else if (response.status === 404) {
			hint = ` The repository was not found, or your connected GitHub account cannot see it.`
		}
		throw new Error(
			`GitHub REST HTTP ${response.status}: ${errorText || response.statusText}.${hint}`,
		)
	}

	return (await response.json()) as T
}

export async function handleGithubRepoTool(
	toolName: string,
	args: Record<string, unknown>,
	token: string,
): Promise<{
	repository: string
	url: string
	archived: boolean
	changed: boolean
}> {
	if (!GITHUB_REPO_TOOL_NAMES.has(toolName)) {
		throw new Error(`Unknown GitHub repository tool: ${toolName}`)
	}
	if (!token?.trim()) {
		throw new Error(
			'No GitHub account connected. Connect GitHub on the Connections page, then try again.',
		)
	}

	const owner = requireString(args.owner, 'owner')
	const repo = requireString(args.repo, 'repo')
	const confirm = requireString(args.confirm, 'confirm')
	const fullName = `${owner}/${repo}`
	if (confirm.toLowerCase() !== fullName.toLowerCase()) {
		throw new Error(
			`Confirmation mismatch: 'confirm' must be exactly "${fullName}".`,
		)
	}

	const wantArchived = toolName === 'archive_repository'
	const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

	const current = await githubRest<RepoState>('GET', path, token)
	if (current.archived === wantArchived) {
		return {
			repository: current.full_name,
			url: current.html_url,
			archived: current.archived,
			changed: false,
		}
	}

	const updated = await githubRest<RepoState>('PATCH', path, token, {
		archived: wantArchived,
	})
	return {
		repository: updated.full_name,
		url: updated.html_url,
		archived: updated.archived,
		changed: true,
	}
}
