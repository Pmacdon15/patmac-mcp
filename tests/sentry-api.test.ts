import { describe, expect, it, vi } from 'vitest'
import {
	actionsErrorLine,
	addSentryNote,
	createSentryRequest,
	findSentryIssue,
	parseSentryRef,
	resolveSentryIssue,
	SentryApiError,
	sentryApiBase,
	statusUpdateFor,
} from '../lib/sentry-api.js'

function fakeFetch(status: number, body = '') {
	return vi.fn(
		async (_url: string | URL | Request, _init?: RequestInit) =>
			new Response(status === 204 ? null : body, { status }),
	)
}

describe('sentryApiBase', () => {
	it('defaults to sentry.io', () => {
		expect(sentryApiBase()).toBe('https://sentry.io/api/0')
		expect(sentryApiBase('  ')).toBe('https://sentry.io/api/0')
	})

	it('takes an override without a trailing slash', () => {
		expect(sentryApiBase('https://de.sentry.io/api/0/')).toBe(
			'https://de.sentry.io/api/0',
		)
	})
})

describe('createSentryRequest base URL', () => {
	it('uses SENTRY_API_URL when set, else sentry.io', async () => {
		const fetchImpl = fakeFetch(200, '[]')
		const prev = process.env.SENTRY_API_URL
		process.env.SENTRY_API_URL = 'https://us.sentry.io/api/0'
		try {
			await createSentryRequest('tok', undefined, fetchImpl)('/a/')
		} finally {
			if (prev === undefined) delete process.env.SENTRY_API_URL
			else process.env.SENTRY_API_URL = prev
		}
		await createSentryRequest(
			'tok',
			'https://x.example/api/0/',
			fetchImpl,
		)('/b/')
		expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
			'https://us.sentry.io/api/0/a/',
			'https://x.example/api/0/b/',
		])
	})
})

describe('actionsErrorLine', () => {
	it('builds an escaped error annotation', () => {
		expect(
			actionsErrorLine(
				'Cleanup, step: 1',
				new Error('Sentry API HTTP 403 on GET /x/: 100%\nnope'),
			),
		).toBe(
			'::error title=Cleanup%2C step%3A 1::Sentry API HTTP 403 on GET /x/: 100%25%0Anope',
		)
		expect(actionsErrorLine('t', 'plain')).toBe('::error title=t::plain')
	})
})

