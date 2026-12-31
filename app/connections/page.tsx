import { auth } from '@clerk/nextjs/server'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkSwitch } from '@/components/clerk-flag'
import { ClerkDisconnect } from '@/components/connections/clerk-disconnect'
import { ClerkKeyForm } from '@/components/connections/clerk-key-form'
import { FeatureGate } from '@/components/connections/feature-gate'
import { OAuthConnection } from '@/components/connections/oauth-connection'
import { PlanBadge } from '@/components/connections/plan-badge'
import { SignedOutBanner } from '@/components/connections/signed-out-banner'
import { VercelDisconnect } from '@/components/connections/vercel-disconnect'
import { VercelTokenForm } from '@/components/connections/vercel-token-form'
import { CopyUrl } from '@/components/copy-url'
import { Jack } from '@/components/jack'
import { PageIntro } from '@/components/page-intro'
import { SERVICE_DETAILS } from '@/components/service-details'
import { BASE_SERVICE_IDS } from '@/components/service-list'
import { MCP_URL } from '@/components/site-config'
import { container } from '@/components/ui'
import { clerkEnabled } from '@/lib/clerk-config'
import {
	getClerkPlatformConnection,
	getVercelConnection,
} from '@/lib/connections'
import { SERVICES, type ServiceId } from '@/lib/services'
import {
	deleteClerkKeyAction,
	deleteVercelTokenAction,
	saveClerkKeyAction,
	saveVercelTokenAction,
} from './actions'

export const metadata: Metadata = {
	title: 'Connections',
	description:
		'Connect your own GitHub, Google and Vercel accounts to Patmac MCP, with only the access each service needs.',
	robots: { index: false },
}

const dateFormat = new Intl.DateTimeFormat('en-CA', {
	dateStyle: 'medium',
	timeZone: 'UTC',
})

/** The stored Vercel token's status: a per-user hole in the static shell. */
async function VercelStatus() {
	const { userId } = await auth()
	if (!userId) return null
	const vercel = await getVercelConnection(userId)
	if (!vercel.connected) {
		return (
			<p className="text-sm">
				<span className="font-label text-(--ink-3)">Not connected</span>
			</p>
		)
	}
	return (
		<div className="space-y-3">
			<p className="text-sm">
				<span className="font-label text-(--accent-text)">
					Connected
				</span>{' '}
				as{' '}
				<strong className="wrap-anywhere">
					{vercel.label ?? 'your Vercel account'}
				</strong>
				{vercel.teamId ? (
					<>
						{' '}
						on team{' '}
						<code className="font-code break-all">
							{vercel.teamId}
						</code>
					</>
				) : null}
			</p>
			<p className="font-label text-(--ink-3)">
				{vercel.updatedAt
					? `Saved ${dateFormat.format(new Date(vercel.updatedAt))}`
					: null}
				{vercel.expiresAt
					? ` · Expires ${dateFormat.format(new Date(vercel.expiresAt))}`
					: null}
			</p>
			<VercelDisconnect action={deleteVercelTokenAction} />
			<p className="text-sm text-(--ink-3)">
				Saving a new token below replaces this one.
			</p>
		</div>
	)
}

/** The stored Clerk Platform API key's status: another per-user hole. */
async function ClerkStatus() {
	const { userId } = await auth()
	if (!userId) return null
	const clerk = await getClerkPlatformConnection(userId)
	if (!clerk.connected) {
		return (
			<p className="text-sm">
				<span className="font-label text-(--ink-3)">Not connected</span>
			</p>
		)
	}
	return (
		<div className="space-y-3">
			<p className="text-sm">
				<span className="font-label text-(--accent-text)">
					Connected
				</span>{' '}
				to{' '}
				<strong className="wrap-anywhere">
					{clerk.label ?? 'your Clerk workspace'}
				</strong>
			</p>
			{clerk.updatedAt ? (
				<p className="font-label text-(--ink-3)">
					Saved {dateFormat.format(new Date(clerk.updatedAt))}
				</p>
			) : null}
			<ClerkDisconnect action={deleteClerkKeyAction} />
			<p className="text-sm text-(--ink-3)">
				Saving a new key below replaces this one.
			</p>
		</div>
	)
}

