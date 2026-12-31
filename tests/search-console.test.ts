import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	defaultRange,
	handleSearchConsoleTool,
	SEARCH_CONSOLE_TOOL_NAMES,
	SEARCH_CONSOLE_TOOLS,
	type SearchConsoleContext,
} from '../lib/search-console'
import { makeFetchResponse } from './helpers'

const SITE = 'sc-domain:patmac.ca'
const CTX: SearchConsoleContext = { accessToken: 'ya29.access' }

function callSc(
	name: string,
	args: Record<string, unknown>,
	ctx: SearchConsoleContext = CTX,
) {
	return handleSearchConsoleTool(name, args, ctx)
}

function callInit(index: number): RequestInit {
	return vi.mocked(fetch).mock.calls[index][1] ?? {}
}

describe('lib/search-console', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.unstubAllEnvs()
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

	it("lists sites sorted with the user's access token", async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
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

		const first = await callSc('search_console_list_sites', {})
		expect(first).toEqual({
			count: 2,
			sites: [
				{ siteUrl: SITE, permissionLevel: 'siteOwner' },
				{ siteUrl: 'sc-domain:zeta.ca', permissionLevel: 'siteOwner' },
			],
		})

		expect(fetchMock.mock.calls[0][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites',
		)
		expect(callInit(0).method).toBe('GET')
		expect(
			(callInit(0).headers as Record<string, string>).Authorization,
		).toBe('Bearer ya29.access')

		const second = await callSc('search_console_list_sites', {})
		expect(second).toEqual({ count: 0, sites: [] })
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('runs search analytics with defaults, dimensions and filters', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(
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

		const result = (await callSc('search_console_search_analytics', {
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
		})) as Record<string, unknown>

		expect(fetchMock.mock.calls[0][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/searchAnalytics/query',
		)
		expect(callInit(0).method).toBe('POST')
		expect(JSON.parse(String(callInit(0).body))).toEqual({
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
		fetchMock.mockResolvedValueOnce(makeFetchResponse({}))

		const result = (await callSc('search_console_search_analytics', {
			siteUrl: SITE,
			startDate: '2026-12-01',
			type: 'image',
		})) as Record<string, unknown>

		const body = JSON.parse(String(callInit(0).body))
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
				callSc('search_console_search_analytics', args),
			).rejects.toThrow(message)
		}
		expect(fetch).not.toHaveBeenCalled()
	})

	it('inspects a URL and lists sitemaps', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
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

		const inspected = await callSc('search_console_inspect_url', {
			siteUrl: SITE,
			url: 'https://patmac.ca/',
			languageCode: 'en-US',
		})
		expect(inspected).toEqual({
			url: 'https://patmac.ca/',
			siteUrl: SITE,
			inspectionResult: { indexStatusResult: { verdict: 'PASS' } },
		})
		expect(fetchMock.mock.calls[0][0]).toBe(
			'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
		)
		expect(JSON.parse(String(callInit(0).body))).toEqual({
			inspectionUrl: 'https://patmac.ca/',
			siteUrl: SITE,
			languageCode: 'en-US',
		})

		const empty = await callSc('search_console_inspect_url', {
			siteUrl: SITE,
			url: 'http://patmac.ca/x',
		})
		expect(empty).toMatchObject({ inspectionResult: {} })

		const sitemaps = await callSc('search_console_list_sitemaps', {
			siteUrl: SITE,
			sitemapIndex: 'https://patmac.ca/sitemap.xml',
		})
		expect(sitemaps).toEqual({
			siteUrl: SITE,
			count: 1,
			sitemaps: [{ path: 'https://patmac.ca/sitemap.xml' }],
		})
		expect(fetchMock.mock.calls[2][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/sitemaps?sitemapIndex=https%3A%2F%2Fpatmac.ca%2Fsitemap.xml',
		)

		const none = await callSc('search_console_list_sitemaps', {
			siteUrl: SITE,
			sitemapIndex: '',
		})
		expect(none).toEqual({ siteUrl: SITE, count: 0, sitemaps: [] })
		expect(fetchMock.mock.calls[3][0]).toBe(
			'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Apatmac.ca/sitemaps',
		)
	})

	it('rejects bad URLs and unknown tools', async () => {
		await expect(
			callSc('search_console_inspect_url', {
				siteUrl: SITE,
				url: 'not a url',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(
			callSc('search_console_inspect_url', {
				siteUrl: SITE,
				url: 'ftp://patmac.ca/',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(
			callSc('search_console_list_sitemaps', {
				siteUrl: SITE,
				sitemapIndex: 'javascript:alert(1)',
			}),
		).rejects.toThrow(/full http\(s\) URL/)
		await expect(callSc('search_console_delete_site', {})).rejects.toThrow(
			/Unknown Search Console tool/,
		)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('explains Google API errors, and a refused connected account', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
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
				makeFetchResponse('oops', {
					status: 500,
					statusText: 'Server Error',
				}),
			)

		await expect(
			callSc('search_console_list_sitemaps', {
				siteUrl: SITE,
			}),
		).rejects.toThrow(
			/HTTP 403: User does not have sufficient permission\. Check the siteUrl/,
		)

		await expect(callSc('search_console_list_sites', {})).rejects.toThrow(
			/HTTP 401: Unauthorized\. Google refused your connected Google account/,
		)

		await expect(callSc('search_console_list_sites', {})).rejects.toThrow(
			/HTTP 500: Server Error\.$/,
		)
	})

	it('refuses a call without a Google token and calls nothing', async () => {
		await expect(
			callSc('search_console_list_sites', {}, { accessToken: ' ' }),
		).rejects.toThrow(/No Google account connected/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it("uses only the user's access token, never Google env credentials", async () => {
		vi.stubEnv('GOOGLE_CLIENT_ID', 'env-client')
		vi.stubEnv('GOOGLE_CLIENT_SECRET', 'env-secret')
		vi.stubEnv('GOOGLE_REFRESH_TOKEN', 'env-refresh')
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
			await callSc('search_console_list_sites', {}, ctx),
		).toMatchObject({ count: 1 })
		await callSc('search_console_search_analytics', { siteUrl: SITE }, ctx)
		await callSc(
			'search_console_inspect_url',
			{ siteUrl: SITE, url: 'https://patmac.ca/' },
			ctx,
		)
		await callSc('search_console_list_sitemaps', { siteUrl: SITE }, ctx)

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
})
