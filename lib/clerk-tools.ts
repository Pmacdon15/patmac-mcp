/*
 * Clerk tools: list a subscriber's Clerk applications, copy their Clerk keys
 * into a Vercel project's environment variables, and take an application to
 * production (instance, DNS on Vercel, keys, verification) in one step.
 *
 * Every call runs with the subscriber's own Clerk Platform API key and, for
 * Vercel work, the Vercel token they saved. Secret keys are read server-side
 * and written straight to Vercel: no tool ever returns a secret value, and
 * every error is redacted before it is thrown.
 */

import { z } from 'zod'
import {
	type ClerkApplication,
	type ClerkDnsTarget,
	type ClerkDomain,
	type ClerkDomainStatus,
	type ClerkEnvironmentType,
	type ClerkInstance,
	ClerkPlatformClient,
	redactClerkSecrets,
} from './clerk-platform'
import {
	type EnvTarget,
	type EnvType,
	sendVercelRequest,
	type VercelCredentials,
	type VercelRequestOptions,
} from './vercel'

export interface ClerkToolContext {
	platformKey: string
	vercel: VercelCredentials | null
}

const DEFAULT_PUBLISHABLE_KEY_NAME = 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY'
const DEFAULT_SECRET_KEY_NAME = 'CLERK_SECRET_KEY'
const NO_SECRETS_NOTE =
	'No secret value is ever returned by this tool: secret keys go straight from Clerk to Vercel.'

const TEAM_ID_SCHEMA = {
	description:
		'Optional Vercel team ID (defaults to the team saved with your Vercel token).',
	type: 'string',
} as const

const APPLICATION_ID_SCHEMA = {
	description:
		'Clerk application ID (app_...), from clerk_list_applications.',
	type: 'string',
} as const

const PROJECT_SCHEMA = {
	description: 'Vercel project ID or name.',
	type: 'string',
} as const

export const CLERK_TOOLS = [
	{
		annotations: {
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
			readOnlyHint: true,
			title: 'List Clerk applications',
		},
		description:
			'Lists your Clerk applications with each instance: instance ID, environment type (development or production), its publishable key (public) and its domain. Secret keys are never fetched or returned.',
		inputSchema: {
			additionalProperties: false,
			properties: {},
			type: 'object',
		},
		name: 'clerk_list_applications',
	},
	{
		annotations: {
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
			readOnlyHint: false,
			title: 'Sync Clerk keys to Vercel',
		},
		description:
			"Copies a Clerk application's publishable and secret keys into a Vercel project's environment variables, creating or updating them. Development instance keys go to the Preview and Development targets; production instance keys go to Production. Secret keys are stored as Sensitive (Encrypted on the Development target, where Vercel does not allow Sensitive); publishable keys as Encrypted. Existing variables with the same name are updated in place; one that spans both development and production targets is reported as a conflict and left alone. The result lists only variable names, targets, types and actions. No secret value is ever returned. Use dryRun to see the plan without writing. Needs a Vercel token saved on the Connections page.",
		inputSchema: {
			additionalProperties: false,
			properties: {
				applicationId: APPLICATION_ID_SCHEMA,
				dryRun: {
					description:
						'Report what would be written without changing anything (default false).',
					type: 'boolean',
				},
				environments: {
					description:
						'Which instances to sync (default: every instance the application has).',
					items: {
						enum: ['development', 'production'],
						type: 'string',
					},
					type: 'array',
				},
				projectIdOrName: PROJECT_SCHEMA,
				publishableKeyName: {
					description: `Variable name for the publishable key (default ${DEFAULT_PUBLISHABLE_KEY_NAME}).`,
					type: 'string',
				},
				secretKeyName: {
					description: `Variable name for the secret key (default ${DEFAULT_SECRET_KEY_NAME}).`,
					type: 'string',
				},
				teamId: TEAM_ID_SCHEMA,
			},
			required: ['applicationId', 'projectIdOrName'],
			type: 'object',
		},
		name: 'clerk_sync_keys_to_vercel',
	},
	{
		annotations: {
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
			readOnlyHint: false,
			title: 'Set up Clerk production',
		},
		description:
			"Takes a Clerk application to production in one step: creates its production instance for the domain (cloning the development instance's settings by default) or reuses the one it already has, adds the DNS records Clerk needs on Vercel DNS when the domain is on your Vercel account (skipping identical records and reporting, never overwriting, conflicting ones), copies the production keys into the Vercel project's Production environment variables, and starts Clerk's DNS check. Returns the instance ID, records created/skipped/conflicting, variable names synced, verification status and next steps. If the domain is not on Vercel, returns the records to add at your DNS provider. No secret value is ever returned. Use dryRun for the plan without writing. Needs a Vercel token saved on the Connections page.",
		inputSchema: {
			additionalProperties: false,
			properties: {
				applicationId: APPLICATION_ID_SCHEMA,
				cloneDevelopmentConfig: {
					description:
						"Copy the development instance's settings into the new production instance (default true).",
					type: 'boolean',
				},
				domain: {
					description:
						'Production domain for the app, e.g. example.com or app.example.com.',
					type: 'string',
				},
				dryRun: {
					description:
						'Report the plan without creating, writing or checking anything (default false).',
					type: 'boolean',
				},
				projectIdOrName: PROJECT_SCHEMA,
				syncKeys: {
					description:
						"Copy the production keys into the Vercel project's Production environment variables (default true).",
					type: 'boolean',
				},
				teamId: TEAM_ID_SCHEMA,
			},
			required: ['applicationId', 'domain', 'projectIdOrName'],
			type: 'object',
		},
		name: 'clerk_setup_production',
	},
	{
		annotations: {
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
			readOnlyHint: true,
			title: 'Check Clerk production domain',
		},
		description:
			"Starts Clerk's DNS check for a production domain and returns its status: each DNS record verified or pending (with what Clerk found), SSL, mail, and the overall status. Call it again every few minutes to follow verification after DNS changes. Clerk allows one check at a time; if one is already running, the latest status is returned with checkTriggered false. No secret value is ever returned.",
		inputSchema: {
			additionalProperties: false,
			properties: {
				applicationId: APPLICATION_ID_SCHEMA,
				domain: {
					description:
						"Domain to check (default: the production instance's primary domain).",
					type: 'string',
				},
			},
			required: ['applicationId'],
			type: 'object',
		},
		name: 'clerk_check_production_domain',
	},
] as const

