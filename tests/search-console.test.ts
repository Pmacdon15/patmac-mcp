import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	defaultRange,
	handleSearchConsoleTool,
	resetSearchConsoleTokenCache,
	SEARCH_CONSOLE_TOOL_NAMES,
	SEARCH_CONSOLE_TOOLS,
} from '../lib/search-console'
import { makeFetchResponse } from './helpers'

const SITE = 'sc-domain:patmac.ca'

function tokenResponse(
	overrides: Record<string, unknown> = {},
	status = 200,
): Response {
	return makeFetchResponse(
		{
			access_token: 'ya29.access',
			expires_in: 3599,
			scope: 'https://www.googleapis.com/auth/webmasters.readonly',
			token_type: 'Bearer',
			...overrides,
		},
		{ status },
	)
}

function callInit(index: number): RequestInit {
	return vi.mocked(fetch).mock.calls[index][1] ?? {}
}

describe('lib/search-console', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		process.env.GOOGLE_CLIENT_ID = 'client-id.apps.googleusercontent.com'
		process.env.GOOGLE_CLIENT_SECRET = 'client-secret'
		process.env.GOOGLE_REFRESH_TOKEN = '1//refresh'
		resetSearchConsoleTokenCache()
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	it('exposes four read-only search_console_* tools', () => {
		expect(SEARCH_CONSOLE_TOOLS.map((t) => t.name)).toEqual([
			'search_console_list_sites',
			'search_console_search_analytics',
			'search_console_inspect_url',
			'search_console_list_sitemaps',
		])
		for (const tool of SEARCH_CONSOLE_TOOLS) {
			expect(tool.annotations.readOnlyHint).toBe(true)
			expect(SEARCH_CONSOLE_TOOL_NAMES.has(tool.name)).toBe(true)
		}
	})

	it('names the missing env vars and calls nothing', async () => {
		delete process.env.GOOGLE_CLIENT_SECRET
		delete process.env.GOOGLE_REFRESH_TOKEN
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(
			/not configured: set GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN/,
		)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('trades the refresh token for an access token, caches it, and lists sites sorted', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(
				makeFetchResponse({
					siteEntry: [
						{
							siteUrl: 'sc-domain:zeta.ca',
							permissionLevel: 'siteOwner',
						},
						{ siteUrl: SITE, permissionLevel: 'siteOwner' },
					],
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({}))

		const first = await handleSearchConsoleTool(
			'search_console_list_sites',
			{},
		)
		expect(first).toEqual({
			count: 2,
			sites: [
				{ siteUrl: SITE, permissionLevel: 'siteOwner' },
				{ siteUrl: 'sc-domain:zeta.ca', permissionLevel: 'siteOwner' },
			],
		})

		expect(fetchMock.mock.calls[0][0]).toBe(
			'https://oauth2.googleapis.com/token',
		)
		const tokenBody = new URLSearchParams(String(callInit(0).body))
		expect(Object.fromEntries(tokenBody)).toEqual({
			grant_type: 'refresh_token',
			client_id: 'client-id.apps.googleusercontent.com',
			client_secret: 'client-secret',
			refresh_token: '1//refresh',
		})
		expect(fetchMock.mock.calls[1][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites',
		)
		expect(callInit(1).method).toBe('GET')
		expect(
			(callInit(1).headers as Record<string, string>).Authorization,
		).toBe('Bearer ya29.access')

		// Second call reuses the cached access token: no second token exchange.
		const second = await handleSearchConsoleTool(
			'search_console_list_sites',
			{},
		)
		expect(second).toEqual({ count: 0, sites: [] })
		expect(fetchMock).toHaveBeenCalledTimes(3)
	})

	it('explains refused credentials and a token without the Search Console scope', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{ access_token: undefined, error: 'invalid_grant' },
				400,
			),
		)
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/refused GOOGLE_REFRESH_TOKEN/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{ access_token: undefined, error: 'invalid_client' },
				401,
			),
		)
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/refused GOOGLE_CLIENT_ID/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse(
				{
					access_token: undefined,
					error: 'unauthorized_client',
					error_description: 'Unauthorized',
				},
				400,
			),
		)
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/token exchange failed \(HTTP 400\): Unauthorized/)

		fetchMock.mockResolvedValueOnce(
			makeFetchResponse('oops', {
				status: 500,
				statusText: 'Server Error',
			}),
		)
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/HTTP 500\): Server Error/)

		fetchMock.mockResolvedValueOnce(
			tokenResponse({ scope: 'openid email' }),
		)
		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/no Search Console scope/)
	})

	it('runs search analytics with defaults, dimensions and filters', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
			makeFetchResponse({
				responseAggregationType: 'byProperty',
				rows: [
					{
						keys: ['dot checks', 'https://patmac.ca/'],
						clicks: 3,
						impressions: 40,
						ctr: 0.075,
						position: 4.26,
					},
					{
						clicks: 1,
						impressions: 10,
						ctr: 0.1,
						position: 9,
					},
				],
			}),
		)

		const result = (await handleSearchConsoleTool(
			'search_console_search_analytics',
			{
				siteUrl: SITE,
				endDate: '2026-12-18',
				dimensions: ['query', 'page'],
				filters: [
					{
						dimension: 'page',
						operator: 'contains',
						expression: '/',
					},
					{ dimension: 'country', expression: 'can' },
				],
				dataState: 'all',
				rowLimit: 2,
			},
		)) as Record<string, unknown>

		expect(fetchMock.mock.calls[1][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/searchAnalytics/query',
		)
		expect(callInit(1).method).toBe('POST')
		expect(JSON.parse(String(callInit(1).body))).toEqual({
			startDate: '2026-11-21',
			endDate: '2026-12-18',
			dimensions: ['query', 'page'],
			type: 'web',
			dataState: 'all',
			dimensionFilterGroups: [
				{
					groupType: 'and',
					filters: [
						{
							dimension: 'page',
							operator: 'contains',
							expression: '/',
						},
						{
							dimension: 'country',
							operator: 'equals',
							expression: 'can',
						},
					],
				},
			],
			rowLimit: 2,
			startRow: 0,
		})
		expect(result).toMatchObject({
			siteUrl: SITE,
			startDate: '2026-11-21',
			endDate: '2026-12-18',
			rowCount: 2,
			mayHaveMoreRows: true,
			totals: { clicks: 4, impressions: 50 },
			responseAggregationType: 'byProperty',
		})
		expect((result.rows as unknown[])[0]).toEqual({
			query: 'dot checks',
			page: 'https://patmac.ca/',
			clicks: 3,
			impressions: 40,
			ctr: 7.5,
			position: 4.3,
		})
	})

	it('uses the 28 days ending yesterday when no dates are given', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(makeFetchResponse({}))

		const result = (await handleSearchConsoleTool(
			'search_console_search_analytics',
			{ siteUrl: SITE, startDate: '2026-12-01', type: 'image' },
		)) as Record<string, unknown>

		const body = JSON.parse(String(callInit(1).body))
		expect(body.startDate).toBe('2026-12-01')
		expect(body.endDate).toBe(defaultRange().endDate)
		expect(body.type).toBe('image')
		expect(body.dimensionFilterGroups).toBeUndefined()
		expect(result).toMatchObject({
			rowCount: 0,
			mayHaveMoreRows: false,
			responseAggregationType: null,
		})

		expect(defaultRange(new Date('2026-12-19T12:00:00Z'))).toEqual({
			startDate: '2026-11-21',
			endDate: '2026-12-18',
		})
	})

	it('rejects bad search analytics input before calling Google', async () => {
		const bad: Array<[Record<string, unknown>, RegExp]> = [
			[{}, /siteUrl/],
			[{ siteUrl: SITE, endDate: '12/18/2026' }, /YYYY-MM-DD/],
			[{ siteUrl: SITE, dimensions: 'query' }, /at most 4/],
			[{ siteUrl: SITE, dimensions: ['nope'] }, /dimensions\[0\]/],
			[{ siteUrl: SITE, filters: {} }, /at most 10/],
			[{ siteUrl: SITE, filters: [{ expression: 'x' }] }, /dimension/],
			[
				{
					siteUrl: SITE,
					filters: [
						{
							dimension: 'page',
							operator: 'like',
							expression: 'x',
						},
					],
				},
				/operator/,
			],
			[{ siteUrl: SITE, filters: [{ dimension: 'page' }] }, /expression/],
			[{ siteUrl: SITE, rowLimit: 0 }, /rowLimit/],
			[{ siteUrl: SITE, rowLimit: 1.5 }, /rowLimit/],
			[{ siteUrl: SITE, type: 'audio' }, /type/],
			[{ siteUrl: 'x'.repeat(2049) }, /longer than/],
		]
		for (const [args, message] of bad) {
			await expect(
				handleSearchConsoleTool(
					'search_console_search_analytics',
					args,
				),
			).rejects.toThrow(message)
		}
		expect(fetch).not.toHaveBeenCalled()
	})

	it('inspects a URL and lists sitemaps', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(
				makeFetchResponse({
					inspectionResult: {
						indexStatusResult: { verdict: 'PASS' },
					},
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({}))
			.mockResolvedValueOnce(
				makeFetchResponse({
					sitemap: [{ path: 'https://patmac.ca/sitemap.xml' }],
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({}))

		const inspected = await handleSearchConsoleTool(
			'search_console_inspect_url',
			{ siteUrl: SITE, url: 'https://patmac.ca/', languageCode: 'en-US' },
		)
		expect(inspected).toEqual({
			url: 'https://patmac.ca/',
			siteUrl: SITE,
			inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
		})
		expect(fetchMock.mock.calls[1][0]).toBe(
			'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
		)
		expect(JSON.parse(String(callInit(1).body))).toEqual({
			inspectionUrl: 'https://patmac.ca/',
			siteUrl: SITE,
			languageCode: 'en-US',
		})

		const empty = await handleSearchConsoleTool(
			'search_console_inspect_url',
			{ siteUrl: SITE, url: 'http://patmac.ca/x' },
		)
		expect(empty).toMatchObject({ inspectionResult: {} })

		const sitemaps = await handleSearchConsoleTool(
			'search_console_list_sitemaps',
			{ siteUrl: SITE, sitemapIndex: 'https://patmac.ca/sitemap.xml' },
		)
		expect(sitemaps).toEqual({
			siteUrl: SITE,
			count: 1,
			sitemaps: [{ path: 'https://patmac.ca/sitemap.xml' }],
		})
		expect(fetchMock.mock.calls[3][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/sitemaps?sitemapIndex=https%3A%2F%2Fpatmac.ca%2Fsitemap.xml',
		)

		const none = await handleSearchConsoleTool(
			'search_console_list_sitemaps',
			{ siteUrl: SITE, sitemapIndex: '' },
		)
		expect(none).toEqual({ siteUrl: SITE, count: 0, sitemaps: [] })
		expect(fetchMock.mock.calls[4][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/sitemaps',
		)
	})

	it('rejects bad URLs and unknown tools', async () => {
		await expect(
			handleSearchConsoleTool('search_console_inspect_url', {
				siteUrl: SITE,
				url: 'not a url',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(
			handleSearchConsoleTool('search_console_inspect_url', {
				siteUrl: SITE,
				url: 'ftp://patmac.ca/',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(
			handleSearchConsoleTool('search_console_list_sitemaps', {
				siteUrl: SITE,
				sitemapIndex: 'javascript:alert(1)',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(
			handleSearchConsoleTool('search_console_delete_site', {}),
		).rejects.toThrow(/Unknown Search Console tool/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('explains Google API errors and drops the cached token on 401', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse({ expires_in: undefined }))
			.mockResolvedValueOnce(
				makeFetchResponse(
					{
						error: {
							message: 'User does not have sufficient permission',
						},
					},
					{ status: 403 },
				),
			)
			.mockResolvedValueOnce(
				makeFetchResponse('nope', {
					status: 401,
					statusText: 'Unauthorized',
				}),
			)
			.mockResolvedValueOnce(
				tokenResponse({ access_token: 'ya29.fresh' }),
			)
			.mockResolvedValueOnce(makeFetchResponse({}))

		await expect(
			handleSearchConsoleTool('search_console_list_sitemaps', {
				siteUrl: SITE,
			}),
		).rejects.toThrow(
			/HTTP 403: User does not have sufficient permission\. Check the siteUrl/,
		)

		await expect(
			handleSearchConsoleTool('search_console_list_sites', {}),
		).rejects.toThrow(/HTTP 401: Unauthorized\.$/)

		await handleSearchConsoleTool('search_console_list_sites', {})
		expect(fetchMock.mock.calls[3][0]).toBe(
			'https://oauth2.googleapis.com/token',
		)
		expect(
			(callInit(4).headers as Record<string, string>).Authorization,
		).toBe('Bearer ya29.fresh')
	})

	it("uses a subscriber's access token instead of the owner's credentials", async () => {
		delete process.env.GOOGLE_CLIENT_ID
		delete process.env.GOOGLE_CLIENT_SECRET
		delete process.env.GOOGLE_REFRESH_TOKEN
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(
				makeFetchResponse({
					siteEntry: [
						{
							siteUrl: 'sc-domain:b.ca',
							permissionLevel: 'siteOwner',
						},
					],
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({ rows: [] }))
			.mockResolvedValueOnce(makeFetchResponse({ inspectionResult: {} }))
			.mockResolvedValueOnce(makeFetchResponse({ sitemap: [] }))

		const ctx = { accessToken: 'ya29.subscriber' }
		expect(
			await handleSearchConsoleTool('search_console_list_sites', {}, ctx),
		).toMatchObject({ count: 1 })
		await handleSearchConsoleTool(
			'search_console_search_analytics',
			{ siteUrl: SITE },
			ctx,
		)
		await handleSearchConsoleTool(
			'search_console_inspect_url',
			{ siteUrl: SITE, url: 'https://patmac.ca/' },
			ctx,
		)
		await handleSearchConsoleTool(
			'search_console_list_sitemaps',
			{ siteUrl: SITE },
			ctx,
		)

		expect(fetchMock).toHaveBeenCalledTimes(4)
		for (let i = 0; i < 4; i++) {
			expect(String(fetchMock.mock.calls[i][0])).toContain(
				'searchconsole.googleapis.com',
			)
			expect(
				(callInit(i).headers as Record<string, string>).Authorization,
			).toBe('Bearer ya29.subscriber')
		}
	})

	it("explains a refused subscriber token and keeps the owner's cached token", async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(tokenResponse())
			.mockResolvedValueOnce(makeFetchResponse({ siteEntry: [] }))
			.mockResolvedValueOnce(
				makeFetchResponse('nope', {
					status: 401,
					statusText: 'Unauthorized',
				}),
			)
			.mockResolvedValueOnce(makeFetchResponse({ siteEntry: [] }))

		await handleSearchConsoleTool('search_console_list_sites', {})
		await expect(
			handleSearchConsoleTool(
				'search_console_list_sites',
				{},
				{ accessToken: 'ya29.revoked' },
			),
		).rejects.toThrow(
			/HTTP 401: Unauthorized\. Google refused your connected Google account/,
		)
		await handleSearchConsoleTool('search_console_list_sites', {})

		// The owner's cached token survives: no second token exchange.
		expect(fetchMock).toHaveBeenCalledTimes(4)
		expect(
			(callInit(3).headers as Record<string, string>).Authorization,
		).toBe('Bearer ya29.access')
	})
})
