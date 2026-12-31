import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { neon } from '@neondatabase/serverless'
import { z } from 'zod'

/*
 * Subscribers' own Vercel tokens. Vercel has no OAuth app flow for this, so a
 * subscriber pastes a token they made (ideally scoped to one team and with an
 * expiry). It is checked against Vercel, encrypted with AES-256-GCM under
 * TOKEN_ENCRYPTION_KEY and stored in Neon (DATABASE_URL). The token itself is
 * never logged or returned: only the Vercel username, team and dates are.
 *
 * Table: db/migrations/001_vercel_tokens.sql (also created on first use).
 */

const VERCEL_API_URL = 'https://api.vercel.com'
const USER_AGENT = 'patmac-mcp/1.1.0'
const REQUEST_TIMEOUT_MS = 10_000
const CIPHER_VERSION = 'v1'

export const NOT_CONFIGURED = "Vercel tokens aren't set up on this server."

export interface VercelConnection {
	connected: boolean
	teamId: string | null
	label: string | null
	updatedAt: string | null
	expiresAt: string | null
}

export type SaveVercelTokenResult =
	| { ok: true; label: string; teamId: string | null }
	| { ok: false; error: string }

export type DeleteVercelTokenResult =
	{ ok: true } | { ok: false; error: string }

export interface StoredVercelToken {
	token: string
	teamId: string | null
}

const TEAM_ID_PATTERN = /^team_[A-Za-z0-9]+$/

const saveInputSchema = z.object(
	{
		token: z
			.string({ error: 'Paste your Vercel token.' })
			.trim()
			.min(
				20,
				'That token looks too short. Paste the whole Vercel token.',
			)
			.max(200, 'That token looks too long. Paste only the Vercel token.')
			.regex(/^\S+$/, "A Vercel token can't contain spaces."),
		teamId: z
			.string()
			.trim()
			.nullish()
			.refine(
				(value) => !value || TEAM_ID_PATTERN.test(value),
				'A team ID starts with team_ (find it in your team settings on Vercel).',
			),
	},
	{ error: 'Paste your Vercel token.' },
)

// ---------------------------------------------------------------- crypto

/**
 * The 32-byte key from TOKEN_ENCRYPTION_KEY, given as 64 hex characters or
 * base64 / base64url. Throws NOT_CONFIGURED when it is missing or the wrong
 * length.
 */
export function encryptionKey(): Buffer {
	const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim()
	if (!raw) throw new Error(NOT_CONFIGURED)
	const key = /^[0-9a-fA-F]{64}$/.test(raw)
		? Buffer.from(raw, 'hex')
		: Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
	if (key.length !== 32) {
		throw new Error(
			`${NOT_CONFIGURED} TOKEN_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).`,
		)
	}
	return key
}

/** Encrypts with AES-256-GCM: `v1.<iv>.<tag>.<ciphertext>`, each base64url. */
export function encryptSecret(plain: string, key: Buffer): string {
	const iv = randomBytes(12)
	const cipher = createCipheriv('aes-256-gcm', key, iv)
	const ciphertext = Buffer.concat([
		cipher.update(plain, 'utf8'),
		cipher.final(),
	])
	const tag = cipher.getAuthTag()
	return [
		CIPHER_VERSION,
		iv.toString('base64url'),
		tag.toString('base64url'),
		ciphertext.toString('base64url'),
	].join('.')
}

/** Reverses encryptSecret. Throws on a wrong key or a tampered value. */
export function decryptSecret(sealed: string, key: Buffer): string {
	const parts = sealed.split('.')
	if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
		throw new Error('Stored Vercel token is in an unknown format.')
	}
	const [, iv, tag, ciphertext] = parts
	const decipher = createDecipheriv(
		'aes-256-gcm',
		key,
		Buffer.from(iv, 'base64url'),
	)
	decipher.setAuthTag(Buffer.from(tag, 'base64url'))
	try {
		return Buffer.concat([
			decipher.update(Buffer.from(ciphertext, 'base64url')),
			decipher.final(),
		]).toString('utf8')
	} catch {
		throw new Error(
			'The stored Vercel token could not be decrypted (TOKEN_ENCRYPTION_KEY changed?). Save the token again.',
		)
	}
}

