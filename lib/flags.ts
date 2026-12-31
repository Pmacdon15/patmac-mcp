import 'server-only'
import { vercelAdapter } from '@flags-sdk/vercel'
import { flag } from 'flags/next'

/*
 * Feature flags, served by Vercel Flags through the Flags SDK. Every flag
 * defaults to off: a flag that doesn't exist in Vercel yet, a missing OIDC
 * token (local runs, tests) or any Vercel Flags error all mean "off".
 */

/** How long a flag evaluation may take before it counts as off. */
const FLAG_TIMEOUT_MS = 1500

/**
 * The Clerk service: its MCP tools, the Clerk key form on /connections and
 * the Clerk mentions on the site. Off until Clerk's Platform API keys are
 * available to subscribers.
 */
export const clerkToolsFlag = flag<boolean>({
	key: 'clerk-tools',
	description:
		'Shows the Clerk tools (key sync, production setup) and the Clerk key form.',
	adapter: vercelAdapter(),
	defaultValue: false,
	options: [
		{ value: false, label: 'Off' },
		{ value: true, label: 'On' },
	],
})

/**
 * True only when the clerk-tools flag is on. Never throws: an error, a
 * non-boolean value or a slow answer counts as off.
 */
export async function clerkToolsEnabled(): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		const timeout = new Promise<boolean>((resolve) => {
			timer = setTimeout(() => resolve(false), FLAG_TIMEOUT_MS)
		})
		return (await Promise.race([clerkToolsFlag(), timeout])) === true
	} catch {
		return false
	} finally {
		if (timer) clearTimeout(timer)
	}
}
