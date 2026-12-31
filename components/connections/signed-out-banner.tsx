'use client'

import { Show } from '@clerk/nextjs'
import Link from 'next/link'
import { SIGN_IN_PATH } from '../site-config'
import { buttonPrimary } from '../ui'

/**
 * Asks signed-out visitors to sign in. A client component on purpose: in a
 * Server Component, Clerk's `<Show>` reads the session on the server, which
 * would take the page out of the static shell.
 */
export function SignedOutBanner() {
	return (
		<Show when="signed-out">
			<div className="perfboard mb-8 flex flex-col items-start gap-4 border-2 border-(--rule) p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
				<p className="font-wide text-lg font-bold">
					Sign in to connect your accounts.
				</p>
				<Link className={buttonPrimary} href={SIGN_IN_PATH}>
					Sign in
				</Link>
			</div>
		</Show>
	)
}
