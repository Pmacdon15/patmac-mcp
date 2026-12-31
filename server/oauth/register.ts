import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
	legacyClientId,
	readRawBody,
	sanitizeClientName,
	setCorsHeaders,
	signClientId,
} from '../../lib/oauth'
import { withSentry } from '../../lib/sentry'

interface ClientRegistrationRequest {
	redirect_uris?: unknown
	client_name?: unknown
	grant_types?: unknown
	response_types?: unknown
	scope?: unknown
}

async function handler(req: VercelRequest, res: VercelResponse) {
	setCorsHeaders(req, res, 'POST, OPTIONS')

	if (req.method === 'OPTIONS') {
		return res.status(204).end()
	}

	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST, OPTIONS')
		return res.status(405).json({ error: 'method_not_allowed' })
	}

	let body: ClientRegistrationRequest = {}
	try {
		if (
			req.body &&
			typeof req.body === 'object' &&
			!Buffer.isBuffer(req.body)
		) {
			body = req.body as ClientRegistrationRequest
		} else if (typeof req.body === 'string' && req.body.trim()) {
			body = JSON.parse(req.body) as ClientRegistrationRequest
		} else if (Buffer.isBuffer(req.body) && req.body.length > 0) {
			body = JSON.parse(
				req.body.toString('utf8'),
			) as ClientRegistrationRequest
		} else {
			const raw = (await readRawBody(req)).trim()
			if (raw) {
				body = JSON.parse(raw) as ClientRegistrationRequest
			}
		}
	} catch {
		return res.status(400).json({
			error: 'invalid_client_metadata',
			error_description: 'Request body must be valid JSON.',
		})
	}

	const redirectUris = Array.isArray(body.redirect_uris)
		? body.redirect_uris.filter(
				(u): u is string =>
					typeof u === 'string' && u.trim().length > 0,
			)
		: []

	if (redirectUris.length === 0) {
		return res.status(400).json({
			error: 'invalid_redirect_uri',
			error_description: 'At least one redirect_uri is required.',
		})
	}

	const rawName =
		typeof body.client_name === 'string' ? body.client_name.trim() : ''
	const registeredName = sanitizeClientName(rawName)
	const clientName = registeredName || 'MCP Client'

	const grantTypes = Array.isArray(body.grant_types)
		? body.grant_types.filter((g): g is string => typeof g === 'string')
		: ['authorization_code', 'refresh_token']

	const responseTypes = Array.isArray(body.response_types)
		? body.response_types.filter((r): r is string => typeof r === 'string')
		: ['code']

	// The server keeps no client store, so the client_id itself carries the
	// registered name and redirect_uris, signed with the server secret. Without
	// the secret (or for an oversized registration) it falls back to the older
	// hash id, which authorize still accepts but can't name.
	const secret = process.env.MCP_AUTH_TOKEN
	const clientId =
		(secret &&
			signClientId(
				{ name: registeredName, redirect_uris: redirectUris },
				secret,
			)) ||
		legacyClientId(rawName || 'MCP Client', redirectUris)

	res.setHeader('Cache-Control', 'no-store')
	return res.status(201).json({
		client_id: clientId,
		client_id_issued_at: Math.floor(Date.now() / 1000),
		client_name: clientName,
		redirect_uris: redirectUris,
		grant_types: grantTypes,
		response_types: responseTypes,
		token_endpoint_auth_method: 'none',
	})
}

export default withSentry('oauth/register', handler)
