import {
	type EnvTarget,
	sendVercelRequest,
	type VercelCredentials,
} from './vercel'

const GITHUB_API_URL = 'https://api.github.com'
const USER_AGENT = 'patmac-mcp/1.1.0'

/** Files bigger than this are skipped (generated or vendored code). */
export const MAX_FILE_BYTES = 200_000
/** At most this many source files are read per call. */
export const MAX_SCANNED_FILES = 300
/** At most this many package.json files are read (for library checks). */
const MAX_PACKAGE_JSON_FILES = 20
/** GitHub blob reads in flight at once. */
const FETCH_CONCURRENCY = 8
/** File paths listed per variable name. */
const FILES_PER_NAME = 3
/** File paths listed per dynamic-access warning. */
const FILES_PER_WARNING = 10

const ENV_TARGETS: readonly EnvTarget[] = [
	'production',
	'preview',
	'development',
]

const SOURCE_EXTENSIONS = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i
const NEXT_CONFIG = /(?:^|\/)next\.config\.[a-z]+$/i
const VERCEL_JSON = /(?:^|\/)vercel\.json$/i
const PRISMA_SCHEMA = /\.prisma$/i
const PACKAGE_JSON = /(?:^|\/)package\.json$/i
const MINIFIED_NAME =
	/(?:[.-]min\.[cm]?js$|\.bundle\.[cm]?js$|\.chunk\.[cm]?js$)/i
const EXCLUDED_DIRS = new Set([
	'node_modules',
	'.next',
	'dist',
	'build',
	'coverage',
	'out',
	'.output',
	'.vercel',
	'.turbo',
	'.git',
	'.yarn',
	'.cache',
	'.nuxt',
	'.svelte-kit',
	'vendor',
	'vendors',
	'third_party',
	'storybook-static',
])
const TEST_FILE =
	/(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|cypress|playwright)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i

/**
 * Variables that Vercel, the Node/Next.js/Vite runtime or CI set by
 * themselves. Code that reads them never needs them added in Vercel.
 */
export const RUNTIME_PROVIDED_ENV = {
	names: new Set([
		'VERCEL',
		'CI',
		'NODE_ENV',
		'NEXT_RUNTIME',
		'NEXT_PHASE',
		'NEXT_DEPLOYMENT_ID',
		'PORT',
		'TZ',
		'HOSTNAME',
		'HOME',
		'PATH',
		'PWD',
		'LANG',
		'TMPDIR',
		'AWS_REGION',
		'AWS_LAMBDA_FUNCTION_NAME',
		'AWS_EXECUTION_ENV',
		'LAMBDA_TASK_ROOT',
		// Vite's import.meta.env built-ins
		'MODE',
		'DEV',
		'PROD',
		'SSR',
		'BASE_URL',
	]),
	prefixes: ['VERCEL_', 'NEXT_PUBLIC_VERCEL_', 'GITHUB_', 'RUNNER_', 'npm_'],
} as const

export function isRuntimeProvided(name: string): boolean {
	return (
		RUNTIME_PROVIDED_ENV.names.has(name) ||
		RUNTIME_PROVIDED_ENV.prefixes.some((p) => name.startsWith(p))
	)
}

/**
 * Variables that libraries or the Vercel build read by themselves, so app
 * code never mentions them (Clerk keys are the usual example). They are never
 * reported as unused and never deleted by vercel_env_delete_unused while one
 * of the listed packages is a dependency (or always, with no packages).
 * A package ending in "/" matches every package in that scope.
 */
export const LIBRARY_ENV_RULES: ReadonlyArray<{
	match: RegExp
	by: string
	packages?: readonly string[]
}> = [
	{
		match: /^(?:NEXT_PUBLIC_)?CLERK_/,
		by: 'Clerk SDK',
		packages: ['@clerk/'],
	},
	{
		match: /^(?:NEXT_PUBLIC_)?SENTRY_/,
		by: 'Sentry SDK / build plugin',
		packages: ['@sentry/'],
	},
	{
		match: /^(?:UPSTASH_|KV_)/,
		by: 'Upstash / Vercel KV',
		packages: ['@upstash/', '@vercel/kv'],
	},
	{
		match: /^POSTGRES_/,
		by: '@vercel/postgres',
		packages: ['@vercel/postgres'],
	},
	{
		match: /^PG(?:HOST|USER|PASSWORD|DATABASE|PORT|SSLMODE)$/,
		by: 'node-postgres',
		packages: ['pg', 'postgres', '@vercel/postgres'],
	},
	{
		match: /^BLOB_READ_WRITE_TOKEN$/,
		by: '@vercel/blob',
		packages: ['@vercel/blob'],
	},
	{
		match: /^EDGE_CONFIG/,
		by: '@vercel/edge-config',
		packages: ['@vercel/edge-config'],
	},
	{
		match: /^(?:NEXTAUTH_|AUTH_)/,
		by: 'Auth.js / NextAuth',
		packages: ['next-auth', '@auth/'],
	},
	{
		match: /^OPENAI_(?:API_KEY|BASE_URL|ORG_ID|ORGANIZATION|PROJECT_ID)$/,
		by: 'OpenAI SDK',
		packages: ['openai', '@ai-sdk/openai'],
	},
	{
		match: /^ANTHROPIC_(?:API_KEY|BASE_URL|AUTH_TOKEN)$/,
		by: 'Anthropic SDK',
		packages: ['@anthropic-ai/sdk', '@ai-sdk/anthropic'],
	},
	{
		match: /^GOOGLE_GENERATIVE_AI_API_KEY$/,
		by: 'AI SDK (Google)',
		packages: ['@ai-sdk/google'],
	},
	{
		match: /^AI_GATEWAY_API_KEY$/,
		by: 'Vercel AI Gateway',
		packages: ['ai', '@ai-sdk/gateway'],
	},
	{ match: /^RESEND_API_KEY$/, by: 'Resend SDK', packages: ['resend'] },
	{
		match: /^AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|REGION|DEFAULT_REGION|PROFILE)$/,
		by: 'AWS SDK',
		packages: ['@aws-sdk/', 'aws-sdk'],
	},
	{
		match: /^GOOGLE_APPLICATION_CREDENTIALS$/,
		by: 'Google Cloud SDKs',
	},
	{
		match: /^(?:TURBO_TOKEN|TURBO_TEAM|TURBO_REMOTE_ONLY|NPM_TOKEN|NPM_RC|ENABLE_EXPERIMENTAL_COREPACK|NODE_OPTIONS|NEXT_TELEMETRY_DISABLED|CRON_SECRET|SKIP_ENV_VALIDATION)$/,
		by: 'Vercel build / platform',
	},
]

