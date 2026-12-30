import { PricingTable } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { ClerkFallback } from '@/components/clerk-fallback'
import { PageIntro } from '@/components/page-intro'
import { clerkEnabled } from '@/lib/clerk-config'

export const metadata: Metadata = {
	title: 'Pricing',
	description:
		'Plans for Patmac MCP: Verified GitHub commits, repository archiving and read-only Search Console for your AI app.',
}

export default function PricingPage() {
	return (
		<section className="mx-auto max-w-5xl px-6 py-16">
			<PageIntro title="Pricing">
				<p>
					Every plan includes the GitHub and Search Console tools.
					Cancel any time from the Billing tab on your account page.
				</p>
			</PageIntro>
			<div className="mt-12">
				{clerkEnabled ? (
					<PricingTable newSubscriptionRedirectUrl="/account" />
				) : (
					<ClerkFallback what="Subscribing" />
				)}
			</div>
		</section>
	)
}
