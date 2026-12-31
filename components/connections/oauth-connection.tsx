'use client'

import { useAuth, useUser } from '@clerk/nextjs'
import Link from 'next/link'
import { useState } from 'react'
import { SERVICE_IDS, SERVICES, type ServiceId } from '@/lib/services'
import { buttonDanger, buttonPrimary, buttonSecondary, textLink } from '../ui'
import { clerkErrorMessage } from './clerk-error'
import { SignInPrompt } from './feature-gate'

type ExternalAccount = NonNullable<
	ReturnType<typeof useUser>['user']
>['externalAccounts'][number]

const REDIRECT_PATH = '/connections'

function providerOf(id: ServiceId): 'github' | 'google' {
	return SERVICES[id].connection === 'clerk_github' ? 'github' : 'google'
}

function approvedScopes(account: ExternalAccount | undefined): Set<string> {
	return new Set((account?.approvedScopes ?? '').split(/[\s,]+/))
}

function accountName(account: ExternalAccount): string {
	if (account.username) return `@${account.username}`
	return account.emailAddress || 'your account'
}

/**
 * Connect, upgrade or disconnect the GitHub or Google account a service uses,
 * through Clerk's external accounts on the signed-in user. Search Console and
 * Colab share one Google account, so asking for one keeps the other's scope.
 */
export function OAuthConnection({ service }: { service: ServiceId }) {
	const { isLoaded, user } = useUser()
	const { has } = useAuth()
	const [pending, setPending] = useState(false)
	const [confirming, setConfirming] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const info = SERVICES[service]
	const provider = providerOf(service)
	const providerLabel = provider === 'github' ? 'GitHub' : 'Google'

	if (isLoaded && !user) return <SignInPrompt />
	if (!isLoaded || !user) {
		return (
			<div aria-hidden="true" className="space-y-2">
				<span className="block h-5 w-48 animate-pulse bg-(--paper-3)" />
				<span className="block h-10 w-36 animate-pulse bg-(--paper-3)" />
			</div>
		)
	}

	const accounts = user.externalAccounts.filter(
		(account) => account.provider.replace(/^oauth_/, '') === provider,
	)
	const verified = accounts.find(
		(account) => account.verification?.status === 'verified',
	)
	const account = verified ?? accounts[0]
	const approved = approvedScopes(verified)
	const ready =
		Boolean(verified) && info.scopes.every((scope) => approved.has(scope))
	const unlocked = has?.({ feature: info.feature }) ?? false

	// Keep scopes other services already have on the same account.
	const sharedServices = SERVICE_IDS.filter(
		(id) => id !== service && providerOf(id) === provider,
	)
	const keptScopes = sharedServices.flatMap((id) =>
		SERVICES[id].scopes.filter((scope) => approved.has(scope)),
	)
	const scopes = [...new Set([...info.scopes, ...keptScopes])]

	async function connect() {
		if (!user) return
		setError(null)
		setPending(true)
		try {
			const redirectUrl = `${window.location.origin}${REDIRECT_PATH}`
			const target = account
				? await account.reauthorize({
						additionalScopes: scopes,
						redirectUrl,
					})
				: await user.createExternalAccount({
						strategy:
							provider === 'github'
								? 'oauth_github'
								: 'oauth_google',
						additionalScopes: scopes,
						redirectUrl,
					})
			const next = target.verification?.externalVerificationRedirectURL
			if (next) {
				window.location.assign(next.href)
				return
			}
			await user.reload()
		} catch (err) {
			setError(clerkErrorMessage(err))
		}
		setPending(false)
	}

	async function disconnect() {
		if (!account || !user) return
		setError(null)
		setPending(true)
		try {
			await account.destroy()
			await user.reload()
			setConfirming(false)
		} catch (err) {
			setError(clerkErrorMessage(err))
		}
		setPending(false)
	}

	const sharedNames = sharedServices.map((id) => SERVICES[id].name)

	return (
		<div className="space-y-3">
			<p aria-live="polite" className="text-sm">
				{ready && verified ? (
					<>
						<span className="font-label text-(--accent-text)">
							Connected
						</span>{' '}
						as{' '}
						<strong className="wrap-anywhere">
							{accountName(verified)}
						</strong>
					</>
				) : verified ? (
					<>
						<span className="font-label text-(--ink-2)">
							Needs permission
						</span>{' '}
						<strong className="wrap-anywhere">
							{accountName(verified)}
						</strong>{' '}
						is connected but hasn't allowed {info.name} yet.
					</>
				) : (
					<span className="font-label text-(--ink-3)">
						Not connected
					</span>
				)}
			</p>

			{!unlocked ? (
				<p className="text-sm text-(--ink-2)">
					{info.name} isn't in your plan yet.{' '}
					<Link className={textLink} href="/pricing">
						See the plan
					</Link>
				</p>
			) : null}

			<div className="flex flex-wrap items-center gap-3">
				{unlocked && !ready ? (
					<button
						className={buttonPrimary}
						disabled={pending}
						onClick={connect}
						type="button"
					>
						{pending
							? 'Opening…'
							: verified
								? `Allow ${info.name}`
								: `Connect ${providerLabel}`}
					</button>
				) : null}

				{account && !confirming ? (
					<button
						className={buttonSecondary}
						disabled={pending}
						onClick={() => setConfirming(true)}
						type="button"
					>
						Disconnect {providerLabel}
					</button>
				) : null}

				{account && confirming ? (
					<>
						<button
							className={buttonDanger}
							disabled={pending}
							onClick={disconnect}
							type="button"
						>
							{pending ? 'Disconnecting…' : 'Yes, disconnect'}
						</button>
						<button
							className="font-label px-2 py-2 underline underline-offset-4"
							disabled={pending}
							onClick={() => setConfirming(false)}
							type="button"
						>
							Cancel
						</button>
					</>
				) : null}
			</div>

			{account && confirming && sharedNames.length > 0 ? (
				<p className="text-sm text-(--ink-2)" role="note">
					This removes your Google account from Patmac MCP, so{' '}
					{sharedNames.join(' and ')} stop working too.
				</p>
			) : null}

			{error ? (
				<p className="text-sm text-(--danger)" role="alert">
					{error}
				</p>
			) : null}
		</div>
	)
}
