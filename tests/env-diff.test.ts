import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	ENV_DIFF_TOOL_NAMES,
	ENV_DIFF_TOOLS,
	type EnvDeleteResult,
	type EnvDiffReport,
	extractEnvReads,
	extractVercelJson,
	handleEnvDiffTool,
	isRuntimeProvided,
	MAX_FILE_BYTES,
	MAX_SCANNED_FILES,
} from '../lib/env-diff'
import type { VercelCredentials } from '../lib/vercel'
import { makeFetchResponse } from './helpers'

const VERCEL: VercelCredentials = {
	token: 'vcp_secret_token',
	teamId: 'team_1',
}
const GITHUB_TOKEN = 'gho_secret_token'
const CTX = { vercel: VERCEL, githubToken: GITHUB_TOKEN }
const SECRET_VALUE = 'sk_live_SUPER_SECRET_VALUE'

interface FakeEnv {
	id: string
	key: string
	target: string[] | string
	gitBranch?: string
	configurationId?: string | null
}

interface FakeRepo {
	files: Record<string, string>
	sizes?: Record<string, number>
	truncated?: boolean
	defaultBranch?: string
	failBlobs?: string[]
}

const names = (list: Array<{ name: string }>) => list.map((x) => x.name)

function sha(path: string) {
	return `sha_${Buffer.from(path).toString('hex')}`
}

function installFetch(repo: FakeRepo, envs: FakeEnv[]) {
	const calls: Array<{ url: string; method: string }> = []
	const shaToPath = new Map(
		Object.keys(repo.files).map((p) => [sha(p), p] as const),
	)
	vi.mocked(fetch).mockImplementation(async (input, init) => {
		const url = new URL(String(input))
		const method = init?.method ?? 'GET'
		calls.push({ url: url.toString(), method })

		if (url.hostname === 'api.github.com') {
			const headers = (init?.headers ?? {}) as Record<string, string>
			expect(headers.Authorization).toBe(`Bearer ${GITHUB_TOKEN}`)
			const p = url.pathname
			if (p === '/repos/Pmacdon15/app') {
				return makeFetchResponse({
					full_name: 'Pmacdon15/app',
					default_branch: repo.defaultBranch ?? 'main',
				})
			}
			const tree = /^\/repos\/Pmacdon15\/app\/git\/trees\/(.+)$/.exec(p)
			if (tree) {
				return makeFetchResponse({
					truncated: repo.truncated ?? false,
					tree: Object.keys(repo.files).map((path) => ({
						path,
						type: 'blob',
						sha: sha(path),
						size: repo.sizes?.[path] ?? repo.files[path].length,
					})),
				})
			}
			const blob = /^\/repos\/Pmacdon15\/app\/git\/blobs\/(.+)$/.exec(p)
			if (blob) {
				const path = shaToPath.get(blob[1]) ?? ''
				if (repo.failBlobs?.includes(path)) {
					return makeFetchResponse('boom', { status: 500 })
				}
				return makeFetchResponse({
					encoding: 'base64',
					content: Buffer.from(repo.files[path]).toString('base64'),
				})
			}
			return makeFetchResponse('not found', { status: 404 })
		}

		if (url.hostname === 'api.vercel.com') {
			expect(url.searchParams.get('decrypt')).toBeNull()
			if (
				method === 'GET' &&
				/\/v9\/projects\/[^/]+\/env$/.test(url.pathname)
			) {
				return makeFetchResponse({
					envs: envs.map((e) => ({
						type: 'encrypted',
						value: SECRET_VALUE,
						configurationId: null,
						...e,
					})),
				})
			}
			if (method === 'DELETE') {
				const id = url.pathname.split('/').pop()
				return makeFetchResponse({ id })
			}
		}
		return makeFetchResponse('unexpected', { status: 500 })
	})
	return calls
}

const BASE_ARGS = {
	owner: 'Pmacdon15',
	repo: 'app',
	projectIdOrName: 'app',
}