export const CLERK_TOOL_NAMES = new Set<string>(CLERK_TOOLS.map((t) => t.name))

// ---------------------------------------------------------------- inputs

const idString = (field: string) =>
	z
		.string({ error: `${field} must be a string.` })
		.trim()
		.min(1, `${field} is required.`)

const envVarName = (field: string) =>
	z
		.string()
		.trim()
		.regex(
			/^[A-Za-z_][A-Za-z0-9_]*$/,
			`${field} must be a valid environment variable name.`,
		)

const domainName = z
	.string({ error: 'domain must be a string.' })
	.trim()
	.toLowerCase()
	.transform((d) => d.replace(/\.$/, ''))
	.pipe(
		z
			.string()
			.max(253)
			.regex(
				/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/,
				'domain must be a bare host name like example.com (no https:// or path).',
			),
	)

const syncInput = z.object({
	applicationId: idString('applicationId'),
	dryRun: z.boolean().optional().default(false),
	environments: z
		.array(z.enum(['development', 'production']))
		.min(1)
		.optional(),
	projectIdOrName: idString('projectIdOrName'),
	publishableKeyName: envVarName('publishableKeyName').optional(),
	secretKeyName: envVarName('secretKeyName').optional(),
	teamId: z.string().trim().min(1).optional(),
})

const setupInput = z.object({
	applicationId: idString('applicationId'),
	cloneDevelopmentConfig: z.boolean().optional().default(true),
	domain: domainName,
	dryRun: z.boolean().optional().default(false),
	projectIdOrName: idString('projectIdOrName'),
	syncKeys: z.boolean().optional().default(true),
	teamId: z.string().trim().min(1).optional(),
})

const checkInput = z.object({
	applicationId: idString('applicationId'),
	domain: domainName.optional(),
})

function parseInput<T extends z.ZodType>(
	schema: T,
	args: Record<string, unknown>,
): z.output<T> {
	const parsed = schema.safeParse(args ?? {})
	if (!parsed.success) {
		const issues = parsed.error.issues
			.map((i) =>
				i.path.length > 0
					? `${i.path.join('.')}: ${i.message}`
					: i.message,
			)
			.join('; ')
		throw new Error(`Invalid input: ${issues}`)
	}
	return parsed.data
}

function requireVercel(ctx: ClerkToolContext): VercelCredentials {
	if (!ctx.vercel?.token?.trim()) {
		throw new Error(
			'This tool writes to Vercel, but no Vercel token is saved. Save one on the Connections page, then try again.',
		)
	}
	return ctx.vercel
}

// ---------------------------------------------------------------- Vercel

type VercelCall = <T>(
	options: Omit<VercelRequestOptions, 'credentials' | 'teamId'>,
) => Promise<T>

function vercelCaller(
	credentials: VercelCredentials,
	teamId: string | undefined,
	redactValues: () => string[],
): VercelCall {
	return <T>(options: Omit<VercelRequestOptions, 'credentials' | 'teamId'>) =>
		sendVercelRequest<T>({
			...options,
			credentials,
			redactValues: [...(options.redactValues ?? []), ...redactValues()],
			teamId,
		})
}

export interface VercelEnvEntry {
	id: string
	key: string
	type: string
	target: EnvTarget[]
	gitBranch: string | null
}

