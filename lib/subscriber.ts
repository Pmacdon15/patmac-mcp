import type { ClerkClient } from '@clerk/backend'
import { PAID_FEATURE } from './clerk-config'

/*
 * Paying subscribers sign in with Clerk and pay through Clerk Billing. They
 * never use the owner's credentials: their tools run with the GitHub and
 * Google accounts they connected to Clerk, and every request re-checks that
 * their plan still carries the paid feature.
 */

/** What the Clerk session says about the person on the approval page. */
export interface ClerkApproval {
	userId: string
	email: string | null
	hasPaidFeature: boolean
}

export type SubscriberProvider = 'github' | 'google'

const CACHE_TTL_MS = 5 * 60 * 1000

let client: ClerkClient | null = null
let clientKey = ''
const featureCache = new Map<string, { value: boolean; expiresAt: number }>()

/** Forgets cached subscription checks and the Clerk client (used by tests). */
export function resetSubscriberCache(): void {
	featureCache.clear()
	client = null
	clientKey = ''
}

async function clerkClient(): Promise<ClerkClient | null> {
	const secretKey = process.env.CLERK_SECRET_KEY?.trim()
	if (!secretKey) return null
	if (!client || clientKey !== secretKey) {
		// Loaded on first use so the owner path never touches Clerk.
		const { createClerkClient } = await import('@clerk/backend')
		client = createClerkClient({ secretKey })
		clientKey = secretKey
	}
	return client
}

function errorStatus(err: unknown): number | undefined {
	if (err && typeof err === 'object' && 'status' in err) {
		const status = (err as { status?: unknown }).status
		return typeof status === 'number' ? status : undefined
	}
	return undefined
}

function featureKey(value: string): string {
	return value.trim().toLowerCase().replace(/\s+/g, '_')
}

interface FeatureLike {
	slug?: string | null
	name?: string | null
}

interface SubscriptionItemLike {
	status: string
	periodEnd: number | null
	plan?: { features?: FeatureLike[] | null } | null
}

function itemIsCurrent(item: SubscriptionItemLike, now: number): boolean {
	if (item.status === 'active') return true
	// A cancelled plan keeps working until the end of the paid period.
	return (
		item.status === 'canceled' &&
		typeof item.periodEnd === 'number' &&
		item.periodEnd > now
	)
}

function planHasFeature(item: SubscriptionItemLike, wanted: string): boolean {
	const key = featureKey(wanted)
	return (item.plan?.features ?? []).some(
		(feature) =>
			feature.slug === wanted ||
			(typeof feature.name === 'string' &&
				featureKey(feature.name) === key),
	)
}

/**
 * True when the user's Clerk Billing subscription has a current item whose
 * plan includes the paid feature. Fails closed: no secret key, no
 * subscription or any Clerk error means no access. Answers are cached per
 * user for five minutes; errors are not cached.
 */
export async function userHasPaidFeature(
	userId: string,
	now = Date.now(),
): Promise<boolean> {
	if (!userId) return false
	const cached = featureCache.get(userId)
	if (cached && cached.expiresAt > now) return cached.value

	const clerk = await clerkClient()
	if (!clerk) return false

	let value: boolean
	try {
		const subscription =
			await clerk.billing.getUserBillingSubscription(userId)
		value = (subscription?.subscriptionItems ?? []).some(
			(item) =>
				itemIsCurrent(item, now) && planHasFeature(item, PAID_FEATURE),
		)
	} catch (err) {
		if (errorStatus(err) !== 404) return false
		value = false
	}

	featureCache.set(userId, { value, expiresAt: now + CACHE_TTL_MS })
	return value
}

/**
 * The OAuth access token Clerk holds for the user's connected GitHub or
 * Google account, or null when there is none (or it lacks every one of
 * `requiredScopes`, when given). Other Clerk errors are thrown.
 */
export async function getSubscriberOauthToken(
	userId: string,
	provider: SubscriberProvider,
	requiredScopes?: readonly string[],
): Promise<string | null> {
	const clerk = await clerkClient()
	if (!clerk) return null

	let tokens: Array<{ token: string; scopes?: string[] }>
	try {
		const response = await clerk.users.getUserOauthAccessToken(
			userId,
			provider,
		)
		tokens = response.data ?? []
	} catch (err) {
		const status = errorStatus(err)
		if (status === 400 || status === 404 || status === 422) return null
		throw err
	}

	for (const entry of tokens) {
		if (!entry?.token) continue
		if (
			requiredScopes &&
			Array.isArray(entry.scopes) &&
			!entry.scopes.some((s) => requiredScopes.includes(s))
		) {
			continue
		}
		return entry.token
	}
	return null
}
