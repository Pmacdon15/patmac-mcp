import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFetchResponse } from './helpers'

interface Row {
	user_id: string
	key_ciphertext: string
	label: string | null
	updated_at: string
}

const db = vi.hoisted(() => ({
	rows: new Map<string, Row>(),
	queries: [] as string[],
	fail: null as null | ((query: string) => Error | null),
	neon: vi.fn(),
}))

vi.mock('@neondatabase/serverless', () => ({ neon: db.neon }))

function fakeSql(strings: TemplateStringsArray, ...values: unknown[]) {
	const query = strings.join('?').replace(/\s+/g, ' ').trim()
	db.queries.push(query)
	const failure = db.fail?.(query)
	if (failure) return Promise.reject(failure)
	if (query.startsWith('create table')) return Promise.resolve([])
	if (query.startsWith('insert into clerk_platform_keys')) {
		const [userId, sealed, label] = values as string[]
		db.rows.set(userId, {
			user_id: userId,
			key_ciphertext: sealed,
			label,
			updated_at: '2026-12-31T12:00:00.000Z',
		})
		return Promise.resolve([])
	}
	if (query.startsWith('select')) {
		const row = db.rows.get(values[0] as string)
		return Promise.resolve(row ? [row] : [])
	}
	if (query.startsWith('delete')) {
		db.rows.delete(values[0] as string)
		return Promise.resolve([])
	}
	return Promise.reject(new Error(`unexpected query: ${query}`))
}

import {
	deleteClerkPlatformKey,
	getClerkPlatformConnection,
	getClerkPlatformKeyForUser,
	NOT_CONFIGURED,
	resetClerkPlatformKeyStore,
	saveClerkPlatformKey,
} from '../lib/clerk-platform-keys'
import { encryptionKey, encryptSecret } from '../lib/vercel-tokens'

const HEX_KEY = 'a'.repeat(64)
const KEY = 'ak_live_abcdefghijklmnopqrstuvwxyz0123'

function clerkOk(body: Record<string, unknown> = {}) {
	return vi.fn(async (url: string | URL) => {
		if (String(url) === 'https://api.clerk.com/v1/platform/me') {
			return makeFetchResponse({
				object: 'platform_principal',
				auth_strategy: 'api_key',
				subject: 'org_workspace123',
				actor: 'ak_id_1',
				scopes: ['applications:read'],
				...body,
			})
		}
		return makeFetchResponse({}, { status: 404 })
	})
}

