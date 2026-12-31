import { neon } from '@neondatabase/serverless'
import { z } from 'zod'
import {
	decryptSecret,
	encryptionKey,
	encryptSecret,
	NOT_CONFIGURED as VERCEL_NOT_CONFIGURED,
} from './vercel-tokens'

/*
 * Subscribers' own Clerk Platform API keys, for the Clerk service's tools
 * (list applications, copy keys into Vercel, set up production). A subscriber
 * pastes a key made in their Clerk workspace settings. It is checked against
 * Clerk's Platform API (GET /v1/platform/me), encrypted with the same
 * AES-256-GCM helpers and TOKEN_ENCRYPTION_KEY as Vercel tokens, and stored in
 * Neon (DATABASE_URL). The key itself is never logged or returned: only the
 * workspace ID it acts for and the dates are.
 *
 * Table: db/migrations/002_clerk_platform_keys.sql (also created on first use).
 */

const CLERK_PLATFORM_API_URL = 'https://api.clerk.com/v1'
const USER_AGENT = 'patmac-mcp/1.1.0'
const REQUEST_TIMEOUT_MS = 10_000

export const NOT_CONFIGURED =
	"Clerk Platform API keys aren't set up on this server."

export interface ClerkPlatformConnection {
	connected: boolean
	/** Non-secret description of the key, e.g. "Workspace org_123". */
	label: string | null
	updatedAt: string | null
}

export type SaveClerkPlatformKeyResult =
	{ ok: true; label: string } | { ok: false; error: string }

export type DeleteClerkPlatformKeyResult =
	{ ok: true } | { ok: false; error: string }

const saveInputSchema = z.object(
	{
		key: z
			.string({ error: 'Paste your Clerk Platform API key.' })
			.trim()
			.min(
				20,
				'That key looks too short. Paste the whole Clerk Platform API key.',
			)
			.max(
				500,
				'That key looks too long. Paste only the Clerk Platform API key.',
			)
			.regex(/^\S+$/, "A Clerk Platform API key can't contain spaces."),
	},
	{ error: 'Paste your Clerk Platform API key.' },
)

/** Swaps the shared crypto helpers' Vercel wording for Clerk's. */
function clerkMessage(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err)
	if (message.startsWith(VERCEL_NOT_CONFIGURED)) {
		return `${NOT_CONFIGURED}${message.slice(VERCEL_NOT_CONFIGURED.length)}`
	}
	return message
}

// -------------------------------------------------------------- database

type Sql = ReturnType<typeof neon>

let sqlClient: Sql | null = null
let sqlUrl = ''
let tableReady: Promise<unknown> | null = null

