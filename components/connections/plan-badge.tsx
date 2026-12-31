'use client'

import { useAuth } from '@clerk/nextjs'

/** "Unlocked" or "Locked" for one service's feature, from the live session. */
export function PlanBadge({ feature }: { feature: string }) {
	const { isLoaded, isSignedIn, has } = useAuth()
	if (isLoaded && !isSignedIn) return null
	if (!isLoaded) {
		return (
			<span
				aria-hidden="true"
				className="block h-6 w-24 animate-pulse bg-(--paper-3)"
			/>
		)
	}
	const unlocked = has({ feature })
	return unlocked ? (
		<span className="font-label inline-flex items-center gap-1.5 bg-(--acid) px-2 py-1 text-(--on-acid)">
			<span aria-hidden="true">●</span> Unlocked
		</span>
	) : (
		<span className="font-label inline-flex items-center gap-1.5 border border-(--rule) px-2 py-1 text-(--ink-2)">
			<span aria-hidden="true">○</span> Locked
		</span>
	)
}
