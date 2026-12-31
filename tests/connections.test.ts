import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
	getUser: vi.fn(),
	getClerkClient: vi.fn(),
	getSubscriberFeatures: vi.fn(),
	getVercelConnection: vi.fn(),
	saveVercelToken: vi.fn(),
	deleteVercelToken: vi.fn(),
	getClerkPlatformConnection: vi.fn(),
	saveClerkPlatformKey: vi.fn(),
	deleteClerkPlatformKey: vi.fn(),
}))

vi.mock('../lib/subscriber', () => ({
	getClerkClient: mocks.getClerkClient,
	getSubscriberFeatures: mocks.getSubscriberFeatures,
}))

vi.mock('../lib/vercel-tokens', () => ({
	getVercelConnection: mocks.getVercelConnection,
	saveVercelToken: mocks.saveVercelToken,
	deleteVercelToken: mocks.deleteVercelToken,
}))

vi.mock('../lib/clerk-platform-keys', () => ({
	getClerkPlatformConnection: mocks.getClerkPlatformConnection,
	saveClerkPlatformKey: mocks.saveClerkPlatformKey,
	deleteClerkPlatformKey: mocks.deleteClerkPlatformKey,
}))

import {
	deleteClerkPlatformKey,
	deleteVercelToken,
	getConnectionsOverview,
	saveClerkPlatformKey,
	saveVercelToken,
} from '../lib/connections'
import { COLAB_SCOPE, SEARCH_CONSOLE_SCOPE } from '../lib/services'

const ALL = {
	github: true,
	vercel: true,
	search_console: true,
	colab: true,
	clerk: true,
}
const NONE = {
	github: false,
	vercel: false,
	search_console: false,
	colab: false,
	clerk: false,
}
const DISCONNECTED = {
	connected: false,
	teamId: null,
	label: null,
	updatedAt: null,
	expiresAt: null,
}
const CLERK_DISCONNECTED = { connected: false, label: null, updatedAt: null }

