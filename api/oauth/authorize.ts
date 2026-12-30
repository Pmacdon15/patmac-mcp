import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
	constantTimeEqual,
	escapeHtml,
	parseFlexibleBody,
	setCorsHeaders,
	signToken,
} from '../../lib/oauth.js'
import { withSentry } from '../../lib/sentry.js'

const AUTH_CODE_TTL_SECONDS = 600 // 10 minutes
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
 * The approval page takes the passphrase, so it must never load inside another
 * site's frame (a password manager could autofill it there), and its URL holds
 * OAuth state that should not leak in a Referer header.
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

function renderApprovalHtml(
	params: AuthFormParams,
	errorMessage?: string,
): string {
	const displayClient = escapeHtml(
		params.client_name || params.client_id || 'MCP Client',
	)
	const displayScopes = escapeHtml(params.scope || DEFAULT_SCOPE)
	const errorBlock = errorMessage
		? `<div class="error" role="alert">${escapeHtml(errorMessage)}</div>`
		: ''

	return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize GitHub Signed Commit MCP</title>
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
    .error {
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      color: var(--danger-text);
      border-radius: 8px;
      padding: 0.65rem 0.85rem;
      margin-bottom: 1rem;
      font-size: 0.88rem;
    }
    label {
      display: block;
      font-size: 0.88rem;
      font-weight: 500;
      margin-bottom: 0.4rem;
    }
    input[type="password"] {
      width: 100%;
      padding: 0.6rem 0.75rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: transparent;
      color: var(--text);
      font-size: 0.95rem;
      margin-bottom: 1rem;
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
  </style>
</head>
<body>
  <main class="card">
    <h1>Authorize MCP Access</h1>
    <p><strong>${displayClient}</strong> is requesting access to your GitHub Signed Commit MCP server.</p>
    <div class="meta">
      <div><span class="label-key">Client ID:</span> ${escapeHtml(params.client_id || 'unknown')}</div>
      <div><span class="label-key">Sends you back to:</span> ${escapeHtml(redirectHost(params.redirect_uri) || 'unknown')}</div>
      <div><span class="label-key">Scopes:</span> ${displayScopes}</div>
    </div>
    ${errorBlock}
    <form method="POST" action="/api/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.client_id)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirect_uri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.code_challenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.code_challenge_method)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope || DEFAULT_SCOPE)}" />
      <input type="hidden" name="client_name" value="${escapeHtml(params.client_name)}" />
      <label for="passphrase">Approval Passphrase (<code>MCP_AUTH_TOKEN</code>)</label>
      <input id="passphrase" name="passphrase" type="password" autocomplete="current-password" required autofocus />
      <button type="submit">Approve &amp; Connect</button>
    </form>
  </main>
</body>
</html>`
}

async function handler(req: VercelRequest, res: VercelResponse) {
	setCorsHeaders(req, res, 'GET, POST, OPTIONS')

	if (req.method === 'OPTIONS') {
		return res.status(204).end()
	}

	const secret = process.env.MCP_AUTH_TOKEN
	if (!secret) {
		return res.status(500).json({
			error: 'server_error',
			error_description: 'MCP_AUTH_TOKEN is not configured.',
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

		if (
			!params.redirect_uri ||
			!isAllowedRedirectUri(params.redirect_uri)
		) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description:
					'A valid https:// (or localhost http://) redirect_uri is required.',
			})
		}

		const pkceProblem = pkceError(params)
		if (pkceProblem) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: pkceProblem,
			})
		}

		setApprovalPageHeaders(res)
		return res.status(200).send(renderApprovalHtml(params))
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

		if (
			!params.redirect_uri ||
			!isAllowedRedirectUri(params.redirect_uri)
		) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description:
					'A valid https:// (or localhost http://) redirect_uri is required.',
			})
		}

		const pkceProblem = pkceError(params)
		if (pkceProblem) {
			return res.status(400).json({
				error: 'invalid_request',
				error_description: pkceProblem,
			})
		}

		const passphrase = body.passphrase ?? ''
		if (!passphrase || !constantTimeEqual(passphrase, secret)) {
			setApprovalPageHeaders(res)
			return res
				.status(401)
				.send(
					renderApprovalHtml(
						params,
						'Invalid passphrase. Please enter your MCP_AUTH_TOKEN.',
					),
				)
		}

		const code = signToken(
			{
				typ: 'code',
				client_id: params.client_id,
				redirect_uri: params.redirect_uri,
				code_challenge: params.code_challenge,
				code_challenge_method: params.code_challenge_method,
				scope: params.scope,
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

	res.setHeader('Allow', 'GET, POST, OPTIONS')
	return res.status(405).json({ error: 'method_not_allowed' })
}

export default withSentry('oauth/authorize', handler)
