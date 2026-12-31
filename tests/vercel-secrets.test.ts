import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VercelCredentials } from '../lib/vercel'
import {
	handleSecretTool,
	SECRET_TOOL_NAMES,
	SECRET_TOOLS,
} from '../lib/vercel-secrets'
import { makeFetchResponse } from './helpers'

const CREDS: VercelCredentials = {
	token: 'vcp_test_token',
	teamId: 'team_default',
}

function generate(args: Record<string, unknown>) {
	return handleSecretTool('vercel_generate_secret', args, CREDS)
}

function mockEnvList(envs: Array<Record<string, unknown>> = []) {
	vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse({ envs }))
}

function mockCreated(id: string) {
	vi.mocked(fetch).mockResolvedValueOnce(
		makeFetchResponse({ created: { id, value: 'encrypted-blob' } }),
	)
}

function postedBodies(): Array<Record<string, unknown>> {
	return vi
		.mocked(fetch)
		.mock.calls.filter(([, init]) => init?.method === 'POST')
		.map(([, init]) => JSON.parse(String(init?.body)))
}

function postedUrls(): URL[] {
	return vi
		.mocked(fetch)
		.mock.calls.filter(([, init]) => init?.method === 'POST')
		.map(([url]) => new URL(String(url)))
}

describe('lib/vercel-secrets', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn())
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('exposes one tool whose description says the value is never shown', () => {
		expect(SECRET_TOOLS).toHaveLength(1)
		expect(SECRET_TOOL_NAMES.has('vercel_generate_secret')).toBe(true)
		expect(SECRET_TOOLS[0].description).toMatch(/NEVER shown/)
	})

	it('defaults to one sensitive entry for production and preview, 32 hex bytes', async () => {
		mockEnvList()
		mockCreated('env_1')

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'AUTH_SECRET',
		})) as Record<string, unknown>

		const calls = vi.mocked(fetch).mock.calls
		expect(calls).toHaveLength(2)
		const listUrl = new URL(String(calls[0][0]))
		expect(listUrl.pathname).toBe('/v9/projects/my-app/env')
		expect(listUrl.searchParams.get('decrypt')).toBeNull()
		expect(listUrl.searchParams.get('teamId')).toBe('team_default')

		const [body] = postedBodies()
		expect(body.key).toBe('AUTH_SECRET')
		expect(body.type).toBe('sensitive')
		expect(body.target).toEqual(['production', 'preview'])
		expect(body.value).toMatch(/^[0-9a-f]{64}$/)
		expect(postedUrls()[0].pathname).toBe('/v10/projects/my-app/env')
		expect(postedUrls()[0].searchParams.get('upsert')).toBeNull()

		expect(result).toMatchObject({
			key: 'AUTH_SECRET',
			written: true,
			targets: ['production', 'preview'],
			bytes: 32,
			encoding: 'hex',
			length: 64,
			valueShown: false,
			entries: [
				{
					id: 'env_1',
					type: 'sensitive',
					targets: ['production', 'preview'],
					action: 'created',
				},
			],
		})
		expect(String(result.message)).toMatch(/cannot be read back/)
		expect(String(result.message)).toMatch(/Redeploy/)
		expect(JSON.stringify(result)).not.toContain(String(body.value))
	})

	it('splits development into an encrypted entry with the same value', async () => {
		mockEnvList()
		mockCreated('env_sensitive')
		mockCreated('env_dev')

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'CRON_SECRET',
			targets: ['production', 'development', 'preview'],
			comment: 'cron auth',
		})) as { entries: Array<Record<string, unknown>> }

		const [first, second] = postedBodies()
		expect(first.type).toBe('sensitive')
		expect(first.target).toEqual(['production', 'preview'])
		expect(second.type).toBe('encrypted')
		expect(second.target).toEqual(['development'])
		expect(first.value).toBe(second.value)
		expect(first.comment).toBe('cron auth')
		expect(second.comment).toBe('cron auth')
		expect(result.entries.map((e) => e.type)).toEqual([
			'sensitive',
			'encrypted',
		])
		expect(JSON.stringify(result)).not.toContain(String(first.value))
	})

	it('stores development alone as encrypted only', async () => {
		mockEnvList()
		mockCreated('env_dev')

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'LOCAL_SECRET',
			targets: ['development'],
		})) as { entries: Array<Record<string, unknown>>; message: string }

		const bodies = postedBodies()
		expect(bodies).toHaveLength(1)
		expect(bodies[0].type).toBe('encrypted')
		expect(result.entries).toHaveLength(1)
		expect(result.message).not.toMatch(/same value/)
	})

	it('uses base64url when asked, with the right length', async () => {
		mockEnvList()
		mockCreated('env_1')

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'WEBHOOK_KEY',
			bytes: 48,
			encoding: 'base64url',
		})) as Record<string, unknown>

		const [body] = postedBodies()
		// 48 bytes -> 64 base64url characters, no padding.
		expect(body.value).toMatch(/^[A-Za-z0-9_-]{64}$/)
		expect(result.length).toBe(64)
		expect(result.encoding).toBe('base64url')
	})

	it('generates hex of twice the byte count at the bounds', async () => {
		mockEnvList()
		mockCreated('env_1')
		mockEnvList()
		mockCreated('env_2')

		await generate({ projectIdOrName: 'a', key: 'MIN_SECRET', bytes: 16 })
		await generate({ projectIdOrName: 'a', key: 'MAX_SECRET', bytes: 128 })

		const [min, max] = postedBodies()
		expect(String(min.value)).toHaveLength(32)
		expect(String(max.value)).toHaveLength(256)
	})

	it('generates a different value each time', async () => {
		mockEnvList()
		mockCreated('env_1')
		mockEnvList()
		mockCreated('env_2')

		await generate({ projectIdOrName: 'a', key: 'ONE' })
		await generate({ projectIdOrName: 'a', key: 'TWO' })

		const [a, b] = postedBodies()
		expect(a.value).not.toBe(b.value)
	})

	it.each([15, 129, 32.5, 0])(
		'rejects bytes %s and calls nothing',
		async (bytes) => {
			await expect(
				generate({ projectIdOrName: 'a', key: 'SECRET', bytes }),
			).rejects.toThrow(/bytes/)
			expect(fetch).not.toHaveBeenCalled()
		},
	)

	it.each(['NEXT_PUBLIC_SECRET', 'next_public_api_key'])(
		'refuses %s and says why',
		async (key) => {
			await expect(
				generate({ projectIdOrName: 'a', key }),
			).rejects.toThrow(/NEXT_PUBLIC_.*browser/)
			expect(fetch).not.toHaveBeenCalled()
		},
	)

	it.each(['1SECRET', 'MY-SECRET', 'MY SECRET', 'SECRET$', ''])(
		'rejects bad name %j',
		async (key) => {
			await expect(
				generate({ projectIdOrName: 'a', key }),
			).rejects.toThrow()
			expect(fetch).not.toHaveBeenCalled()
		},
	)

	it('rejects unknown targets, empty targets and unknown fields', async () => {
		await expect(
			generate({ projectIdOrName: 'a', key: 'S', targets: ['staging'] }),
		).rejects.toThrow(/targets/)
		await expect(
			generate({ projectIdOrName: 'a', key: 'S', targets: [] }),
		).rejects.toThrow(/targets/)
		await expect(
			generate({ projectIdOrName: 'a', key: 'S', value: 'mine' }),
		).rejects.toThrow(/Invalid arguments/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('allows gitBranch only for preview alone', async () => {
		await expect(
			generate({ projectIdOrName: 'a', key: 'S', gitBranch: 'feat' }),
		).rejects.toThrow(/gitBranch/)
		expect(fetch).not.toHaveBeenCalled()

		mockEnvList([
			// Same key on another branch doesn't count as existing.
			{
				id: 'env_other',
				key: 'S',
				target: ['preview'],
				gitBranch: 'main',
			},
		])
		mockCreated('env_1')
		await generate({
			projectIdOrName: 'a',
			key: 'S',
			targets: ['preview'],
			gitBranch: 'feat',
		})
		const [body] = postedBodies()
		expect(body.gitBranch).toBe('feat')
		expect(body.type).toBe('sensitive')
	})

	it('writes nothing when the key exists and overwrite is not true', async () => {
		mockEnvList([
			{ id: 'env_a', key: 'OTHER', target: ['production'] },
			{
				id: 'env_b',
				key: 'AUTH_SECRET',
				target: ['preview'],
				type: 'encrypted',
			},
		])

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'AUTH_SECRET',
		})) as Record<string, unknown>

		expect(vi.mocked(fetch).mock.calls).toHaveLength(1)
		expect(postedBodies()).toHaveLength(0)
		expect(result).toMatchObject({
			written: false,
			existingTargets: ['preview'],
			valueShown: false,
		})
		expect(String(result.message)).toMatch(/overwrite: true/)
	})

	it('upserts when overwrite is true and marks the entry updated', async () => {
		mockEnvList([
			{
				id: 'env_b',
				key: 'AUTH_SECRET',
				target: ['production', 'preview'],
				type: 'sensitive',
			},
		])
		mockCreated('env_b')

		const result = (await generate({
			projectIdOrName: 'my-app',
			key: 'AUTH_SECRET',
			overwrite: true,
		})) as { entries: Array<Record<string, unknown>> }

		expect(postedUrls()[0].searchParams.get('upsert')).toBe('true')
		expect(result.entries[0]).toMatchObject({
			id: 'env_b',
			action: 'updated',
		})
	})

	it('refuses to overwrite an entry that spans more than the requested targets', async () => {
		mockEnvList([
			{
				id: 'env_all',
				key: 'AUTH_SECRET',
				target: ['production', 'preview', 'development'],
				type: 'encrypted',
			},
		])

		await expect(
			generate({
				projectIdOrName: 'my-app',
				key: 'AUTH_SECRET',
				targets: ['production'],
				overwrite: true,
			}),
		).rejects.toThrow(/env_all.*Nothing was written/)
		expect(postedBodies()).toHaveLength(0)
	})

	it('never leaks the value in a thrown error', async () => {
		mockEnvList()
		vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
			const sent = JSON.parse(String(init?.body))
			return makeFetchResponse(
				{ error: { message: `bad value ${sent.value}` } },
				{ status: 400 },
			)
		})

		let caught: unknown
		try {
			await generate({ projectIdOrName: 'my-app', key: 'AUTH_SECRET' })
		} catch (error) {
			caught = error
		}
		const [body] = postedBodies()
		expect(caught).toBeInstanceOf(Error)
		const message = (caught as Error).message
		expect(message).toMatch(/Failed to store AUTH_SECRET/)
		expect(message).toContain('[REDACTED]')
		expect(message).not.toContain(String(body.value))
		expect(message).not.toContain(CREDS.token)
	})

	it('reports what was already stored when the development write fails', async () => {
		mockEnvList()
		mockCreated('env_sensitive')
		vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
			const sent = JSON.parse(String(init?.body))
			return makeFetchResponse(`nope ${sent.value}`, { status: 500 })
		})

		const error = (await generate({
			projectIdOrName: 'my-app',
			key: 'AUTH_SECRET',
			targets: ['production', 'development'],
		}).catch((e: unknown) => e)) as Error

		const [first] = postedBodies()
		expect(error.message).toMatch(
			/Already stored: sensitive entry for production/,
		)
		expect(error.message).not.toContain(String(first.value))
	})

	it('redacts the value from a "failed" list in a 200 response', async () => {
		mockEnvList()
		vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
			const sent = JSON.parse(String(init?.body))
			return makeFetchResponse({
				created: [],
				failed: [{ error: { message: `rejected ${sent.value}` } }],
			})
		})

		const error = (await generate({
			projectIdOrName: 'my-app',
			key: 'AUTH_SECRET',
		}).catch((e: unknown) => e)) as Error

		const [body] = postedBodies()
		expect(error.message).toMatch(/Vercel refused AUTH_SECRET/)
		expect(error.message).not.toContain(String(body.value))
	})

	it('refuses without a saved token and calls nothing', async () => {
		await expect(
			handleSecretTool(
				'vercel_generate_secret',
				{ projectIdOrName: 'a', key: 'S' },
				{ token: ' ', teamId: null },
			),
		).rejects.toThrow(/Save one on the Connections page/)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('throws on an unknown tool name', async () => {
		await expect(handleSecretTool('nope', {}, CREDS)).rejects.toThrow(
			/Unknown secret tool/,
		)
	})
})
