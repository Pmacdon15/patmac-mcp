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
	getSubscriberOauthToken,
	resetSubscriberCache,
	userHasPaidFeature,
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

	describe('userHasPaidFeature', () => {
		it('is false without CLERK_SECRET_KEY or a user id, and calls nothing', async () => {
			delete process.env.CLERK_SECRET_KEY
			expect(await userHasPaidFeature('user_1', NOW)).toBe(false)
			expect(await userHasPaidFeature('', NOW)).toBe(false)
			expect(clerkMock.createClerkClient).not.toHaveBeenCalled()
		})

		it('is true for an active item whose plan has the paid feature slug', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [
					item('active', [{ slug: 'other', name: 'Other' }]),
					item('active', [{ slug: 'paid_plan', name: 'Whatever' }]),
				],
			})
			expect(await userHasPaidFeature('user_1', NOW)).toBe(true)
			expect(clerkMock.createClerkClient).toHaveBeenCalledWith({
				secretKey: 'sk_test_123',
			})
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledWith(
				'user_1',
			)
		})

		it('matches a feature by its name as a slug', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [
					item('active', [{ slug: 'x', name: 'Paid  Plan' }]),
				],
			})
			expect(await userHasPaidFeature('user_1', NOW)).toBe(true)
		})

		it('keeps a canceled plan until its period ends', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'paid_plan' }], NOW + 1000),
				],
			})
			expect(await userHasPaidFeature('user_a', NOW)).toBe(true)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'paid_plan' }], NOW - 1000),
				],
			})
			expect(await userHasPaidFeature('user_b', NOW)).toBe(false)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('canceled', [{ slug: 'paid_plan' }], null),
				],
			})
			expect(await userHasPaidFeature('user_c', NOW)).toBe(false)
		})

		it('is false for past_due items, plans without the feature, or no plan', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({
				subscriptionItems: [
					item('past_due', [{ slug: 'paid_plan' }]),
					item('active', [{ slug: 'free' }]),
					{ status: 'active', periodEnd: null, plan: null },
					{
						status: 'active',
						periodEnd: null,
						plan: { features: null },
					},
				],
			})
			expect(await userHasPaidFeature('user_1', NOW)).toBe(false)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce({})
			expect(await userHasPaidFeature('user_2', NOW)).toBe(false)

			clerkMock.getUserBillingSubscription.mockResolvedValueOnce(null)
			expect(await userHasPaidFeature('user_3', NOW)).toBe(false)
		})

		it('caches answers per user for five minutes', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [item('active', [{ slug: 'paid_plan' }])],
			})
			expect(await userHasPaidFeature('user_1', NOW)).toBe(true)
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [],
			})
			expect(await userHasPaidFeature('user_1', NOW + 60_000)).toBe(true)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				1,
			)
			expect(
				await userHasPaidFeature('user_1', NOW + 5 * 60_000 + 1),
			).toBe(false)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				2,
			)
		})

		it('caches a 404 (no subscription) as false but does not cache other errors', async () => {
			clerkMock.getUserBillingSubscription.mockRejectedValueOnce(
				apiError(404),
			)
			expect(await userHasPaidFeature('user_1', NOW)).toBe(false)
			expect(await userHasPaidFeature('user_1', NOW + 1000)).toBe(false)
			expect(clerkMock.getUserBillingSubscription).toHaveBeenCalledTimes(
				1,
			)

			clerkMock.getUserBillingSubscription
				.mockRejectedValueOnce(apiError(500))
				.mockResolvedValueOnce({
					subscriptionItems: [
						item('active', [{ slug: 'paid_plan' }]),
					],
				})
			expect(await userHasPaidFeature('user_2', NOW)).toBe(false)
			expect(await userHasPaidFeature('user_2', NOW)).toBe(true)

			clerkMock.getUserBillingSubscription.mockRejectedValueOnce('boom')
			expect(await userHasPaidFeature('user_3', NOW)).toBe(false)
		})

		it('makes a new Clerk client when the secret key changes', async () => {
			clerkMock.getUserBillingSubscription.mockResolvedValue({
				subscriptionItems: [],
			})
			await userHasPaidFeature('user_1', NOW)
			await userHasPaidFeature('user_2', NOW)
			expect(clerkMock.createClerkClient).toHaveBeenCalledTimes(1)
			process.env.CLERK_SECRET_KEY = 'sk_test_456'
			await userHasPaidFeature('user_3', NOW)
			expect(clerkMock.createClerkClient).toHaveBeenCalledTimes(2)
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

		it('skips tokens without any required scope', async () => {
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
