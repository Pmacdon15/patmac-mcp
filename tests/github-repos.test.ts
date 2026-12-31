import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	GITHUB_REPO_TOOL_NAMES,
	GITHUB_REPO_TOOLS,
	handleGithubRepoTool,
} from '../lib/github-repos'
import { makeFetchResponse } from './helpers'

const TOKEN = 'ghp_test_token'

function repoState(archived: boolean) {
	return {
		full_name: 'Pmacdon15/patmac.org',
		html_url: 'https://github.com/Pmacdon15/patmac.org',
		archived,
	}
}

describe('lib/github-repos', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('exposes archive and unarchive tools that require confirm', () => {
		expect(GITHUB_REPO_TOOLS.map((t) => t.name)).toEqual([
			'archive_repository',
			'unarchive_repository',
		])
		for (const tool of GITHUB_REPO_TOOLS) {
			expect(tool.inputSchema.required).toEqual([
				'owner',
				'repo',
				'confirm',
			])
			expect(GITHUB_REPO_TOOL_NAMES.has(tool.name)).toBe(true)
		}
		expect(GITHUB_REPO_TOOLS[0].annotations.destructiveHint).toBe(true)
	})

	it('archives a repository with GET then PATCH archived=true', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(makeFetchResponse(repoState(false)))
			.mockResolvedValueOnce(makeFetchResponse(repoState(true)))

		const result = await handleGithubRepoTool(
			'archive_repository',
			{
				owner: 'Pmacdon15',
				repo: 'patmac.org',
				confirm: 'Pmacdon15/patmac.org',
			},
			TOKEN,
		)

		expect(result).toEqual({
			repository: 'Pmacdon15/patmac.org',
			url: 'https://github.com/Pmacdon15/patmac.org',
			archived: true,
			changed: true,
		})
		expect(fetchMock).toHaveBeenCalledTimes(2)

		const [getUrl, getInitRaw] = fetchMock.mock.calls[0]
		const getInit = getInitRaw ?? {}
		expect(getUrl).toBe('https://api.github.com/repos/Pmacdon15/patmac.org')
		expect(getInit.method).toBe('GET')
		expect(getInit.body).toBeUndefined()
		expect((getInit.headers as Record<string, string>).Authorization).toBe(
			`Bearer ${TOKEN}`,
		)

		const [patchUrl, patchInitRaw] = fetchMock.mock.calls[1]
		const patchInit = patchInitRaw ?? {}
		expect(patchUrl).toBe(
			'https://api.github.com/repos/Pmacdon15/patmac.org',
		)
		expect(patchInit.method).toBe('PATCH')
		expect(JSON.parse(String(patchInit.body))).toEqual({ archived: true })
		expect(
			(patchInit.headers as Record<string, string>)['Content-Type'],
		).toBe('application/json')
	})

	it('unarchives a repository with PATCH archived=false', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock
			.mockResolvedValueOnce(makeFetchResponse(repoState(true)))
			.mockResolvedValueOnce(makeFetchResponse(repoState(false)))

		const result = await handleGithubRepoTool(
			'unarchive_repository',
			{
				owner: 'Pmacdon15',
				repo: 'patmac.org',
				confirm: 'pmacdon15/PATMAC.ORG',
			},
			TOKEN,
		)

		expect(result).toMatchObject({ archived: false, changed: true })
		expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
			archived: false,
		})
	})

	it('skips the PATCH when the repository is already in the wanted state', async () => {
		const fetchMock = vi.mocked(fetch)
		fetchMock.mockResolvedValueOnce(makeFetchResponse(repoState(true)))

		const result = await handleGithubRepoTool(
			'archive_repository',
			{
				owner: 'Pmacdon15',
				repo: 'patmac.org',
				confirm: 'Pmacdon15/patmac.org',
			},
			TOKEN,
		)

		expect(result).toMatchObject({ archived: true, changed: false })
		expect(fetchMock).toHaveBeenCalledTimes(1)
	})

	it('refuses a mismatched or missing confirm without calling GitHub', async () => {
		const fetchMock = vi.mocked(fetch)

		await expect(
			handleGithubRepoTool(
				'archive_repository',
				{
					owner: 'Pmacdon15',
					repo: 'patmac.org',
					confirm: 'Pmacdon15/patmac-mcp',
				},
				TOKEN,
			),
		).rejects.toThrow(/Confirmation mismatch/)

		await expect(
			handleGithubRepoTool(
				'archive_repository',
				{ owner: 'Pmacdon15', repo: 'patmac.org' },
				TOKEN,
			),
		).rejects.toThrow(/confirm/)

		await expect(
			handleGithubRepoTool(
				'archive_repository',
				{ owner: ' ', repo: 'patmac.org', confirm: 'x' },
				TOKEN,
			),
		).rejects.toThrow(/owner/)

		await expect(
			handleGithubRepoTool(
				'delete_repository',
				{
					owner: 'Pmacdon15',
					repo: 'patmac.org',
					confirm: 'Pmacdon15/patmac.org',
				},
				TOKEN,
			),
		).rejects.toThrow(/Unknown GitHub repository tool/)

		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('explains 403 and 404 responses', async () => {
		const fetchMock = vi.mocked(fetch)
		const args = {
			owner: 'Pmacdon15',
			repo: 'patmac.org',
			confirm: 'Pmacdon15/patmac.org',
		}

		fetchMock
			.mockResolvedValueOnce(makeFetchResponse(repoState(false)))
			.mockResolvedValueOnce(
				makeFetchResponse(
					{
						message:
							'Resource not accessible by personal access token',
					},
					{ status: 403 },
				),
			)
		await expect(
			handleGithubRepoTool('archive_repository', args, TOKEN),
		).rejects.toThrow(/HTTP 403.*Administration: Read and write/)

		fetchMock.mockResolvedValueOnce(
			makeFetchResponse('', { status: 404, statusText: 'Not Found' }),
		)
		await expect(
			handleGithubRepoTool('archive_repository', args, TOKEN),
		).rejects.toThrow(/HTTP 404: Not Found.*not found/)

		fetchMock.mockResolvedValueOnce(
			makeFetchResponse('boom', { status: 500 }),
		)
		await expect(
			handleGithubRepoTool('archive_repository', args, TOKEN),
		).rejects.toThrow(/HTTP 500: boom\.$/)
	})

	it("names the user's connected account in hints and refuses a missing token", async () => {
		const fetchMock = vi.mocked(fetch)
		const args = {
			owner: 'Pmacdon15',
			repo: 'patmac.org',
			confirm: 'Pmacdon15/patmac.org',
		}

		fetchMock
			.mockResolvedValueOnce(makeFetchResponse(repoState(false)))
			.mockResolvedValueOnce(makeFetchResponse('no', { status: 403 }))
		await expect(
			handleGithubRepoTool('archive_repository', args, 'gho_sub'),
		).rejects.toThrow(
			/HTTP 403.* Your connected GitHub account needs "Administration/,
		)

		fetchMock.mockResolvedValueOnce(makeFetchResponse('', { status: 404 }))
		await expect(
			handleGithubRepoTool('unarchive_repository', args, 'gho_sub'),
		).rejects.toThrow(/or your connected GitHub account cannot see it\./)

		for (const [, init] of fetchMock.mock.calls) {
			expect(
				(init?.headers as Record<string, string> | undefined)
					?.Authorization,
			).toBe('Bearer gho_sub')
		}

		fetchMock.mockClear()
		await expect(
			handleGithubRepoTool('archive_repository', args, '  '),
		).rejects.toThrow(/No GitHub account connected/)
		expect(fetchMock).not.toHaveBeenCalled()
	})
})