describe('extractEnvReads', () => {
	it('finds dotted, bracket, optional-chained and destructured reads', () => {
		const src = [
			'const a = process.env.DATABASE_URL',
			"const b = process.env['STRIPE_KEY']",
			'const c = process.env["RESEND_KEY"]',
			'const d = process.env[`TEMPLATE_KEY`]',
			'const e = process.env?.OPTIONAL_CHAIN',
			"const { CLERK_X, RENAMED: alias, WITH_DEFAULT = 'x', 'QUOTED': q } = process.env",
			'const { TYPED_A }: NodeJS.ProcessEnv = process.env',
			'const f = import.meta.env.VITE_API',
			"const g = import.meta.env['VITE_OTHER']",
			'const h = Bun.env.BUN_ONLY',
			"const i = Deno.env.get('DENO_ONLY')",
		].join('\n')
		const { reads, dynamic } = extractEnvReads(src)
		expect(reads.map((r) => r.name)).toEqual([
			'DATABASE_URL',
			'STRIPE_KEY',
			'RESEND_KEY',
			'TEMPLATE_KEY',
			'OPTIONAL_CHAIN',
			'CLERK_X',
			'RENAMED',
			'WITH_DEFAULT',
			'QUOTED',
			'TYPED_A',
			'VITE_API',
			'VITE_OTHER',
			'BUN_ONLY',
			'DENO_ONLY',
		])
		expect(reads.find((r) => r.name === 'WITH_DEFAULT')?.hasFallback).toBe(
			true,
		)
		expect(reads.find((r) => r.name === 'RENAMED')?.hasFallback).toBe(false)
		expect(dynamic).toEqual([])
	})

	it('marks fallbacks, comment lines and line numbers', () => {
		const src = [
			"const a = process.env.WITH_NULLISH ?? 'x'",
			"const b = process.env.WITH_OR || 'y'",
			'// const c = process.env.COMMENTED_OUT',
			' * process.env.IN_JSDOC',
			'const d = process.env.REQUIRED',
		].join('\n')
		const { reads } = extractEnvReads(src)
		const by = Object.fromEntries(reads.map((r) => [r.name, r]))
		expect(by.WITH_NULLISH).toMatchObject({ hasFallback: true, line: 1 })
		expect(by.WITH_OR.hasFallback).toBe(true)
		expect(by.COMMENTED_OUT).toMatchObject({ inComment: true, line: 3 })
		expect(by.IN_JSDOC.inComment).toBe(true)
		expect(by.REQUIRED).toMatchObject({
			hasFallback: false,
			inComment: false,
			line: 5,
		})
	})

	it('reports dynamic access without inventing names', () => {
		const src = [
			'const a = process.env[name]',
			// biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text under test
			'const b = process.env[`PREFIX_${x}`]',
			'const env = schema.parse(process.env)',
			'const { ...rest } = process.env',
			'const c = Deno.env.get(key)',
			'const all = Deno.env.toObject()',
		].join('\n')
		const { reads, dynamic } = extractEnvReads(src)
		expect(reads).toEqual([])
		expect(dynamic).toEqual([
			{ line: 1, kind: 'computed' },
			{ line: 2, kind: 'computed' },
			{ line: 3, kind: 'whole-object' },
			{ line: 4, kind: 'rest' },
			{ line: 5, kind: 'computed' },
			{ line: 6, kind: 'whole-object' },
		])
	})

	it('does not match look-alikes', () => {
		const { reads, dynamic } = extractEnvReads(
			'const x = process.environment.FOO; const y = myprocess.env2',
		)
		expect(reads).toEqual([])
		expect(dynamic).toEqual([])
	})

	it('reads Prisma env() only when asked', () => {
		const src = 'url = env("DATABASE_URL")\ndirectUrl = env("DIRECT_URL")'
		expect(extractEnvReads(src).reads).toEqual([])
		expect(
			extractEnvReads(src, { prisma: true }).reads.map((r) => r.name),
		).toEqual(['DATABASE_URL', 'DIRECT_URL'])
	})

	it('reads vercel.json env keys and command references', () => {
		expect(
			extractVercelJson(
				JSON.stringify({
					env: { FROM_JSON: 'x' },
					build: { env: { BUILD_JSON: 'y' } },
					buildCommand:
						// biome-ignore lint/suspicious/noTemplateCurlyInString: literal source text under test
						'echo $BUILD_FLAG && next build ${OTHER_FLAG}',
				}),
			),
		).toEqual({
			provided: ['FROM_JSON', 'BUILD_JSON'],
			reads: ['BUILD_FLAG', 'OTHER_FLAG'],
		})
		expect(extractVercelJson('not json')).toEqual({
			provided: [],
			reads: [],
		})
		expect(extractVercelJson('null')).toEqual({ provided: [], reads: [] })
	})

	it('knows which variables Vercel and the runtime provide', () => {
		for (const n of [
			'VERCEL',
			'VERCEL_URL',
			'VERCEL_ENV',
			'CI',
			'NODE_ENV',
			'NEXT_RUNTIME',
			'PORT',
			'TZ',
			'NEXT_PUBLIC_VERCEL_URL',
		]) {
			expect(isRuntimeProvided(n)).toBe(true)
		}
		expect(isRuntimeProvided('DATABASE_URL')).toBe(false)
	})
})

