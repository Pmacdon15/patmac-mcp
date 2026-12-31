'use client'

import { useAuth } from '@clerk/nextjs'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { SIGN_IN_PATH } from '../site-config'
import { textLink } from '../ui'

/**
 * Renders its children only for a signed-in user whose plan includes the
 * feature; otherwise says what's missing. The server checks again.
 */
export function FeatureGate({
	feature,
	name,
	children,
}: {
	feature: string
	name: string
	children: ReactNode
}) {
	const { isLoaded, isSignedIn, has } = useAuth()
	if (!isLoaded) {
		return (
			<span
				aria-hidden="true"
				className="block h-32 animate-pulse bg-(--paper-3)"
			/>
		)
	}
	if (!isSignedIn) return <SignInPrompt />
	if (!has({ feature })) {
		return (
			<p className="text-sm text-(--ink-2)">
				{name} isn't in your plan yet.{' '}
				<Link className={textLink} href="/pricing">
					See the plan
				</Link>
			</p>
		)
	}
	return children
}

export function SignInPrompt() {
	return (
		<p className="text-sm text-(--ink-2)">
			<Link className={textLink} href={SIGN_IN_PATH}>
				Sign in
			</Link>{' '}
			to connect.
		</p>
	)
}