// -------------------------------------------------------------- database

type Sql = ReturnType<typeof neon>

let sqlClient: Sql | null = null
let sqlUrl = ''
let tableReady: Promise<unknown> | null = null

/** Forgets the database client (used by tests). */
export function resetVercelTokenStore(): void {
	sqlClient = null
	sqlUrl = ''
	tableReady = null
}

async function database(): Promise<Sql> {
	const url = process.env.DATABASE_URL?.trim()
	if (!url) throw new Error(NOT_CONFIGURED)
	if (!sqlClient || sqlUrl !== url) {
		sqlClient = neon(url)
		sqlUrl = url
		tableReady = null
	}
	const sql = sqlClient
	if (!tableReady) {
		tableReady = sql`create table if not exists vercel_tokens (
			user_id text primary key,
			token_ciphertext text not null,
			team_id text,
			token_label text,
			expires_at timestamptz,
			created_at timestamptz not null default now(),
			updated_at timestamptz not null default now()
		)`.catch((err: unknown) => {
			tableReady = null
			throw err
		})
	}
	await tableReady
	return sql
}

interface TokenRow {
	token_ciphertext: string
	team_id: string | null
	token_label: string | null
	expires_at: string | Date | null
	updated_at: string | Date | null
}

function toIso(value: string | Date | null | undefined): string | null {
	if (value === null || value === undefined) return null
	const date = value instanceof Date ? value : new Date(value)
	return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

async function selectRow(userId: string): Promise<TokenRow | null> {
	const sql = await database()
	const rows = (await sql`
		select token_ciphertext, team_id, token_label, expires_at, updated_at
		from vercel_tokens where user_id = ${userId}
	`) as TokenRow[]
	return rows[0] ?? null
}

// ---------------------------------------------------------------- Vercel

async function vercelGet(
	path: string,
	token: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await fetch(`${VERCEL_API_URL}${path}`, {
		headers: {
			Accept: 'application/json',
			Authorization: `Bearer ${token}`,
			'User-Agent': USER_AGENT,
		},
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})
	const body = (await response.json().catch(() => ({}))) as Record<
		string,
		unknown
	>
	return { status: response.status, body }
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err)
}

// ------------------------------------------------------------------ API

/**
 * Checks a pasted Vercel token (and team ID, if given) against Vercel, then
 * stores it encrypted for the user, replacing any earlier one.
 */
