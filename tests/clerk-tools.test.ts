import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { redactClerkSecrets } from '../lib/clerk-platform'
import {
	CLERK_TOOL_NAMES,
	CLERK_TOOLS,
	type ClerkToolContext,
	handleClerkTool,
	planEnvWrites,
} from '../lib/clerk-tools'
import type { VercelCredentials } from '../lib/vercel'
import { makeFetchResponse } from './helpers'

const PLATFORM_KEY = 'ak_platform_key_do_not_leak_123'
const DEV_SECRET = 'sk_test_devSecretValue123456'
const PROD_SECRET = 'sk_live_prodSecretValue654321'
const DEV_PK = 'pk_test_ZGV2LmNsZXJrLmFjY291bnRzLmRldiQ'
const PROD_PK = 'pk_live_Y2xlcmsucGF0bWFjLmNhJA'
const VERCEL: VercelCredentials = { teamId: 'team_1', token: 'vcp_token_xyz' }
const CTX: ClerkToolContext = { platformKey: PLATFORM_KEY, vercel: VERCEL }

// biome-ignore lint/suspicious/noExplicitAny: tool results are read loosely in assertions
type LooseResult = Record<string, any>

type Handler = (url: URL, init: RequestInit | undefined) => Response
interface Route {
	method: string
	match: (url: URL) => boolean
	handler: Handler
}

let routes: Route[] = []
const calls: Array<{ method: string; url: URL; body: unknown }> = []

function on(method: string, path: string | RegExp, handler: Handler | unknown) {
	routes.push({
		handler:
			typeof handler === 'function'
				? (handler as Handler)
				: () => makeFetchResponse(handler),
		match: (url) =>
			typeof path === 'string'
				? url.pathname === path
				: path.test(url.pathname),
		method,
	})
}

function writes() {
	return calls.filter((c) => c.method !== 'GET')
}

function devInstance(withSecret: boolean) {
	return {
		environment_type: 'development',
		instance_id: 'ins_dev',
		publishable_key: DEV_PK,
		...(withSecret ? { secret_key: DEV_SECRET } : {}),
	}
}

function prodInstance(withSecret: boolean) {
	return {
		environment_type: 'production',
		instance_id: 'ins_prod',
		publishable_key: PROD_PK,
		...(withSecret ? { secret_key: PROD_SECRET } : {}),
	}
}

function app(instances: Array<(s: boolean) => Record<string, unknown>>) {
	return (url: URL) => {
		const withSecret =
			url.searchParams.get('include_secret_keys') === 'true'
		return makeFetchResponse({
			application_id: 'app_1',
			instances: instances.map((f) => f(withSecret)),
			name: 'Budget',
		})
	}
}

const DNS_TARGETS = [
	{
		host: 'clerk.patmac.ca',
		record_type: 'CNAME',
		required: true,
		value: 'frontend-api.clerk.services',
	},
	{
		host: 'accounts.patmac.ca',
		record_type: 'CNAME',
		required: true,
		value: 'accounts.clerk.services',
	},
	{
		host: 'clkmail.patmac.ca',
		record_type: 'CNAME',
		required: true,
		value: 'mail.abc.clerk.services',
	},
	{
		host: 'clk._domainkey.patmac.ca',
		record_type: 'CNAME',
		required: true,
		value: 'dkim1.abc.clerk.services',
	},
	{
		host: 'clk2._domainkey.patmac.ca',
		record_type: 'CNAME',
		required: true,
		value: 'dkim2.abc.clerk.services',
	},
]

const PROD_DOMAIN = {
	dns_targets: DNS_TARGETS,
	frontend_api_url: 'https://clerk.patmac.ca',
	id: 'dmn_prod',
	name: 'patmac.ca',
	object: 'domain',
}