describe('lib/clerk-platform-keys', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		db.rows.clear()
		db.queries.length = 0
		db.fail = null
		db.neon.mockReset()
		db.neon.mockImplementation(() => fakeSql)
		resetClerkPlatformKeyStore()
		process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY
		process.env.DATABASE_URL = 'postgres://db.example/neondb'
		vi.stubGlobal('fetch', clerkOk())
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	describe('saveClerkPlatformKey', () => {
		it('checks the key with Clerk and stores it encrypted', async () => {
			const result = await saveClerkPlatformKey('user_1', {
				key: `  ${KEY}  `,
			})
			expect(result).toEqual({
				ok: true,
				label: 'Workspace org_workspace123',
			})
			expect(JSON.stringify(result)).not.toContain(KEY)

			const fetchMock = vi.mocked(fetch)
			expect(fetchMock).toHaveBeenCalledTimes(1)
			const [url, init] = fetchMock.mock.calls[0]
			expect(String(url)).toBe('https://api.clerk.com/v1/platform/me')
			expect(
				(init?.headers as Record<string, string> | undefined)
					?.Authorization,
			).toBe(`Bearer ${KEY}`)

			const row = db.rows.get('user_1')
			expect(row?.key_ciphertext).toMatch(/^v1\./)
			expect(row?.key_ciphertext).not.toContain(KEY)
			expect(row?.label).toBe('Workspace org_workspace123')
			expect(db.queries.some((q) => q.includes(KEY))).toBe(false)
			expect(db.queries[0]).toContain(
				'create table if not exists clerk_platform_keys',
			)
			expect(db.neon).toHaveBeenCalledWith('postgres://db.example/neondb')
		})

		it('falls back to a generic label for an odd principal', async () => {
			for (const subject of [undefined, 42, 'has spaces <b>', '']) {
				vi.stubGlobal('fetch', clerkOk({ subject }))
				expect(
					await saveClerkPlatformKey('user_1', { key: KEY }),
				).toEqual({ ok: true, label: 'Clerk workspace' })
			}
		})

		it('validates the input before calling Clerk', async () => {
			const cases: Array<[unknown, string]> = [
				[undefined, 'Paste your Clerk Platform API key'],
				[{}, 'Paste your Clerk Platform API key'],
				[{ key: 42 }, 'Paste your Clerk Platform API key'],
				[{ key: 'short' }, 'too short'],
				[{ key: 'x'.repeat(501) }, 'too long'],
				[{ key: 'abcdefghij klmnopqrstuvw' }, "can't contain spaces"],
			]
			for (const [input, message] of cases) {
				const result = await saveClerkPlatformKey('user_1', input)
				expect(result.ok, message).toBe(false)
				expect(result.ok ? '' : result.error).toContain(message)
			}
			expect(await saveClerkPlatformKey('', { key: KEY })).toEqual({
				ok: false,
				error: 'Sign in first.',
			})
			expect(fetch).not.toHaveBeenCalled()
			expect(db.rows.size).toBe(0)
		})

		it('refuses keys Clerk rejects, without storing them', async () => {
			for (const status of [401, 403]) {
				vi.stubGlobal(
					'fetch',
					vi.fn(async () =>
						makeFetchResponse({ errors: [] }, { status }),
					),
				)
				const result = await saveClerkPlatformKey('user_1', {
					key: KEY,
				})
				expect(result.ok ? '' : result.error).toContain(
					'Clerk refused this key',
				)
			}

			vi.stubGlobal(
				'fetch',
				vi.fn(async () => makeFetchResponse('oops', { status: 500 })),
			)
			const down = await saveClerkPlatformKey('user_1', { key: KEY })
			expect(down.ok ? '' : down.error).toContain('HTTP 500')

			vi.stubGlobal(
				'fetch',
				vi.fn(async () => {
					throw new Error('network down')
				}),
			)
			const offline = await saveClerkPlatformKey('user_1', { key: KEY })
			expect(offline.ok ? '' : offline.error).toContain(
				'Could not reach Clerk',
			)
			expect(db.rows.size).toBe(0)
		})

		it('explains a server without the key or the database', async () => {
			delete process.env.TOKEN_ENCRYPTION_KEY
			expect(await saveClerkPlatformKey('user_1', { key: KEY })).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			process.env.TOKEN_ENCRYPTION_KEY = 'c2hvcnQ='
			const short = await saveClerkPlatformKey('user_1', { key: KEY })
			expect(short.ok ? '' : short.error).toMatch(
				/^Clerk Platform API keys aren't set up.*must be 32 bytes/,
			)
			process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY
			delete process.env.DATABASE_URL
			expect(await saveClerkPlatformKey('user_1', { key: KEY })).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			expect(fetch).not.toHaveBeenCalled()
		})

		it('reports database failures without details', async () => {
			db.fail = (q) =>
				q.startsWith('insert') ? new Error('connection reset') : null
			expect(await saveClerkPlatformKey('user_1', { key: KEY })).toEqual({
				ok: false,
				error: 'Could not save the key. Try again in a minute.',
			})
		})

		it('retries creating the table after a failure', async () => {
			db.fail = (q) =>
				q.startsWith('create') ? new Error('db asleep') : null
			expect(
				(await saveClerkPlatformKey('user_1', { key: KEY })).ok,
			).toBe(false)
			db.fail = null
			expect(
				(await saveClerkPlatformKey('user_1', { key: KEY })).ok,
			).toBe(true)
			expect(
				db.queries.filter((q) => q.startsWith('create')),
			).toHaveLength(2)
			await getClerkPlatformConnection('user_1')
			expect(
				db.queries.filter((q) => q.startsWith('create')),
			).toHaveLength(2)
		})
	})

	describe('reading and deleting', () => {
		it('shows the connection and hands the decrypted key to tools', async () => {
			expect(await getClerkPlatformConnection('user_1')).toEqual({
				connected: false,
				label: null,
				updatedAt: null,
			})
			expect(await getClerkPlatformKeyForUser('user_1')).toBeNull()

			await saveClerkPlatformKey('user_1', { key: KEY })
			const connection = await getClerkPlatformConnection('user_1')
			expect(connection).toEqual({
				connected: true,
				label: 'Workspace org_workspace123',
				updatedAt: '2026-12-31T12:00:00.000Z',
			})
			expect(JSON.stringify(connection)).not.toContain(KEY)
			expect(await getClerkPlatformKeyForUser('user_1')).toBe(KEY)
			// Another user's lookup never returns this key.
			expect(await getClerkPlatformKeyForUser('user_2')).toBeNull()

			const row = db.rows.get('user_1') as Row
			row.updated_at = 'not a date'
			expect(
				(await getClerkPlatformConnection('user_1')).updatedAt,
			).toBeNull()
		})

		it('reads a value sealed by the shared Vercel token helpers', async () => {
			db.rows.set('user_1', {
				user_id: 'user_1',
				key_ciphertext: encryptSecret(KEY, encryptionKey()),
				label: null,
				updated_at: '2026-12-31T12:00:00.000Z',
			})
			expect(await getClerkPlatformKeyForUser('user_1')).toBe(KEY)
		})

		it('explains a key sealed under another encryption key', async () => {
			db.rows.set('user_1', {
				user_id: 'user_1',
				key_ciphertext: encryptSecret(KEY, randomBytes(32)),
				label: null,
				updated_at: '2026-12-31T12:00:00.000Z',
			})
			await expect(getClerkPlatformKeyForUser('user_1')).rejects.toThrow(
				'Clerk Platform API key could not be decrypted',
			)
		})

		it('deletes the key', async () => {
			await saveClerkPlatformKey('user_1', { key: KEY })
			expect(await deleteClerkPlatformKey('user_1')).toEqual({
				ok: true,
			})
			expect(db.rows.size).toBe(0)
			expect((await getClerkPlatformConnection('user_1')).connected).toBe(
				false,
			)
			expect(await deleteClerkPlatformKey('')).toEqual({
				ok: false,
				error: 'Sign in first.',
			})
		})

		it('handles a server without storage and database failures', async () => {
			expect(await getClerkPlatformConnection('')).toMatchObject({
				connected: false,
			})
			expect(await getClerkPlatformKeyForUser('')).toBeNull()

			delete process.env.DATABASE_URL
			expect(await getClerkPlatformConnection('user_1')).toMatchObject({
				connected: false,
			})
			expect(await deleteClerkPlatformKey('user_1')).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			await expect(getClerkPlatformKeyForUser('user_1')).rejects.toThrow(
				NOT_CONFIGURED,
			)

			process.env.DATABASE_URL = 'postgres://db.example/other'
			db.fail = (q) => (q.startsWith('delete') ? new Error('boom') : null)
			expect(await deleteClerkPlatformKey('user_1')).toEqual({
				ok: false,
				error: 'Could not remove the key. Try again in a minute.',
			})

			delete process.env.TOKEN_ENCRYPTION_KEY
			await expect(getClerkPlatformKeyForUser('user_1')).rejects.toThrow(
				NOT_CONFIGURED,
			)
		})
	})
})
