import { clerkMiddleware } from '@clerk/nextjs/server'
import {
	type NextFetchEvent,
	type NextRequest,
	NextResponse,
} from 'next/server'
import { clerkEnabled } from './lib/clerk-config'

const clerk = clerkMiddleware()

/**
 * Endpoints that AI apps call with our own bearer tokens (or with no
 * credentials at all): the MCP endpoint, the OAuth token and registration
 * endpoints, and the OAuth metadata documents. None of them reads a Clerk
 * session, so Clerk's middleware has no business running there: it would
 * try to verify our HMAC bearer token as a Clerk session token on every MCP
 * call and add a step that can fail before the handler runs.
 *
 * Keep this list in step with the negative lookahead in `config.matcher`
 * (Next.js needs the matcher as a literal, so it can't be built from here).
 */
const BEARER_ONLY_PATH =
	/^\/(?:api\/mcp|api\/oauth\/(?:token|register|protected-resource|authorization-server)|\.well-known)(?:\/|$)/

/** True when the path needs Clerk's middleware (pages and the OAuth approval page). */
export function usesClerk(pathname: string): boolean {
	return !BEARER_ONLY_PATH.test(pathname)
}

export default function proxy(request: NextRequest, event: NextFetchEvent) {
	if (!clerkEnabled || !usesClerk(request.nextUrl.pathname)) {
		return NextResponse.next()
	}
	return clerk(request, event)
}

export const config = {
	matcher: [
		// Skip Next.js internals, static files and the bearer-token endpoints
		// (see BEARER_ONLY_PATH above).
		'/((?!_next|api/mcp|api/oauth/(?:token|register|protected-resource|authorization-server)|\\.well-known|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
		// The OAuth approval page reads the Clerk session.
		'/api/oauth/authorize',
	],
}