const STATUS = {
	dns: {
		cnames: {
			clerk: {
				actual: ['frontend-api.clerk.services'],
				clerk_subdomain: 'clerk',
				failure_hints: null,
				from: 'clerk.patmac.ca',
				record_type: 'CNAME',
				required: true,
				to: 'frontend-api.clerk.services',
				verified: true,
			},
			clkmail: {
				actual: [],
				clerk_subdomain: 'clkmail',
				failure_hints: [
					{ code: 'missing', message: 'No record found' },
				],
				from: 'clkmail.patmac.ca',
				record_type: 'CNAME',
				required: true,
				to: 'mail.abc.clerk.services',
				verified: false,
			},
		},
		status: 'in_progress',
	},
	ssl: { failure_hints: null, required: true, status: 'not_started' },
	status: 'incomplete',
}

function noSecrets(value: unknown) {
	const text = typeof value === 'string' ? value : JSON.stringify(value)
	expect(text).not.toContain(DEV_SECRET)
	expect(text).not.toContain(PROD_SECRET)
	expect(text).not.toContain(PLATFORM_KEY)
	expect(text).not.toMatch(/sk_(live|test)_/)
}

function vercelBase() {
	on('GET', /^\/v9\/projects\/[^/]+\/env$/, { envs: [] })
	on(
		'POST',
		/^\/v10\/projects\/[^/]+\/env$/,
		(_u: URL, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body))
			return makeFetchResponse({
				created: { id: `env_${body.key}_${body.target.join('_')}` },
				failed: [],
			})
		},
	)
	on('PATCH', /^\/v9\/projects\/[^/]+\/env\/[^/]+$/, { id: 'env_patched' })
}

beforeEach(() => {
	routes = []
	calls.length = 0
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string | URL, init?: RequestInit) => {
			const url = new URL(String(input))
			const method = init?.method ?? 'GET'
			calls.push({
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method,
				url,
			})
			const route = routes.find(
				(r) => r.method === method && r.match(url),
			)
			if (!route) {
				return makeFetchResponse(
					{ error: `no route ${method} ${url.pathname}` },
					{ status: 599 },
				)
			}
			return route.handler(url, init)
		}),
	)
})

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('tool listing', () => {
	it('exposes the four Clerk tools with descriptions that promise no secrets', () => {
		expect(CLERK_TOOLS.map((t) => t.name)).toEqual([
			'clerk_list_applications',
			'clerk_sync_keys_to_vercel',
			'clerk_setup_production',
			'clerk_check_production_domain',
		])
		expect(CLERK_TOOL_NAMES.has('clerk_setup_production')).toBe(true)
		for (const tool of CLERK_TOOLS) {
			expect(tool.description).toMatch(
				/(never (fetched or )?returned|no secret value is ever returned)/i,
			)
			expect(tool.inputSchema.type).toBe('object')
		}
	})

	it('rejects unknown tools and a missing platform key', async () => {
		await expect(handleClerkTool('clerk_nope', {}, CTX)).rejects.toThrow(
			/Unknown Clerk tool/,
		)
		await expect(
			handleClerkTool(
				'clerk_list_applications',
				{},
				{ platformKey: ' ', vercel: null },
			),
		).rejects.toThrow(/Clerk Platform API key/)
		expect(fetch).not.toHaveBeenCalled()
	})
})

describe('clerk_list_applications', () => {
	it('lists instances with publishable keys and domains, never asking for secrets', async () => {
		on('GET', '/v1/platform/applications', [
			{
				application_id: 'app_1',
				instances: [devInstance(false), prodInstance(false)],
				name: 'Budget',
			},
		])
		on('GET', '/v1/platform/domains', {
			data: [
				{
					...PROD_DOMAIN,
					instance: {
						environment_type: 'production',
						id: 'ins_prod',
					},
				},
				{
					id: 'dmn_dev',
					instance: {
						environment_type: 'development',
						id: 'ins_dev',
					},
					name: 'happy-cat-1.clerk.accounts.dev',
					object: 'domain',
				},
			],
			total_count: 2,
		})
		const result = (await handleClerkTool(
			'clerk_list_applications',
			{},
			{ ...CTX, vercel: null },
		)) as {
			applications: Array<{ instances: Array<Record<string, unknown>> }>
		}
		const [dev, prod] = result.applications[0].instances
		expect(dev).toMatchObject({
			domain: 'happy-cat-1.clerk.accounts.dev',
			environmentType: 'development',
			instanceId: 'ins_dev',
			publishableKey: DEV_PK,
		})
		expect(prod).toMatchObject({
			domain: 'patmac.ca',
			environmentType: 'production',
			publishableKey: PROD_PK,
		})
		const appCall = calls.find(
			(c) => c.url.pathname === '/v1/platform/applications',
		)
		expect(appCall?.url.searchParams.get('include_secret_keys')).toBeNull()
		const domainsCall = calls.find(
			(c) => c.url.pathname === '/v1/platform/domains',
		)
		expect(domainsCall?.url.searchParams.get('include_development')).toBe(
			'true',
		)
		const headers = (vi.mocked(fetch).mock.calls[0][1]?.headers ??
			{}) as Record<string, string>
		expect(headers.Authorization).toBe(`Bearer ${PLATFORM_KEY}`)
		expect(headers['User-Agent']).toBe('patmac-mcp/1.1.0')
		noSecrets(result)
	})
})