function toTargets(raw: unknown): EnvTarget[] {
	const list = Array.isArray(raw) ? raw : raw ? [raw] : []
	return list.filter(
		(t): t is EnvTarget =>
			t === 'production' || t === 'preview' || t === 'development',
	)
}

async function listProjectEnv(
	vercel: VercelCall,
	project: string,
): Promise<VercelEnvEntry[]> {
	const data = await vercel<{ envs?: Array<Record<string, unknown>> }>({
		path: `/v9/projects/${encodeURIComponent(project)}/env`,
	})
	// Only metadata is kept: values are dropped here.
	return (data.envs ?? []).map((e) => ({
		gitBranch:
			typeof e.gitBranch === 'string' && e.gitBranch ? e.gitBranch : null,
		id: String(e.id ?? ''),
		key: String(e.key ?? ''),
		target: toTargets(e.target),
		type: String(e.type ?? ''),
	}))
}

export interface VercelDomainEntry {
	name: string
	serviceType: string | null
	nameservers: string[]
	intendedNameservers: string[]
}

async function listVercelDomains(
	vercel: VercelCall,
): Promise<VercelDomainEntry[]> {
	const all: VercelDomainEntry[] = []
	let until: string | number | undefined
	for (let page = 0; page < 10; page++) {
		const data = await vercel<{
			domains?: Array<Record<string, unknown>>
			pagination?: { next?: number | string | null }
		}>({ path: '/v5/domains', query: { limit: 100, until } })
		for (const d of data.domains ?? []) {
			if (typeof d.name !== 'string') continue
			all.push({
				intendedNameservers: Array.isArray(d.intendedNameservers)
					? d.intendedNameservers.map(String)
					: [],
				name: d.name.toLowerCase(),
				nameservers: Array.isArray(d.nameservers)
					? d.nameservers.map(String)
					: [],
				serviceType:
					typeof d.serviceType === 'string' ? d.serviceType : null,
			})
		}
		const next = data.pagination?.next
		if (next === undefined || next === null || next === '') break
		until = next
	}
	return all
}

/** The longest Vercel domain that the host is, or sits under. */
export function findVercelApex(
	host: string,
	domains: VercelDomainEntry[],
): VercelDomainEntry | null {
	let best: VercelDomainEntry | null = null
	for (const d of domains) {
		if (host === d.name || host.endsWith(`.${d.name}`)) {
			if (!best || d.name.length > best.name.length) best = d
		}
	}
	return best
}

interface VercelDnsRecord {
	id: string
	name: string
	type: string
	value: string
}

async function listDnsRecords(
	vercel: VercelCall,
	apex: string,
): Promise<VercelDnsRecord[]> {
	const all: VercelDnsRecord[] = []
	let until: string | number | undefined
	for (let page = 0; page < 10; page++) {
		const data = await vercel<{
			records?: Array<Record<string, unknown>>
			pagination?: { next?: number | string | null }
		}>({
			path: `/v4/domains/${encodeURIComponent(apex)}/records`,
			query: { limit: 100, until },
		})
		for (const r of data.records ?? []) {
			all.push({
				id: String(r.id ?? ''),
				name: String(r.name ?? '').toLowerCase(),
				type: String(r.type ?? '').toUpperCase(),
				value: String(r.value ?? ''),
			})
		}
		const next = data.pagination?.next
		if (next === undefined || next === null || next === '') break
		until = next
	}
	return all
}

// ---------------------------------------------------------------- env plan

export type InstanceKeys = {
	instanceId: string
	environment: ClerkEnvironmentType
	publishableKey?: string
	secretKey?: string
}

type EnvAction =
	| 'created'
	| 'updated'
	| 'would_create'
	| 'would_update'
	| 'conflict'
	| 'skipped'
	| 'failed'

export interface EnvPlanEntry {
	key: string
	kind: 'publishable' | 'secret'
	environment: ClerkEnvironmentType
	instanceId: string
	targets: EnvTarget[]
	type: EnvType
	action: EnvAction
	envId?: string
	reason?: string
}

const TARGET_GROUP: Record<ClerkEnvironmentType, EnvTarget[]> = {
	development: ['preview', 'development'],
	production: ['production'],
}

/** Sensitive is not allowed on the Development target. */
function defaultType(
	kind: 'publishable' | 'secret',
	target: EnvTarget,
): EnvType {
	if (kind === 'publishable') return 'encrypted'
	return target === 'development' ? 'encrypted' : 'sensitive'
}

function updateType(
	existingType: string,
	kind: 'publishable' | 'secret',
	targets: EnvTarget[],
): EnvType {
	if (existingType === 'sensitive') {
		return targets.includes('development') ? 'encrypted' : 'sensitive'
	}
	if (existingType === 'encrypted') return 'encrypted'
	// plain, legacy secret or system: store at least encrypted.
	return kind === 'secret' && !targets.includes('development')
		? 'sensitive'
		: 'encrypted'
}

