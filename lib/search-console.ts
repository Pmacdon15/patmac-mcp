/*
 * Read-only Google Search Console tools.
 *
 * Every call runs as the signed-in Clerk user: the MCP endpoint passes the
 * Google access token of the account they connected to Clerk as
 * `accessToken`, so the tools see only the properties that account can see.
 * There is no server-wide Google account.
 */

const SEARCH_CONSOLE_API = 'https://searchconsole.googleapis.com'
const USER_AGENT = 'patmac-mcp/1.1.0'
const REQUEST_TIMEOUT_MS = 30_000

const DIMENSIONS = [
	'date',
	'query',
	'page',
	'country',
	'device',
	'searchAppearance',
	'hour',
] as const
const FILTER_DIMENSIONS = [
	'query',
	'page',
	'country',
	'device',
	'searchAppearance',
] as const
const FILTER_OPERATORS = [
	'equals',
	'notEquals',
	'contains',
	'notContains',
	'includingRegex',
	'excludingRegex',
] as const
const SEARCH_TYPES = [
	'web',
	'image',
	'video',
	'news',
	'discover',
	'googleNews',
] as const
const AGGREGATION_TYPES = ['auto', 'byPage', 'byProperty'] as const
const DATA_STATES = ['final', 'all', 'hourly_all'] as const

const READ_ONLY = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: true,
} as const

const SITE_URL_PROPERTY = {
	type: 'string',
	description:
		"The Search Console property exactly as search_console_list_sites shows it: 'sc-domain:example.com' for a domain property or 'https://www.example.com/' for a URL-prefix property.",
} as const

export const SEARCH_CONSOLE_TOOLS = [
	{
		name: 'search_console_list_sites',
		description:
			'Lists every Google Search Console property your connected Google account can see, with its exact siteUrl and permission level. Call this first and pass siteUrl unchanged to the other search_console_* tools.',
		annotations: { title: 'List Search Console sites', ...READ_ONLY },
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {},
		},
	},
	{
		name: 'search_console_search_analytics',
		description:
			'Search performance for a property: clicks, impressions, CTR (a percentage) and average position, optionally grouped by query, page, date, country, device or search appearance, and filtered. Dates are YYYY-MM-DD in Pacific Time; the default range is the 28 days ending yesterday.',
		annotations: { title: 'Search analytics', ...READ_ONLY },
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['siteUrl'],
			properties: {
				siteUrl: SITE_URL_PROPERTY,
				startDate: {
					type: 'string',
					description:
						'First day, YYYY-MM-DD. Default 28 days before endDate.',
				},
				endDate: {
					type: 'string',
					description: 'Last day, YYYY-MM-DD. Default yesterday.',
				},
				dimensions: {
					type: 'array',
					maxItems: 4,
					items: { type: 'string', enum: DIMENSIONS },
					description:
						'What to group rows by, e.g. ["query"], ["page"], ["date"] or ["query","page"]. Leave out for one total row.',
				},
				filters: {
					type: 'array',
					maxItems: 10,
					description:
						"Rows must match all of these, e.g. {dimension:'page', operator:'contains', expression:'/blog/'}. Country is a 3-letter code like 'can'; device is DESKTOP, MOBILE or TABLET.",
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['dimension', 'expression'],
						properties: {
							dimension: {
								type: 'string',
								enum: FILTER_DIMENSIONS,
							},
							operator: {
								type: 'string',
								enum: FILTER_OPERATORS,
								description: 'Default equals.',
							},
							expression: { type: 'string' },
						},
					},
				},
				type: {
					type: 'string',
					enum: SEARCH_TYPES,
					description: 'Which search results. Default web.',
				},
				aggregationType: {
					type: 'string',
					enum: AGGREGATION_TYPES,
					description:
						'How results are grouped: by property or by page. Default auto.',
				},
				dataState: {
					type: 'string',
					enum: DATA_STATES,
					description:
						"'final' (default) is settled data only; 'all' adds the last couple of days, which can still change; 'hourly_all' is needed for the hour dimension.",
				},
				rowLimit: {
					type: 'integer',
					minimum: 1,
					maximum: 25000,
					description:
						'Most rows to return (1 to 25000). Default 100.',
				},
				startRow: {
					type: 'integer',
					minimum: 0,
					description: 'Rows to skip, for paging. Default 0.',
				},
			},
		},
	},
	{
		name: 'search_console_inspect_url',
		description:
			"Inspects one URL in Google's index: whether it's indexed, coverage state, last crawl and the canonical Google chose.",
		annotations: { title: 'Inspect URL', ...READ_ONLY },
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['siteUrl', 'url'],
			properties: {
				siteUrl: SITE_URL_PROPERTY,
				url: {
					type: 'string',
					description:
						'The full page URL to inspect. It must belong to siteUrl.',
				},
				languageCode: {
					type: 'string',
					description:
						"Language for Google's messages, e.g. 'en-US'.",
				},
			},
		},
	},
	{
		name: 'search_console_list_sitemaps',
		description:
			'Lists the sitemaps submitted for a property, with when Google last read each and its errors and warnings.',
		annotations: { title: 'List sitemaps', ...READ_ONLY },
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['siteUrl'],
			properties: {
				siteUrl: SITE_URL_PROPERTY,
				sitemapIndex: {
					type: 'string',
					description:
						"Only the sitemaps listed in this sitemap index file's URL.",
				},
			},
		},
	},
] as const

