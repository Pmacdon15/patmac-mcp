import 'server-only'
import { getClerkPlatformConnection } from './clerk-platform-keys'
import {
	SERVICE_IDS,
	SERVICES,
	type ServiceFeatures,
	type ServiceId,
} from './services'
import { getClerkClient, getSubscriberFeatures } from './subscriber'
import { getVercelConnection } from './vercel-tokens'

export type {
	ClerkPlatformConnection,
	DeleteClerkPlatformKeyResult,
	SaveClerkPlatformKeyResult,
} from './clerk-platform-keys'
export {
	deleteClerkPlatformKey,
	getClerkPlatformConnection,
	saveClerkPlatformKey,
} from './clerk-platform-keys'
export type {
	DeleteVercelTokenResult,
	SaveVercelTokenResult,
	VercelConnection,
} from './vercel-tokens'
export {
	deleteVercelToken,
	getVercelConnection,
	saveVercelToken,
} from './vercel-tokens'

/** One row of the Connections page. */
export interface ServiceConnection {
	/** The subscriber's plan includes this service's feature. */
	unlocked: boolean
	/** The account the service's tools need is connected, with its scopes. */
	connected: boolean
	/** Which account it is, or what is missing. */
	detail: string | null
}

export type ConnectionsOverview = Record<ServiceId, ServiceConnection>

interface ExternalAccountLike {
	provider?: string | null
	approvedScopes?: string | null
	username?: string | null
	emailAddress?: string | null
}

function providerName(provider: string | null | undefined): string {
	return (provider ?? '').replace(/^oauth_/, '')
}

function accountName(account: ExternalAccountLike): string | null {
	if (account.username) return `@${account.username}`
	return account.emailAddress || null
}

function hasScopes(account: ExternalAccountLike, scopes: readonly string[]) {
	const approved = (account.approvedScopes ?? '').split(/[\s,]+/)
	return scopes.every((scope) => approved.includes(scope))
}

async function externalAccounts(
	userId: string,
): Promise<ExternalAccountLike[]> {
	try {
		const clerk = await getClerkClient()
		if (!clerk) return []
		const user = await clerk.users.getUser(userId)
		return (user?.externalAccounts ?? []) as ExternalAccountLike[]
	} catch {
		return []
	}
}

function oauthConnection(
	service: ServiceId,
	accounts: ExternalAccountLike[],
): Omit<ServiceConnection, 'unlocked'> {
	const info = SERVICES[service]
	const provider = info.connection === 'clerk_github' ? 'github' : 'google'
	const matching = accounts.filter(
		(account) => providerName(account.provider) === provider,
	)
	const ready = matching.find((account) => hasScopes(account, info.scopes))
	if (ready) return { connected: true, detail: accountName(ready) }
	if (matching.length > 0) {
		const who = accountName(matching[0])
		return {
			connected: false,
			detail: `${who ? `${who} is connected, but it` : 'Your account'} hasn't allowed ${info.name} access yet. Reconnect and allow it.`,
		}
	}
	return { connected: false, detail: null }
}

/**
 * What the Connections page shows for each service: whether the plan unlocks
 * it, and whether the account its tools need is connected. Pass `features`
 * from the live Clerk session (`has({ feature })`) to skip the cached
 * Billing lookup.
 */
export async function getConnectionsOverview(
	userId: string,
	features?: ServiceFeatures,
): Promise<ConnectionsOverview> {
	const [unlocked, accounts, vercel, clerk] = await Promise.all([
		features ? Promise.resolve(features) : getSubscriberFeatures(userId),
		externalAccounts(userId),
		getVercelConnection(userId),
		getClerkPlatformConnection(userId),
	])

	const overview = {} as ConnectionsOverview
	for (const service of SERVICE_IDS) {
		if (service === 'vercel') {
			const team = vercel.teamId ? ` (team ${vercel.teamId})` : ''
			overview[service] = {
				unlocked: unlocked[service] === true,
				connected: vercel.connected,
				detail: vercel.connected
					? `${vercel.label ?? 'Vercel token'}${team}`
					: null,
			}
			continue
		}
		if (service === 'clerk') {
			overview[service] = {
				unlocked: unlocked[service] === true,
				connected: clerk.connected,
				detail: clerk.connected
					? (clerk.label ?? 'Clerk Platform API key')
					: null,
			}
			continue
		}
		overview[service] = {
			unlocked: unlocked[service] === true,
			...oauthConnection(service, accounts),
		}
	}
	return overview
}
