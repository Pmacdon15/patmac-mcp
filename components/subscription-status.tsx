'use client'

import { ClerkLoading, Show } from '@clerk/nextjs'
import Link from 'next/link'

/**
 * Whether the signed-in user's plan includes the paid feature. Clerk checks
 * `has({ feature })` on the client; the server checks it again on every MCP
 * call, so this is only a hint for the user.
 */
export function SubscriptionStatus({ feature }: { feature: string }) {
	return (
		<div className="min-h-6 text-sm">
			<ClerkLoading>
				<span className="text-zinc-500">Checking your plan…</span>
			</ClerkLoading>
			<Show
				fallback={
					<p className="text-zinc-600 dark:text-zinc-400">
						You don't have an active plan yet.{' '}
						<Link
							className="font-medium text-teal-700 hover:underline dark:text-teal-400"
							href="/pricing"
						>
							See pricing
						</Link>
					</p>
				}
				when={{ feature }}
			>
				<p className="font-medium text-teal-700 dark:text-teal-400">
					Your plan is active.
				</p>
			</Show>
		</div>
	)
}
