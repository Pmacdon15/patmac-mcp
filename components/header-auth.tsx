'use client'

import { ClerkLoading, Show, UserButton } from '@clerk/nextjs'
import Link from 'next/link'
import { ACCOUNT_PATH, SIGN_IN_PATH } from './site-config'

/** Sign-in state in the header. Only rendered when Clerk is enabled. */
export function HeaderAuth() {
	return (
		<>
			<ClerkLoading>
				<span
					aria-hidden="true"
					className="block h-8 w-20 animate-pulse rounded-full bg-zinc-200 dark:bg-zinc-800"
				/>
			</ClerkLoading>
			<Show when="signed-out">
				<Link
					className="rounded-full bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
					href={SIGN_IN_PATH}
				>
					Sign in
				</Link>
			</Show>
			<Show when="signed-in">
				<Link
					className="text-sm text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
					href={ACCOUNT_PATH}
				>
					Account
				</Link>
				<UserButton userProfileUrl="/account" />
			</Show>
		</>
	)
}