// ---------------------------------------------------------------------------
// Extraction (pure)
// ---------------------------------------------------------------------------

export interface EnvRead {
	name: string
	line: number
	/** The read sits on a commented-out line. */
	inComment: boolean
	/** Followed by `??` / `||`, or a destructuring default. */
	hasFallback: boolean
}

export interface DynamicEnvAccess {
	line: number
	/** computed: env[expr]; whole-object: env used as a value; rest: {...rest} = env */
	kind: 'computed' | 'whole-object' | 'rest'
}

export interface EnvExtraction {
	reads: EnvRead[]
	dynamic: DynamicEnvAccess[]
}

const ENV_OBJECT = String.raw`(?:\bprocess\s*\.\s*env|\bimport\s*\.\s*meta\s*\.\s*env|\bBun\s*\.\s*env)\b`
const IDENT = String.raw`[A-Za-z_$][\w$]*`
const DOTTED_RE = new RegExp(
	String.raw`${ENV_OBJECT}\s*(?:\?\.|\.)\s*(${IDENT})`,
	'g',
)
const BRACKET_RE = new RegExp(String.raw`${ENV_OBJECT}\s*(?:\?\.)?\[`, 'g')
const BRACKET_LITERAL_RE = /^\s*(['"`])([A-Za-z_][\w]*)\1\s*\]/
const DESTRUCTURE_RE = new RegExp(
	String.raw`\{([^{}]*)\}(?:\s*:\s*[\w.<>[\], |]+?)?\s*=\s*${ENV_OBJECT}(?!\s*(?:\?\.|\.|\[))`,
	'g',
)
const WHOLE_OBJECT_RE = new RegExp(
	String.raw`${ENV_OBJECT}(?!\s*(?:\?\.|\.|\[))`,
	'g',
)
const DENO_GET_RE = /\bDeno\s*\.\s*env\s*\.\s*get\s*\(/g
const DENO_LITERAL_RE = /^\s*(['"`])([A-Za-z_][\w]*)\1\s*\)/
const DENO_WHOLE_RE = /\bDeno\s*\.\s*env\s*\.\s*toObject\s*\(/g
const PRISMA_ENV_RE = /\benv\(\s*"([A-Za-z_][\w]*)"\s*\)/g
const FALLBACK_AFTER = /^\s*(?:\?\?|\|\|)/
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/
const ENV_NAME = /^[A-Za-z_][\w]*$/

function lineIndex(source: string): number[] {
	const starts = [0]
	for (let i = 0; i < source.length; i++) {
		if (source.charCodeAt(i) === 10) starts.push(i + 1)
	}
	return starts
}

function locate(
	starts: number[],
	source: string,
	index: number,
): { line: number; inComment: boolean } {
	let lo = 0
	let hi = starts.length - 1
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1
		if (starts[mid] <= index) lo = mid
		else hi = mid - 1
	}
	const prefix = source.slice(starts[lo], index)
	return { line: lo + 1, inComment: COMMENT_LINE.test(prefix) }
}

/**
 * Finds the env var names a source file reads. Handles process.env.NAME,
 * process.env['NAME'], optional chaining, destructuring from process.env,
 * import.meta.env, Bun.env, Deno.env.get('NAME') and (with prisma) Prisma's
 * env("NAME"). Access it can't resolve to a name is returned as dynamic.
 */
export function extractEnvReads(
	source: string,
	options: { prisma?: boolean } = {},
): EnvExtraction {
	const starts = lineIndex(source)
	const reads: EnvRead[] = []
	const dynamic: DynamicEnvAccess[] = []
	const fallbackAt = (end: number) =>
		FALLBACK_AFTER.test(source.slice(end, end + 16))

	for (const m of source.matchAll(DOTTED_RE)) {
		const end = (m.index ?? 0) + m[0].length
		reads.push({
			name: m[1],
			...locate(starts, source, m.index ?? 0),
			hasFallback: fallbackAt(end),
		})
	}

	for (const m of source.matchAll(BRACKET_RE)) {
		const at = (m.index ?? 0) + m[0].length
		const rest = source.slice(at, at + 200)
		const literal = BRACKET_LITERAL_RE.exec(rest)
		const where = locate(starts, source, m.index ?? 0)
		if (literal) {
			reads.push({
				name: literal[2],
				...where,
				hasFallback: fallbackAt(at + literal[0].length),
			})
		} else {
			dynamic.push({ line: where.line, kind: 'computed' })
		}
	}

	const destructured = new Set<number>()
	for (const m of source.matchAll(DESTRUCTURE_RE)) {
		const where = locate(starts, source, m.index ?? 0)
		destructured.add((m.index ?? 0) + m[0].length)
		for (const raw of m[1].split(',')) {
			const item = raw.trim()
			if (!item) continue
			if (item.startsWith('...')) {
				dynamic.push({ line: where.line, kind: 'rest' })
				continue
			}
			const name = item
				.split(/[:=]/)[0]
				.trim()
				.replace(/^(['"])(.*)\1$/, '$2')
			if (!ENV_NAME.test(name)) continue
			reads.push({ name, ...where, hasFallback: item.includes('=') })
		}
	}

	for (const m of source.matchAll(WHOLE_OBJECT_RE)) {
		const end = (m.index ?? 0) + m[0].length
		if (destructured.has(end)) continue
		dynamic.push({
			line: locate(starts, source, m.index ?? 0).line,
			kind: 'whole-object',
		})
	}

	for (const m of source.matchAll(DENO_GET_RE)) {
		const at = (m.index ?? 0) + m[0].length
		const literal = DENO_LITERAL_RE.exec(source.slice(at, at + 200))
		const where = locate(starts, source, m.index ?? 0)
		if (literal) {
			reads.push({
				name: literal[2],
				...where,
				hasFallback: fallbackAt(at + literal[0].length),
			})
		} else {
			dynamic.push({ line: where.line, kind: 'computed' })
		}
	}
	for (const m of source.matchAll(DENO_WHOLE_RE)) {
		dynamic.push({
			line: locate(starts, source, m.index ?? 0).line,
			kind: 'whole-object',
		})
	}

	if (options.prisma) {
		for (const m of source.matchAll(PRISMA_ENV_RE)) {
			reads.push({
				name: m[1],
				...locate(starts, source, m.index ?? 0),
				hasFallback: false,
			})
		}
	}

	reads.sort((a, b) => a.line - b.line)
	dynamic.sort((a, b) => a.line - b.line)
	return { reads, dynamic }
}

/**
 * vercel.json: keys of env / build.env are set by the file itself, and
 * $NAME / ${NAME} in its commands are reads.
 */
export function extractVercelJson(source: string): {
	provided: string[]
	reads: string[]
} {
	let parsed: unknown
	try {
		parsed = JSON.parse(source)
	} catch {
		return { provided: [], reads: [] }
	}
	if (!parsed || typeof parsed !== 'object')
		return { provided: [], reads: [] }
	const json = parsed as Record<string, unknown>
	const provided: string[] = []
	const keysOf = (v: unknown) =>
		v && typeof v === 'object' && !Array.isArray(v)
			? Object.keys(v as object).filter((k) => ENV_NAME.test(k))
			: []
	provided.push(...keysOf(json.env))
	if (json.build && typeof json.build === 'object') {
		provided.push(...keysOf((json.build as Record<string, unknown>).env))
	}
	const reads = new Set<string>()
	for (const field of ['buildCommand', 'installCommand', 'devCommand']) {
		const cmd = json[field]
		if (typeof cmd !== 'string') continue
		for (const m of cmd.matchAll(/\$\{?([A-Za-z_][\w]*)\}?/g)) {
			reads.add(m[1])
		}
	}
	return { provided, reads: [...reads] }
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const TEAM_ID_SCHEMA = {
	type: 'string',
	description:
		'Optional Vercel team ID (defaults to the team saved with your Vercel token).',
} as const

const REPO_PROPERTIES = {
	owner: {
		type: 'string',
		description: 'GitHub repository owner (user or organization login).',
	},
	repo: { type: 'string', description: 'GitHub repository name.' },
	ref: {
		type: 'string',
		description:
			'Branch, tag or commit SHA to read (default: the repository default branch).',
	},
	path: {
		type: 'string',
		description:
			'Optional subdirectory to scan (monorepos), e.g. "apps/web". Code outside it is not read, so shared packages elsewhere are missed.',
	},
	projectIdOrName: {
		type: 'string',
		description: 'Vercel project ID or name.',
	},
	teamId: TEAM_ID_SCHEMA,
} as const

export const ENV_DIFF_TOOLS = [
	{
		name: 'vercel_env_diff',
		description:
			"Compares the env vars a GitHub repo's code reads (process.env, import.meta.env, Bun.env, Deno.env.get, next.config, vercel.json, Prisma env()) with the env vars set on a Vercel project. Returns missing (read by code, not set in Vercel), missingByTarget (production / preview / development), unused (set in Vercel, never read or mentioned by the code, and not read by a known library), possiblyUsed (not read directly but mentioned in the code, read by a library such as Clerk, or created by an integration), present, and warnings (dynamic process.env access, truncated scans). Variables Vercel or the runtime provide (VERCEL_*, NODE_ENV, CI, ...) are never missing. Read-only. Never fetches or returns env values: names, targets and file paths only. Uses your connected GitHub account and your Vercel token.",
		annotations: {
			title: 'Diff code env vars against Vercel',
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		},
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['owner', 'repo', 'projectIdOrName'],
			properties: REPO_PROPERTIES,
		},
	},
	{
		name: 'vercel_env_delete_unused',
		description:
			'Deletes env vars from a Vercel project that the code no longer reads. Only call this after showing the user the exact list of keys (for example from vercel_env_diff) and the user agreed to delete exactly those keys. Re-runs the same diff first and refuses any requested key that the code still reads or mentions, that a known library reads, that an integration created, or that is not set; it also refuses everything when the scan was incomplete. Deletes only the remaining requested keys (all their entries, or only the entries for `target`). Without confirm: true it deletes nothing. Cannot be undone: the values are gone. Never returns env values.',
		annotations: {
			title: 'Delete unused Vercel env vars',
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: true,
		},
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['owner', 'repo', 'projectIdOrName', 'keys', 'confirm'],
			properties: {
				...REPO_PROPERTIES,
				keys: {
					type: 'array',
					minItems: 1,
					items: { type: 'string' },
					description:
						'Exact env var names to delete, as the user agreed to them.',
				},
				confirm: {
					type: 'boolean',
					const: true,
					description:
						'Must be literally true, after the user agreed to delete exactly these keys.',
				},
				target: {
					type: 'string',
					enum: ['production', 'preview', 'development'],
					description:
						'Only delete entries for this target. An entry that also applies to another target is refused (edit its targets instead).',
				},
			},
		},
	},
] as const

export const ENV_DIFF_TOOL_NAMES: ReadonlySet<string> = new Set(
	ENV_DIFF_TOOLS.map((t) => t.name),
)

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

function requireString(value: unknown, field: string): string {
	if (typeof value !== 'string' || value.trim().length === 0) {
		throw new Error(`Invalid or missing required string field: ${field}`)
	}
	return value.trim()
}

function optionalString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim().length > 0
		? value.trim()
		: undefined
}

function normalizePath(value: unknown): string | null {
	const raw = optionalString(value)
	if (!raw) return null
	const cleaned = raw
		.replace(/\\/g, '/')
		.replace(/^\.\/+/, '')
		.replace(/^\/+|\/+$/g, '')
	if (!cleaned || cleaned === '.') return null
	if (cleaned.split('/').some((s) => s === '..')) {
		throw new Error("Field 'path' must not contain '..'.")
	}
	return cleaned
}

async function githubGet<T>(path: string, token: string): Promise<T> {
	const response = await fetch(`${GITHUB_API_URL}${path}`, {
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: 'application/vnd.github+json',
			'X-GitHub-Api-Version': '2022-11-28',
			'User-Agent': USER_AGENT,
		},
	})
	if (!response.ok) {
		const text = (await response.text()).split(token).join('[REDACTED]')
		let hint = ''
		if (response.status === 404) {
			hint =
				' The repository or ref was not found, or your connected GitHub account cannot see it.'
		} else if (response.status === 403 || response.status === 429) {
			hint =
				' GitHub refused the read (no access to this repository, or the API rate limit was hit).'
		}
		throw new Error(
			`GitHub REST HTTP ${response.status}: ${text || response.statusText}.${hint}`,
		)
	}
	return (await response.json()) as T
}

async function mapLimit<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length)
	let next = 0
	const worker = async () => {
		while (next < items.length) {
			const i = next++
			results[i] = await fn(items[i])
		}
	}
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, worker),
	)
	return results
}

interface TreeEntry {
	path: string
	type: string
	sha: string
	size?: number
}

interface ScannedFile {
	path: string
	content: string
	isTest: boolean
}

interface RepoScan {
	repository: string
	ref: string
	path: string | null
	files: ScannedFile[]
	sourceCandidates: number
	complete: boolean
	warnings: string[]
	skipped: { tooLarge: number; minified: number; unreadable: number }
	dependencies: Set<string>
	packageJsonRead: number
}

function isExcluded(path: string): boolean {
	const parts = path.split('/')
	return parts.slice(0, -1).some((p) => EXCLUDED_DIRS.has(p))
}

function filePriority(path: string, isTest: boolean): number {
	if (NEXT_CONFIG.test(path) || VERCEL_JSON.test(path)) return 0
	if (PRISMA_SCHEMA.test(path) || /(?:^|\/)env\.[cm]?[jt]sx?$/i.test(path))
		return 1
	return isTest ? 3 : 2
}

function decodeBlob(blob: { content?: string; encoding?: string }): string {
	const content = blob.content ?? ''
	if (blob.encoding === 'base64') {
		return Buffer.from(content, 'base64').toString('utf8')
	}
	return content
}

function looksMinified(content: string): boolean {
	if (content.length < 2000) return false
	const lines = content.split('\n')
	return content.length / lines.length > 300
}

async function scanRepository(
	owner: string,
	repo: string,
	refInput: string | undefined,
	scope: string | null,
	token: string,
): Promise<RepoScan> {
	const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
	let ref = refInput
	let repository = `${owner}/${repo}`
	if (!ref) {
		const info = await githubGet<{
			default_branch?: string
			full_name?: string
		}>(repoPath, token)
		ref = info.default_branch || 'main'
		repository = info.full_name || repository
	}

	const encodedRef = ref.split('/').map(encodeURIComponent).join('/')
	const tree = await githubGet<{ tree?: TreeEntry[]; truncated?: boolean }>(
		`${repoPath}/git/trees/${encodedRef}?recursive=1`,
		token,
	)

	const warnings: string[] = []
	let complete = true
	if (tree.truncated) {
		complete = false
		warnings.push(
			'GitHub truncated the repository file list (very large repo), so some files were not seen. Narrow the scan with path.',
		)
	}

	const skipped = { tooLarge: 0, minified: 0, unreadable: 0 }
	const inScope = (p: string) =>
		!scope || p === scope || p.startsWith(`${scope}/`)
	const blobs = (tree.tree ?? []).filter(
		(e) => e.type === 'blob' && inScope(e.path) && !isExcluded(e.path),
	)

	const sources: Array<TreeEntry & { isTest: boolean }> = []
	const packageJsons: TreeEntry[] = []
	for (const entry of blobs) {
		if (PACKAGE_JSON.test(entry.path)) {
			packageJsons.push(entry)
			continue
		}
		const wanted =
			SOURCE_EXTENSIONS.test(entry.path) ||
			VERCEL_JSON.test(entry.path) ||
			PRISMA_SCHEMA.test(entry.path)
		if (!wanted) continue
		if (MINIFIED_NAME.test(entry.path)) {
			skipped.minified++
			continue
		}
		if ((entry.size ?? 0) > MAX_FILE_BYTES) {
			skipped.tooLarge++
			continue
		}
		sources.push({ ...entry, isTest: TEST_FILE.test(entry.path) })
	}

	sources.sort(
		(a, b) =>
			filePriority(a.path, a.isTest) - filePriority(b.path, b.isTest) ||
			a.path.localeCompare(b.path),
	)
	const sourceCandidates = sources.length
	const selected = sources.slice(0, MAX_SCANNED_FILES)
	if (sources.length > MAX_SCANNED_FILES) {
		complete = false
		warnings.push(
			`Scanned ${MAX_SCANNED_FILES} of ${sources.length} source files (limit reached); results may be incomplete. Narrow the scan with path.`,
		)
	}

	const blobPath = (sha: string) =>
		`${repoPath}/git/blobs/${encodeURIComponent(sha)}`

	const fetched = await mapLimit(selected, FETCH_CONCURRENCY, async (e) => {
		try {
			const blob = await githubGet<{
				content?: string
				encoding?: string
			}>(blobPath(e.sha), token)
			return { entry: e, content: decodeBlob(blob) }
		} catch {
			return { entry: e, content: null }
		}
	})

	const files: ScannedFile[] = []
	for (const { entry, content } of fetched) {
		if (content === null) {
			skipped.unreadable++
			continue
		}
		if (
			SOURCE_EXTENSIONS.test(entry.path) &&
			!NEXT_CONFIG.test(entry.path) &&
			looksMinified(content)
		) {
			skipped.minified++
			continue
		}
		files.push({ path: entry.path, content, isTest: entry.isTest })
	}
	if (skipped.unreadable > 0) {
		complete = false
		warnings.push(
			`${skipped.unreadable} file(s) could not be read from GitHub; results may be incomplete.`,
		)
	}

	const dependencies = new Set<string>()
	const pkgSelected = packageJsons
		.sort((a, b) => a.path.split('/').length - b.path.split('/').length)
		.slice(0, MAX_PACKAGE_JSON_FILES)
	const pkgContents = await mapLimit(
		pkgSelected,
		FETCH_CONCURRENCY,
		async (e) => {
			try {
				return decodeBlob(
					await githubGet<{ content?: string; encoding?: string }>(
						blobPath(e.sha),
						token,
					),
				)
			} catch {
				return null
			}
		},
	)
	let packageJsonRead = 0
	for (const text of pkgContents) {
		if (text === null) continue
		try {
			const pkg = JSON.parse(text) as Record<string, unknown>
			packageJsonRead++
			for (const field of [
				'dependencies',
				'devDependencies',
				'peerDependencies',
				'optionalDependencies',
			]) {
				const deps = pkg[field]
				if (deps && typeof deps === 'object') {
					for (const name of Object.keys(deps)) dependencies.add(name)
				}
			}
		} catch {
			// Not valid JSON: ignore.
		}
	}

	return {
		repository,
		ref,
		path: scope,
		files,
		sourceCandidates,
		complete,
		warnings,
		skipped,
		dependencies,
		packageJsonRead,
	}
}

// ---------------------------------------------------------------------------
// Vercel
// ---------------------------------------------------------------------------

interface VercelEnvEntry {
	id: string
	key: string
	targets: EnvTarget[]
	gitBranch: string | null
	integration: boolean
}

function normalizeTargets(raw: unknown): EnvTarget[] {
	const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
	return list.filter((t): t is EnvTarget =>
		ENV_TARGETS.includes(t as EnvTarget),
	)
}

async function listVercelEnv(
	projectIdOrName: string,
	teamId: string | undefined,
	credentials: VercelCredentials,
): Promise<VercelEnvEntry[]> {
	const data = await sendVercelRequest<
		| { envs?: Array<Record<string, unknown>> }
		| Array<Record<string, unknown>>
	>({
		// Intentionally NEVER pass decrypt=true: only names and targets are used.
		path: `/v9/projects/${encodeURIComponent(projectIdOrName)}/env`,
		teamId,
		credentials,
	})
	const envs = Array.isArray(data) ? data : (data.envs ?? [])
	return envs
		.filter((e) => typeof e.key === 'string' && typeof e.id === 'string')
		.map((e) => ({
			id: e.id as string,
			key: e.key as string,
			targets: normalizeTargets(e.target),
			gitBranch:
				typeof e.gitBranch === 'string' && e.gitBranch
					? e.gitBranch
					: null,
			integration:
				typeof e.configurationId === 'string' &&
				e.configurationId.length > 0,
		}))
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

interface NameUsage {
	codeFiles: string[]
	otherFiles: string[]
	allFallback: boolean
}

interface DiffInternals {
	scan: RepoScan
	project: string
	entries: VercelEnvEntry[]
	codeNames: Set<string>
	usage: Map<string, NameUsage>
	vercelJsonProvided: Set<string>
	dynamicFiles: Record<DynamicEnvAccess['kind'], string[]>
}

function libraryReason(name: string, scan: RepoScan): string | null {
	for (const rule of LIBRARY_ENV_RULES) {
		if (!rule.match.test(name)) continue
		if (!rule.packages) return `read by ${rule.by}`
		if (scan.packageJsonRead === 0) {
			return `may be read by ${rule.by} (no package.json was read to check)`
		}
		const found = rule.packages.some((p) =>
			p.endsWith('/')
				? [...scan.dependencies].some((d) => d.startsWith(p))
				: scan.dependencies.has(p),
		)
		if (found) return `read by ${rule.by}`
	}
	return null
}

function mentionedIn(name: string, files: ScannedFile[]): string[] {
	const escaped = name.replace(/[$]/g, '\\$')
	const re = new RegExp(`(?:^|[^A-Za-z0-9_$])${escaped}(?:$|[^A-Za-z0-9_$])`)
	return files.filter((f) => re.test(f.content)).map((f) => f.path)
}

async function computeDiff(
	args: Record<string, unknown>,
	ctx: { vercel: VercelCredentials; githubToken: string },
): Promise<DiffInternals> {
	if (!ctx.githubToken?.trim()) {
		throw new Error(
			'No GitHub account connected. Connect GitHub on the Connections page, then try again.',
		)
	}
	if (!ctx.vercel?.token?.trim()) {
		throw new Error(
			'No Vercel token. Save one on the Connections page, then try again.',
		)
	}
	const owner = requireString(args.owner, 'owner')
	const repo = requireString(args.repo, 'repo')
	const project = requireString(args.projectIdOrName, 'projectIdOrName')
	const ref = optionalString(args.ref)
	const scope = normalizePath(args.path)
	const teamId = optionalString(args.teamId)

	const [scan, entries] = await Promise.all([
		scanRepository(owner, repo, ref, scope, ctx.githubToken),
		listVercelEnv(project, teamId, ctx.vercel),
	])

	const usage = new Map<string, NameUsage>()
	const codeNames = new Set<string>()
	const vercelJsonProvided = new Set<string>()
	const dynamicFiles: DiffInternals['dynamicFiles'] = {
		computed: [],
		'whole-object': [],
		rest: [],
	}
	const use = (name: string) => {
		let u = usage.get(name)
		if (!u) {
			u = { codeFiles: [], otherFiles: [], allFallback: true }
			usage.set(name, u)
		}
		return u
	}
	const addFile = (list: string[], path: string) => {
		if (!list.includes(path)) list.push(path)
	}

	for (const file of scan.files) {
		if (VERCEL_JSON.test(file.path)) {
			const vj = extractVercelJson(file.content)
			for (const n of vj.provided) vercelJsonProvided.add(n)
			for (const n of vj.reads) {
				const u = use(n)
				addFile(u.codeFiles, file.path)
				u.allFallback = false
				codeNames.add(n)
			}
			continue
		}
		const { reads, dynamic } = extractEnvReads(file.content, {
			prisma: PRISMA_SCHEMA.test(file.path),
		})
		for (const r of reads) {
			const u = use(r.name)
			if (r.inComment || file.isTest) {
				addFile(u.otherFiles, file.path)
				continue
			}
			addFile(u.codeFiles, file.path)
			if (!r.hasFallback) u.allFallback = false
			codeNames.add(r.name)
		}
		for (const d of dynamic) addFile(dynamicFiles[d.kind], file.path)
	}

	return {
		scan,
		project,
		entries,
		codeNames,
		usage,
		vercelJsonProvided,
		dynamicFiles,
	}
}

function filesFor(u: NameUsage | undefined): string[] {
	if (!u) return []
	return [
		...u.codeFiles,
		...u.otherFiles.filter((f) => !u.codeFiles.includes(f)),
	].slice(0, FILES_PER_NAME)
}

function groupEntries(
	entries: VercelEnvEntry[],
): Map<string, VercelEnvEntry[]> {
	const byKey = new Map<string, VercelEnvEntry[]>()
	for (const e of entries) {
		const list = byKey.get(e.key) ?? []
		list.push(e)
		byKey.set(e.key, list)
	}
	return byKey
}

function unionTargets(list: VercelEnvEntry[]): EnvTarget[] {
	const set = new Set<EnvTarget>()
	for (const e of list) for (const t of e.targets) set.add(t)
	return ENV_TARGETS.filter((t) => set.has(t))
}

function possiblyUsedReasons(
	name: string,
	list: VercelEnvEntry[],
	d: DiffInternals,
): { reasons: string[]; files: string[] } {
	const reasons: string[] = []
	const files = mentionedIn(name, d.scan.files)
	if (files.length > 0) reasons.push('mentioned in the code')
	const lib = libraryReason(name, d.scan)
	if (lib) reasons.push(lib)
	if (list.length > 0 && list.every((e) => e.integration)) {
		reasons.push('created by a Vercel integration')
	}
	return { reasons, files: files.slice(0, FILES_PER_NAME) }
}

function dynamicWarnings(d: DiffInternals): string[] {
	const labels: Record<DynamicEnvAccess['kind'], string> = {
		computed: 'Computed env access (process.env[variable])',
		'whole-object':
			'process.env used as a whole object (e.g. passed to a schema)',
		rest: 'Rest destructuring of process.env ({ ...rest } = process.env)',
	}
	const out: string[] = []
	for (const kind of ['computed', 'whole-object', 'rest'] as const) {
		const files = d.dynamicFiles[kind]
		if (files.length === 0) continue
		const shown = files.slice(0, FILES_PER_WARNING).join(', ')
		const more =
			files.length > FILES_PER_WARNING
				? ` and ${files.length - FILES_PER_WARNING} more`
				: ''
		out.push(
			`${labels[kind]} in ${files.length} file(s): ${shown}${more}. Names read this way can't be seen; check them before deleting anything.`,
		)
	}
	return out
}

function buildReport(d: DiffInternals) {
	const byKey = groupEntries(d.entries)
	const isProvided = (n: string) =>
		isRuntimeProvided(n) || d.vercelJsonProvided.has(n)
	const covers = (n: string, t: EnvTarget) =>
		(byKey.get(n) ?? []).some((e) => !e.gitBranch && e.targets.includes(t))

	const sorted = (names: Iterable<string>) => [...names].sort()

	const missing = sorted(d.codeNames)
		.filter((n) => !isProvided(n) && !byKey.has(n))
		.map((n) => {
			const u = d.usage.get(n)
			return {
				name: n,
				files: filesFor(u),
				optional: u?.allFallback ?? false,
			}
		})

	const missingByTarget = Object.fromEntries(
		ENV_TARGETS.map((t) => [
			t,
			sorted(d.codeNames).filter((n) => !isProvided(n) && !covers(n, t)),
		]),
	) as Record<EnvTarget, string[]>

	const provided = sorted(d.codeNames)
		.filter((n) => isProvided(n) && !byKey.has(n))
		.map((n) => ({ name: n, files: filesFor(d.usage.get(n)) }))

	const readOnlyInTestsOrComments = sorted(d.usage.keys())
		.filter((n) => !d.codeNames.has(n) && !byKey.has(n) && !isProvided(n))
		.map((n) => ({ name: n, files: filesFor(d.usage.get(n)) }))

	const present: Array<{
		name: string
		targets: EnvTarget[]
		branchScoped?: Array<{ target: EnvTarget; gitBranch: string }>
		files: string[]
	}> = []
	const unused: Array<{
		name: string
		targets: EnvTarget[]
		envIds: string[]
	}> = []
	const possiblyUsed: Array<{
		name: string
		targets: EnvTarget[]
		reasons: string[]
		files: string[]
	}> = []

	for (const name of sorted(byKey.keys())) {
		const list = byKey.get(name) ?? []
		const targets = unionTargets(list.filter((e) => !e.gitBranch))
		if (d.usage.has(name)) {
			const branchScoped = list
				.filter((e) => e.gitBranch)
				.flatMap((e) =>
					e.targets.map((t) => ({
						target: t,
						gitBranch: e.gitBranch as string,
					})),
				)
			present.push({
				name,
				targets,
				...(branchScoped.length > 0 ? { branchScoped } : {}),
				files: filesFor(d.usage.get(name)),
			})
			continue
		}
		const { reasons, files } = possiblyUsedReasons(name, list, d)
		if (reasons.length > 0) {
			possiblyUsed.push({
				name,
				targets: unionTargets(list),
				reasons,
				files,
			})
		} else {
			unused.push({
				name,
				targets: unionTargets(list),
				envIds: list.map((e) => e.id),
			})
		}
	}

	const warnings = [...d.scan.warnings, ...dynamicWarnings(d)]
	if (missing.some((m) => m.optional)) {
		warnings.push(
			'Names marked optional are only read with a fallback (?? / || / default); they may not need setting.',
		)
	}

	return {
		repository: d.scan.repository,
		ref: d.scan.ref,
		path: d.scan.path,
		project: d.project,
		scan: {
			filesScanned: d.scan.files.length,
			sourceFilesFound: d.scan.sourceCandidates,
			complete: d.scan.complete,
			skipped: d.scan.skipped,
			packageJsonRead: d.scan.packageJsonRead,
		},
		summary: {
			readByCode: d.codeNames.size,
			setInVercel: byKey.size,
			missing: missing.length,
			unused: unused.length,
			possiblyUsed: possiblyUsed.length,
		},
		missing,
		missingByTarget,
		unused,
		possiblyUsed,
		present,
		provided,
		readOnlyInTestsOrComments,
		warnings,
	}
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export type EnvDiffReport = ReturnType<typeof buildReport>

export interface EnvDeleteResult {
	confirmed: boolean
	repository: string | null
	ref: string | null
	project: string
	deleted: Array<{ name: string; envId: string; targets: EnvTarget[] }>
	refused: Array<{ name: string; reason: string; files?: string[] }>
	failed: Array<{ name: string; envId: string; error: string }>
	warnings: string[]
	message?: string
}

async function deleteUnused(
	args: Record<string, unknown>,
	ctx: { vercel: VercelCredentials; githubToken: string },
): Promise<EnvDeleteResult> {
	if (!Array.isArray(args.keys) || args.keys.length === 0) {
		throw new Error(
			"Field 'keys' must be a non-empty array of env var names.",
		)
	}
	const keys = [
		...new Set(args.keys.map((k, i) => requireString(k, `keys[${i}]`))),
	]
	const targetRaw = optionalString(args.target)
	if (targetRaw && !ENV_TARGETS.includes(targetRaw as EnvTarget)) {
		throw new Error(
			"Field 'target' must be one of production, preview or development.",
		)
	}
	const target = targetRaw as EnvTarget | undefined

	if (args.confirm !== true) {
		return {
			confirmed: false,
			repository: null,
			ref: null,
			project: requireString(args.projectIdOrName, 'projectIdOrName'),
			deleted: [],
			refused: [],
			failed: [],
			warnings: [],
			message:
				'Nothing was deleted. Show the user the exact keys, and call again with confirm: true only after they agree to delete exactly those keys.',
		}
	}

	const d = await computeDiff(args, ctx)
	const byKey = groupEntries(d.entries)
	const warnings = [...d.scan.warnings, ...dynamicWarnings(d)]
	const refused: Array<{ name: string; reason: string; files?: string[] }> =
		[]

	if (!d.scan.complete) {
		return {
			confirmed: true,
			repository: d.scan.repository,
			ref: d.scan.ref,
			project: d.project,
			deleted: [],
			refused: keys.map((name) => ({
				name,
				reason: 'The code scan was incomplete, so it cannot show that this key is unused. Narrow the scan with path, or delete it with vercel_delete_env_var after checking by hand.',
			})),
			failed: [],
			warnings,
		}
	}

	const toDelete: Array<{ name: string; entry: VercelEnvEntry }> = []
	for (const name of keys) {
		const list = (byKey.get(name) ?? []).filter(
			(e) => !target || e.targets.includes(target),
		)
		if (list.length === 0) {
			refused.push({
				name,
				reason: target
					? `Not set in Vercel for ${target}.`
					: 'Not set in Vercel.',
			})
			continue
		}
		const u = d.usage.get(name)
		if (u) {
			refused.push({
				name,
				reason: 'The code still reads it.',
				files: filesFor(u),
			})
			continue
		}
		const { reasons, files } = possiblyUsedReasons(
			name,
			byKey.get(name) ?? [],
			d,
		)
		if (reasons.length > 0) {
			refused.push({
				name,
				reason: `Possibly still used: ${reasons.join('; ')}.`,
				...(files.length > 0 ? { files } : {}),
			})
			continue
		}
		if (target) {
			const shared = list.filter((e) => e.targets.length > 1)
			if (shared.length > 0) {
				refused.push({
					name,
					reason: `An entry also applies to ${unionTargets(shared)
						.filter((t) => t !== target)
						.join(
							', ',
						)}; deleting it would remove it there too. Edit its targets with vercel_edit_env_var instead.`,
				})
				continue
			}
		}
		for (const entry of list) toDelete.push({ name, entry })
	}

	const deleted: Array<{
		name: string
		envId: string
		targets: EnvTarget[]
	}> = []
	const failed: Array<{ name: string; envId: string; error: string }> = []
	const projectId = encodeURIComponent(d.project)
	for (const { name, entry } of toDelete) {
		try {
			await sendVercelRequest<Record<string, unknown>>({
				method: 'DELETE',
				path: `/v9/projects/${projectId}/env/${encodeURIComponent(entry.id)}`,
				teamId: optionalString(args.teamId),
				credentials: ctx.vercel,
			})
			deleted.push({ name, envId: entry.id, targets: entry.targets })
		} catch (err) {
			failed.push({
				name,
				envId: entry.id,
				error: err instanceof Error ? err.message : String(err),
			})
		}
	}

	return {
		confirmed: true,
		repository: d.scan.repository,
		ref: d.scan.ref,
		project: d.project,
		deleted,
		refused,
		failed,
		warnings,
	}
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

export async function handleEnvDiffTool(
	toolName: string,
	args: Record<string, unknown>,
	ctx: { vercel: VercelCredentials; githubToken: string },
): Promise<unknown> {
	switch (toolName) {
		case 'vercel_env_diff':
			return buildReport(await computeDiff(args, ctx))
		case 'vercel_env_delete_unused':
			return deleteUnused(args, ctx)
		default:
			throw new Error(`Unknown env diff tool: ${toolName}`)
	}
}
