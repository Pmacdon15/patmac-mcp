import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFetchResponse } from './helpers'

interface Row {
	user_id: string
	token_ciphertext: string
	team_id: string | null
	token_label: string | null
	expires_at: string | null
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
	if (query.startsWith('insert into vercel_tokens')) {
		const [userId, sealed, teamId, label, expiresAt] = values as Array<
			string | null
		>
		db.rows.set(userId as string, {
			user_id: userId as string,
			token_ciphertext: sealed as string,
			team_id: teamId,
			token_label: label,
			expires_at: expiresAt,
			updated_at: '2026-12-30T12:00:00.000Z',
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
	decryptSecret,
	deleteVercelToken,
	encryptionKey,
	encryptSecret,
	getVercelConnection,
	getVercelTokenForUser,
	NOT_CONFIGURED,
	resetVercelTokenStore,
	saveVercelToken,
} from '../lib/vercel-tokens'

const HEX_KEY = 'a'.repeat(64)
const TOKEN = 'vcp_abcdefghijklmnopqrstuvwxyz0123'

function vercelOk(
	opts: { username?: string; email?: string; expiresAt?: unknown } = {},
) {
	return vi.fn(async (url: string | URL) => {
		const path = new URL(String(url)).pathname
		if (path === '/v2/user') {
			return makeFetchResponse({
				user: {
					...(opts.username === undefined
						? { username: 'pat' }
						: opts.username
							? { username: opts.username }
							: {}),
					...(opts.email ? { email: opts.email } : {}),
				},
			})
		}
		if (path.startsWith('/v2/teams/')) {
			return makeFetchResponse({ id: path.split('/').pop() })
		}
		if (path === '/v5/user/tokens/current') {
			return makeFetchResponse({
				token: { id: 't', expiresAt: opts.expiresAt },
			})
		}
		return makeFetchResponse({}, { status: 404 })
	})
}

describe('lib/vercel-tokens', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		db.rows.clear()
		db.queries.length = 0
		db.fail = null
		db.neon.mockReset()
		db.neon.mockImplementation(() => fakeSql)
		resetVercelTokenStore()
		process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY
		process.env.DATABASE_URL = 'postgres://db.example/neondb'
		vi.stubGlobal('fetch', vercelOk({ expiresAt: 1_900_000_000_000 }))
	})

	afterEach(() => {
		process.env = { ...originalEnv }
		vi.unstubAllGlobals()
	})

	describe('encryption', () => {
		it('round-trips with a hex or base64 key and a fresh IV each time', () => {
			const hexKey = encryptionKey()
			expect(hexKey).toHaveLength(32)
			const a = encryptSecret(TOKEN, hexKey)
			const b = encryptSecret(TOKEN, hexKey)
			expect(a).not.toBe(b)
			expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/)
			expect(a).not.toContain(TOKEN)
			expect(decryptSecret(a, hexKey)).toBe(TOKEN)

			const raw = randomBytes(32)
			for (const encoded of [
				raw.toString('base64'),
				raw.toString('base64url'),
			]) {
				process.env.TOKEN_ENCRYPTION_KEY = encoded
				expect(encryptionKey().equals(raw)).toBe(true)
			}
		})

		it('refuses a wrong key, a tampered value or an unknown format', () => {
			const sealed = encryptSecret(TOKEN, encryptionKey())
			expect(() => decryptSecret(sealed, randomBytes(32))).toThrow(
				'could not be decrypted',
			)
			const parts = sealed.split('.')
			parts[3] = Buffer.from('tampered').toString('base64url')
			expect(() =>
				decryptSecret(parts.join('.'), encryptionKey()),
			).toThrow('could not be decrypted')
			expect(() => decryptSecret('v2.a.b.c', encryptionKey())).toThrow(
				'unknown format',
			)
			expect(() => decryptSecret('nope', encryptionKey())).toThrow(
				'unknown format',
			)
		})

		it('explains a missing or wrong-length key', () => {
			delete process.env.TOKEN_ENCRYPTION_KEY
			expect(() => encryptionKey()).toThrow(NOT_CONFIGURED)
			process.env.TOKEN_ENCRYPTION_KEY = 'c2hvcnQ='
			expect(() => encryptionKey()).toThrow('must be 32 bytes')
		})
	})

