import { cache, type ReactNode, Suspense } from 'react'
import { clerkToolsEnabled } from '@/lib/flags'

/** One flag evaluation per request, however many switches a page has. */
const clerkOn = cache(clerkToolsEnabled)

async function ClerkSwitchHole({ on, off }: { on: ReactNode; off: ReactNode }) {
	return (await clerkOn()) ? on : off
}

/**
 * Shows `on` when the clerk-tools flag is on, and `off` otherwise. The flag
 * reads request headers, so it lives in its own Suspense hole: the static
 * shell carries `off`, and the hole swaps in `on` only when the flag is on.
 * Server components only.
 */
export function ClerkSwitch({
	on,
	off = null,
}: {
	on: ReactNode
	off?: ReactNode
}) {
	return (
		<Suspense fallback={off}>
			<ClerkSwitchHole off={off} on={on} />
		</Suspense>
	)
}
