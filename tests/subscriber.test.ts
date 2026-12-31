import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const clerkMock = vi.hoisted(() => ({
	getUserBillingSubscription: vi.fn(),
	getUserOauthAccessToken: vi.fn(),
	createClerkClient: vi.fn(),
}))

vi.mock('@clerk/backend', () => ({
	createClerkClient: clerkMock.createClerkClient,
}))

import {
	getClerkClient,
	getSubscriberFeatures,
	getSubscriberOauthToken,
	hasAnyFeature,
	resetSubscriberCache,
} from '../lib/subscriber'

const NOW = 1_800_000_000_000

function item(
	status: string,
	features: Array<{ slug?: string; name?: string }>,
	periodEnd: number | null = null,
) {
	return { status, periodEnd, plan: { features } }
}

function apiError(status: number) {
	return Object.assign(new Error(`Clerk HTTP ${status}`), { status })
}

describe('lib/subscriber', () => {
	const originalEnv = { ...process.env }

	beforeEach(() => {
		resetSubscriberCache()
		process.env.CLERK_SECRET_KEY = 'sk_test_123'
		clerkMock.createClerkClient.mockImplementation(() => ({
			billing: {
				getUserBillingSubscription:
					clerkMock.getUserBillingSubscription,
			},
			users: {
				getUserOauthAccessToken: clerkMock.getUserOauthAccessToken,
			},
		}))
	})

	afterEach(() => {
		process.env = { ...originalEnv }
	})

	const NONE = {
		github: false,
		vercel: false,
		search_console: false,
		colab: false,
		clerk: false,
	}
	const ALL = {
		github: true,
		vercel: true,
		search_console: true,
		colab: true,
		clerk: false,
	}
	const ALL_FEATURES = [
		{ slug: 'github' },
		{ slug: 'vercel' },
		{ slug: 'search_console' },
		{ slug: 'colab' },
	]

	describe('getSubscriberFeatures', () => {
		it('unlocks nothing without CLERK_SECRET_KEY or a user id, and calls nothing', async () => {
			delete process.env.CLERK_SECRET_KEY
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual(NONE)
			expect(await getSubscriberFeatures('', NOW)).toEqual(NONE)
			expect(clerkMock.createClerkClient).not.toHaveBeenCalled()
		})

		it('unlocks each service whose feature slug a current plan has', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [
					item('active', [{ slug: 'other', name: 'Other' }]),
					item('active', [{ slug: 'github', name: 'Whatever' }]),
					item('active', [{ slug: 'colab' }]),
				],
			})
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual({
				...NONE,
				github: true,
				colab: true,
				clerk: false,
			})
			expect(clerkMock.createClerkClient).toHaveBeenCalledWith({
				secretKey: 'sk_test_123',
			})
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledWith(
				'user_1',
			)
		})

		it('unlocks all four when one plan holds every feature', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [item('active', ALL_FEATURES)],
			})
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual(ALL)
		})

		it('matches a feature by its name as a slug', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [
					item('active', [
						{ slug: 'x', name: 'Search  Console' },
						{ name: ' Vercel ' },
					]),
				],
			})
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual({
				...NONE,
				search_console: true,
				vercel: true,
			})
		})

		it('keeps a canceled plan until its period ends', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'github' }], NOW + 1000),
				],
			})
			expect((await getSubscriberFeatures('user_a', NOW)).github).toBe(
				true,
			)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'github' }], NOW - 1000),
				],
			})
			expect(await getSubscriberFeatures('user_b', NOW)).toEqual(NONE)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'github' }], null),
				],
			})
			expect(await getSubscriberFeatures('user_c', NOW)).toEqual(NONE)
		})

		it('unlocks nothing for past_due items, plans without features, or no plan', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('past_due', ALL_FEATURES),
					item('active', [{ slug: 'free' }]),
					{ status: 'active', periodEnd: null, plan: null },
					{
						status: 'active',
						periodEnd: null,
						plan: { features: null },
					},
				],
			})
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual(NONE)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({})
			expect(await getSubscriberFeatures('user_2', NOW)).toEqual(NONE)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce(null)
			expect(await getSubscriberFeatures('user_3', NOW)).toEqual(NONE)
		})

		it('caches a plan that unlocks something for five minutes', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [item('active', ALL_FEATURES)],
			})
			const first = await getSubscriberFeatures('user_1', NOW)
			expect(first).toEqual(ALL)
			// Callers get a copy, never the cached object.
			first.github = false
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [],
			})
			expect(await getSubscriberFeatures('user_1', NOW + 60_000)).toEqual(
				ALL,
			)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				1,
			)
			expect(
				await getSubscriberFeatures('user_1', NOW + 5 * 60_000 + 1),
			).toEqual(NONE)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				2,
			)
		})

		it('re-checks a plan that unlocks nothing after 30 seconds', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [],
			})
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual(NONE)
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [item('active', ALL_FEATURES)],
			})
			expect(await getSubscriberFeatures('user_1', NOW + 10_000)).toEqual(
				NONE,
			)
			expect(await getSubscriberFeatures('user_1', NOW + 30_001)).toEqual(
				ALL,
			)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				2,
			)
		})

		it('caches a 404 (no subscription) as nothing but does not cache other errors', async () => {
			clerkMock.getUserBillingSubscription.mockRejectedValueOnce(
				apiError(404),
			)
			expect(await getSubscriberFeatures('user_1', NOW)).toEqual(NONE)
			expect(await getSubscriberFeatures('user_1', NOW + 1000)).toEqual(
				NONE,
			)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				1,
			)

			clerkMock.getUserBillingSubscription
				.mockRejectedValueOnce(apiError(500))
				.mockResolvedValueOnce({
					subscriptionItems: [item('active', ALL_FEATURES)],
				})
			expect(await getSubscriberFeatures('user_2', NOW)).toEqual(NONE)
			expect(await getSubscriberFeatures('user_2', NOW)).toEqual(ALL)

			clerkMock.getUserBillingSubscription.mockRejectedValueOnce('boom')
			expect(await getSubscriberFeatures('user_3', NOW)).toEqual(NONE)
		})

		it('makes a new Clerk client when the secret key changes', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [],
			})
			await getSubscriberFeatures('user_1', NOW)
			await getSubscriberFeatures('user_2', NOW)
			expect(clerkMock.createClerkClient).toHaveBeenCalledTimes(1)
			process.env.CLERK_SECRET_KEY = 'sk_test_456'
			await getSubscriberFeatures('user_3', NOW)
			expect(clerkMock.createClerkClient).toHaveBeenCalledTimes(2)
			expect(await getClerkClient()).not.toBeNull()
		})
	})

	describe('hasAnyFeature', () => {
		it('is true only when some service is unlocked', () => {
			expect(hasAnyFeature(NONE)).toBe(false)
			expect(hasAnyFeature({ ...NONE, colab: true })).toBe(true)
		})
	})

	describe('getSubscriberOauthToken', () => {
		it('returns null without CLERK_SECRET_KEY', async () => {
			delete process.env.CLERK_SECRET_KEY
			expect(await getSubscriberOauthToken('user_1', 'github')).toBeNull()
		})

		it('returns the first token for the provider', async () => {
			clerkMock.getUserOauthAccessToken.mockResolvedValue({
				data: [
					{ token: '' },
					{ token: 'gho_first' },
					{ token: 'gho_2' },
				],
				totalCount: 3,
			})
			expect(await getSubscriberOauthToken('user_1', 'github')).toBe(
				'gho_first',
			)
			expect(clerkMock.getUserOauthAccessToken).toHaveBeenCalledWith(
				'user_1',
				'github',
			)
		})

		it('skips tokens missing a required scope', async () => {
			clerkMock.getUserOauthAccessToken.mockResolvedValue({
				data: [
					{ token: 'ya29.noscope', scopes: ['openid', 'email'] },
					{ token: 'ya29.unknown' },
				],
			})
			expect(
				await getSubscriberOauthToken('user_1', 'google', ['sc']),
			).toBe('ya29.unknown')

			clerkMock.getUserOauthAccessToken.mockResolvedValue({
				data: [
					{ token: 'ya29.noscope', scopes: ['openid'] },
					{ token: 'ya29.good', scopes: ['openid', 'sc'] },
				],
			})
			expect(
				await getSubscriberOauthToken('user_1', 'google', ['sc']),
			).toBe('ya29.good')

			clerkMock.getUserOauthAccessToken.mockResolvedValue({
				data: [{ token: 'ya29.noscope', scopes: ['openid'] }],
			})
			expect(
				await getSubscriberOauthToken('user_1', 'google', ['sc']),
			).toBeNull()

			clerkMock.getUserOauthAccessToken.mockResolvedValue({
				data: [
					{ token: 'ya29.partial', scopes: ['a'] },
					{ token: 'ya29.both', scopes: ['a', 'b'] },
				],
			})
			expect(
				await getSubscriberOauthToken('user_1', 'google', ['a', 'b']),
			).toBe('ya29.both')
		})

		it('returns null when nothing is connected', async () => {
			clerkMock.getUserOauthAccessToken.mockResolvedValueOnce({
				data: [],
			})
			expect(await getSubscriberOauthToken('user_1', 'github')).toBeNull()
			clerkMock.getUserOauthAccessToken.mockResolvedValueOnce({})
			expect(await getSubscriberOauthToken('user_1', 'github')).toBeNull()
			for (const status of [400, 404, 422]) {
				clerkMock.getUserOauthAccessToken.mockRejectedValueOnce(
					apiError(status),
				)
				expect(
					await getSubscriberOauthToken('user_1', 'github'),
				).toBeNull()
			}
		})

		it('throws other Clerk errors', async () => {
			clerkMock.getUserOauthAccessToken.mockRejectedValueOnce(
				apiError(500),
			)
			await expect(
				getSubscriberOauthToken('user_1', 'github'),
			).rejects.toThrow('Clerk HTTP 500')
			clerkMock.getUserOauthAccessToken.mockRejectedValueOnce(
				Object.assign(new Error('weird'), { status: 'nope' }),
			)
			await expect(
				getSubscriberOauthToken('user_1', 'github'),
			).rejects.toThrow('weird')
		})
	})
})
