import type { ClerkClient } from '@clerk/backend'
import {
	hasAnyFeature,
	noFeatures,
	SERVICE_IDS,
	SERVICES,
	type ServiceFeatures,
} from './services'

export { hasAnyFeature } from './services'

/*
 * Paying subscribers sign in with Clerk and pay through Clerk Billing. They
 * never use the owner's credentials: their tools run with the GitHub and
 * Google accounts they connected to Clerk (and the Vercel token they saved),
 * and every request re-checks which services their plan unlocks. Each
 * service is locked behind its own Clerk Billing feature.
 */

/** What the Clerk session says about the person on the approval page. */
export interface ClerkApproval {
	userId: string
	email: string | null
	features: ServiceFeatures
}

export type SubscriberProvider = 'github' | 'google'

/** How long a plan that unlocks something is trusted before re-checking. */
const CACHE_TTL_MS = 5 * 60 * 1000
/**
 * A plan that unlocks nothing is re-checked sooner, so someone who has just
 * subscribed isn't refused for five minutes because of an earlier check.
 */
const EMPTY_CACHE_TTL_MS = 30 * 1000

let client: ClerkClient | null = null
let clientKey = ''
const featureCache = new Map<
	string,
	{ value: ServiceFeatures; expiresAt: number }
>()

/** Forgets cached subscription checks and the Clerk client (used by tests). */
export function resetSubscriberCache(): void {
	featureCache.clear()
	client = null
	clientKey = ''
}

/**
 * The Clerk backend client, or null when CLERK_SECRET_KEY is not set. Loaded
 * on first use so the owner path never touches Clerk.
 */
export async function getClerkClient(): Promise<ClerkClient | null> {
	const secretKey = process.env.CLERK_SECRET_KEY?.trim()
	if (!secretKey) return null
	if (!client || clientKey !== secretKey) {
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
 * Which services the user's Clerk Billing subscription unlocks: a service is
 * unlocked when a current subscription item's plan includes its feature
 * (matched by slug, or by name as a slug). Fails closed: no secret key, no
 * subscription or any Clerk error means nothing is unlocked. Answers are
 * cached per user (five minutes, or 30 seconds when nothing is unlocked);
 * errors are not cached.
 */
export async function getSubscriberFeatures(
	userId: string,
	now = Date.now(),
): Promise<ServiceFeatures> {
	if (!userId) return noFeatures()
	const cached = featureCache.get(userId)
	if (cached && cached.expiresAt > now) return { ...cached.value }

	const clerk = await getClerkClient()
	if (!clerk) return noFeatures()

	const value = noFeatures()
	try {
		const subscription =
			await clerk.billing.getUserBillingSubscription(userId)
		const current = (subscription?.subscriptionItems ?? []).filter((item) =>
			itemIsCurrent(item, now),
		)
		for (const id of SERVICE_IDS) {
			value[id] = current.some((item) =>
				planHasFeature(item, SERVICES[id].feature),
			)
		}
	} catch (err) {
		if (errorStatus(err) !== 404) return noFeatures()
	}

	featureCache.set(userId, {
		value,
		expiresAt:
			now + (hasAnyFeature(value) ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS),
	})
	return { ...value }
}

/**
 * The OAuth access token Clerk holds for the user's connected GitHub or
 * Google account, or null when there is none. With `requiredScopes`, a token
 * whose scopes Clerk lists must include every one of them. Other Clerk
 * errors are thrown.
 */
export async function getSubscriberOauthToken(
	userId: string,
	provider: SubscriberProvider,
	requiredScopes?: readonly string[],
): Promise<string | null> {
	const clerk = await getClerkClient()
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
		const scopes = entry.scopes
		if (
			requiredScopes &&
			Array.isArray(scopes) &&
			!requiredScopes.every((s) => scopes.includes(s))
		) {
			continue
		}
		return entry.token
	}
	return null
}