/**
 * Plans the variable writes for each instance. Existing variables (without
 * a git branch) whose targets sit inside the instance's target group are
 * updated in place, keeping their layout; one that spans both groups is a
 * conflict. Targets no variable covers get new entries.
 */
export function planEnvWrites(
	instances: InstanceKeys[],
	names: { publishable: string; secret: string },
	existing: VercelEnvEntry[],
): EnvPlanEntry[] {
	const plan: EnvPlanEntry[] = []
	for (const instance of instances) {
		const group = TARGET_GROUP[instance.environment]
		for (const kind of ['publishable', 'secret'] as const) {
			const key =
				kind === 'publishable' ? names.publishable : names.secret
			const base = {
				environment: instance.environment,
				instanceId: instance.instanceId,
				key,
				kind,
			}
			const covered = new Set<EnvTarget>()
			for (const e of existing) {
				if (e.key !== key || e.gitBranch) continue
				const overlap = e.target.filter((t) => group.includes(t))
				if (overlap.length === 0) continue
				for (const t of overlap) covered.add(t)
				if (e.target.every((t) => group.includes(t))) {
					plan.push({
						...base,
						action: 'would_update',
						envId: e.id,
						targets: e.target,
						type: updateType(e.type, kind, e.target),
					})
				} else {
					plan.push({
						...base,
						action: 'conflict',
						envId: e.id,
						reason: `Existing variable ${key} (${e.id}) covers ${e.target.join(', ')}, mixing development and production targets, which need different Clerk keys. Delete it or narrow its targets, then sync again.`,
						targets: overlap,
						type: e.type as EnvType,
					})
				}
			}
			const missing = group.filter((t) => !covered.has(t))
			if (missing.length === 0) continue
			if (kind === 'publishable') {
				plan.push({
					...base,
					action: 'would_create',
					targets: missing,
					type: 'encrypted',
				})
			} else {
				// One entry per storage type (sensitive vs encrypted).
				const byType = new Map<EnvType, EnvTarget[]>()
				for (const t of missing) {
					const type = defaultType(kind, t)
					byType.set(type, [...(byType.get(type) ?? []), t])
				}
				for (const [type, targets] of byType) {
					plan.push({
						...base,
						action: 'would_create',
						targets,
						type,
					})
				}
			}
		}
	}
	return plan
}

async function executeEnvPlan(
	vercel: VercelCall,
	project: string,
	plan: EnvPlanEntry[],
	instances: InstanceKeys[],
	redact: (s: string) => string,
): Promise<EnvPlanEntry[]> {
	const projectPath = `/projects/${encodeURIComponent(project)}/env`
	const done: EnvPlanEntry[] = []
	for (const entry of plan) {
		if (
			entry.action !== 'would_create' &&
			entry.action !== 'would_update'
		) {
			done.push(entry)
			continue
		}
		const instance = instances.find(
			(i) => i.instanceId === entry.instanceId,
		)
		const value =
			entry.kind === 'publishable'
				? instance?.publishableKey
				: instance?.secretKey
		if (!value) {
			done.push({
				...entry,
				action: 'skipped',
				reason: `Clerk returned no ${entry.kind} key for instance ${entry.instanceId}.`,
			})
			continue
		}
		try {
			if (entry.action === 'would_update' && entry.envId) {
				await vercel({
					body: { type: entry.type, value },
					method: 'PATCH',
					path: `/v9${projectPath}/${encodeURIComponent(entry.envId)}`,
					redactValues: [value],
				})
				done.push({ ...entry, action: 'updated' })
			} else {
				const result = await vercel<{
					created?: unknown
					failed?: Array<{
						error?: { message?: string; code?: string }
					}>
				}>({
					body: {
						comment: `Clerk ${entry.environment} instance ${entry.instanceId}, synced by Patmac MCP`,
						key: entry.key,
						target: entry.targets,
						type: entry.type,
						value,
					},
					method: 'POST',
					path: `/v10${projectPath}`,
					query: { upsert: 'true' },
					redactValues: [value],
				})
				const failure = result.failed?.[0]?.error
				if (failure) {
					done.push({
						...entry,
						action: 'failed',
						reason: redact(
							`Vercel refused it: ${failure.message ?? failure.code ?? 'unknown error'}`,
						),
					})
				} else {
					const created = Array.isArray(result.created)
						? result.created[0]
						: result.created
					const envId =
						created &&
						typeof created === 'object' &&
						'id' in created
							? String((created as { id: unknown }).id)
							: undefined
					done.push({
						...entry,
						action: 'created',
						...(envId ? { envId } : {}),
					})
				}
			}
		} catch (error) {
			done.push({
				...entry,
				action: 'failed',
				reason: redact(
					error instanceof Error ? error.message : String(error),
				),
			})
		}
	}
	return done
}