export const SEARCH_CONSOLE_TOOL_NAMES: ReadonlySet<string> = new Set(
	SEARCH_CONSOLE_TOOLS.map((t) => t.name),
)

// ------------------------------------------------------------ validation

function requireString(value: unknown, field: string, max = 2048): string {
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
	max = 2048,
): string | undefined {
	if (value === undefined || value === null || value === '') return undefined
	return requireString(value, field, max)
}

function optionalEnum<T extends string>(
	value: unknown,
	field: string,
	allowed: readonly T[],
): T | undefined {
	if (value === undefined || value === null || value === '') return undefined
	if (typeof value !== 'string' || !allowed.includes(value as T)) {
		throw new Error(
			`Field '${field}' must be one of: ${allowed.join(', ')}.`,
		)
	}
	return value as T
}

function optionalDate(value: unknown, field: string): string | undefined {
	const date = optionalString(value, field, 10)
	if (date === undefined) return undefined
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
		throw new Error(`Field '${field}' must be a date as YYYY-MM-DD.`)
	}
	return date
}

function optionalInt(
	value: unknown,
	field: string,
	min: number,
	max: number,
	fallback: number,
): number {
	if (value === undefined || value === null) return fallback
	if (
		typeof value !== 'number' ||
		!Number.isInteger(value) ||
		value < min ||
		value > max
	) {
		throw new Error(
			`Field '${field}' must be a whole number from ${min} to ${max}.`,
		)
	}
	return value
}

function requireHttpUrl(value: unknown, field: string): string {
	const raw = requireString(value, field)
	let parsed: URL
	try {
		parsed = new URL(raw)
	} catch {
		throw new Error(`Field '${field}' must be a full http(s) URL.`)
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		throw new Error(`Field '${field}' must be a full http(s) URL.`)
	}
	return raw
}

// ---------------------------------------------------------- Google access

/**
 * Whose Google account a call uses: the access token Clerk holds for the
 * Google account the user connected (with the Search Console scope).
 */
export interface SearchConsoleContext {
	accessToken: string
}