describe('lib/env-diff tools', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('exposes two tools with matching names', () => {
		expect(ENV_DIFF_TOOLS.map((t) => t.name)).toEqual([
			'vercel_env_diff',
			'vercel_env_delete_unused',
		])
		expect(ENV_DIFF_TOOL_NAMES.has('vercel_env_diff')).toBe(true)
		expect(ENV_DIFF_TOOLS[1].description).toMatch(/user agreed/)
	})

	it('rejects unknown tools and missing credentials without calling anything', async () => {
		await expect(handleEnvDiffTool('nope', {}, CTX)).rejects.toThrow(
			/Unknown env diff tool/,
		)
		await expect(
			handleEnvDiffTool('vercel_env_diff', BASE_ARGS, {
				...CTX,
				githubToken: ' ',
			}),
		).rejects.toThrow(/No GitHub account connected/)
		await expect(
			handleEnvDiffTool('vercel_env_diff', BASE_ARGS, {
				...CTX,
				vercel: { token: '', teamId: null },
			}),
		).rejects.toThrow(/No Vercel token/)
		await expect(
			handleEnvDiffTool(
				'vercel_env_diff',
				{ ...BASE_ARGS, path: '../x' },
				CTX,
			),
		).rejects.toThrow(/must not contain/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('computes missing, unused, per-target, provided and possibly-used', async () => {
		const calls = installFetch(
			{
				files: {
					'app/page.tsx': [
						'const db = process.env.DATABASE_URL',
						'const s = process.env.STRIPE_SECRET_KEY',
						"const opt = process.env.OPTIONAL_FLAG ?? 'off'",
						'const env = process.env.VERCEL_ENV',
						'if (process.env.NODE_ENV === "production") {}',
					].join('\n'),
					'lib/env.ts': [
						"import { z } from 'zod'",
						'export const env = z.object({ SCHEMA_ONLY: z.string() }).parse(process.env)',
					].join('\n'),
					'next.config.ts':
						'export default { env: { X: process.env.CONFIG_ONLY } }',
					'tests/page.test.ts': 'process.env.TEST_ONLY = "1"',
					'vercel.json': JSON.stringify({ env: { JSON_SET: '1' } }),
					'lib/legacy.ts':
						'// const old = process.env.LEGACY_COMMENTED',
					'package.json': JSON.stringify({
						dependencies: {
							'@clerk/nextjs': '7.0.0',
							next: '16.0.0',
						},
					}),
					'README.md': 'process.env.NOT_SCANNED',
					'node_modules/pkg/index.js': 'process.env.IN_NODE_MODULES',
					'.next/server/chunk.js': 'process.env.IN_BUILD',
				},
			},
			[
				{
					id: 'env_db',
					key: 'DATABASE_URL',
					target: ['production', 'preview'],
				},
				{
					id: 'env_db_dev',
					key: 'DATABASE_URL',
					target: ['development'],
				},
				{
					id: 'env_branch',
					key: 'CONFIG_ONLY',
					target: ['preview'],
					gitBranch: 'feat/x',
				},
				{
					id: 'env_old',
					key: 'OLD_API_KEY',
					target: ['production', 'preview'],
				},
				{
					id: 'env_schema',
					key: 'SCHEMA_ONLY',
					target: ['production'],
				},
				{
					id: 'env_clerk',
					key: 'CLERK_SECRET_KEY',
					target: ['production', 'preview', 'development'],
				},
				{
					id: 'env_neon',
					key: 'PGHOST_UNPOOLED',
					target: 'production',
					configurationId: 'icfg_neon',
				},
				{ id: 'env_test', key: 'TEST_ONLY', target: ['production'] },
			],
		)

		const result = (await handleEnvDiffTool(
			'vercel_env_diff',
			BASE_ARGS,
			CTX,
		)) as EnvDiffReport

		expect(result.ref).toBe('main')
		expect(result.repository).toBe('Pmacdon15/app')
		// CONFIG_ONLY is set (branch-scoped preview), so it is not missing
		// overall, but it is missing for every target without a branch.
		expect(result.missing).toEqual([
			{ name: 'OPTIONAL_FLAG', files: ['app/page.tsx'], optional: true },
			{
				name: 'STRIPE_SECRET_KEY',
				files: ['app/page.tsx'],
				optional: false,
			},
		])
		expect(result.missingByTarget.production).toEqual([
			'CONFIG_ONLY',
			'OPTIONAL_FLAG',
			'STRIPE_SECRET_KEY',
		])
		expect(result.missingByTarget.preview).toEqual([
			'CONFIG_ONLY',
			'OPTIONAL_FLAG',
			'STRIPE_SECRET_KEY',
		])
		expect(result.missingByTarget.development).toEqual([
			'CONFIG_ONLY',
			'OPTIONAL_FLAG',
			'STRIPE_SECRET_KEY',
		])
		expect(result.unused).toEqual([
			{
				name: 'OLD_API_KEY',
				targets: ['production', 'preview'],
				envIds: ['env_old'],
			},
		])
		const possibly = Object.fromEntries(
			result.possiblyUsed.map((p) => [p.name, p]),
		)
		expect(Object.keys(possibly).sort()).toEqual([
			'CLERK_SECRET_KEY',
			'PGHOST_UNPOOLED',
			'SCHEMA_ONLY',
		])
		expect(possibly.SCHEMA_ONLY).toMatchObject({
			reasons: ['mentioned in the code'],
			files: ['lib/env.ts'],
		})
		expect(possibly.CLERK_SECRET_KEY.reasons).toEqual(['read by Clerk SDK'])
		expect(possibly.PGHOST_UNPOOLED.reasons).toEqual([
			'created by a Vercel integration',
		])

		const present = Object.fromEntries(
			result.present.map((p) => [p.name, p]),
		)
		expect(present.DATABASE_URL.targets).toEqual([
			'production',
			'preview',
			'development',
		])
		expect(present.CONFIG_ONLY).toMatchObject({
			targets: [],
			branchScoped: [{ target: 'preview', gitBranch: 'feat/x' }],
		})
		expect(present.TEST_ONLY.files).toEqual(['tests/page.test.ts'])

		expect(names(result.provided)).toEqual(['NODE_ENV', 'VERCEL_ENV'])
		expect(names(result.readOnlyInTestsOrComments)).toEqual([
			'LEGACY_COMMENTED',
		])
		const all = JSON.stringify(result)
		expect(all).not.toContain('IN_NODE_MODULES')
		expect(all).not.toContain('IN_BUILD')
		expect(all).not.toContain('NOT_SCANNED')
		expect(all).not.toContain('JSON_SET')
		expect(all).not.toContain(SECRET_VALUE)
		expect(all).not.toContain(VERCEL.token)
		expect(all).not.toContain(GITHUB_TOKEN)

		expect(result.warnings.join('\n')).toMatch(
			/process\.env used as a whole object .* lib\/env\.ts/,
		)
		expect(result.warnings.join('\n')).toMatch(/optional/)
		expect(result.scan).toMatchObject({
			complete: true,
			packageJsonRead: 1,
		})
		expect(result.summary).toMatchObject({ missing: 2, unused: 1 })

		const vercelCall = calls.find((c) => c.url.includes('api.vercel.com'))
		expect(new URL(vercelCall?.url ?? '').searchParams.get('teamId')).toBe(
			'team_1',
		)
	})

	it('treats library vars as unused when the library is not a dependency', async () => {
		installFetch(
			{
				files: {
					'index.ts': 'export {}',
					'package.json': JSON.stringify({
						dependencies: { next: '16' },
					}),
				},
			},
			[{ id: 'e1', key: 'CLERK_SECRET_KEY', target: ['production'] }],
		)
		const result = (await handleEnvDiffTool(
			'vercel_env_diff',
			BASE_ARGS,
			CTX,
		)) as EnvDiffReport
		expect(names(result.unused)).toEqual(['CLERK_SECRET_KEY'])
	})

	it('scopes to path and ref, and skips large and minified files', async () => {
		const calls = installFetch(
			{
				files: {
					'apps/web/src/a.ts': 'process.env.WEB_ONLY',
					'apps/web/public/vendor.min.js': 'process.env.MINIFIED',
					'apps/web/src/big.ts': 'process.env.BIG',
					'apps/web/src/dense.js': `process.env.DENSE;${'x'.repeat(5000)}`,
					'apps/api/src/b.ts': 'process.env.API_ONLY',
				},
				sizes: { 'apps/web/src/big.ts': MAX_FILE_BYTES + 1 },
			},
			[],
		)
		const result = (await handleEnvDiffTool(
			'vercel_env_diff',
			{ ...BASE_ARGS, ref: 'feat/env', path: '/apps/web/' },
			CTX,
		)) as EnvDiffReport
		expect(names(result.missing)).toEqual(['WEB_ONLY'])
		expect(result.path).toBe('apps/web')
		expect(result.scan.skipped).toEqual({
			tooLarge: 1,
			minified: 2,
			unreadable: 0,
		})
		expect(calls.some((c) => c.url.endsWith('/repos/Pmacdon15/app'))).toBe(
			false,
		)
		expect(
			calls.some((c) =>
				c.url.includes('/git/trees/feat/env?recursive=1'),
			),
		).toBe(true)
	})

	it('warns and marks the scan incomplete when truncated', async () => {
		const files: Record<string, string> = {}
		for (let i = 0; i < MAX_SCANNED_FILES + 5; i++) {
			files[`src/f${String(i).padStart(4, '0')}.ts`] = `process.env.V${i}`
		}
		files['next.config.mjs'] = 'process.env.FROM_CONFIG'
		installFetch({ files }, [])
		const result = (await handleEnvDiffTool(
			'vercel_env_diff',
			BASE_ARGS,
			CTX,
		)) as EnvDiffReport
		expect(result.scan).toMatchObject({
			complete: false,
			filesScanned: MAX_SCANNED_FILES,
			sourceFilesFound: MAX_SCANNED_FILES + 6,
		})
		expect(names(result.missing)).toContain('FROM_CONFIG')
		expect(result.warnings.join('\n')).toMatch(
			new RegExp(
				`Scanned ${MAX_SCANNED_FILES} of ${MAX_SCANNED_FILES + 6}`,
			),
		)
	})

	it('warns when GitHub truncates the tree or a blob fails', async () => {
		installFetch(
			{
				files: { 'a.ts': 'process.env.A', 'b.ts': 'process.env.B' },
				truncated: true,
				failBlobs: ['b.ts'],
			},
			[],
		)
		const result = (await handleEnvDiffTool(
			'vercel_env_diff',
			BASE_ARGS,
			CTX,
		)) as EnvDiffReport
		expect(result.scan.complete).toBe(false)
		expect(result.scan.skipped.unreadable).toBe(1)
		expect(result.warnings.join('\n')).toMatch(/GitHub truncated/)
		expect(result.warnings.join('\n')).toMatch(/could not be read/)
	})

	it('reports GitHub errors with a hint and without the token', async () => {
		vi.mocked(fetch).mockImplementation(async (input) => {
			const url = String(input)
			if (url.includes('api.vercel.com'))
				return makeFetchResponse({ envs: [] })
			return makeFetchResponse(`bad ${GITHUB_TOKEN}`, { status: 404 })
		})
		const err = await handleEnvDiffTool(
			'vercel_env_diff',
			BASE_ARGS,
			CTX,
		).catch((e: Error) => e)
		expect(String(err)).toMatch(/GitHub REST HTTP 404.*not found/)
		expect(String(err)).not.toContain(GITHUB_TOKEN)
	})

	describe('vercel_env_delete_unused', () => {
		const repo: FakeRepo = {
			files: {
				'app/page.tsx': 'const db = process.env.DATABASE_URL',
				'lib/flags.ts': "const flags = ['MENTIONED_KEY']",
				'tests/a.test.ts': 'process.env.TEST_KEY',
			},
		}
		const envs: FakeEnv[] = [
			{ id: 'env_db', key: 'DATABASE_URL', target: ['production'] },
			{ id: 'env_old_p', key: 'OLD_KEY', target: ['production'] },
			{ id: 'env_old_d', key: 'OLD_KEY', target: ['development'] },
			{
				id: 'env_shared',
				key: 'SHARED_OLD',
				target: ['production', 'preview'],
			},
			{ id: 'env_mention', key: 'MENTIONED_KEY', target: ['production'] },
			{ id: 'env_test', key: 'TEST_KEY', target: ['production'] },
		]

		it('deletes nothing without confirm: true and calls nothing', async () => {
			for (const confirm of [undefined, false, 'true', 1]) {
				const result = (await handleEnvDiffTool(
					'vercel_env_delete_unused',
					{ ...BASE_ARGS, keys: ['OLD_KEY'], confirm },
					CTX,
				)) as EnvDeleteResult
				expect(result).toMatchObject({ confirmed: false, deleted: [] })
				expect(result.message).toMatch(/Nothing was deleted/)
			}
			expect(fetch).not.toHaveBeenCalled()
		})

		it('validates keys and target', async () => {
			await expect(
				handleEnvDiffTool(
					'vercel_env_delete_unused',
					{ ...BASE_ARGS, keys: [], confirm: true },
					CTX,
				),
			).rejects.toThrow(/non-empty array/)
			await expect(
				handleEnvDiffTool(
					'vercel_env_delete_unused',
					{
						...BASE_ARGS,
						keys: ['A'],
						confirm: true,
						target: 'staging',
					},
					CTX,
				),
			).rejects.toThrow(/must be one of/)
			expect(fetch).not.toHaveBeenCalled()
		})

		it('refuses keys still read, mentioned or not set, and deletes the rest', async () => {
			const calls = installFetch(repo, envs)
			const result = (await handleEnvDiffTool(
				'vercel_env_delete_unused',
				{
					...BASE_ARGS,
					keys: [
						'DATABASE_URL',
						'OLD_KEY',
						'OLD_KEY',
						'MENTIONED_KEY',
						'TEST_KEY',
						'NEVER_SET',
					],
					confirm: true,
				},
				CTX,
			)) as EnvDeleteResult

			expect(result.deleted).toEqual([
				{
					name: 'OLD_KEY',
					envId: 'env_old_p',
					targets: ['production'],
				},
				{
					name: 'OLD_KEY',
					envId: 'env_old_d',
					targets: ['development'],
				},
			])
			const refused = Object.fromEntries(
				result.refused.map((r) => [r.name, r]),
			)
			expect(refused.DATABASE_URL).toMatchObject({
				reason: 'The code still reads it.',
				files: ['app/page.tsx'],
			})
			expect(refused.TEST_KEY.reason).toBe('The code still reads it.')
			expect(refused.MENTIONED_KEY.reason).toMatch(
				/mentioned in the code/,
			)
			expect(refused.NEVER_SET.reason).toBe('Not set in Vercel.')
			const deletes = calls.filter((c) => c.method === 'DELETE')
			expect(deletes.map((c) => new URL(c.url).pathname)).toEqual([
				'/v9/projects/app/env/env_old_p',
				'/v9/projects/app/env/env_old_d',
			])
			expect(JSON.stringify(result)).not.toContain(SECRET_VALUE)
		})

		it('with target, deletes only that target and refuses shared entries', async () => {
			const calls = installFetch(repo, envs)
			const result = (await handleEnvDiffTool(
				'vercel_env_delete_unused',
				{
					...BASE_ARGS,
					keys: ['OLD_KEY', 'SHARED_OLD', 'DATABASE_URL'],
					confirm: true,
					target: 'development',
				},
				CTX,
			)) as EnvDeleteResult
			expect(result.deleted).toEqual([
				{
					name: 'OLD_KEY',
					envId: 'env_old_d',
					targets: ['development'],
				},
			])
			const refused = Object.fromEntries(
				result.refused.map((r) => [r.name, r]),
			)
			expect(refused.SHARED_OLD.reason).toBe(
				'Not set in Vercel for development.',
			)
			expect(refused.DATABASE_URL.reason).toBe(
				'Not set in Vercel for development.',
			)

			const second = (await handleEnvDiffTool(
				'vercel_env_delete_unused',
				{
					...BASE_ARGS,
					keys: ['SHARED_OLD'],
					confirm: true,
					target: 'preview',
				},
				CTX,
			)) as EnvDeleteResult
			expect(second.deleted).toEqual([])
			expect(second.refused[0].reason).toMatch(
				/also applies to production/,
			)
			expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
		})

		it('refuses everything when the scan is incomplete', async () => {
			const calls = installFetch({ ...repo, truncated: true }, envs)
			const result = (await handleEnvDiffTool(
				'vercel_env_delete_unused',
				{ ...BASE_ARGS, keys: ['OLD_KEY'], confirm: true },
				CTX,
			)) as EnvDeleteResult
			expect(result.deleted).toEqual([])
			expect(result.refused[0].reason).toMatch(/incomplete/)
			expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
		})

		it('reports a failed delete without the token', async () => {
			installFetch(repo, envs)
			const base = vi.mocked(fetch).getMockImplementation()
			vi.mocked(fetch).mockImplementation(async (input, init) => {
				if (init?.method === 'DELETE') {
					return makeFetchResponse(`denied ${VERCEL.token}`, {
						status: 403,
					})
				}
				return base?.(input, init) as Promise<Response>
			})
			const result = (await handleEnvDiffTool(
				'vercel_env_delete_unused',
				{
					...BASE_ARGS,
					keys: ['OLD_KEY'],
					confirm: true,
					target: 'production',
				},
				CTX,
			)) as EnvDeleteResult
			expect(result.deleted).toEqual([])
			expect(result.failed).toHaveLength(1)
			expect(result.failed[0].error).toMatch(/HTTP 403/)
			expect(result.failed[0].error).not.toContain(VERCEL.token)
		})
	})
})