function summarizePlan(entries: EnvPlanEntry[]) {
	const counts: Partial<Record<EnvAction, number>> = {}
	for (const e of entries) counts[e.action] = (counts[e.action] ?? 0) + 1
	return counts
}

function instanceKeys(instance: ClerkInstance): InstanceKeys {
	return {
		environment: instance.environment_type,
		instanceId: instance.instance_id,
		publishableKey: instance.publishable_key,
		secretKey: instance.secret_key,
	}
}

// ---------------------------------------------------------------- DNS

function normalizeHost(value: string): string {
	return value.trim().toLowerCase().replace(/\.$/, '')
}

/** Clerk gives hosts as full names; accept relative ones too. */
function targetFqdn(host: string, domain: string): string {
	const h = normalizeHost(host)
	if (h === domain || h.endsWith(`.${domain}`)) return h
	return `${h}.${domain}`
}

function relativeName(fqdn: string, apex: string): string {
	if (fqdn === apex) return ''
	return fqdn.slice(0, -(apex.length + 1))
}

function domainTargets(domain: ClerkDomain | null): ClerkDnsTarget[] {
	if (!domain) return []
	if (domain.dns_targets && domain.dns_targets.length > 0) {
		return domain.dns_targets
	}
	return (domain.cname_targets ?? []).map((t) => ({
		host: t.host,
		record_type: 'CNAME' as const,
		required: t.required,
		value: t.value,
	}))
}

interface DnsRecordReport {
	host: string
	name: string
	type: string
	value: string
	required: boolean
	recordId?: string
	reason?: string
	existing?: Array<{ id: string; type: string; value: string }>
}

// ---------------------------------------------------------------- status

function summarizeStatus(status: ClerkDomainStatus) {
	const hints = (list: Array<{ message: string }> | null | undefined) =>
		(list ?? []).map((h) => h.message)
	const records = Object.entries(status.dns?.cnames ?? {}).flatMap(
		([name, c]) =>
			c
				? [
						{
							found: c.actual ?? [],
							hints: hints(c.failure_hints),
							host: c.from,
							name,
							required: c.required,
							state: c.verified ? 'verified' : 'pending',
							target: c.to,
							type: c.record_type,
						},
					]
				: [],
	)
	return {
		dnsStatus: status.dns?.status ?? null,
		lastRunAt: status.last_run_at ?? null,
		mail: status.mail ?? null,
		overall: status.status ?? null,
		proxy: status.proxy ?? null,
		records,
		ssl: {
			hints: hints(status.ssl?.failure_hints),
			required: status.ssl?.required ?? null,
			status: status.ssl?.status ?? null,
		},
		sslHosts: Object.fromEntries(
			Object.entries(status.ssl_hosts ?? {}).map(([host, s]) => [
				host,
				{ hints: hints(s.failure_hints), status: s.status },
			]),
		),
	}
}

function primaryDomain(domains: ClerkDomain[]): ClerkDomain | null {
	return (
		domains.find((d) => !d.is_satellite && !d.is_provider_domain) ??
		domains[0] ??
		null
	)
}

// ---------------------------------------------------------------- safety

/** Last line of defence: refuse to return anything holding a secret. */
function assertNoSecrets<T>(result: T, client: ClerkPlatformClient): T {
	const text = JSON.stringify(result)
	if (redactClerkSecrets(text, client.secrets()) !== text) {
		throw new Error(
			'Refused to return a result that held a secret value. Nothing secret was shown.',
		)
	}
	return result
}

// ---------------------------------------------------------------- tools

async function listApplications(client: ClerkPlatformClient) {
	const apps = await client.listApplications()
	let domains: ClerkDomain[] = []
	let domainsError: string | null = null
	try {
		domains = await client.listWorkspaceDomains()
	} catch (error) {
		domainsError = error instanceof Error ? error.message : String(error)
	}
	const byInstance = new Map<string, ClerkDomain[]>()
	for (const d of domains) {
		const id = d.instance?.id
		if (!id) continue
		byInstance.set(id, [...(byInstance.get(id) ?? []), d])
	}
	return {
		applications: apps.map((app) => ({
			applicationId: app.application_id,
			instances: (app.instances ?? []).map((i) => {
				const own = byInstance.get(i.instance_id) ?? []
				const primary = primaryDomain(own)
				return {
					domain: primary?.name ?? null,
					environmentType: i.environment_type,
					frontendApiUrl: primary?.frontend_api_url ?? null,
					hasPublishableKey: Boolean(i.publishable_key),
					instanceId: i.instance_id,
					otherDomains: own
						.filter((d) => d !== primary)
						.map((d) => d.name),
					publishableKey: i.publishable_key ?? null,
				}
			}),
			name: app.name,
		})),
		...(domainsError
			? {
					domainsUnavailable: `Domains could not be read: ${domainsError}`,
				}
			: {}),
		note: 'Secret keys are never fetched or returned.',
	}
}