describe('createSentryRequest', () => {
	it('sends the token and parses JSON', async () => {
		const fetchImpl = fakeFetch(200, '{"id":"1"}')
		const request = createSentryRequest('tok', undefined, fetchImpl)
		await expect(request('/x/')).resolves.toEqual({ id: '1' })
		const [url, init] = fetchImpl.mock.calls[0]
		expect(url).toBe('https://sentry.io/api/0/x/')
		expect(init?.method).toBe('GET')
		expect(init?.headers).toEqual({ Authorization: 'Bearer tok' })
		expect(init?.body).toBeUndefined()
	})

	it('sends a JSON body', async () => {
		const fetchImpl = fakeFetch(200, '')
		const request = createSentryRequest('tok', undefined, fetchImpl)
		await expect(
			request('/x/', { method: 'PUT', body: { a: 1 } }),
		).resolves.toBeNull()
		const init = fetchImpl.mock.calls[0][1]
		expect(init?.headers).toEqual({
			Authorization: 'Bearer tok',
			'Content-Type': 'application/json',
		})
		expect(init?.body).toBe('{"a":1}')
	})

	it('returns null on 404', async () => {
		const request = createSentryRequest(
			'tok',
			undefined,
			fakeFetch(404, 'nope'),
		)
		await expect(request('/x/')).resolves.toBeNull()
	})

	it('throws with the status and a short detail on other errors', async () => {
		const request = createSentryRequest(
			'tok',
			undefined,
			fakeFetch(403, `{"detail":"${'x'.repeat(300)}"}`),
		)
		const err = await request('/x/', { method: 'POST', body: {} }).catch(
			(e: unknown) => e,
		)
		expect(err).toBeInstanceOf(SentryApiError)
		expect((err as SentryApiError).status).toBe(403)
		expect((err as SentryApiError).message).toMatch(
			/^Sentry API HTTP 403 on POST \/x\/: \{"detail":"x+$/,
		)
		expect((err as SentryApiError).message.length).toBeLessThan(240)
	})

	it('omits the detail when the error body is empty', async () => {
		const request = createSentryRequest(
			'tok',
			undefined,
			fakeFetch(500, ''),
		)
		await expect(request('/x/')).rejects.toThrow(
			'Sentry API HTTP 500 on GET /x/',
		)
	})
})

describe('parseSentryRef', () => {
	it('prefers a sentry.io issue link in the body', () => {
		expect(
			parseSentryRef(
				'Sentry PATMAC-MCP-4: Error',
				'- **Link:** https://pat-mac.sentry.io/issues/7915850332/',
			),
		).toEqual({ id: '7915850332' })
		expect(
			parseSentryRef(
				'x',
				'https://sentry.io/organizations/pat-mac/issues/42/?project=1',
			),
		).toEqual({ id: '42' })
	})

	it('falls back to "Sentry <SHORT-ID>" in the title or body', () => {
		expect(parseSentryRef('Sentry PATMAC-MCP-2: Error: boom', '')).toEqual({
			shortId: 'PATMAC-MCP-2',
		})
		expect(
			parseSentryRef('Bug', 'Seen as Sentry PATMAC-MCP-9 today'),
		).toEqual({ shortId: 'PATMAC-MCP-9' })
	})

	it('ignores issues that are not from Sentry', () => {
		expect(parseSentryRef('Fix COVID-19 typo in README', 'See PR-16')).toBe(
			null,
		)
	})
})

describe('findSentryIssue', () => {
	it('looks up by numeric id', async () => {
		const request = vi.fn(async () => ({ id: '42', shortId: 'P-1' }))
		await expect(
			findSentryIssue(request as never, 'pat-mac', { id: '42' }),
		).resolves.toEqual({ id: '42', shortId: 'P-1' })
		expect(request).toHaveBeenCalledWith(
			'/organizations/pat-mac/issues/42/',
		)
	})

	it('looks up by short ID', async () => {
		const request = vi.fn(async () => ({
			group: { id: '7', shortId: 'P-2' },
		}))
		await expect(
			findSentryIssue(request as never, 'pat-mac', { shortId: 'P-2' }),
		).resolves.toEqual({ id: '7', shortId: 'P-2' })
		expect(request).toHaveBeenCalledWith(
			'/organizations/pat-mac/shortids/P-2/',
		)
	})

	it('returns null when the short ID is unknown', async () => {
		const request = vi.fn(async () => null)
		await expect(
			findSentryIssue(request as never, 'o', { shortId: 'P-3' }),
		).resolves.toBeNull()
	})
})

describe('resolveSentryIssue and addSentryNote', () => {
	it('use the organization issue endpoints', async () => {
		const request = vi.fn(async () => null)
		await resolveSentryIssue(request as never, 'pat-mac', '42')
		await addSentryNote(request as never, 'pat-mac', '42', 'hello')
		expect(request).toHaveBeenNthCalledWith(
			1,
			'/organizations/pat-mac/issues/42/',
			{ method: 'PUT', body: { status: 'resolved', statusDetails: {} } },
		)
		expect(request).toHaveBeenNthCalledWith(
			2,
			'/organizations/pat-mac/issues/42/comments/',
			{ method: 'POST', body: { text: 'hello' } },
		)
	})
})

describe('statusUpdateFor', () => {
	const open = {
		number: 19,
		state: 'open',
		html_url: 'https://github.com/o/r/issues/19',
	}

	it('resolves when a fix was merged', () => {
		const u = statusUpdateFor(
			{ ...open, state: 'closed', state_reason: 'completed' },
			'https://github.com/o/r/pull/23',
			'https://github.com/o/r/pull/23',
		)
		expect(u.resolve).toBe(true)
		expect(u.note).toContain('Fixed by https://github.com/o/r/pull/23')
	})

	it('resolves an issue closed as not planned', () => {
		const u = statusUpdateFor(
			{ ...open, state: 'closed', state_reason: 'not_planned' },
			undefined,
			undefined,
		)
		expect(u).toEqual({
			resolve: true,
			note: expect.stringContaining('closed as not planned'),
		})
	})

	it('resolves an issue closed by hand', () => {
		const u = statusUpdateFor(
			{ ...open, state: 'closed', state_reason: 'completed' },
			undefined,
			undefined,
		)
		expect(u.resolve).toBe(true)
		expect(u.note).toContain('GitHub issue #19')
		expect(u.note).toContain('was closed.')
	})

	it('only notes an open issue with a pull request', () => {
		expect(
			statusUpdateFor(open, undefined, 'https://github.com/o/r/pull/30'),
		).toEqual({
			resolve: false,
			note: expect.stringContaining('https://github.com/o/r/pull/30'),
		})
	})

	it('only notes an open issue without a pull request', () => {
		const u = statusUpdateFor(open, undefined, undefined)
		expect(u.resolve).toBe(false)
		expect(u.note).toContain("didn't open a pull request")
	})
})