export async function saveVercelToken(
	userId: string,
	input: unknown,
): Promise<SaveVercelTokenResult> {
	if (!userId) return { ok: false, error: 'Sign in first.' }

	const parsed = saveInputSchema.safeParse(input)
	if (!parsed.success) {
		return {
			ok: false,
			error: parsed.error.issues[0]?.message ?? 'Check the token.',
		}
	}
	const token = parsed.data.token
	const teamId = parsed.data.teamId || null

	let key: Buffer
	try {
		key = encryptionKey()
		if (!process.env.DATABASE_URL?.trim()) throw new Error(NOT_CONFIGURED)
	} catch (err) {
		return { ok: false, error: errorMessage(err) }
	}

	let label: string
	let expiresAt: string | null = null
	try {
		const user = await vercelGet('/v2/user', token)
		if (user.status === 401 || user.status === 403) {
			return {
				ok: false,
				error: 'Vercel refused this token. Check that you copied it whole and that it has not expired or been revoked.',
			}
		}
		if (user.status < 200 || user.status >= 300) {
			return {
				ok: false,
				error: `Vercel could not check the token right now (HTTP ${user.status}). Try again in a minute.`,
			}
		}
		const account = (user.body.user ?? {}) as Record<string, unknown>
		label =
			(typeof account.username === 'string' && account.username) ||
			(typeof account.email === 'string' && account.email) ||
			'Vercel account'

		if (teamId) {
			const team = await vercelGet(
				`/v2/teams/${encodeURIComponent(teamId)}`,
				token,
			)
			if (team.status < 200 || team.status >= 300) {
				return {
					ok: false,
					error: `This token can't open team ${teamId}. Check the team ID, or make a token scoped to that team.`,
				}
			}
		}

		// Best effort: the token's own expiry, when Vercel reports one.
		const current = await vercelGet('/v5/user/tokens/current', token).catch(
			() => null,
		)
		const expiry = (current?.body.token as { expiresAt?: unknown })
			?.expiresAt
		if (typeof expiry === 'number' && expiry > 0) {
			expiresAt = new Date(expiry).toISOString()
		}
	} catch {
		return {
			ok: false,
			error: 'Could not reach Vercel to check the token. Try again in a minute.',
		}
	}

	try {
		const sql = await database()
		const sealed = encryptSecret(token, key)
		await sql`
			insert into vercel_tokens
				(user_id, token_ciphertext, team_id, token_label, expires_at, updated_at)
			values (${userId}, ${sealed}, ${teamId}, ${label}, ${expiresAt}, now())
			on conflict (user_id) do update set
				token_ciphertext = excluded.token_ciphertext,
				team_id = excluded.team_id,
				token_label = excluded.token_label,
				expires_at = excluded.expires_at,
				updated_at = now()
		`
	} catch (err) {
		const message = errorMessage(err)
		return {
			ok: false,
			error: message.startsWith(NOT_CONFIGURED)
				? message
				: 'Could not save the token. Try again in a minute.',
		}
	}

	return { ok: true, label, teamId }
}

/** What the Connections page shows about the user's Vercel token. */
export async function getVercelConnection(
	userId: string,
): Promise<VercelConnection> {
	const none: VercelConnection = {
		connected: false,
		teamId: null,
		label: null,
		updatedAt: null,
		expiresAt: null,
	}
	if (!userId) return none
	let row: TokenRow | null
	try {
		row = await selectRow(userId)
	} catch {
		return none
	}
	if (!row) return none
	const expiresAt = toIso(row.expires_at)
	// An expired token is refused by getVercelTokenForUser, so don't show it
	// as connected either.
	const expired = expiresAt !== null && Date.parse(expiresAt) <= Date.now()
	return {
		connected: !expired,
		teamId: row.team_id,
		label: row.token_label,
		updatedAt: toIso(row.updated_at),
		expiresAt,
	}
}

/** Forgets the user's Vercel token. */
export async function deleteVercelToken(
	userId: string,
): Promise<DeleteVercelTokenResult> {
	if (!userId) return { ok: false, error: 'Sign in first.' }
	try {
		const sql = await database()
		await sql`delete from vercel_tokens where user_id = ${userId}`
		return { ok: true }
	} catch (err) {
		const message = errorMessage(err)
		return {
			ok: false,
			error: message.startsWith(NOT_CONFIGURED)
				? message
				: 'Could not remove the token. Try again in a minute.',
		}
	}
}

/**
 * The user's decrypted Vercel token and team, for running their tools; null
 * when none is saved or it has expired. Server-only: never send it to a
 * browser. Throws NOT_CONFIGURED when the server lacks the key or database.
 */
export async function getVercelTokenForUser(
	userId: string,
	now = Date.now(),
): Promise<StoredVercelToken | null> {
	if (!userId) return null
	const key = encryptionKey()
	const row = await selectRow(userId)
	if (!row) return null
	const expiresAt = toIso(row.expires_at)
	if (expiresAt && Date.parse(expiresAt) <= now) return null
	return {
		token: decryptSecret(row.token_ciphertext, key),
		teamId: row.team_id,
	}
}