describe('clerk_sync_keys_to_vercel', () => {
	it('maps development keys to preview+development and production keys to production with the right types', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		vercelBase()
		const result = (await handleClerkTool(
			'clerk_sync_keys_to_vercel',
			{ applicationId: 'app_1', projectIdOrName: 'budget' },
			CTX,
		)) as {
			entries: Array<Record<string, unknown>>
			summary: Record<string, number>
		}

		const appCall = calls.find(
			(c) => c.url.pathname === '/v1/platform/applications/app_1',
		)
		expect(appCall?.url.searchParams.get('include_secret_keys')).toBe(
			'true',
		)

		const posts = writes().filter((c) => c.method === 'POST')
		expect(
			posts.every((c) => c.url.searchParams.get('upsert') === 'true'),
		).toBe(true)
		expect(
			posts.every((c) => c.url.searchParams.get('teamId') === 'team_1'),
		).toBe(true)
		const bodies = posts.map((c) => c.body as Record<string, unknown>)
		expect(bodies).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
					target: ['preview', 'development'],
					type: 'encrypted',
					value: DEV_PK,
				}),
				expect.objectContaining({
					key: 'CLERK_SECRET_KEY',
					target: ['preview'],
					type: 'sensitive',
					value: DEV_SECRET,
				}),
				expect.objectContaining({
					key: 'CLERK_SECRET_KEY',
					target: ['development'],
					type: 'encrypted',
					value: DEV_SECRET,
				}),
				expect.objectContaining({
					key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
					target: ['production'],
					type: 'encrypted',
					value: PROD_PK,
				}),
				expect.objectContaining({
					key: 'CLERK_SECRET_KEY',
					target: ['production'],
					type: 'sensitive',
					value: PROD_SECRET,
				}),
			]),
		)
		expect(bodies).toHaveLength(5)
		// Sensitive never lands on the development target.
		for (const b of bodies) {
			if (b.type === 'sensitive')
				expect(b.target).not.toContain('development')
		}
		expect(result.summary).toEqual({ created: 5 })
		expect(result.entries.every((e) => !('value' in e))).toBe(true)
		noSecrets(result)
	})

	it('updates matching variables in place and reports variables that mix environments as conflicts', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		vercelBase()
		routes.unshift({
			handler: () =>
				makeFetchResponse({
					envs: [
						{
							id: 'env_sk_dev',
							key: 'CLERK_SECRET_KEY',
							target: ['preview', 'development'],
							type: 'encrypted',
							value: 'old',
						},
						{
							id: 'env_pk_all',
							key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
							target: ['production', 'preview'],
							type: 'plain',
							value: 'pk_old',
						},
						{
							gitBranch: 'feature',
							id: 'env_branch',
							key: 'CLERK_SECRET_KEY',
							target: ['preview'],
							type: 'encrypted',
						},
					],
				}),
			match: (u) => /\/env$/.test(u.pathname),
			method: 'GET',
		})
		const result = (await handleClerkTool(
			'clerk_sync_keys_to_vercel',
			{ applicationId: 'app_1', projectIdOrName: 'budget' },
			CTX,
		)) as { entries: Array<Record<string, unknown>> }

		const patch = writes().find((c) => c.method === 'PATCH')
		expect(patch?.url.pathname).toBe('/v9/projects/budget/env/env_sk_dev')
		expect(patch?.body).toEqual({ type: 'encrypted', value: DEV_SECRET })

		const conflicts = result.entries.filter((e) => e.action === 'conflict')
		expect(conflicts).toHaveLength(2) // the publishable var blocks both groups
		expect(conflicts.every((c) => c.envId === 'env_pk_all')).toBe(true)
		const posted = writes()
			.filter((c) => c.method === 'POST')
			.map((c) => c.body as { key: string; target: string[] })
		// Only the development target of the publishable key was uncovered.
		expect(posted).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
					target: ['development'],
				}),
				expect.objectContaining({
					key: 'CLERK_SECRET_KEY',
					target: ['production'],
				}),
			]),
		)
		expect(posted).toHaveLength(2)
		noSecrets(result)
	})

	it('dryRun writes nothing and never asks Clerk for secret keys', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		vercelBase()
		const result = (await handleClerkTool(
			'clerk_sync_keys_to_vercel',
			{
				applicationId: 'app_1',
				dryRun: true,
				environments: ['production'],
				projectIdOrName: 'budget',
			},
			CTX,
		)) as { entries: Array<Record<string, unknown>>; dryRun: boolean }
		expect(writes()).toHaveLength(0)
		const appCall = calls.find(
			(c) => c.url.pathname === '/v1/platform/applications/app_1',
		)
		expect(appCall?.url.searchParams.get('include_secret_keys')).toBeNull()
		expect(result.dryRun).toBe(true)
		expect(
			result.entries.map((e) => [e.key, e.targets, e.type, e.action]),
		).toEqual([
			[
				'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
				['production'],
				'encrypted',
				'would_create',
			],
			['CLERK_SECRET_KEY', ['production'], 'sensitive', 'would_create'],
		])
	})

	it('redacts secrets echoed back by Vercel and Clerk errors', async () => {
		on('GET', '/v1/platform/applications/app_1', app([prodInstance]))
		on('GET', /\/env$/, { envs: [] })
		on('POST', /\/env$/, () =>
			makeFetchResponse(
				{
					error: {
						message: `bad value ${PROD_SECRET} sk_test_otherLeak99`,
					},
				},
				{ status: 400 },
			),
		)
		const result = await handleClerkTool(
			'clerk_sync_keys_to_vercel',
			{ applicationId: 'app_1', projectIdOrName: 'budget' },
			CTX,
		)
		expect(JSON.stringify(result)).toContain('failed')
		noSecrets(result)

		routes = []
		on('GET', '/v1/platform/applications/app_1', () =>
			makeFetchResponse(
				{
					errors: [
						{
							message: `key ${PLATFORM_KEY} invalid; saw sk_live_somethingElse42`,
						},
					],
				},
				{ status: 401 },
			),
		)
		const error = await handleClerkTool(
			'clerk_sync_keys_to_vercel',
			{ applicationId: 'app_1', projectIdOrName: 'budget' },
			CTX,
		).catch((e: Error) => e)
		expect(error).toBeInstanceOf(Error)
		expect((error as Error).message).toMatch(/HTTP 401/)
		noSecrets((error as Error).message)
	})

	it('needs Vercel credentials', async () => {
		await expect(
			handleClerkTool(
				'clerk_sync_keys_to_vercel',
				{ applicationId: 'app_1', projectIdOrName: 'budget' },
				{ platformKey: PLATFORM_KEY, vercel: null },
			),
		).rejects.toThrow(/Save one on the Connections page/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('refuses an environment the app does not have', async () => {
		on('GET', '/v1/platform/applications/app_1', app([devInstance]))
		await expect(
			handleClerkTool(
				'clerk_sync_keys_to_vercel',
				{
					applicationId: 'app_1',
					environments: ['production'],
					projectIdOrName: 'budget',
				},
				CTX,
			),
		).rejects.toThrow(/no production instance.*clerk_setup_production/)
	})
})

describe('clerk_setup_production', () => {
	function vercelDns(
		existing: Array<Record<string, unknown>>,
		domains = [{ name: 'patmac.ca', serviceType: 'zeit.world' }],
	) {
		on('GET', '/v5/domains', { domains, pagination: { next: null } })
		on('GET', '/v4/domains/patmac.ca/records', {
			pagination: { next: null },
			records: existing,
		})
		on(
			'POST',
			'/v2/domains/patmac.ca/records',
			(_u: URL, init?: RequestInit) =>
				makeFetchResponse({
					uid: `rec_${JSON.parse(String(init?.body)).name}`,
				}),
		)
	}

	it('creates the instance, only the missing DNS records, syncs production keys and starts the DNS check', async () => {
		on('GET', '/v1/platform/applications/app_1', app([devInstance]))
		on('POST', '/v1/platform/applications/app_1/instances', {
			active_domain: PROD_DOMAIN,
			environment_type: 'production',
			id: 'ins_prod',
			object: 'instance',
			publishable_key: PROD_PK,
			secret_key: PROD_SECRET,
		})
		on(
			'POST',
			'/v1/platform/applications/app_1/domains/dmn_prod/dns_check',
			{ ...STATUS, domain_id: 'dmn_prod', last_run_at: 1 },
		)
		vercelDns([
			{
				id: 'rec_acc',
				name: 'accounts',
				type: 'CNAME',
				value: 'accounts.clerk.services.',
			},
			{
				id: 'rec_dkim',
				name: 'clk._domainkey',
				type: 'CNAME',
				value: 'someone-else.example',
			},
			{ id: 'rec_mx', name: '', type: 'MX', value: 'mx.zoho.com' },
		])
		vercelBase()

		const result = (await handleClerkTool(
			'clerk_setup_production',
			{
				applicationId: 'app_1',
				domain: 'PatMac.ca',
				projectIdOrName: 'budget',
			},
			CTX,
		)) as LooseResult

		const create = calls.find((c) => c.url.pathname.endsWith('/instances'))
		expect(create?.body).toEqual({
			clone_instance_id: 'ins_dev',
			domain: 'patmac.ca',
			environment_type: 'production',
		})
		expect(result.instance).toEqual({
			action: 'created',
			clonedFrom: 'ins_dev',
			id: 'ins_prod',
		})

		const dnsPosts = writes().filter(
			(c) => c.url.pathname === '/v2/domains/patmac.ca/records',
		)
		expect(dnsPosts.map((c) => c.body)).toEqual([
			{
				name: 'clerk',
				type: 'CNAME',
				value: 'frontend-api.clerk.services',
			},
			{
				name: 'clkmail',
				type: 'CNAME',
				value: 'mail.abc.clerk.services',
			},
			{
				name: 'clk2._domainkey',
				type: 'CNAME',
				value: 'dkim2.abc.clerk.services',
			},
		])
		expect(result.dns.created.map((r: { name: string }) => r.name)).toEqual(
			['clerk', 'clkmail', 'clk2._domainkey'],
		)
		expect(result.dns.skipped.map((r: { name: string }) => r.name)).toEqual(
			['accounts'],
		)
		expect(result.dns.conflicting).toEqual([
			expect.objectContaining({
				existing: [
					{
						id: 'rec_dkim',
						type: 'CNAME',
						value: 'someone-else.example',
					},
				],
				name: 'clk._domainkey',
			}),
		])
		expect(writes().some((c) => c.method === 'DELETE')).toBe(false)

		const envPosts = writes().filter((c) => /\/env$/.test(c.url.pathname))
		expect(envPosts.map((c) => c.body)).toEqual([
			expect.objectContaining({
				key: 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
				target: ['production'],
				type: 'encrypted',
			}),
			expect.objectContaining({
				key: 'CLERK_SECRET_KEY',
				target: ['production'],
				type: 'sensitive',
				value: PROD_SECRET,
			}),
		])
		// The created instance's keys were used: no second request for secrets.
		expect(
			calls.filter(
				(c) => c.url.searchParams.get('include_secret_keys') === 'true',
			),
		).toHaveLength(0)
		expect(result.keys.synced).toBe(true)

		expect(result.verification).toMatchObject({
			checkTriggered: true,
			overall: 'incomplete',
		})
		expect(result.verification.records).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: 'clerk', state: 'verified' }),
				expect.objectContaining({
					hints: ['No record found'],
					name: 'clkmail',
					state: 'pending',
				}),
			]),
		)
		expect(result.nextSteps.join(' ')).toMatch(
			/clerk_check_production_domain/,
		)
		noSecrets(result)
	})

	it('reuses an existing production instance and does not create another', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		on('GET', '/v1/platform/applications/app_1/domains', {
			data: [PROD_DOMAIN],
			total_count: 1,
		})
		on('POST', /\/dns_check$/, () =>
			makeFetchResponse(
				{ errors: [{ message: 'check running' }] },
				{ status: 409 },
			),
		)
		on(
			'GET',
			'/v1/platform/applications/app_1/domains/dmn_prod/status',
			STATUS,
		)
		vercelDns(
			DNS_TARGETS.map((t, i) => ({
				id: `r${i}`,
				name: t.host.replace('.patmac.ca', ''),
				type: 'CNAME',
				value: t.value,
			})),
		)
		vercelBase()

		const result = (await handleClerkTool(
			'clerk_setup_production',
			{
				applicationId: 'app_1',
				domain: 'patmac.ca',
				projectIdOrName: 'budget',
			},
			CTX,
		)) as LooseResult
		expect(calls.some((c) => c.url.pathname.endsWith('/instances'))).toBe(
			false,
		)
		expect(result.instance).toEqual({ action: 'reused', id: 'ins_prod' })
		expect(result.dns.created).toEqual([])
		expect(result.dns.skipped).toHaveLength(5)
		expect(
			calls.find(
				(c) => c.url.searchParams.get('include_secret_keys') === 'true',
			),
		).toBeTruthy()
		expect(result.verification.checkTriggered).toBe(false)
		noSecrets(result)
	})

	it('refuses, without writing, when the existing production instance is on another domain', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		on('GET', '/v1/platform/applications/app_1/domains', {
			data: [PROD_DOMAIN],
			total_count: 1,
		})
		await expect(
			handleClerkTool(
				'clerk_setup_production',
				{
					applicationId: 'app_1',
					domain: 'budget.patmac.ca',
					projectIdOrName: 'budget',
				},
				CTX,
			),
		).rejects.toThrow(
			/already has a production instance.*Nothing was changed/,
		)
		expect(writes()).toHaveLength(0)
	})

	it('returns the records to add by hand when the domain is not on Vercel', async () => {
		on('GET', '/v1/platform/applications/app_1', app([devInstance]))
		on('POST', '/v1/platform/applications/app_1/instances', {
			active_domain: {
				...PROD_DOMAIN,
				dns_targets: DNS_TARGETS.map((t) => ({
					...t,
					host: t.host.replace('patmac.ca', 'example.org'),
				})),
				name: 'example.org',
			},
			id: 'ins_prod',
			publishable_key: PROD_PK,
			secret_key: PROD_SECRET,
		})
		on('POST', /\/dns_check$/, STATUS)
		on('GET', '/v5/domains', {
			domains: [{ name: 'patmac.ca' }],
			pagination: { next: null },
		})
		vercelBase()

		const result = (await handleClerkTool(
			'clerk_setup_production',
			{
				applicationId: 'app_1',
				domain: 'example.org',
				projectIdOrName: 'site',
				syncKeys: false,
			},
			CTX,
		)) as LooseResult
		expect(result.dns.onVercel).toBe(false)
		expect(result.dns.manualRecords).toHaveLength(5)
		expect(result.dns.manualRecords[0]).toMatchObject({
			host: 'clerk.example.org',
			type: 'CNAME',
			value: 'frontend-api.clerk.services',
		})
		expect(calls.some((c) => c.url.pathname.includes('/records'))).toBe(
			false,
		)
		expect(calls.some((c) => /\/env/.test(c.url.pathname))).toBe(false)
		expect(result.nextSteps.join(' ')).toMatch(/not on your Vercel account/)
		noSecrets(result)
	})

	it('dryRun reads but never creates, writes or checks', async () => {
		on('GET', '/v1/platform/applications/app_1', app([devInstance]))
		vercelDns([])
		vercelBase()
		const result = (await handleClerkTool(
			'clerk_setup_production',
			{
				applicationId: 'app_1',
				domain: 'patmac.ca',
				dryRun: true,
				projectIdOrName: 'budget',
			},
			CTX,
		)) as LooseResult
		expect(writes()).toHaveLength(0)
		expect(
			calls.some(
				(c) => c.url.searchParams.get('include_secret_keys') === 'true',
			),
		).toBe(false)
		expect(result.instance).toEqual({
			action: 'would_create',
			clonedFrom: 'ins_dev',
			id: null,
		})
		expect(result.dns.recordsKnown).toBe(false)
		expect(
			result.keys.entries.map((e: { action: string }) => e.action),
		).toEqual(['would_create', 'would_create'])
	})

	it('needs Vercel credentials and validates the domain', async () => {
		await expect(
			handleClerkTool(
				'clerk_setup_production',
				{
					applicationId: 'app_1',
					domain: 'patmac.ca',
					projectIdOrName: 'budget',
				},
				{ platformKey: PLATFORM_KEY, vercel: null },
			),
		).rejects.toThrow(/no Vercel token is saved/)
		await expect(
			handleClerkTool(
				'clerk_setup_production',
				{
					applicationId: 'app_1',
					domain: 'https://patmac.ca/x',
					projectIdOrName: 'budget',
				},
				CTX,
			),
		).rejects.toThrow(/Invalid input: domain/)
		expect(fetch).not.toHaveBeenCalled()
	})
})

