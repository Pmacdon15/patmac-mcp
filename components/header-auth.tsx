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
					className="block h-8 w-20 shrink-0 animate-pulse bg-(--paper-3)"
				/>
			</ClerkLoading>
			<Show when="signed-out">
				<Link
					className="font-label shrink-0 border-2 border-(--rule) bg-(--ink) px-3 py-1.5 whitespace-nowrap text-(--paper) hover:bg-(--acid) hover:text-(--on-acid)"
					href={SIGN_IN_PATH}
				>
					Sign in
				</Link>
			</Show>
			<Show when="signed-in">
				<Link
					className="font-label hidden px-1 py-2 text-(--ink-2) underline-offset-4 hover:text-(--ink) hover:underline sm:inline"
					href={ACCOUNT_PATH}
				>
					Account
				</Link>
				<UserButton userProfileUrl="/account" />
			</Show>
		</>
	)
}