describe('lib/connections', () => {
	beforeEach(() => {
		mocks.getClerkClient.mockResolvedValue({
			users: { getUser: mocks.getUser },
		})
		mocks.getSubscriberFeatures.mockResolvedValue({ ...ALL })
		mocks.getVercelConnection.mockResolvedValue({ ...DISCONNECTED })
		mocks.getClerkPlatformConnection.mockResolvedValue({
			...CLERK_DISCONNECTED,
		})
		mocks.getUser.mockResolvedValue({ externalAccounts: [] })
	})

	afterEach(() => {
		vi.clearAllMocks()
	})

	it('re-exports the Vercel token actions', () => {
		expect(saveVercelToken).toBe(mocks.saveVercelToken)
		expect(deleteVercelToken).toBe(mocks.deleteVercelToken)
	})

	it('re-exports the Clerk Platform API key actions', () => {
		expect(saveClerkPlatformKey).toBe(mocks.saveClerkPlatformKey)
		expect(deleteClerkPlatformKey).toBe(mocks.deleteClerkPlatformKey)
	})

	it('shows every service connected with the right accounts and scopes', async () => {
		mocks.getUser.mockResolvedValue({
			externalAccounts: [
				{
					provider: 'oauth_github',
					approvedScopes: 'read:user repo user:email',
					username: 'pmac',
				},
				{
					provider: 'oauth_google',
					approvedScopes: `openid email ${SEARCH_CONSOLE_SCOPE} ${COLAB_SCOPE}`,
					username: null,
					emailAddress: 'pat@example.com',
				},
			],
		})
		mocks.getVercelConnection.mockResolvedValue({
			connected: true,
			teamId: 'team_abc',
			label: 'pat',
			updatedAt: '2026-12-30T00:00:00.000Z',
			expiresAt: null,
		})
		mocks.getClerkPlatformConnection.mockResolvedValue({
			connected: true,
			label: 'Workspace org_123',
			updatedAt: '2026-12-31T00:00:00.000Z',
		})
		expect(await getConnectionsOverview('user_1')).toEqual({
			github: { unlocked: true, connected: true, detail: '@pmac' },
			vercel: {
				unlocked: true,
				connected: true,
				detail: 'pat (team team_abc)',
			},
			search_console: {
				unlocked: true,
				connected: true,
				detail: 'pat@example.com',
			},
			colab: {
				unlocked: true,
				connected: true,
				detail: 'pat@example.com',
			},
			clerk: {
				unlocked: true,
				connected: true,
				detail: 'Workspace org_123',
			},
		})
		expect(mocks.getUser).toHaveBeenCalledWith('user_1')
		expect(mocks.getClerkPlatformConnection).toHaveBeenCalledWith('user_1')
		expect(mocks.getSubscriberFeatures).toHaveBeenCalledWith('user_1')
	})

	it('flags accounts connected without the scope a service needs', async () => {
		mocks.getUser.mockResolvedValue({
			externalAccounts: [
				{
					provider: 'github',
					approvedScopes: 'read:user',
					username: 'pmac',
				},
				{
					provider: 'google',
					approvedScopes: `openid,${SEARCH_CONSOLE_SCOPE}`,
					emailAddress: '',
				},
			],
		})
		mocks.getVercelConnection.mockResolvedValue({
			connected: true,
			teamId: null,
			label: null,
			updatedAt: null,
			expiresAt: null,
		})
		const overview = await getConnectionsOverview('user_1')
		expect(overview.github).toEqual({
			unlocked: true,
			connected: false,
			detail: "@pmac is connected, but it hasn't allowed GitHub access yet. Reconnect and allow it.",
		})
		expect(overview.search_console).toEqual({
			unlocked: true,
			connected: true,
			detail: null,
		})
		expect(overview.colab).toEqual({
			unlocked: true,
			connected: false,
			detail: "Your account hasn't allowed Google Colab access yet. Reconnect and allow it.",
		})
		expect(overview.vercel).toEqual({
			unlocked: true,
			connected: true,
			detail: 'Vercel token',
		})
	})

	it('labels a Clerk key without a workspace and shows it locked by plan', async () => {
		mocks.getSubscriberFeatures.mockResolvedValue({ ...NONE })
		mocks.getClerkPlatformConnection.mockResolvedValue({
			connected: true,
			label: null,
			updatedAt: null,
		})
		expect((await getConnectionsOverview('user_1')).clerk).toEqual({
			unlocked: false,
			connected: true,
			detail: 'Clerk Platform API key',
		})
	})

	it('shows locked services and nothing connected', async () => {
		mocks.getSubscriberFeatures.mockResolvedValue({
			...NONE,
			vercel: true,
		})
		mocks.getUser.mockResolvedValue({ externalAccounts: undefined })
		expect(await getConnectionsOverview('user_1')).toEqual({
			github: { unlocked: false, connected: false, detail: null },
			vercel: { unlocked: true, connected: false, detail: null },
			search_console: { unlocked: false, connected: false, detail: null },
			colab: { unlocked: false, connected: false, detail: null },
			clerk: { unlocked: false, connected: false, detail: null },
		})
	})

	it('uses features from the live session when given', async () => {
		const overview = await getConnectionsOverview('user_1', {
			...NONE,
			colab: true,
			clerk: false,
		})
		expect(overview.colab.unlocked).toBe(true)
		expect(overview.github.unlocked).toBe(false)
		expect(mocks.getSubscriberFeatures).not.toHaveBeenCalled()
	})

	it('treats Clerk being unavailable as nothing connected', async () => {
		mocks.getClerkClient.mockResolvedValueOnce(null)
		expect((await getConnectionsOverview('user_1')).github.connected).toBe(
			false,
		)

		mocks.getUser.mockRejectedValueOnce(new Error('Clerk down'))
		const overview = await getConnectionsOverview('user_1')
		expect(overview.github).toEqual({
			unlocked: true,
			connected: false,
			detail: null,
		})
		expect(mocks.getUser).toHaveBeenCalledTimes(1)
	})
})
