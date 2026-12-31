import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'

export function base64UrlEncode(input: Buffer | string): string {
	const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input
	return buf
		.toString('base64')
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/g, '')
}

export function base64UrlDecode(input: string): Buffer {
	const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
	const pad = normalized.length % 4
	const padded = pad === 0 ? normalized : normalized + '='.repeat(4 - pad)
	return Buffer.from(padded, 'base64')
}

export function sha256(value: string): Buffer {
	return createHash('sha256').update(value, 'utf8').digest()
}

export function constantTimeEqual(a: string, b: string): boolean {
	// Hash both sides to fixed-length 32-byte digests so timingSafeEqual
	// never throws on length mismatch and does not leak secret length.
	return timingSafeEqual(sha256(a), sha256(b))
}

export function getBaseUrl(req: VercelRequest): string {
	const protoHeader = req.headers['x-forwarded-proto']
	const proto =
		typeof protoHeader === 'string' && protoHeader.trim()
			? protoHeader.split(',')[0].trim()
			: 'https'

	const hostHeader = req.headers['x-forwarded-host'] ?? req.headers.host
	const host =
		typeof hostHeader === 'string' && hostHeader.trim()
			? hostHeader.split(',')[0].trim()
			: 'localhost'

	return `${proto}://${host}`
}

export function setCorsHeaders(
	req: VercelRequest,
	res: VercelResponse,
	methods = 'GET, POST, OPTIONS',
): void {
	const requestedHeaders = req.headers['access-control-request-headers']
	const allowHeaders =
		typeof requestedHeaders === 'string' && requestedHeaders.trim()
			? requestedHeaders
			: 'Authorization, Content-Type, Accept, Mcp-Session-Id'

	res.setHeader('Access-Control-Allow-Origin', '*')
	res.setHeader('Access-Control-Allow-Methods', methods)
	res.setHeader('Access-Control-Allow-Headers', allowHeaders)
	res.setHeader('Access-Control-Max-Age', '86400')
}

export interface SignedTokenPayload {
	typ: string
	exp: number
	[key: string]: unknown
}

export function signToken(payload: SignedTokenPayload, secret: string): string {
	const data = base64UrlEncode(JSON.stringify(payload))
	const sig = base64UrlEncode(
		createHmac('sha256', secret).update(data, 'utf8').digest(),
	)
	return `${data}.${sig}`
}

export function verifyToken<T extends SignedTokenPayload>(
	token: string,
	secret: string,
	expectedType?: string,
): T | null {
	const parts = token.split('.')
	if (parts.length !== 2) {
		return null
	}

	const [data, sig] = parts
	if (!data || !sig) {
		return null
	}

	const expectedSig = base64UrlEncode(
		createHmac('sha256', secret).update(data, 'utf8').digest(),
	)
	if (!constantTimeEqual(sig, expectedSig)) {
		return null
	}

	let parsed: unknown
	try {
		parsed = JSON.parse(base64UrlDecode(data).toString('utf8'))
	} catch {
		return null
	}

	if (!parsed || typeof parsed !== 'object') {
		return null
	}

	const payload = parsed as T
	const now = Math.floor(Date.now() / 1000)
	if (typeof payload.exp !== 'number' || payload.exp <= now) {
		return null
	}

	if (expectedType && payload.typ !== expectedType) {
		return null
	}

	return payload
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
	if (!verifier || !challenge) {
		return false
	}
	const computed = base64UrlEncode(
		createHash('sha256').update(verifier, 'ascii').digest(),
	)
	return constantTimeEqual(computed, challenge)
}

export async function readRawBody(req: VercelRequest): Promise<string> {
	const chunks: Buffer[] = []
	for await (const chunk of req) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
	}
	return Buffer.concat(chunks).toString('utf8')
}

export async function parseFlexibleBody(
	req: VercelRequest,
): Promise<Record<string, string>> {
	const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
	const result: Record<string, string> = {}

	if (req.body !== undefined && req.body !== null) {
		if (typeof req.body === 'string') {
			const trimmed = req.body.trim()
			if (!trimmed) return result
			if (
				contentType.includes('application/json') ||
				trimmed.startsWith('{')
			) {
				const obj = JSON.parse(trimmed) as Record<string, unknown>
				for (const [k, v] of Object.entries(obj)) {
					if (v !== undefined && v !== null) result[k] = String(v)
				}
				return result
			}
			const params = new URLSearchParams(trimmed)
			for (const [k, v] of params.entries()) {
				result[k] = v
			}
			return result
		}

		if (Buffer.isBuffer(req.body)) {
			const raw = req.body.toString('utf8').trim()
			if (!raw) return result
			if (
				contentType.includes('application/json') ||
				raw.startsWith('{')
			) {
				const obj = JSON.parse(raw) as Record<string, unknown>
				for (const [k, v] of Object.entries(obj)) {
					if (v !== undefined && v !== null) result[k] = String(v)
				}
				return result
			}
			const params = new URLSearchParams(raw)
			for (const [k, v] of params.entries()) {
				result[k] = v
			}
			return result
		}

		if (typeof req.body === 'object') {
			for (const [k, v] of Object.entries(
				req.body as Record<string, unknown>,
			)) {
				if (v !== undefined && v !== null) result[k] = String(v)
			}
			return result
		}
	}

	const raw = (await readRawBody(req)).trim()
	if (!raw) return result

	if (contentType.includes('application/json') || raw.startsWith('{')) {
		const obj = JSON.parse(raw) as Record<string, unknown>
		for (const [k, v] of Object.entries(obj)) {
			if (v !== undefined && v !== null) result[k] = String(v)
		}
		return result
	}

	const params = new URLSearchParams(raw)
	for (const [k, v] of params.entries()) {
		result[k] = v
	}
	return result
}

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;')
}