/** Forgets the database client (used by tests). */
export function resetClerkPlatformKeyStore(): void {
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
		tableReady = sql`create table if not exists clerk_platform_keys (
			user_id text primary key,
			key_ciphertext text not null,
			label text,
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

interface KeyRow {
	key_ciphertext: string
	label: string | null
	updated_at: string | Date | null
}

function toIso(value: string | Date | null | undefined): string | null {
	if (value === null || value === undefined) return null
	const date = value instanceof Date ? value : new Date(value)
	return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

async function selectRow(userId: string): Promise<KeyRow | null> {
	const sql = await database()
	const rows = (await sql`
		select key_ciphertext, label, updated_at
		from clerk_platform_keys where user_id = ${userId}
	`) as KeyRow[]
	return rows[0] ?? null
}

// ----------------------------------------------------------------- Clerk

async function platformMe(
	key: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await fetch(`${CLERK_PLATFORM_API_URL}/platform/me`, {
		headers: {
			Accept: 'application/json',
			Authorization: `Bearer ${key}`,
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

/** A non-secret label from the principal: the workspace the key acts for. */
function principalLabel(body: Record<string, unknown>): string {
	const subject =
		typeof body.subject === 'string' && /^[\w-]{1,100}$/.test(body.subject)
			? body.subject
			: null
	return subject ? `Workspace ${subject}` : 'Clerk workspace'
}

// ------------------------------------------------------------------ API

/**
 * Checks a pasted Clerk Platform API key against Clerk, then stores it
 * encrypted for the user, replacing any earlier one.
 */
export async function saveClerkPlatformKey(
	userId: string,
	input: unknown,
): Promise<SaveClerkPlatformKeyResult> {
	if (!userId) return { ok: false, error: 'Sign in first.' }

	const parsed = saveInputSchema.safeParse(input)
	if (!parsed.success) {
		return {
			ok: false,
			error: parsed.error.issues[0]?.message ?? 'Check the key.',
		}
	}
	const key = parsed.data.key

	let cipherKey: Buffer
	try {
		cipherKey = encryptionKey()
		if (!process.env.DATABASE_URL?.trim()) throw new Error(NOT_CONFIGURED)
	} catch (err) {
		return { ok: false, error: clerkMessage(err) }
	}

	let label: string
	try {
		const me = await platformMe(key)
		if (me.status === 401 || me.status === 403) {
			return {
				ok: false,
				error: 'Clerk refused this key. Check that you copied the whole Platform API key and that it has not been revoked.',
			}
		}
		if (me.status < 200 || me.status >= 300) {
			return {
				ok: false,
				error: `Clerk could not check the key right now (HTTP ${me.status}). Try again in a minute.`,
			}
		}
		label = principalLabel(me.body)
	} catch {
		return {
			ok: false,
			error: 'Could not reach Clerk to check the key. Try again in a minute.',
		}
	}

	try {
		const sql = await database()
		const sealed = encryptSecret(key, cipherKey)
		await sql`
			insert into clerk_platform_keys
				(user_id, key_ciphertext, label, updated_at)
			values (${userId}, ${sealed}, ${label}, now())
			on conflict (user_id) do update set
				key_ciphertext = excluded.key_ciphertext,
				label = excluded.label,
				updated_at = now()
		`
	} catch (err) {
		const message = clerkMessage(err)
		return {
			ok: false,
			error: message.startsWith(NOT_CONFIGURED)
				? message
				: 'Could not save the key. Try again in a minute.',
		}
	}

	return { ok: true, label }
}

/** What the Connections page shows about the user's Clerk Platform API key. */
export async function getClerkPlatformConnection(
	userId: string,
): Promise<ClerkPlatformConnection> {
	const none: ClerkPlatformConnection = {
		connected: false,
		label: null,
		updatedAt: null,
	}
	if (!userId) return none
	let row: KeyRow | null
	try {
		row = await selectRow(userId)
	} catch {
		return none
	}
	if (!row) return none
	return {
		connected: true,
		label: row.label,
		updatedAt: toIso(row.updated_at),
	}
}

/** Forgets the user's Clerk Platform API key. */
export async function deleteClerkPlatformKey(
	userId: string,
): Promise<DeleteClerkPlatformKeyResult> {
	if (!userId) return { ok: false, error: 'Sign in first.' }
	try {
		const sql = await database()
		await sql`delete from clerk_platform_keys where user_id = ${userId}`
		return { ok: true }
	} catch (err) {
		const message = clerkMessage(err)
		return {
			ok: false,
			error: message.startsWith(NOT_CONFIGURED)
				? message
				: 'Could not remove the key. Try again in a minute.',
		}
	}
}

/**
 * The user's decrypted Clerk Platform API key, for running their tools; null
 * when none is saved. Server-only: never send it to a browser or put it in a
 * tool result. Throws NOT_CONFIGURED when the server lacks the key or database.
 */
export async function getClerkPlatformKeyForUser(
	userId: string,
): Promise<string | null> {
	if (!userId) return null
	let cipherKey: Buffer
	try {
		cipherKey = encryptionKey()
	} catch (err) {
		throw new Error(clerkMessage(err))
	}
	const row = await selectRow(userId)
	if (!row) return null
	try {
		return decryptSecret(row.key_ciphertext, cipherKey)
	} catch {
		throw new Error(
			'The stored Clerk Platform API key could not be decrypted (TOKEN_ENCRYPTION_KEY changed?). Save the key again on /connections.',
		)
	}
}
