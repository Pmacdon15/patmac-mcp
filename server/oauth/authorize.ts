import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
	escapeHtml,
	getBaseUrl,
	isSignedClientIdFormat,
	nameFromRedirectUri,
	parseFlexibleBody,
	type SignedTokenPayload,
	sanitizeClientName,
	setCorsHeaders,
	signToken,
	verifyClientId,
	verifyToken,
} from '../../lib/oauth'
import { withSentry } from '../../lib/sentry'
import { hasAnyFeature, SERVICE_IDS, SERVICES } from '../../lib/services'
import type { ClerkApproval } from '../../lib/subscriber'

const AUTH_CODE_TTL_SECONDS = 600 // 10 minutes
const APPROVAL_TOKEN_TTL_SECONDS = 600 // 10 minutes
const DEFAULT_SCOPE = 'github:commit offline_access'

interface AuthFormParams {
	client_id: string
	redirect_uri: string
	state: string
	code_challenge: string
	code_challenge_method: string
	scope: string
	client_name: string
}

function getQueryString(value: string | string[] | undefined): string {
	if (typeof value === 'string') return value
	if (Array.isArray(value) && value.length > 0) return value[0]
	return ''
}

function isAllowedRedirectUri(uri: string): boolean {
	try {
		const parsed = new URL(uri)
		if (parsed.protocol === 'https:') return true
		if (
			parsed.protocol === 'http:' &&
			(parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
		) {
			return true
		}
		return false
	} catch {
		return false
	}
}

function redirectHost(uri: string): string {
	try {
		return new URL(uri).host
	} catch {
		return ''
	}
}

/**
 * The name shown on the approval page: the name signed into the client_id at
 * registration, else the client_name the request carries, else one worked out
 * from where the redirect goes. Never the raw client_id.
 */
function displayClientName(params: AuthFormParams, secret: string): string {
	return (
		verifyClientId(params.client_id, secret)?.name ||
		sanitizeClientName(params.client_name) ||
		nameFromRedirectUri(params.redirect_uri) ||
		'An app'
	)
}

/**
 * The approval page grants access with one click, so it must never load
 * inside another site's frame (clickjacking), and its URL holds OAuth state
 * that should not leak in a Referer header.
 */
function setApprovalPageHeaders(res: VercelResponse): void {
	res.setHeader('Content-Type', 'text/html; charset=utf-8')
	res.setHeader('Cache-Control', 'no-store')
	res.setHeader('X-Frame-Options', 'DENY')
	res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
	res.setHeader('X-Content-Type-Options', 'nosniff')
	res.setHeader('Referrer-Policy', 'no-referrer')
}

/**
 * OAuth 2.1 and the MCP authorization spec require PKCE with S256. Without it,
 * an authorization code that leaks from the redirect could be exchanged by
 * anyone who sees it.
 */
function pkceError(params: AuthFormParams): string | null {
	if (!params.code_challenge) {
		return 'code_challenge is required (PKCE with S256).'
	}
	if (params.code_challenge_method !== 'S256') {
		return 'Only the S256 code_challenge_method is supported.'
	}
	return null
}

/**
 * Who is on the approval page. `approval` is null when nobody is signed in to
 * Clerk. (When Clerk is not configured at all, no approval page is shown.)
 */
interface ClerkPageContext {
	approval: ClerkApproval | null
	/** Signed approval_token, present only for a signed-in user with a plan. */
	approvalToken?: string
	signInUrl: string
}

interface ApprovalTokenPayload extends SignedTokenPayload {
	typ: 'approval'
	sub: string
	client_id: string
	redirect_uri: string
	code_challenge: string
}

function hiddenOAuthFields(params: AuthFormParams): string {
	return `<input type="hidden" name="client_id" value="${escapeHtml(params.client_id)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirect_uri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.code_challenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.code_challenge_method)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope || DEFAULT_SCOPE)}" />
      <input type="hidden" name="client_name" value="${escapeHtml(params.client_name)}" />`
}

function unlockedServices(approval: ClerkApproval): string {
	return SERVICE_IDS.filter((id) => approval.features[id])
		.map((id) => SERVICES[id].name)
		.join(', ')
}

function renderAccountSection(
	params: AuthFormParams,
	clerk: ClerkPageContext,
): string {
	const { approval } = clerk
	if (!approval) {
		return `<section class="subscriber">
      <p>Sign in with your Patmac MCP account to connect.</p>
      <a class="button" href="${escapeHtml(clerk.signInUrl)}">Sign in or create an account</a>
    </section>`
	}
	const who = escapeHtml(approval.email || 'your account')
	if (!hasAnyFeature(approval.features) || !clerk.approvalToken) {
		return `<section class="subscriber">
      <p>You're signed in as <strong>${who}</strong>, but this account doesn't have an active Patmac MCP subscription yet.</p>
      <a class="button" href="/pricing">See plans and subscribe</a>
    </section>`
	}
	return `<section class="subscriber">
      <form method="POST" action="/api/oauth/authorize">
      ${hiddenOAuthFields(params)}
      <input type="hidden" name="approval_token" value="${escapeHtml(clerk.approvalToken)}" />
      <button type="submit">Approve as ${who}</button>
      </form>
      <p class="note">Your plan includes ${escapeHtml(unlockedServices(approval))}. Tools run with the accounts you connect on <a href="/connections">your Connections page</a>.</p>
    </section>`
}

/** Shown instead of any form when Clerk sign-in isn't configured. */
const SIGN_IN_UNAVAILABLE = `<section class="subscriber">
      <p>Sign-in isn't set up on this server yet, so no one can approve a connection. Try again later.</p>
    </section>`

function renderApprovalHtml(
	params: AuthFormParams,
	clientName: string,
	errorMessage: string | undefined,
	clerk: ClerkPageContext | undefined,
): string {
	const displayClient = escapeHtml(clientName)
	const displayScopes = escapeHtml(params.scope || DEFAULT_SCOPE)
	const errorBlock = errorMessage
		? `<div class="error" role="alert">${escapeHtml(errorMessage)}</div>`
		: ''

	return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize Patmac MCP</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f8fa;
      --card: #ffffff;
      --text: #1f2328;
      --muted: #656d76;
      --border: #d0d7de;
      --accent: #0969da;
      --accent-hover: #0550ae;
      --danger-bg: #ffebe9;
      --danger-border: #ff8182;
      --danger-text: #cf222e;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0d1117;
        --card: #161b22;
        --text: #e6edf3;
        --muted: #8d96a0;
        --border: #30363d;
        --accent: #2f81f7;
        --accent-hover: #58a6ff;
        --danger-bg: #3b1219;
        --danger-border: #f85149;
        --danger-text: #ffa198;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1rem;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.5rem;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
    }
    h1 {
      margin: 0 0 0.5rem;
      font-size: 1.25rem;
      font-weight: 600;
    }
    p {
      margin: 0 0 1rem;
      font-size: 0.92rem;
      line-height: 1.45;
      color: var(--muted);
    }
    .meta {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.75rem 0.9rem;
      margin-bottom: 1rem;
      font-size: 0.85rem;
    }
    .meta div + div { margin-top: 0.35rem; }
    .label-key { color: var(--muted); }
    .client-id {
      font-size: 0.75rem;
      color: var(--muted);
      overflow-wrap: anywhere;
    }
    .error {
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      color: var(--danger-text);
      border-radius: 8px;
      padding: 0.65rem 0.85rem;
      margin-bottom: 1rem;
      font-size: 0.88rem;
    }
    button {
      width: 100%;
      padding: 0.65rem 1rem;
      border: none;
      border-radius: 8px;
      background: var(--accent);
      color: #fff;
      font-size: 0.95rem;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: var(--accent-hover); }
    .button {
      display: block;
      text-align: center;
      text-decoration: none;
      padding: 0.65rem 1rem;
      border-radius: 8px;
      background: var(--accent);
      color: #fff;
      font-size: 0.95rem;
      font-weight: 600;
    }
    .button:hover { background: var(--accent-hover); }
    .subscriber { margin-bottom: 1rem; }
    .note { margin: 0.75rem 0 0; font-size: 0.82rem; }
    .note a { color: var(--accent); }
  </style>
</head>
<body>
  <main class="card">
    <h1>${displayClient} wants to connect to Patmac MCP</h1>
    <p>Approving lets it use the Patmac MCP tools your plan includes, on your behalf.</p>
    <div class="meta">
      <div><span class="label-key">Sends you back to:</span> ${escapeHtml(redirectHost(params.redirect_uri) || 'unknown')}</div>
      <div><span class="label-key">Scopes:</span> ${displayScopes}</div>
      <div class="client-id"><span class="label-key">Client ID:</span> ${escapeHtml(params.client_id || 'unknown')}</div>
    </div>
    ${errorBlock}
    ${clerk ? renderAccountSection(params, clerk) : SIGN_IN_UNAVAILABLE}
  </main>
</body>
</html>`
}

function authorizeUrl(req: VercelRequest, params: AuthFormParams): string {
	const url = new URL('/api/oauth/authorize', getBaseUrl(req))
	for (const key of [
		'client_id',
		'redirect_uri',
		'state',
		'code_challenge',
		'code_challenge_method',
		'scope',
		'client_name',
	] as const) {
		if (params[key]) url.searchParams.set(key, params[key])
	}
	return url.toString()
}

function clerkPageContext(
	req: VercelRequest,
	params: AuthFormParams,
	approval: ClerkApproval | null | undefined,
	secret: string,
): ClerkPageContext | undefined {
	if (approval === undefined) return undefined
	const signInUrl = `/sign-in?redirect_url=${encodeURIComponent(authorizeUrl(req, params))}`
	if (!approval || !hasAnyFeature(approval.features)) {
		return { approval, signInUrl }
	}
	const approvalToken = signToken(
		{
			typ: 'approval',
			sub: approval.userId,
			client_id: params.client_id,
			redirect_uri: params.redirect_uri,
			code_challenge: params.code_challenge,
			exp: Math.floor(Date.now() / 1000) + APPROVAL_TOKEN_TTL_SECONDS,
		},
		secret,
	)
	return { approval, approvalToken, signInUrl }
}

function sendApprovalPage(
	req: VercelRequest,
	res: VercelResponse,
	status: number,
	params: AuthFormParams,
	approval: ClerkApproval | null | undefined,
	secret: string,
	errorMessage?: string,
) {
	setApprovalPageHeaders(res)
	return res
		.status(status)
		.send(
			renderApprovalHtml(
				params,
				displayClientName(params, secret),
				errorMessage,
				clerkPageContext(req, params, approval, secret),
			),
		)
}

/**
 * Checks an approval POST against the live Clerk session: the form is never
 * trusted on its own. Returns an error message, or null when the approval is
 * good.
 */
function approvalError(
	approvalToken: string,
	params: AuthFormParams,
	approval: ClerkApproval | null,
	secret: string,
): string | null {
	if (approval === null) {
		return 'You are signed out. Sign in again to approve this connection.'
	}
	if (!hasAnyFeature(approval.features)) {
		return 'This account does not have an active Patmac MCP subscription.'
	}
	const payload = verifyToken<ApprovalTokenPayload>(
		approvalToken,
		secret,
		'approval',
	)
	if (!payload) {
		return 'This approval has expired. Please approve again.'
	}
	if (
		payload.sub !== approval.userId ||
		payload.client_id !== params.client_id ||
		payload.redirect_uri !== params.redirect_uri ||
		payload.code_challenge !== params.code_challenge
	) {
		return 'This approval does not match your session. Please approve again.'
	}
	return null
}

function redirectWithCode(
	res: VercelResponse,
	params: AuthFormParams,
	secret: string,
	userId: string,
) {
	const code = signToken(
		{
			typ: 'code',
			client_id: params.client_id,
			redirect_uri: params.redirect_uri,
			code_challenge: params.code_challenge,
			code_challenge_method: params.code_challenge_method,
			scope: params.scope,
			sub: userId,
			role: 'subscriber',
			exp: Math.floor(Date.now() / 1000) + AUTH_CODE_TTL_SECONDS,
		},
		secret,
	)

	const redirectUrl = new URL(params.redirect_uri)
	redirectUrl.searchParams.set('code', code)
	if (params.state) {
		redirectUrl.searchParams.set('state', params.state)
	}

	res.setHeader('Cache-Control', 'no-store')
	res.setHeader('Location', redirectUrl.toString())
	return res.status(302).end()
}

function paramsProblem(params: AuthFormParams, secret: string): string | null {
	if (!params.redirect_uri || !isAllowedRedirectUri(params.redirect_uri)) {
		return 'A valid https:// (or localhost http://) redirect_uri is required.'
	}
	// A signed client_id names the redirect_uris it was registered with, so a
	// redirect anywhere else is refused. (Legacy `mcp-<hash>` ids, and signed
	// ids that don't verify, carry no registration to bind to.)
	if (isSignedClientIdFormat(params.client_id)) {
		const registered = verifyClientId(params.client_id, secret)
		if (
			registered &&
			!registered.redirect_uris.includes(params.redirect_uri)
		) {
			return 'redirect_uri is not one this client registered.'
		}
	}
	return pkceError(params)
}

/**
 * `approval` comes from the Clerk session in the Next.js route: undefined when
 * Clerk is not configured (no one can approve: 503), null when nobody is
 * signed in.
 */
async function handler(
	req: VercelRequest,
	res: VercelResponse,
	approval?: ClerkApproval | null,
) {
	setCorsHeaders(req, res, 'GET, POST, OPTIONS')

	if (req.method === 'OPTIONS') {
		return res.status(204).end()
	}

	// MCP_AUTH_TOKEN is only the secret that signs approvals, codes and tokens.
	const secret = process.env.MCP_AUTH_TOKEN
	if (!secret) {
		return res.status(500).json({
			error: 'server_error',
			error_description:
				'The token signing secret (MCP_AUTH_TOKEN) is not configured.',
		})
	}

	if (req.method === 'GET') {
		const params: AuthFormParams = {
			client_id: getQueryString(req.query.client_id),
			redirect_uri: getQueryString(req.query.redirect_uri),
			state: getQueryString(req.query.state),
			code_challenge: getQueryString(req.query.code_challenge),
			code_challenge_method:
				getQueryString(req.query.code_challenge_method) || 'S256',
			scope: getQueryString(req.query.scope) || DEFAULT_SCOPE,
			client_name: getQueryString(req.query.client_name),
		}

		const problem = paramsProblem(params, secret)
		if (problem) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: problem,
			})
		}

		if (approval === undefined) {
			return sendApprovalPage(req, res, 503, params, approval, secret)
		}
		return sendApprovalPage(req, res, 200, params, approval, secret)
	}

	if (req.method === 'POST') {
		let body: Record<string, string>
		try {
			body = await parseFlexibleBody(req)
		} catch {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: 'Could not parse authorization form body.',
			})
		}

		const params: AuthFormParams = {
			client_id: body.client_id ?? '',
			redirect_uri: body.redirect_uri ?? '',
			state: body.state ?? '',
			code_challenge: body.code_challenge ?? '',
			code_challenge_method: body.code_challenge_method || 'S256',
			scope: body.scope || DEFAULT_SCOPE,
			client_name: body.client_name ?? '',
		}

		const problem = paramsProblem(params, secret)
		if (problem) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: problem,
			})
		}

		if (approval === undefined) {
			return sendApprovalPage(req, res, 503, params, approval, secret)
		}

		const failure = approvalError(
			body.approval_token ?? '',
			params,
			approval,
			secret,
		)
		if (failure || !approval) {
			return sendApprovalPage(
				req,
				res,
				403,
				params,
				approval,
				secret,
				failure ?? undefined,
			)
		}
		return redirectWithCode(res, params, secret, approval.userId)
	}

	res.setHeader('Allow', 'GET, POST, OPTIONS')
	return res.status(405).json({ error: 'method_not_allowed' })
}

export default withSentry('oauth/authorize', handler)
