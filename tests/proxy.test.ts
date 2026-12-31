import { getMiddlewareMatchers } from 'next/dist/build/analysis/get-page-static-info'
import type { NextFetchEvent, NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
	clerkEnabled: true,
	clerkHandler: vi.fn(() => 'clerk-response'),
}))

vi.mock('@clerk/nextjs/server', () => ({
	clerkMiddleware: () => state.clerkHandler,
}))
vi.mock('../lib/clerk-config', () => ({
	get clerkEnabled() {
		return state.clerkEnabled
	},
}))

const { default: proxy, config, usesClerk } = await import('../proxy')

/** Whether Next.js would run the proxy for a path, using Next's own matcher compiler. */
const matchers = getMiddlewareMatchers(config.matcher, {}).map(
	(m: { regexp: string }) => new RegExp(m.regexp),
)
const proxyRunsOn = (path: string) => matchers.some((re) => re.test(path))

const BEARER_ONLY = [
	'/api/mcp',
	'/api/mcp/',
	'/api/oauth/token',
	'/api/oauth/register',
	'/api/oauth/protected-resource',
	'/api/oauth/authorization-server',
	'/.well-known/oauth-protected-resource',
	'/.well-known/oauth-protected-resource/api/mcp',
	'/.well-known/oauth-authorization-server',
]

const CLERK_PATHS = [
	'/',
	'/pricing',
	'/connections',
	'/account',
	'/sign-in',
	'/sign-in/factor-one',
	'/api/oauth/authorize',
]

function request(path: string) {
	return {
		nextUrl: new URL(`https://mcp.example.test${path}`),
	} as unknown as NextRequest
}

const event = {} as NextFetchEvent

describe('proxy matcher', () => {
	it.each(BEARER_ONLY)('does not run Clerk on %s', (path) => {
		expect(proxyRunsOn(path)).toBe(false)
		expect(usesClerk(path)).toBe(false)
	})

	it.each(CLERK_PATHS)('runs Clerk on %s', (path) => {
		expect(proxyRunsOn(path)).toBe(true)
		expect(usesClerk(path)).toBe(true)
	})

	it('still skips Next.js internals and static files', () => {
		for (const path of [
			'/_next/static/chunk.js',
			'/icon.svg',
			'/manifest.webmanifest',
		]) {
			expect(proxyRunsOn(path)).toBe(false)
		}
	})

	it('does not mistake look-alike paths for bearer endpoints', () => {
		expect(usesClerk('/api/mcpx')).toBe(true)
		expect(usesClerk('/api/oauth/tokens')).toBe(true)
	})
})

describe('proxy', () => {
	beforeEach(() => {
		state.clerkEnabled = true
		state.clerkHandler.mockClear()
	})

	it('hands pages and the approval page to Clerk', () => {
		const req = request('/api/oauth/authorize')
		expect(proxy(req, event)).toBe('clerk-response')
		expect(state.clerkHandler).toHaveBeenCalledWith(req, event)
	})

	it('passes bearer-token endpoints straight through', () => {
		const response = proxy(request('/api/mcp'), event)
		expect(state.clerkHandler).not.toHaveBeenCalled()
		expect(response.headers.get('x-middleware-next')).toBe('1')
	})

	it('passes everything through when Clerk is not configured', () => {
		state.clerkEnabled = false
		const response = proxy(request('/connections'), event)
		expect(state.clerkHandler).not.toHaveBeenCalled()
		expect(response.headers.get('x-middleware-next')).toBe('1')
	})
})