async function searchConsole<T>(
	ctx: SearchConsoleContext,
	path: string,
	body?: unknown,
): Promise<T> {
	const token = ctx.accessToken?.trim()
	if (!token) {
		throw new Error(
			'No Google account connected. Connect Google (with the Search Console scope) on the Connections page, then try again.',
		)
	}
	const response = await fetch(`${SEARCH_CONSOLE_API}${path}`, {
		method: body === undefined ? 'GET' : 'POST',
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: 'application/json',
			'User-Agent': USER_AGENT,
			...(body === undefined
				? {}
				: { 'Content-Type': 'application/json' }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})
	const json = (await response.json().catch(() => ({}))) as {
		error?: { message?: string }
	}
	if (!response.ok) {
		let hint = ''
		if (response.status === 403) {
			hint =
				' Check the siteUrl with search_console_list_sites: this Google account may not have access to that property.'
		} else if (response.status === 401) {
			hint =
				' Google refused your connected Google account; reconnect it (with the Search Console scope) and try again.'
		}
		throw new Error(
			`Google Search Console HTTP ${response.status}: ${json.error?.message ?? response.statusText}.${hint}`,
		)
	}
	return json as T
}

function sitePath(siteUrl: string) {
	return `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`
}

// ------------------------------------------------------------------ tools

const day = (d: Date) => d.toISOString().slice(0, 10)

/** The default range: the 28 days ending yesterday (UTC). */
export function defaultRange(now = new Date()) {
	const end = new Date(now)
	end.setUTCDate(end.getUTCDate() - 1)
	const start = new Date(end)
	start.setUTCDate(start.getUTCDate() - 27)
	return { startDate: day(start), endDate: day(end) }
}

type SiteEntry = { siteUrl: string; permissionLevel: string }

async function listSites(ctx: SearchConsoleContext) {
	const { siteEntry = [] } = await searchConsole<{ siteEntry?: SiteEntry[] }>(
		ctx,
		'/webmasters/v3/sites',
	)
	const sites = [...siteEntry].sort((a, b) =>
		a.siteUrl.localeCompare(b.siteUrl),
	)
	return { count: sites.length, sites }
}

type AnalyticsRow = {
	keys?: string[]
	clicks: number
	impressions: number
	ctr: number
	position: number
}

async function searchAnalytics(
	ctx: SearchConsoleContext,
	args: Record<string, unknown>,
) {
	const siteUrl = requireString(args.siteUrl, 'siteUrl')
	const endDate =
		optionalDate(args.endDate, 'endDate') ?? defaultRange().endDate
	let startDate = optionalDate(args.startDate, 'startDate')
	if (!startDate) {
		const start = new Date(`${endDate}T00:00:00Z`)
		start.setUTCDate(start.getUTCDate() - 27)
		startDate = day(start)
	}

	let dimensions: string[] = []
	if (args.dimensions !== undefined) {
		if (!Array.isArray(args.dimensions) || args.dimensions.length > 4) {
			throw new Error(
				"Field 'dimensions' must be an array of at most 4 dimensions.",
			)
		}
		dimensions = args.dimensions.map(
			(d, i) => optionalEnum(d, `dimensions[${i}]`, DIMENSIONS) ?? '',
		)
		if (dimensions.includes('')) {
			throw new Error(
				`Field 'dimensions' must only hold: ${DIMENSIONS.join(', ')}.`,
			)
		}
	}

	let filters: Array<{
		dimension: string
		operator: string
		expression: string
	}> = []
	if (args.filters !== undefined) {
		if (!Array.isArray(args.filters) || args.filters.length > 10) {
			throw new Error(
				"Field 'filters' must be an array of at most 10 filters.",
			)
		}
		filters = args.filters.map((raw, i) => {
			const f = (raw ?? {}) as Record<string, unknown>
			const dimension = optionalEnum(
				f.dimension,
				`filters[${i}].dimension`,
				FILTER_DIMENSIONS,
			)
			if (!dimension) {
				throw new Error(
					`Invalid or missing required string field: filters[${i}].dimension`,
				)
			}
			return {
				dimension,
				operator:
					optionalEnum(
						f.operator,
						`filters[${i}].operator`,
						FILTER_OPERATORS,
					) ?? 'equals',
				expression: requireString(
					f.expression,
					`filters[${i}].expression`,
					4096,
				),
			}
		})
	}

	const type = optionalEnum(args.type, 'type', SEARCH_TYPES) ?? 'web'
	const rowLimit = optionalInt(args.rowLimit, 'rowLimit', 1, 25000, 100)
	const startRow = optionalInt(
		args.startRow,
		'startRow',
		0,
		Number.MAX_SAFE_INTEGER,
		0,
	)

	const { rows = [], responseAggregationType } = await searchConsole<{
		rows?: AnalyticsRow[]
		responseAggregationType?: string
	}>(ctx, `${sitePath(siteUrl)}/searchAnalytics/query`, {
		startDate,
		endDate,
		dimensions,
		type,
		aggregationType: optionalEnum(
			args.aggregationType,
			'aggregationType',
			AGGREGATION_TYPES,
		),
		dataState: optionalEnum(args.dataState, 'dataState', DATA_STATES),
		dimensionFilterGroups: filters.length
			? [{ groupType: 'and', filters }]
			: undefined,
		rowLimit,
		startRow,
	})

	const table = rows.map((row) => ({
		...Object.fromEntries(dimensions.map((d, i) => [d, row.keys?.[i]])),
		clicks: row.clicks,
		impressions: row.impressions,
		ctr: Math.round(row.ctr * 10000) / 100,
		position: Math.round(row.position * 10) / 10,
	}))
	const totals = rows.reduce(
		(sum, row) => ({
			clicks: sum.clicks + row.clicks,
			impressions: sum.impressions + row.impressions,
		}),
		{ clicks: 0, impressions: 0 },
	)
	return {
		siteUrl,
		startDate,
		endDate,
		type,
		dimensions,
		responseAggregationType: responseAggregationType ?? null,
		rowCount: rows.length,
		mayHaveMoreRows: rows.length === rowLimit,
		totals,
		rows: table,
	}
}

async function inspectUrl(
	ctx: SearchConsoleContext,
	args: Record<string, unknown>,
) {
	const siteUrl = requireString(args.siteUrl, 'siteUrl')
	const url = requireHttpUrl(args.url, 'url')
	const languageCode = optionalString(args.languageCode, 'languageCode', 20)
	const { inspectionResult } = await searchConsole<{
		inspectionResult?: Record<string, unknown>
	}>(ctx, '/v1/urlInspection/index:inspect', {
		inspectionUrl: url,
		siteUrl,
		languageCode,
	})
	return { url, siteUrl, inspectionResult: inspectionResult ?? {} }
}

async function listSitemaps(
	ctx: SearchConsoleContext,
	args: Record<string, unknown>,
) {
	const siteUrl = requireString(args.siteUrl, 'siteUrl')
	const sitemapIndex =
		args.sitemapIndex === undefined || args.sitemapIndex === ''
			? undefined
			: requireHttpUrl(args.sitemapIndex, 'sitemapIndex')
	const query = sitemapIndex
		? `?sitemapIndex=${encodeURIComponent(sitemapIndex)}`
		: ''
	const { sitemap = [] } = await searchConsole<{
		sitemap?: Array<Record<string, unknown>>
	}>(ctx, `${sitePath(siteUrl)}/sitemaps${query}`)
	return { siteUrl, count: sitemap.length, sitemaps: sitemap }
}

export async function handleSearchConsoleTool(
	toolName: string,
	args: Record<string, unknown>,
	ctx: SearchConsoleContext,
): Promise<unknown> {
	switch (toolName) {
		case 'search_console_list_sites':
			return listSites(ctx)
		case 'search_console_search_analytics':
			return searchAnalytics(ctx, args)
		case 'search_console_inspect_url':
			return inspectUrl(ctx, args)
		case 'search_console_list_sitemaps':
			return listSitemaps(ctx, args)
		default:
			throw new Error(`Unknown Search Console tool: ${toolName}`)
	}
}