function StatusSkeleton() {
	return (
		<span
			aria-hidden="true"
			className="block h-5 w-56 animate-pulse bg-(--paper-3)"
		/>
	)
}

function ServiceRow({ id }: { id: ServiceId }) {
	const service = SERVICES[id]
	const details = SERVICE_DETAILS[id]
	return (
		<li className="grid grid-cols-1 gap-6 border-b-2 border-(--rule) py-8 md:grid-cols-12">
			<div className="min-w-0 md:col-span-5">
				<div className="flex flex-wrap items-center gap-3">
					<Jack className="size-7" color={details.cable} />
					<span className="font-label text-(--ink-3)">
						Jack {details.jack}
					</span>
					{clerkEnabled ? (
						<PlanBadge feature={service.feature} />
					) : null}
				</div>
				<h2 className="font-display mt-4 text-3xl text-balance wrap-break-word hyphens-auto sm:text-4xl">
					{service.name}
				</h2>
				<p className="mt-2 text-(--ink-2)">{service.summary}</p>
				<p className="font-label mt-4 text-(--ink-2)">
					{details.connectVia}
				</p>
				{service.scopes.length > 0 ? (
					<p className="font-code mt-2 text-xs break-all text-(--ink-3)">
						{service.scopes.join(' ')}
					</p>
				) : null}
			</div>
			<div className="min-w-0 md:col-span-7 md:border-l-2 md:border-(--rule-soft) md:pl-8">
				{!clerkEnabled ? (
					<p className="text-sm text-(--ink-3)">
						Connecting opens with sign-in.
					</p>
				) : id === 'vercel' ? (
					<div className="space-y-6">
						<Suspense fallback={<StatusSkeleton />}>
							<VercelStatus />
						</Suspense>
						<FeatureGate
							feature={service.feature}
							name={service.name}
						>
							<VercelTokenForm action={saveVercelTokenAction} />
						</FeatureGate>
					</div>
				) : id === 'clerk' ? (
					<div className="space-y-6">
						<Suspense fallback={<StatusSkeleton />}>
							<ClerkStatus />
						</Suspense>
						<FeatureGate
							feature={service.feature}
							name={service.name}
						>
							<ClerkKeyForm action={saveClerkKeyAction} />
						</FeatureGate>
					</div>
				) : (
					<OAuthConnection service={id} />
				)}
			</div>
		</li>
	)
}

export default function ConnectionsPage() {
	return (
		<>
			<PageIntro kicker="Connections" title="Patch in your accounts">
				<p>
					Each service's tools use an account you connect here, and
					only yours. GitHub and Google connect with their own
					sign-in; Vercel takes a token you create
					<ClerkSwitch on=", and Clerk a Platform API key" />.
				</p>
			</PageIntro>

			<section className={`${container} py-10`}>
				{clerkEnabled ? (
					<SignedOutBanner />
				) : (
					<div className="mb-8">
						<ClerkFallback what="Connecting accounts" />
					</div>
				)}

				<ul className="border-t-2 border-(--rule)">
					{BASE_SERVICE_IDS.map((id) => (
						<ServiceRow id={id} key={id} />
					))}
					<ClerkSwitch on={<ServiceRow id="clerk" />} />
				</ul>

				<p className="mt-6 max-w-2xl text-sm text-(--ink-2)">
					Search Console and Colab share your Google account:
					connecting one keeps the other's access, and disconnecting
					Google stops both.
					<ClerkSwitch on=" The Clerk tools also use your saved Vercel token, to put keys and DNS records in your Vercel projects." />
				</p>

				<div className="mt-12 grid grid-cols-1 gap-6 border-2 border-(--rule) bg-(--paper-2) p-4 sm:p-6 md:grid-cols-12">
					<div className="min-w-0 md:col-span-4">
						<p className="font-label text-(--ink-3)">Last step</p>
						<h2 className="font-display mt-2 text-2xl text-balance wrap-break-word hyphens-auto sm:text-3xl">
							Add the URL to your AI app
						</h2>
					</div>
					<div className="min-w-0 space-y-3 md:col-span-8">
						<CopyUrl url={MCP_URL} />
						<p className="text-sm text-(--ink-2)">
							Add it as a custom connector, then approve it on the
							page that opens. Each tool call checks your plan and
							uses the account connected above.
						</p>
					</div>
				</div>
			</section>
		</>
	)
}
