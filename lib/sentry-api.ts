/*
 * Small Sentry REST client for the auto-fix scripts in scripts/. It uses the
 * organization endpoints on https://<org>.sentry.io/api/0, the same ones as
 * Budget's working pipeline (the legacy unscoped /api/0/issues/<id>/ endpoints
 * fail with organization tokens).
 *
 * Not imported by api/: the server's own Sentry reporting is in lib/sentry.ts.
 */

export interface SentryIssue {
	id: string
	shortId: string
	title: string
	culprit?: string
	permalink: string
	level?: string
	count?: string
	status?: string
}

export type SentryRef = { id: string } | { shortId: string }

export type SentryRequest = <T>(
	path: string,
	init?: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown },
) => Promise<T | null>

export class SentryApiError extends Error {
	constructor(
		readonly status: number,
		readonly method: string,
		readonly path: string,
		detail: string,
	) {
		super(
			`Sentry API HTTP ${status} on ${method} ${path}${detail ? `: ${detail}` : ''}`,
		)
		this.name = 'SentryApiError'
	}
}

/** Base URL for an organization's API. */
export function sentryApiBase(org: string): string {
	return `https://${encodeURIComponent(org)}.sentry.io/api/0`
}

/**
 * A request function for one organization. A 404 resolves to null; any other
 * error status throws SentryApiError with a short piece of the response.
 */
export function createSentryRequest(
	token: string,
	org: string,
	fetchImpl: typeof fetch = fetch,
): SentryRequest {
	const base = sentryApiBase(org)
	return async <T>(
		path: string,
		init: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown } = {},
	): Promise<T | null> => {
		const method = init.method ?? 'GET'
		const res = await fetchImpl(`${base}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${token}`,
				...(init.body !== undefined
					? { 'Content-Type': 'application/json' }
					: {}),
			},
			body:
				init.body !== undefined ? JSON.stringify(init.body) : undefined,
		})
		if (res.status === 404) return null
		if (!res.ok) {
			const text = (await res.text().catch(() => '')).slice(0, 200)
			throw new SentryApiError(res.status, method, path, text.trim())
		}
		const text = await res.text()
		return (text ? JSON.parse(text) : null) as T | null
	}
}

const LINK_RE = /sentry\.io\/(?:organizations\/[^/\s]+\/)?issues\/(\d+)/
const SHORT_ID_RE = /\bSentry ([A-Z][A-Z0-9_-]*-[A-Z0-9]+)\b/

/**
 * Finds the Sentry issue a GitHub issue is about: a sentry.io issue link in
 * the body first, then "Sentry <SHORT-ID>" in the title or body (the form
 * scripts/sentry-poll.ts writes). Returns null for issues not from Sentry.
 */
export function parseSentryRef(title: string, body: string): SentryRef | null {
	const link = LINK_RE.exec(body)
	if (link) return { id: link[1] }
	const short = SHORT_ID_RE.exec(`${title}\n${body}`)
	return short ? { shortId: short[1] } : null
}

/** Looks a Sentry issue up by id or short ID; null when it doesn't exist. */
export async function findSentryIssue(
	request: SentryRequest,
	org: string,
	ref: SentryRef,
): Promise<SentryIssue | null> {
	const o = encodeURIComponent(org)
	if ('id' in ref) {
		return request<SentryIssue>(
			`/organizations/${o}/issues/${encodeURIComponent(ref.id)}/`,
		)
	}
	const found = await request<{ group?: SentryIssue }>(
		`/organizations/${o}/shortids/${encodeURIComponent(ref.shortId)}/`,
	)
	return found?.group ?? null
}

/** Marks a Sentry issue resolved. Sentry reopens it if the error comes back. */
export async function resolveSentryIssue(
	request: SentryRequest,
	org: string,
	id: string,
): Promise<void> {
	await request(
		`/organizations/${encodeURIComponent(org)}/issues/${encodeURIComponent(id)}/`,
		{ method: 'PUT', body: { status: 'resolved', statusDetails: {} } },
	)
}

/** Adds a note (comment) to a Sentry issue. */
export async function addSentryNote(
	request: SentryRequest,
	org: string,
	id: string,
	text: string,
): Promise<void> {
	await request(
		`/organizations/${encodeURIComponent(org)}/issues/${encodeURIComponent(id)}/comments/`,
		{ method: 'POST', body: { text } },
	)
}

export interface GitHubIssueState {
	number: number
	state: string
	state_reason?: string | null
	html_url: string
}

export interface StatusUpdate {
	resolve: boolean
	note: string
}

/**
 * What to do to the Sentry issue for a GitHub issue's current state:
 * closed (fixed by a merged PR, closed by Claude as not a bug, or closed by
 * hand) resolves it; still open only gets a note.
 */
export function statusUpdateFor(
	issue: GitHubIssueState,
	mergedPrUrl: string | undefined,
	openPrUrl: string | undefined,
): StatusUpdate {
	const link = `GitHub issue #${issue.number}: ${issue.html_url}`
	if (mergedPrUrl) {
		return {
			resolve: true,
			note: `Fixed by ${mergedPrUrl}, now merged (${link}). Resolved; Sentry reopens it if the error comes back.`,
		}
	}
	if (issue.state === 'closed') {
		const why =
			issue.state_reason === 'not_planned'
				? 'closed as not planned (nothing to fix in the code)'
				: 'closed'
		return {
			resolve: true,
			note: `${link} was ${why}. Resolved; Sentry reopens it if the error comes back.`,
		}
	}
	if (openPrUrl) {
		return {
			resolve: false,
			note: `Claude opened a pull request for this: ${openPrUrl} (${link}).`,
		}
	}
	return {
		resolve: false,
		note: `Claude looked into this but didn't open a pull request. Its notes are on ${link}.`,
	}
}