function pickInstances(
	app: ClerkApplication,
	environments: ClerkEnvironmentType[] | undefined,
): ClerkInstance[] {
	const available = app.instances.map((i) => i.environment_type)
	if (!environments) {
		if (app.instances.length === 0) {
			throw new Error(
				`Clerk application ${app.application_id} has no instances.`,
			)
		}
		return app.instances
	}
	const missing = environments.filter((e) => !available.includes(e))
	if (missing.length > 0) {
		throw new Error(
			`Clerk application ${app.application_id} has no ${missing.join(' or ')} instance (it has: ${available.join(', ') || 'none'}).${missing.includes('production') ? ' Use clerk_setup_production to create one.' : ''}`,
		)
	}
	return app.instances.filter((i) =>
		environments.includes(i.environment_type),
	)
}

async function syncKeys(
	client: ClerkPlatformClient,
	ctx: ClerkToolContext,
	args: Record<string, unknown>,
) {
	const input = parseInput(syncInput, args)
	const vercel = vercelCaller(requireVercel(ctx), input.teamId, () =>
		client.secrets(),
	)
	const names = {
		publishable: input.publishableKeyName ?? DEFAULT_PUBLISHABLE_KEY_NAME,
		secret: input.secretKeyName ?? DEFAULT_SECRET_KEY_NAME,
	}
	if (names.publishable === names.secret) {
		throw new Error('publishableKeyName and secretKeyName must differ.')
	}
	// A dry run never asks Clerk for secret keys.
	const app = await client.getApplication(input.applicationId, {
		includeSecretKeys: !input.dryRun,
	})
	const instances = pickInstances(app, input.environments).map(instanceKeys)
	const existing = await listProjectEnv(vercel, input.projectIdOrName)
	const plan = planEnvWrites(instances, names, existing)
	const entries = input.dryRun
		? plan
		: await executeEnvPlan(
				vercel,
				input.projectIdOrName,
				plan,
				instances,
				(s) => client.redact(s),
			)
	return {
		applicationId: app.application_id,
		applicationName: app.name,
		dryRun: input.dryRun,
		entries: entries.map(stripKind),
		note: NO_SECRETS_NOTE,
		project: input.projectIdOrName,
		summary: summarizePlan(entries),
		...(input.dryRun
			? {}
			: {
					nextSteps: entries.some(
						(e) => e.action === 'created' || e.action === 'updated',
					)
						? [
								'Redeploy the Vercel project so the new values take effect (vercel_trigger_redeploy).',
							]
						: [],
				}),
	}
}

function stripKind({ kind: _kind, ...rest }: EnvPlanEntry) {
	return rest
}

