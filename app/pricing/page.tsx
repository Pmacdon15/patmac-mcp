import { PricingTable } from '@clerk/nextjs'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ClerkFallback } from '@/components/clerk-fallback'
import { Jack } from '@/components/jack'
import { PageIntro } from '@/components/page-intro'
import { SERVICE_DETAILS } from '@/components/service-details'
import { CONNECTIONS_PATH } from '@/components/site-config'
import { container, textLink } from '@/components/ui'
import { clerkEnabled } from '@/lib/clerk-config'
import { SERVICE_IDS, SERVICES } from '@/lib/services'

export const metadata: Metadata = {
	title: 'Pricing',
	description:
		'One Patmac MCP plan with every service: GitHub, Vercel, Google Search Console, Google Colab and Clerk tools for your AI app.',
}

export default function PricingPage() {
	return (
		<>
			<PageIntro kicker="Pricing" title="One plan. Every jack.">
				<p>
					The plan unlocks all five services. After you subscribe,
					connect your accounts on the Connections page. Cancel any
					time from the Billing tab on your account page.
				</p>
			</PageIntro>

			<section
				className={`${container} grid gap-10 py-12 lg:grid-cols-12 lg:py-16`}
			>
				<div className="lg:col-span-8">
					{clerkEnabled ? (
						<PricingTable newSubscriptionRedirectUrl="/connections" />
					) : (
						<ClerkFallback what="Subscribing" />
					)}
				</div>

				<aside className="lg:col-span-4">
					<div className="border-2 border-(--rule)">
						<h2 className="font-label border-b-2 border-(--rule) bg-(--ink) px-4 py-3 text-(--paper)">
							What's included
						</h2>
						<ul>
							{SERVICE_IDS.map((id) => (
								<li
									className="flex gap-3 border-b border-(--rule-soft) px-4 py-4 last:border-b-0"
									key={id}
								>
									<Jack
										className="mt-0.5 size-5"
										color={SERVICE_DETAILS[id].cable}
									/>
									<div>
										<p className="font-wide font-bold">
											{SERVICES[id].name}
										</p>
										<p className="mt-1 text-sm text-(--ink-2)">
											{SERVICES[id].summary}
										</p>
									</div>
								</li>
							))}
						</ul>
					</div>
					<p className="mt-4 text-sm text-(--ink-2)">
						Tools act only through accounts you connect yourself.{' '}
						<Link className={textLink} href={CONNECTIONS_PATH}>
							How connecting works
						</Link>
					</p>
				</aside>
			</section>
		</>
	)
}
