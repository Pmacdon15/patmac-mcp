import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	handleVercelTool,
	VERCEL_TOOLS,
	type VercelCredentials,
} from '../lib/vercel'
import { makeFetchResponse } from './helpers'

const CREDS: VercelCredentials = {
	token: 'vcp_test_token',
	teamId: 'team_default',
}

function callVercel(
	name: string,
	args: Record<string, unknown>,
	creds: VercelCredentials = CREDS,
) {
	return handleVercelTool(name, args, creds)
}

describe('lib/vercel', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('exposes all 20 Vercel tools', () => {
		expect(VERCEL_TOOLS).toHaveLength(20)
	})

	it('refuses a call without a saved token and calls nothing', async () => {
		await expect(
			callVercel(
				'vercel_list_projects',
				{},
				{ token: '  ', teamId: null },
			),
		).rejects.toThrow(/Save one on the Connections page/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('never reads VERCEL_TOKEN or VERCEL_TEAM_ID from the environment', async () => {
		vi.stubEnv('VERCEL_TOKEN', 'env_token_should_not_be_used')
		vi.stubEnv('VERCEL_TEAM_ID', 'team_env')
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse({ projects: [] }),
		)
		await callVercel(
			'vercel_list_projects',
			{},
			{ token: 'user_token', teamId: null },
		)
		const [url, init] = vi.mocked(fetch).mock.calls[0]
		expect(new URL(String(url)).searchParams.get('teamId')).toBeNull()
		const headers = (init?.headers ?? {}) as Record<string, string>
		expect(headers.Authorization).toBe('Bearer user_token')
		vi.unstubAllEnvs()
	})

	it('handles project tools (list, get, create, edit) and teamId resolution', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					projects: [
						{
							id: 'prj_1',
							name: 'patmac-mcp',
							framework: null,
							updatedAt: 100,
							latestDeployments: [
								{ url: 'patmac-mcp.vercel.app' },
							],
						},
					],
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({ id: 'prj_1', name: 'patmac-mcp' }),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({ id: 'prj_2', name: 'new-app' }),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					id: 'prj_2',
					name: 'new-app',
					nodeVersion: '22.x',
				}),
			)

		const list = (await callVercel('vercel_list_projects', {
			search: 'patmac',
			limit: 5,
		})) as { projects: Array<{ latestDeploymentUrl: string }> }
		expect(list.projects[0].latestDeploymentUrl).toBe(
			'https://patmac-mcp.vercel.app',
		)
		expect(String(fetchMock.mock.calls[0][0])).toContain(
			'teamId=team_default',
		)

		await callVercel('vercel_get_project', {
			projectIdOrName: 'patmac-mcp',
			teamId: 'team_override',
		})
		expect(String(fetchMock.mock.calls[1][0])).toContain(
			'teamId=team_override',
		)

		await callVercel('vercel_create_project', {
			name: 'new-app',
			gitRepository: { type: 'github', repo: 'Pmacdon15/new-app' },
		})
		expect(fetchMock.mock.calls[2][1]?.method).toBe('POST')

		const edited = await callVercel('vercel_edit_project', {
			projectIdOrName: 'new-app',
			nodeVersion: '22.x',
		})
		expect(edited).toMatchObject({ nodeVersion: '22.x' })
	})

	it('strictly strips secret values on env var list/add/edit and never sends decrypt=true', async () => {
		const fetchMock = vi.mocked(fetch)
		const leakedSecret = 'super-sensitive-db-password'

		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					envs: [
						{
							id: 'env_1',
							key: 'DB_PASS',
							type: 'sensitive',
							target: ['production'],
							value: leakedSecret,
							vsmValue: leakedSecret,
							legacyValue: leakedSecret,
							comment: 'prod db',
							updatedAt: 123,
						},
					],
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					id: 'env_2',
					key: 'API_KEY',
					type: 'encrypted',
					target: ['production'],
					value: leakedSecret,
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					id: 'env_2',
					key: 'API_KEY',
					type: 'encrypted',
					target: ['production'],
					value: leakedSecret,
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({ id: 'env_2' }))

		const listed = await callVercel('vercel_list_env_vars', {
			projectIdOrName: 'patmac-mcp',
		})
		expect(String(fetchMock.mock.calls[0][0])).not.toContain('decrypt=true')
		expect(JSON.stringify(listed)).not.toContain(leakedSecret)
		expect(JSON.stringify(listed)).not.toContain('vsmValue')
		expect(JSON.stringify(listed)).not.toContain('legacyValue')

		const added = await callVercel('vercel_add_env_var', {
			projectIdOrName: 'patmac-mcp',
			key: 'API_KEY',
			value: leakedSecret,
			type: 'encrypted',
			target: ['production'],
			upsert: true,
		})
		expect(String(fetchMock.mock.calls[1][0])).toContain('upsert=true')
		expect(JSON.stringify(added)).not.toContain(leakedSecret)

		const edited = await callVercel('vercel_edit_env_var', {
			projectIdOrName: 'patmac-mcp',
			envId: 'env_2',
			value: leakedSecret,
		})
		expect(JSON.stringify(edited)).not.toContain(leakedSecret)

		const deleted = await callVercel('vercel_delete_env_var', {
			projectIdOrName: 'patmac-mcp',
			envId: 'env_2',
		})
		expect(deleted).toEqual({ deleted: true, id: 'env_2' })
	})

	it('redacts secret values from API error messages on env var failures', async () => {
		const secretVal = 'my-ultra-secret-value'
		vi.mocked(fetch).mockResolvedValueOnce(
			makeFetchResponse(`Invalid value: ${secretVal}`, { status: 400 }),
		)

		await expect(
			callVercel('vercel_add_env_var', {
				projectIdOrName: 'patmac-mcp',
				key: 'TOKEN',
				value: secretVal,
				type: 'sensitive',
				target: ['production'],
			}),
		).rejects.toThrow(/\[REDACTED\]/)
	})

	it('handles project domain tools (list, add, remove, verify)', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({ domains: [{ name: 'gh-mcp.patmac.ca' }] }),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({ name: 'gh-mcp.patmac.ca', verified: true }),
			)
			.mockResolvedValueOnce(makeFetchResponse({}))
			.mockResolvedValueOnce(
				makeFetchResponse({ name: 'gh-mcp.patmac.ca', verified: true }),
			)

		await callVercel('vercel_list_project_domains', {
			projectIdOrName: 'patmac-mcp',
		})
		await callVercel('vercel_add_project_domain', {
			projectIdOrName: 'patmac-mcp',
			name: 'gh-mcp.patmac.ca',
		})
		const removed = await callVercel('vercel_remove_project_domain', {
			projectIdOrName: 'patmac-mcp',
			domain: 'gh-mcp.patmac.ca',
		})
		expect(removed).toEqual({ removed: true, domain: 'gh-mcp.patmac.ca' })
		await callVercel('vercel_verify_project_domain', {
			projectIdOrName: 'patmac-mcp',
			domain: 'gh-mcp.patmac.ca',
		})
	})

	it('handles team domains and DNS record tools (list, records, create, delete)', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					domains: [
						{
							name: 'patmac.ca',
							verified: true,
							serviceType: 'zeit.world',
						},
					],
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					records: [{ id: 'rec_1', name: 'gh-mcp' }],
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({ uid: 'rec_2' }))
			.mockResolvedValueOnce(makeFetchResponse({}))

		const domains = (await callVercel('vercel_list_domains', {})) as {
			domains: Array<{ name: string }>
		}
		expect(domains.domains[0].name).toBe('patmac.ca')

		await callVercel('vercel_list_dns_records', {
			domain: 'patmac.ca',
		})
		await callVercel('vercel_create_dns_record', {
			domain: 'patmac.ca',
			name: 'gh-mcp',
			type: 'cname',
			value: 'cname.vercel-dns.com',
			ttl: 60,
		})
		const deleted = await callVercel('vercel_delete_dns_record', {
			domain: 'patmac.ca',
			recordId: 'rec_2',
		})
		expect(deleted).toEqual({ deleted: true, recordId: 'rec_2' })
	})

	it('handles deployment tools and caps deployment logs cleanly', async () => {
		const fetchMock = vi.mocked(fetch)
		const manyEvents = Array.from({ length: 150 }, (_, i) => ({
			type: 'stdout',
			payload: { text: `log line ${i}` },
		}))

		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					deployments: [
						{
							uid: 'dpl_1',
							name: 'patmac-mcp',
							url: 'patmac-mcp.vercel.app',
						},
					],
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					id: 'dpl_1',
					name: 'patmac-mcp',
					url: 'patmac-mcp.vercel.app',
				}),
			)
			.mockResolvedValueOnce(
				makeFetchResponse({
					id: 'dpl_2',
					name: 'patmac-mcp',
					url: 'patmac-mcp-2.vercel.app',
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse(manyEvents))

		const list = (await callVercel('vercel_list_deployments', {
			projectId: 'prj_1',
			target: 'production',
		})) as { deployments: Array<{ url: string }> }
		expect(list.deployments[0].url).toBe('https://patmac-mcp.vercel.app')

		await callVercel('vercel_get_deployment', { idOrUrl: 'dpl_1' })
		await callVercel('vercel_trigger_redeploy', {
			name: 'patmac-mcp',
			deploymentId: 'dpl_1',
			target: 'production',
		})

		const logs = (await callVercel('vercel_get_deployment_logs', {
			idOrUrl: 'dpl_1',
			limit: 200,
		})) as {
			totalEvents: number
			returnedEvents: number
			truncated: boolean
			logs: string
		}

		expect(logs.totalEvents).toBe(150)
		expect(logs.returnedEvents).toBe(120)
		expect(logs.truncated).toBe(true)
		expect(logs.logs).toContain('log line 149')
	})

	it("uses the user's token and saved team", async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(makeFetchResponse({ projects: [] }))
			.mockResolvedValueOnce(makeFetchResponse({ projects: [] }))
			.mockResolvedValueOnce(makeFetchResponse({ projects: [] }))
			.mockResolvedValueOnce(
				makeFetchResponse('bad sub_token_value here', { status: 400 }),
			)

		const creds = { token: 'sub_token_value', teamId: 'team_sub' }
		await callVercel('vercel_list_projects', {}, creds)
		await callVercel(
			'vercel_list_projects',
			{ teamId: 'team_other' },
			creds,
		)
		await callVercel(
			'vercel_list_projects',
			{},
			{ token: 'sub_token_value', teamId: null },
		)
		await expect(
			callVercel('vercel_list_projects', {}, creds),
		).rejects.toThrow('Vercel API HTTP 400: bad [REDACTED] here')

		const teams = fetchMock.mock.calls.map(([url]) =>
			new URL(String(url)).searchParams.get('teamId'),
		)
		expect(teams).toEqual(['team_sub', 'team_other', null, 'team_sub'])
		for (const [, init] of fetchMock.mock.calls) {
			expect(
				(init?.headers as Record<string, string> | undefined)
					?.Authorization,
			).toBe('Bearer sub_token_value')
		}
	})
})
