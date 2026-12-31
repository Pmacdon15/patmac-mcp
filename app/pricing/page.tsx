import { PricingTable } from '@clerk/nextjs'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkSwitch } from '@/components/clerk-flag'
import { Jack } from '@/components/jack'
import { PageIntro } from '@/components/page-intro'
import { SERVICE_DETAILS } from '@/components/service-details'
import { BASE_SERVICE_IDS } from '@/components/service-list'
import { CONNECTIONS_PATH } from '@/components/site-config'
import { container, textLink } from '@/components/ui'
import { clerkEnabled } from '@/lib/clerk-config'
import { SERVICES, type ServiceId } from '@/lib/services'

export const metadata: Metadata = {
	title: 'Pricing',
	description:
		'One Patmac MCP plan with every service: GitHub, Vercel, Google Search Console and Google Colab tools for your AI app.',
}

function IncludedService({ id }: { id: ServiceId }) {
	return (
		<li className="flex gap-3 border-b border-(--rule-soft) px-4 py-4 last-of-type:border-b-0">
			<Jack className="mt-0.5 size-5" color={SERVICE_DETAILS[id].cable} />
			<div className="min-w-0">
				<p className="font-wide font-bold wrap-break-word">
					{SERVICES[id].name}
				</p>
				<p className="mt-1 text-sm wrap-break-word text-(--ink-2)">
					{SERVICES[id].summary}
				</p>
			</div>
		</li>
	)
}

export default function PricingPage() {
	return (
		<>
			<PageIntro kicker="Pricing" title="One plan. Every jack.">
				<p>
					The plan unlocks every service. After you subscribe, connect
					your accounts on the Connections page. Cancel any time from
					the Billing tab on your account page.
				</p>
			</PageIntro>

			<section
				className={`${container} grid grid-cols-1 gap-10 py-12 lg:grid-cols-12 lg:py-16`}
			>
				<div className="min-w-0 lg:col-span-8">
					{clerkEnabled ? (
						<PricingTable newSubscriptionRedirectUrl="/connections" />
					) : (
						<ClerkFallback what="Subscribing" />
					)}
				</div>

				<aside className="min-w-0 lg:col-span-4">
					<div className="border-2 border-(--rule)">
						<h2 className="font-label border-b-2 border-(--rule) bg-(--ink) px-4 py-3 text-(--paper)">
							What's included
						</h2>
						<ul>
							{BASE_SERVICE_IDS.map((id) => (
								<IncludedService id={id} key={id} />
							))}
							<ClerkSwitch on={<IncludedService id="clerk" />} />
						</ul>
					</div>
					<p className="mt-4 text-sm wrap-break-word text-(--ink-2)">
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
