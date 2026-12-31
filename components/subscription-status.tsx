'use client'

import { ClerkLoading, Show } from '@clerk/nextjs'
import Link from 'next/link'
import { textLink } from './ui'

/**
 * Whether the signed-in user's plan includes a feature. Clerk checks
 * `has({ feature })` on the client; the server checks it again on every MCP
 * call, so this is only a hint for the user.
 */
export function SubscriptionStatus({ feature }: { feature: string }) {
	return (
		<div className="min-h-6 text-sm">
			<ClerkLoading>
				<span className="text-(--ink-3)">Checking your plan…</span>
			</ClerkLoading>
			<Show
				fallback={
					<p className="text-(--ink-2)">
						You don't have an active plan yet.{' '}
						<Link className={textLink} href="/pricing">
							See the plan
						</Link>
					</p>
				}
				when={{ feature }}
			>
				<p className="font-medium text-(--accent-text)">
					Your plan is active.
				</p>
			</Show>
		</div>
	)
}