/** Longest client_name kept in a signed client_id (in characters). */
export const CLIENT_NAME_MAX_LENGTH = 60
/** Most redirect_uris carried in a signed client_id. */
const CLIENT_ID_MAX_REDIRECT_URIS = 5
/** A signed client_id longer than this falls back to the legacy hash id. */
const CLIENT_ID_MAX_LENGTH = 1024
const SIGNED_CLIENT_ID_PREFIX = 'mcp_'
const LEGACY_CLIENT_ID_PREFIX = 'mcp-'

/**
 * Cleans a client-supplied app name for display: drops control and format
 * characters (including bidi overrides that could reorder the text), collapses
 * whitespace and keeps at most CLIENT_NAME_MAX_LENGTH characters. Returns ''
 * when nothing printable is left.
 */
export function sanitizeClientName(value: unknown): string {
	if (typeof value !== 'string') return ''
	const cleaned = value
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	const chars = Array.from(cleaned)
	if (chars.length <= CLIENT_NAME_MAX_LENGTH) return cleaned
	return `${chars
		.slice(0, CLIENT_NAME_MAX_LENGTH - 1)
		.join('')
		.trimEnd()}…`
}

export interface RegisteredClient {
	name: string
	redirect_uris: string[]
}

function clientIdSignature(data: string, secret: string): string {
	// Domain-separated from signToken so a client_id can never pass as a token.
	return base64UrlEncode(
		createHmac('sha256', secret)
			.update(`client_id:${data}`, 'utf8')
			.digest()
			.subarray(0, 16),
	)
}

/** The pre-signing client_id: a hash of the name and redirect_uris. */
export function legacyClientId(name: string, redirectUris: string[]): string {
	const hash = sha256(`${name}|${redirectUris.join(',')}`)
		.toString('hex')
		.slice(0, 24)
	return `${LEGACY_CLIENT_ID_PREFIX}${hash}`
}

/**
 * Issues a stateless client_id that carries the registered name and
 * redirect_uris, signed with the server secret, so the approval page can show
 * the app's real name and bind redirects to what was registered. The id is
 * deterministic: registering the same client again returns the same id.
 * Returns null when the registration is too large to carry in an id.
 */
export function signClientId(
	client: RegisteredClient,
	secret: string,
): string | null {
	if (client.redirect_uris.length > CLIENT_ID_MAX_REDIRECT_URIS) return null
	const data = base64UrlEncode(
		JSON.stringify({ n: client.name, r: client.redirect_uris }),
	)
	const id = `${SIGNED_CLIENT_ID_PREFIX}${data}.${clientIdSignature(data, secret)}`
	return id.length <= CLIENT_ID_MAX_LENGTH ? id : null
}

/** True for a client_id in the signed format (verified or not). */
export function isSignedClientIdFormat(clientId: string): boolean {
	return clientId.startsWith(SIGNED_CLIENT_ID_PREFIX)
}

/**
 * Reads a signed client_id. Returns null for legacy `mcp-<hash>` ids, other
 * ids and anything whose signature or shape does not check out.
 */
export function verifyClientId(
	clientId: string,
	secret: string,
): RegisteredClient | null {
	if (
		!isSignedClientIdFormat(clientId) ||
		clientId.length > CLIENT_ID_MAX_LENGTH
	) {
		return null
	}
	const parts = clientId.slice(SIGNED_CLIENT_ID_PREFIX.length).split('.')
	if (parts.length !== 2 || !parts[0] || !parts[1]) return null
	const [data, sig] = parts
	if (!constantTimeEqual(sig, clientIdSignature(data, secret))) return null

	let parsed: unknown
	try {
		parsed = JSON.parse(base64UrlDecode(data).toString('utf8'))
	} catch {
		return null
	}
	if (!parsed || typeof parsed !== 'object') return null
	const { n, r } = parsed as { n?: unknown; r?: unknown }
	if (
		typeof n !== 'string' ||
		!Array.isArray(r) ||
		!r.every((u): u is string => typeof u === 'string')
	) {
		return null
	}
	return { name: sanitizeClientName(n), redirect_uris: r }
}

/** Well-known apps, by the host they send people back to. */
const KNOWN_REDIRECT_HOSTS: ReadonlyArray<[string, string]> = [
	['claude.ai', 'Claude'],
	['claude.com', 'Claude'],
	['chatgpt.com', 'ChatGPT'],
	['chat.openai.com', 'ChatGPT'],
	['gemini.google.com', 'Gemini'],
]

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A readable app name from the redirect_uri, for clients that gave none. */
export function nameFromRedirectUri(uri: string): string {
	let hostname: string
	try {
		hostname = new URL(uri).hostname.toLowerCase()
	} catch {
		return ''
	}
	if (LOCAL_HOSTS.has(hostname)) return 'A local app'
	for (const [host, name] of KNOWN_REDIRECT_HOSTS) {
		if (hostname === host || hostname.endsWith(`.${host}`)) return name
	}
	return hostname.replace(/^www\./, '')
}
