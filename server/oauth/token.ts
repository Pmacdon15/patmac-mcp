import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
	parseFlexibleBody,
	type SignedTokenPayload,
	setCorsHeaders,
	signToken,
	verifyPkceS256,
	verifyToken,
} from '../../lib/oauth'
import { withSentry } from '../../lib/sentry'
import { hasAnyFeature } from '../../lib/services'
import { getSubscriberFeatures } from '../../lib/subscriber'

const ACCESS_TOKEN_TTL_SECONDS = 86400 // 1 day
const REFRESH_TOKEN_TTL_SECONDS = 31536000 // 1 year
const DEFAULT_SCOPE = 'github:commit offline_access'

interface AuthCodePayload extends SignedTokenPayload {
	typ: 'code'
	client_id: string
	redirect_uri: string
	code_challenge: string
	code_challenge_method: string
	scope: string
	sub?: string
	role?: string
}

interface RefreshTokenPayload extends SignedTokenPayload {
	typ: 'refresh'
	client_id: string
	scope: string
	sub?: string
	role?: string
}

const INACTIVE_SUBSCRIPTION = 'Your Patmac MCP subscription is not active.'

/**
 * Every grant belongs to a Clerk user: the user id (`sub`) and
 * `role: 'subscriber'` are carried into every token issued from it. Returns
 * null for a grant that names no user, which is refused.
 */
function userClaims(payload: {
	sub?: unknown
}): { sub: string; role: 'subscriber' } | null {
	if (typeof payload.sub === 'string' && payload.sub.length > 0) {
		return { sub: payload.sub, role: 'subscriber' }
	}
	return null
}

async function handler(req: VercelRequest, res: VercelResponse) {
	setCorsHeaders(req, res, 'POST, OPTIONS')

	if (req.method === 'OPTIONS') {
		return res.status(204).end()
	}

	res.setHeader('Cache-Control', 'no-store')
	res.setHeader('Pragma', 'no-cache')

	if (req.method !== 'POST') {
		res.setHeader('Allow', 'POST, OPTIONS')
		return res.status(405).json({ error: 'method_not_allowed' })
	}

	// MCP_AUTH_TOKEN is only the secret that signs codes and tokens.
	const secret = process.env.MCP_AUTH_TOKEN
	if (!secret) {
		return res.status(500).json({
			error: 'server_error',
			error_description:
				'The token signing secret (MCP_AUTH_TOKEN) is not configured.',
		})
	}

	let body: Record<string, string>
	try {
		body = await parseFlexibleBody(req)
	} catch {
		return res.status(400).json({
			error: 'invalid_request',
			error_description: 'Could not parse token request body.',
		})
	}

	const grantType = body.grant_type
	const now = Math.floor(Date.now() / 1000)

	if (grantType === 'authorization_code') {
		const code = body.code ?? ''
		if (!code) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: 'Missing authorization code.',
			})
		}

		const payload = verifyToken<AuthCodePayload>(code, secret, 'code')
		if (!payload) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'Invalid or expired authorization code.',
			})
		}

		if (
			body.redirect_uri &&
			payload.redirect_uri &&
			body.redirect_uri !== payload.redirect_uri
		) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'redirect_uri mismatch.',
			})
		}

		// The code belongs to the client it was issued to. client_id is compared
		// as an opaque string, so legacy `mcp-<hash>` ids and signed `mcp_` ids
		// both work; a client that sends none is still bound by PKCE.
		if (
			body.client_id &&
			payload.client_id &&
			body.client_id !== payload.client_id
		) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description:
					'client_id does not match the authorization code.',
			})
		}

		// PKCE is required: the authorize endpoint only issues codes that carry
		// an S256 challenge, so a code without one is refused here too.
		if (!payload.code_challenge) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description:
					'Authorization code has no PKCE code_challenge.',
			})
		}
		if ((payload.code_challenge_method || 'S256') !== 'S256') {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description:
					'Only S256 PKCE code_challenge_method is supported.',
			})
		}
		const codeVerifier = body.code_verifier ?? ''
		if (!verifyPkceS256(codeVerifier, payload.code_challenge)) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'PKCE code_verifier validation failed.',
			})
		}

		const claims = userClaims(payload)
		if (!claims) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'Invalid or expired authorization code.',
			})
		}

		const scope = payload.scope || DEFAULT_SCOPE
		const accessToken = signToken(
			{
				typ: 'access',
				client_id: payload.client_id,
				scope,
				...claims,
				exp: now + ACCESS_TOKEN_TTL_SECONDS,
			},
			secret,
		)
		const refreshToken = signToken(
			{
				typ: 'refresh',
				client_id: payload.client_id,
				scope,
				...claims,
				exp: now + REFRESH_TOKEN_TTL_SECONDS,
			},
			secret,
		)

		return res.status(200).json({
			access_token: accessToken,
			token_type: 'Bearer',
			expires_in: ACCESS_TOKEN_TTL_SECONDS,
			refresh_token: refreshToken,
			scope,
		})
	}

	if (grantType === 'refresh_token') {
		const incomingRefresh = body.refresh_token ?? ''
		if (!incomingRefresh) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: 'Missing refresh_token.',
			})
		}

		const payload = verifyToken<RefreshTokenPayload>(
			incomingRefresh,
			secret,
			'refresh',
		)
		if (!payload) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'Invalid or expired refresh_token.',
			})
		}

		const claims = userClaims(payload)
		if (!claims) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: 'Invalid or expired refresh_token.',
			})
		}
		// A user keeps access only while their plan unlocks a service.
		if (!hasAnyFeature(await getSubscriberFeatures(claims.sub))) {
			return res.status(400).json({
				error: 'invalid_grant',
				error_description: INACTIVE_SUBSCRIPTION,
			})
		}

		const scope = payload.scope || DEFAULT_SCOPE
		const accessToken = signToken(
			{
				typ: 'access',
				client_id: payload.client_id,
				scope,
				...claims,
				exp: now + ACCESS_TOKEN_TTL_SECONDS,
			},
			secret,
		)

		// Return the same stateless refresh_token so concurrent refreshes never revoke the grant.
		return res.status(200).json({
			access_token: accessToken,
			token_type: 'Bearer',
			expires_in: ACCESS_TOKEN_TTL_SECONDS,
			refresh_token: incomingRefresh,
			scope,
		})
	}

	return res.status(400).json({
		error: 'unsupported_grant_type',
		error_description:
			'Supported grant types are authorization_code and refresh_token.',
	})
}

export default withSentry('oauth/token', handler)