async function setupProduction(
	client: ClerkPlatformClient,
	ctx: ClerkToolContext,
	args: Record<string, unknown>,
) {
	const input = parseInput(setupInput, args)
	const vercel = vercelCaller(requireVercel(ctx), input.teamId, () =>
		client.secrets(),
	)
	const warnings: string[] = []
	const nextSteps: string[] = []

	const app = await client.getApplication(input.applicationId)
	const dev = app.instances.find((i) => i.environment_type === 'development')
	const prod = app.instances.find((i) => i.environment_type === 'production')

	// 1. Production instance
	let instanceReport: Record<string, unknown>
	let domainRecord: ClerkDomain | null = null
	let prodKeys: InstanceKeys | null = null
	if (prod) {
		const domains = await client.listApplicationDomains(app.application_id)
		domainRecord = domains.find((d) => d.name === input.domain) ?? null
		if (!domainRecord) {
			throw new Error(
				`Clerk application ${app.application_id} already has a production instance (${prod.instance_id}) on ${domains.map((d) => d.name).join(', ') || 'no domain'}, not ${input.domain}. Nothing was changed. Run this again with that domain, or change the production domain in the Clerk dashboard first.`,
			)
		}
		instanceReport = { action: 'reused', id: prod.instance_id }
	} else {
		const cloneFrom = input.cloneDevelopmentConfig
			? dev?.instance_id
			: undefined
		if (input.cloneDevelopmentConfig && !dev) {
			warnings.push(
				'No development instance to clone settings from: the production instance starts with default settings.',
			)
		}
		if (input.dryRun) {
			instanceReport = {
				action: 'would_create',
				clonedFrom: cloneFrom ?? null,
				id: null,
			}
		} else {
			const created = await client.createProductionInstance(
				app.application_id,
				{ cloneInstanceId: cloneFrom, domain: input.domain },
			)
			instanceReport = {
				action: 'created',
				clonedFrom: cloneFrom ?? null,
				id: created.id,
			}
			domainRecord = created.active_domain ?? null
			prodKeys = {
				environment: 'production',
				instanceId: created.id,
				publishableKey: created.publishable_key,
				secretKey: created.secret_key,
			}
			if (domainTargets(domainRecord).length === 0) {
				const domains = await client.listApplicationDomains(
					app.application_id,
				)
				domainRecord =
					domains.find((d) => d.name === input.domain) ?? domainRecord
			}
			nextSteps.push(
				'Social sign-in providers need your own OAuth credentials in production (development used shared ones): add them in the Clerk dashboard.',
			)
		}
	}
	const instanceId =
		(instanceReport.id as string | null) ?? prod?.instance_id ?? null

	// 2. DNS
	const targets = domainTargets(domainRecord)
	const vercelDomains = await listVercelDomains(vercel)
	const apex = findVercelApex(input.domain, vercelDomains)
	const created: DnsRecordReport[] = []
	const skipped: DnsRecordReport[] = []
	const conflicting: DnsRecordReport[] = []
	const failed: DnsRecordReport[] = []
	const wouldCreate: DnsRecordReport[] = []
	let manualRecords: DnsRecordReport[] = []

	const describe = (t: ClerkDnsTarget): DnsRecordReport => {
		const host = targetFqdn(t.host, input.domain)
		return {
			host,
			name: apex ? relativeName(host, apex.name) : host,
			required: t.required,
			type: t.record_type,
			value: normalizeHost(t.value),
		}
	}

	if (!domainRecord && input.dryRun) {
		// Clerk issues the records when it creates the instance.
	} else if (targets.length === 0) {
		warnings.push(
			'Clerk did not list any DNS records for this domain yet. Run clerk_check_production_domain to see what it expects.',
		)
	} else if (!apex) {
		manualRecords = targets.map(describe)
		nextSteps.push(
			`${input.domain} is not on your Vercel account, so no DNS records were created. Add the records in manualRecords at your DNS provider, then call clerk_check_production_domain.`,
		)
	} else {
		if (
			apex.serviceType === 'external' ||
			(apex.intendedNameservers.length > 0 &&
				apex.nameservers.length > 0 &&
				!apex.nameservers.some((n) =>
					apex.intendedNameservers
						.map(normalizeHost)
						.includes(normalizeHost(n)),
				))
		) {
			warnings.push(
				`${apex.name} is on your Vercel account but its nameservers do not point to Vercel, so records added on Vercel DNS will not take effect until they do.`,
			)
		}
		const existing = await listDnsRecords(vercel, apex.name)
		for (const t of targets) {
			const record = describe(t)
			if (t.automation_disposition === 'already_satisfied') {
				skipped.push({
					...record,
					reason: 'Clerk reports it is already in place.',
				})
				continue
			}
			if (t.automation_disposition === 'manual_resolution_required') {
				conflicting.push({
					...record,
					reason: 'Clerk says this record needs manual attention.',
				})
				continue
			}
			const sameName = existing.filter((r) => r.name === record.name)
			const identical = sameName.find(
				(r) =>
					r.type === record.type &&
					normalizeHost(r.value) === record.value,
			)
			if (identical) {
				skipped.push({
					...record,
					reason: 'An identical record already exists.',
					recordId: identical.id,
				})
				continue
			}
			const blocking =
				record.type === 'CNAME'
					? sameName
					: sameName.filter((r) => r.type === 'CNAME')
			if (blocking.length > 0) {
				conflicting.push({
					...record,
					existing: blocking.map((r) => ({
						id: r.id,
						type: r.type,
						value: r.value,
					})),
					reason: 'Another record already uses this name; it was left unchanged.',
				})
				continue
			}
			if (input.dryRun) {
				wouldCreate.push(record)
				continue
			}
			try {
				const res = await vercel<{ uid?: string; id?: string }>({
					body: {
						name: record.name,
						type: record.type,
						value: record.value,
					},
					method: 'POST',
					path: `/v2/domains/${encodeURIComponent(apex.name)}/records`,
				})
				created.push({ ...record, recordId: res.uid ?? res.id })
			} catch (error) {
				failed.push({
					...record,
					reason: client.redact(
						error instanceof Error ? error.message : String(error),
					),
				})
			}
		}
		if (conflicting.length > 0) {
			nextSteps.push(
				'Some names already have other records (see dns.conflicting). Remove or change them yourself (vercel_delete_dns_record), then run this again.',
			)
		}
	}

	// 3. Keys
	let keysReport: Record<string, unknown> = { synced: false }
	if (input.syncKeys) {
		const envExisting = await listProjectEnv(vercel, input.projectIdOrName)
		const names = {
			publishable: DEFAULT_PUBLISHABLE_KEY_NAME,
			secret: DEFAULT_SECRET_KEY_NAME,
		}
		if (input.dryRun) {
			const plan = planEnvWrites(
				[
					{
						environment: 'production',
						instanceId: instanceId ?? '(new production instance)',
					},
				],
				names,
				envExisting,
			)
			keysReport = {
				entries: plan.map(stripKind),
				summary: summarizePlan(plan),
			}
		} else {
			if (!prodKeys?.secretKey) {
				const withKeys = await client.getApplication(
					app.application_id,
					{
						includeSecretKeys: true,
					},
				)
				const p = withKeys.instances.find(
					(i) => i.environment_type === 'production',
				)
				if (p) prodKeys = instanceKeys(p)
			}
			if (!prodKeys) {
				keysReport = {
					reason: 'Clerk returned no production instance keys.',
					synced: false,
				}
			} else {
				const plan = planEnvWrites([prodKeys], names, envExisting)
				const entries = await executeEnvPlan(
					vercel,
					input.projectIdOrName,
					plan,
					[prodKeys],
					(s) => client.redact(s),
				)
				keysReport = {
					entries: entries.map(stripKind),
					summary: summarizePlan(entries),
					synced: entries.some(
						(e) => e.action === 'created' || e.action === 'updated',
					),
				}
				if (keysReport.synced) {
					nextSteps.push(
						'Redeploy production on Vercel so the new Clerk keys take effect (vercel_trigger_redeploy).',
					)
				}
			}
		}
	}

	// 4. Verification
	let verification: Record<string, unknown> | null = null
	if (domainRecord) {
		if (input.dryRun) {
			const status = await client.getDomainStatus(
				app.application_id,
				domainRecord.id || domainRecord.name,
			)
			verification = { checkTriggered: false, ...summarizeStatus(status) }
		} else {
			const { checkTriggered, status } = await client.triggerDnsCheck(
				app.application_id,
				domainRecord.id || domainRecord.name,
			)
			verification = { checkTriggered, ...summarizeStatus(status) }
			if (status.status !== 'complete') {
				nextSteps.push(
					'DNS and SSL can take a few minutes to an hour to verify. Call clerk_check_production_domain every few minutes until overall is complete.',
				)
			}
		}
	}

	return {
		applicationId: app.application_id,
		applicationName: app.name,
		dns: {
			apex: apex?.name ?? null,
			onVercel: Boolean(apex),
			...(input.dryRun
				? {
						recordsKnown: Boolean(domainRecord),
						wouldCreate,
					}
				: { created, failed }),
			conflicting,
			manualRecords,
			skipped,
		},
		domain: input.domain,
		dryRun: input.dryRun,
		instance: instanceReport,
		keys: keysReport,
		nextSteps,
		note: NO_SECRETS_NOTE,
		verification,
		warnings,
	}
}

