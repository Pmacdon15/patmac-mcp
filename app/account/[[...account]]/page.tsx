import { UserProfile } from '@clerk/nextjs'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkCardSkeleton } from '@/components/clerk-skeleton'
import { CopyUrl } from '@/components/copy-url'
import { PageIntro } from '@/components/page-intro'
import { CONNECTIONS_PATH, MCP_URL } from '@/components/site-config'
import { buttonPrimary, container } from '@/components/ui'
import { clerkEnabled } from '@/lib/clerk-config'

export const metadata: Metadata = {
	title: 'Account',
	description: 'Your Patmac MCP profile, plan and billing.',
	robots: { index: false },
}

export function generateStaticParams() {
	return [{ account: [] }]
}

export default function AccountPage() {
	return (
		<>
			<PageIntro kicker="Account" title="Profile and billing">
				<p>
					Change your plan, update payment details or cancel in the
					Billing tab. To connect GitHub, Google or Vercel for the
					tools, use Connections.
				</p>
			</PageIntro>
			<section className={`${container} py-10`}>
				<div className="grid grid-cols-1 gap-6 border-2 border-(--rule) bg-(--paper-2) p-4 sm:p-6 md:grid-cols-12">
					<div className="min-w-0 space-y-3 md:col-span-7">
						<p className="font-label text-(--ink-3)">
							Your MCP URL
						</p>
						<CopyUrl url={MCP_URL} />
					</div>
					<div className="flex min-w-0 items-end md:col-span-5 md:justify-end">
						<Link className={buttonPrimary} href={CONNECTIONS_PATH}>
							Manage connections <span aria-hidden="true">→</span>
						</Link>
					</div>
				</div>
				<div className="mt-10 flex min-w-0 justify-center">
					{clerkEnabled ? (
						<Suspense fallback={<ClerkCardSkeleton wide />}>
							<UserProfile path="/account" />
						</Suspense>
					) : (
						<ClerkFallback what="Your account page" />
					)}
				</div>
			</section>
		</>
	)
}
