/**
 * The four services a subscriber can use. Each one is locked behind its own
 * Clerk Billing feature (the feature key is the service id), so a plan can
 * bundle any of them. Safe to import from client components: no secrets here.
 */
export const SERVICE_IDS = [
	'github',
	'vercel',
	'search_console',
	'colab',
	'clerk',
] as const
export type ServiceId = (typeof SERVICE_IDS)[number]

/** How a subscriber gives the server access to their own account. */
export type ConnectionKind =
	'clerk_github' | 'clerk_google' | 'vercel_token' | 'clerk_platform_key'

export interface ServiceInfo {
	id: ServiceId
	/** Clerk Billing feature key that unlocks the service's tools. */
	feature: string
	name: string
	summary: string
	connection: ConnectionKind
	/** OAuth scopes requested from the provider through Clerk (none for Vercel). */
	scopes: readonly string[]
}

export const GITHUB_SCOPES = ['repo'] as const
export const SEARCH_CONSOLE_SCOPE =
	'https://www.googleapis.com/auth/webmasters.readonly'
export const COLAB_SCOPE = 'https://www.googleapis.com/auth/colaboratory'

export const SERVICES: Record<ServiceId, ServiceInfo> = {
	github: {
		id: 'github',
		feature: 'github',
		name: 'GitHub',
		summary:
			'Verified commits, branch heads, and archiving or unarchiving repositories.',
		connection: 'clerk_github',
		scopes: GITHUB_SCOPES,
	},
	vercel: {
		id: 'vercel',
		feature: 'vercel',
		name: 'Vercel',
		summary:
			'Projects, environment variables, domains, DNS records and deployments.',
		connection: 'vercel_token',
		scopes: [],
	},
	search_console: {
		id: 'search_console',
		feature: 'search_console',
		name: 'Google Search Console',
		summary:
			'Read-only search performance, URL inspection and sitemaps for your properties.',
		connection: 'clerk_google',
		scopes: [SEARCH_CONSOLE_SCOPE],
	},
	colab: {
		id: 'colab',
		feature: 'colab',
		name: 'Google Colab',
		summary: 'Start runtimes and sessions and run code in your own Colab.',
		connection: 'clerk_google',
		scopes: [COLAB_SCOPE],
	},
	clerk: {
		id: 'clerk',
		feature: 'clerk',
		name: 'Clerk',
		summary:
			'Copy your Clerk apps’ keys into Vercel and set up production, without the keys passing through the chat.',
		connection: 'clerk_platform_key',
		scopes: [],
	},
}

/** Which services a subscriber's plan unlocks, keyed by service id. */
export type ServiceFeatures = Record<ServiceId, boolean>

/** A features record with every service locked. */
export function noFeatures(): ServiceFeatures {
	return {
		github: false,
		vercel: false,
		search_console: false,
		colab: false,
		clerk: false,
	}
}

/** True when at least one service is unlocked. */
export function hasAnyFeature(features: ServiceFeatures): boolean {
	return SERVICE_IDS.some((id) => features[id] === true)
}