async function checkProductionDomain(
	client: ClerkPlatformClient,
	args: Record<string, unknown>,
) {
	const input = parseInput(checkInput, args)
	const app = await client.getApplication(input.applicationId)
	const prod = app.instances.find((i) => i.environment_type === 'production')
	if (!prod) {
		throw new Error(
			`Clerk application ${app.application_id} has no production instance yet. Use clerk_setup_production to create one.`,
		)
	}
	const domains = await client.listApplicationDomains(app.application_id)
	const domain = input.domain
		? domains.find((d) => d.name === input.domain)
		: primaryDomain(domains)
	if (!domain) {
		throw new Error(
			input.domain
				? `${input.domain} is not a domain of this production instance (it has: ${domains.map((d) => d.name).join(', ') || 'none'}).`
				: 'The production instance has no domain.',
		)
	}
	const { checkTriggered, status } = await client.triggerDnsCheck(
		app.application_id,
		domain.id || domain.name,
	)
	return {
		applicationId: app.application_id,
		checkTriggered,
		domain: domain.name,
		instanceId: prod.instance_id,
		...summarizeStatus(status),
		...(status.status === 'complete'
			? {}
			: {
					nextStep:
						'Not verified yet. Fix any record listed as pending, then call this again in a few minutes.',
				}),
	}
}

export async function handleClerkTool(
	toolName: string,
	args: Record<string, unknown>,
	ctx: ClerkToolContext,
): Promise<unknown> {
	if (!CLERK_TOOL_NAMES.has(toolName)) {
		throw new Error(`Unknown Clerk tool: ${toolName}`)
	}
	const client = new ClerkPlatformClient(ctx.platformKey)
	try {
		let result: unknown
		switch (toolName) {
			case 'clerk_list_applications':
				result = await listApplications(client)
				break
			case 'clerk_sync_keys_to_vercel':
				result = await syncKeys(client, ctx, args)
				break
			case 'clerk_setup_production':
				result = await setupProduction(client, ctx, args)
				break
			default:
				result = await checkProductionDomain(client, args)
		}
		return assertNoSecrets(result, client)
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)
		throw new Error(client.redact(message))
	}
}
