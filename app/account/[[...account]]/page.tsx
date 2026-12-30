import { UserProfile } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkCardSkeleton } from '@/components/clerk-skeleton'
import { CopyUrl } from '@/components/copy-url'
import { MCP_URL } from '@/components/site-config'
import { SubscriptionStatus } from '@/components/subscription-status'
import { clerkEnabled, PAID_FEATURE } from '@/lib/clerk-config'

export const metadata: Metadata = {
	title: 'Account',
	description:
		'Connect GitHub and Google, manage billing and copy your Patmac MCP URL.',
	robots: { index: false },
}

export function generateStaticParams() {
	return [{ account: [] }]
}

export default function AccountPage() {
	return (
		<section className="mx-auto max-w-5xl px-6 py-12">
			<h1 className="text-3xl font-semibold tracking-tight">Account</h1>
			<div className="mt-6 grid gap-6 rounded-2xl border border-zinc-200 p-6 md:grid-cols-2 dark:border-zinc-800">
				<div>
					<h2 className="font-semibold">Set up</h2>
					<ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
						<li>
							Under Connected accounts below, connect GitHub and
							Google. The tools use these accounts.
						</li>
						<li>
							Copy the MCP URL and add it to your AI app as a
							custom connector.
						</li>
						<li>Approve the connection on the page that opens.</li>
					</ol>
					{clerkEnabled ? (
						<div className="mt-4">
							<SubscriptionStatus feature={PAID_FEATURE} />
						</div>
					) : null}
				</div>
				<div>
					<h2 className="font-semibold">MCP URL</h2>
					<div className="mt-3">
						<CopyUrl url={MCP_URL} />
					</div>
					<p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
						Billing, plan changes and cancelling are in the Billing
						tab below.
					</p>
				</div>
			</div>
			<div className="mt-10 flex justify-center">
				{clerkEnabled ? (
					<Suspense fallback={<ClerkCardSkeleton wide />}>
						<UserProfile path="/account" />
					</Suspense>
				) : (
					<ClerkFallback what="Your account page" />
				)}
			</div>
		</section>
	)
}