describe('clerk_check_production_domain', () => {
	it('triggers the DNS check on the primary domain and summarizes the status', async () => {
		on(
			'GET',
			'/v1/platform/applications/app_1',
			app([devInstance, prodInstance]),
		)
		on('GET', '/v1/platform/applications/app_1/domains', {
			data: [
				{
					...PROD_DOMAIN,
					id: 'dmn_sat',
					is_satellite: true,
					name: 'other.ca',
				},
				PROD_DOMAIN,
			],
			total_count: 2,
		})
		on(
			'POST',
			'/v1/platform/applications/app_1/domains/dmn_prod/dns_check',
			{ ...STATUS, domain_id: 'dmn_prod', last_run_at: 42 },
		)
		const result = (await handleClerkTool(
			'clerk_check_production_domain',
			{ applicationId: 'app_1' },
			{ ...CTX, vercel: null },
		)) as LooseResult
		expect(result).toMatchObject({
			checkTriggered: true,
			dnsStatus: 'in_progress',
			domain: 'patmac.ca',
			instanceId: 'ins_prod',
			lastRunAt: 42,
			overall: 'incomplete',
		})
		expect(result.ssl).toEqual({
			hints: [],
			required: true,
			status: 'not_started',
		})
		expect(result.records).toHaveLength(2)
		expect(result.nextStep).toMatch(/call this again/)
		expect(writes().map((c) => c.url.pathname)).toEqual([
			'/v1/platform/applications/app_1/domains/dmn_prod/dns_check',
		])
	})

	it('explains when there is no production instance', async () => {
		on('GET', '/v1/platform/applications/app_1', app([devInstance]))
		await expect(
			handleClerkTool(
				'clerk_check_production_domain',
				{ applicationId: 'app_1' },
				CTX,
			),
		).rejects.toThrow(/no production instance yet/)
	})
})

describe('helpers', () => {
	it('planEnvWrites splits development secrets by storage type', () => {
		const plan = planEnvWrites(
			[{ environment: 'development', instanceId: 'ins_dev' }],
			{ publishable: 'PK', secret: 'SK' },
			[],
		)
		expect(plan.map((p) => [p.key, p.targets, p.type])).toEqual([
			['PK', ['preview', 'development'], 'encrypted'],
			['SK', ['preview'], 'sensitive'],
			['SK', ['development'], 'encrypted'],
		])
	})

	it('redactClerkSecrets scrubs known values and secret-key shapes', () => {
		expect(
			redactClerkSecrets('a sk_live_ABC-123 b secretvalue', [
				'secretvalue',
			]),
		).toBe('a [REDACTED] b [REDACTED]')
	})
})