	describe('saveVercelToken', () => {
		it('checks the token with Vercel and stores it encrypted', async () => {
			const result = await saveVercelToken('user_1', {
				token: `  ${TOKEN}  `,
				teamId: 'team_abc123',
			})
			expect(result).toEqual({
				ok: true,
				label: 'pat',
				teamId: 'team_abc123',
			})
			expect(JSON.stringify(result)).not.toContain(TOKEN)

			const fetchMock = vi.mocked(fetch)
			const paths = fetchMock.mock.calls.map(
				([url]) => new URL(String(url)).pathname,
			)
			expect(paths).toEqual([
				'/v2/user',
				'/v2/teams/team_abc123',
				'/v5/user/tokens/current',
			])
			for (const [, init] of fetchMock.mock.calls) {
				expect(
					(init?.headers as Record<string, string> | undefined)
						?.Authorization,
				).toBe(`Bearer ${TOKEN}`)
			}

			const row = db.rows.get('user_1')
			expect(row?.token_ciphertext).toMatch(/^v1\./)
			expect(row?.token_ciphertext).not.toContain(TOKEN)
			expect(row?.team_id).toBe('team_abc123')
			expect(row?.token_label).toBe('pat')
			expect(row?.expires_at).toBe(
				new Date(1_900_000_000_000).toISOString(),
			)
			expect(db.queries.some((q) => q.includes(TOKEN))).toBe(false)
			expect(db.queries[0]).toContain(
				'create table if not exists vercel_tokens',
			)
			expect(db.neon).toHaveBeenCalledWith('postgres://db.example/neondb')
		})

		it('stores a token without a team and labels it by email when there is no username', async () => {
			vi.stubGlobal(
				'fetch',
				vercelOk({ username: '', email: 'pat@example.com' }),
			)
			expect(await saveVercelToken('user_1', { token: TOKEN })).toEqual({
				ok: true,
				label: 'pat@example.com',
				teamId: null,
			})
			expect(db.rows.get('user_1')?.team_id).toBeNull()
			expect(db.rows.get('user_1')?.expires_at).toBeNull()

			vi.stubGlobal('fetch', vercelOk({ username: '' }))
			expect(
				await saveVercelToken('user_2', { token: TOKEN, teamId: '' }),
			).toMatchObject({ ok: true, label: 'Vercel account', teamId: null })
		})

		it('validates the input before calling Vercel', async () => {
			const cases: Array<[unknown, string]> = [
				[undefined, 'Paste your Vercel token'],
				[{}, 'Paste your Vercel token'],
				[{ token: 42 }, 'Paste your Vercel token'],
				[{ token: 'short' }, 'too short'],
				[{ token: 'x'.repeat(201) }, 'too long'],
				[{ token: 'abcdefghij klmnopqrstuvw' }, "can't contain spaces"],
				[{ token: TOKEN, teamId: 'my-team' }, 'starts with team_'],
			]
			for (const [input, message] of cases) {
				const result = await saveVercelToken('user_1', input)
				expect(result.ok, message).toBe(false)
				expect(result.ok ? '' : result.error).toContain(message)
			}
			expect(await saveVercelToken('', { token: TOKEN })).toEqual({
				ok: false,
				error: 'Sign in first.',
			})
			expect(fetch).not.toHaveBeenCalled()
			expect(db.rows.size).toBe(0)
		})

		it('refuses tokens Vercel rejects, without storing them', async () => {
			for (const status of [401, 403]) {
				vi.stubGlobal(
					'fetch',
					vi.fn(async () =>
						makeFetchResponse({ error: {} }, { status }),
					),
				)
				const result = await saveVercelToken('user_1', { token: TOKEN })
				expect(result).toMatchObject({ ok: false })
				expect(result.ok ? '' : result.error).toContain(
					'Vercel refused this token',
				)
			}

			vi.stubGlobal(
				'fetch',
				vi.fn(async () => makeFetchResponse('oops', { status: 500 })),
			)
			const down = await saveVercelToken('user_1', { token: TOKEN })
			expect(down.ok ? '' : down.error).toContain('HTTP 500')

			vi.stubGlobal(
				'fetch',
				vi.fn(async () => {
					throw new Error('network down')
				}),
			)
			const offline = await saveVercelToken('user_1', { token: TOKEN })
			expect(offline.ok ? '' : offline.error).toContain(
				'Could not reach Vercel',
			)
			expect(db.rows.size).toBe(0)
		})

		it("refuses a team the token can't open", async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (url: string | URL) =>
					new URL(String(url)).pathname === '/v2/user'
						? makeFetchResponse({ user: { username: 'pat' } })
						: makeFetchResponse({}, { status: 403 }),
				),
			)
			const result = await saveVercelToken('user_1', {
				token: TOKEN,
				teamId: 'team_other',
			})
			expect(result).toEqual({
				ok: false,
				error: "This token can't open team team_other. Check the team ID, or make a token scoped to that team.",
			})
			expect(db.rows.size).toBe(0)
		})

		it('still saves when the token expiry lookup fails', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (url: string | URL) => {
					if (new URL(String(url)).pathname === '/v2/user') {
						return makeFetchResponse({ user: { username: 'pat' } })
					}
					throw new Error('nope')
				}),
			)
			expect(await saveVercelToken('user_1', { token: TOKEN })).toEqual({
				ok: true,
				label: 'pat',
				teamId: null,
			})
		})

		it('explains a server without the key or the database', async () => {
			delete process.env.TOKEN_ENCRYPTION_KEY
			expect(await saveVercelToken('user_1', { token: TOKEN })).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY
			delete process.env.DATABASE_URL
			expect(await saveVercelToken('user_1', { token: TOKEN })).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			expect(fetch).not.toHaveBeenCalled()
		})

		it('reports database failures without details', async () => {
			db.fail = (q) =>
				q.startsWith('insert') ? new Error('connection reset') : null
			expect(await saveVercelToken('user_1', { token: TOKEN })).toEqual({
				ok: false,
				error: 'Could not save the token. Try again in a minute.',
			})
		})

		it('retries creating the table after a failure', async () => {
			db.fail = (q) =>
				q.startsWith('create') ? new Error('db asleep') : null
			expect((await saveVercelToken('user_1', { token: TOKEN })).ok).toBe(
				false,
			)
			db.fail = null
			expect((await saveVercelToken('user_1', { token: TOKEN })).ok).toBe(
				true,
			)
			expect(
				db.queries.filter((q) => q.startsWith('create')),
			).toHaveLength(2)
			// Created once per process after it succeeds.
			await getVercelConnection('user_1')
			expect(
				db.queries.filter((q) => q.startsWith('create')),
			).toHaveLength(2)
		})
	})

	describe('reading and deleting', () => {
		it('shows the connection and hands the decrypted token to tools', async () => {
			expect(await getVercelConnection('user_1')).toEqual({
				connected: false,
				teamId: null,
				label: null,
				updatedAt: null,
				expiresAt: null,
			})
			expect(await getVercelTokenForUser('user_1')).toBeNull()

			await saveVercelToken('user_1', {
				token: TOKEN,
				teamId: 'team_abc123',
			})
			expect(await getVercelConnection('user_1')).toEqual({
				connected: true,
				teamId: 'team_abc123',
				label: 'pat',
				updatedAt: '2026-12-30T12:00:00.000Z',
				expiresAt: new Date(1_900_000_000_000).toISOString(),
			})
			expect(
				JSON.stringify(await getVercelConnection('user_1')),
			).not.toContain(TOKEN)
			expect(await getVercelTokenForUser('user_1')).toEqual({
				token: TOKEN,
				teamId: 'team_abc123',
			})
			// Another user's lookup never returns this token.
			expect(await getVercelTokenForUser('user_2')).toBeNull()
		})

		it('treats an expired token as not connected for tools', async () => {
			await saveVercelToken('user_1', { token: TOKEN })
			const row = db.rows.get('user_1') as Row
			expect(
				await getVercelTokenForUser('user_1', 1_900_000_000_001),
			).toBeNull()
			row.expires_at = 'not a date'
			row.updated_at = new Date(0) as unknown as string
			expect(await getVercelTokenForUser('user_1')).toEqual({
				token: TOKEN,
				teamId: null,
			})
			expect((await getVercelConnection('user_1')).expiresAt).toBeNull()
			expect((await getVercelConnection('user_1')).updatedAt).toBe(
				new Date(0).toISOString(),
			)
		})

		it('shows an expired token as not connected on the page', async () => {
			await saveVercelToken('user_1', { token: TOKEN })
			const row = db.rows.get('user_1') as Row
			row.expires_at = new Date(Date.now() - 60_000).toISOString()
			const connection = await getVercelConnection('user_1')
			expect(connection.connected).toBe(false)
			expect(connection.expiresAt).toBe(row.expires_at)
		})

		it('deletes the token', async () => {
			await saveVercelToken('user_1', { token: TOKEN })
			expect(await deleteVercelToken('user_1')).toEqual({ ok: true })
			expect(db.rows.size).toBe(0)
			expect((await getVercelConnection('user_1')).connected).toBe(false)
			expect(await deleteVercelToken('')).toEqual({
				ok: false,
				error: 'Sign in first.',
			})
		})

		it('handles a server without storage and database failures', async () => {
			expect(await getVercelConnection('')).toMatchObject({
				connected: false,
			})
			expect(await getVercelTokenForUser('')).toBeNull()

			delete process.env.DATABASE_URL
			expect(await getVercelConnection('user_1')).toMatchObject({
				connected: false,
			})
			expect(await deleteVercelToken('user_1')).toEqual({
				ok: false,
				error: NOT_CONFIGURED,
			})
			await expect(getVercelTokenForUser('user_1')).rejects.toThrow(
				NOT_CONFIGURED,
			)

			process.env.DATABASE_URL = 'postgres://db.example/other'
			db.fail = (q) => (q.startsWith('delete') ? new Error('boom') : null)
			expect(await deleteVercelToken('user_1')).toEqual({
				ok: false,
				error: 'Could not remove the token. Try again in a minute.',
			})
			expect(db.neon).toHaveBeenLastCalledWith(
				'postgres://db.example/other',
			)

			delete process.env.TOKEN_ENCRYPTION_KEY
			await expect(getVercelTokenForUser('user_1')).rejects.toThrow(
				NOT_CONFIGURED,
			)
		})
	})
})
