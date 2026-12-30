import { auth, currentUser } from '@clerk/nextjs/server'
import { clerkEnabled, PAID_FEATURE } from '../../../../lib/clerk-config'
import { runNodeHandler } from '../../../../lib/route-adapter'
import type { ClerkApproval } from '../../../../lib/subscriber'
import handler from '../../../../server/oauth/authorize'

/**
 * Who is signed in to Clerk on the approval page: undefined when Clerk is not
 * configured (the owner's passphrase page, as before), null when nobody is
 * signed in. The paid feature comes from the live Clerk session on every GET
 * and POST, so the form itself is never trusted.
 */
async function clerkApproval(): Promise<ClerkApproval | null | undefined> {
	if (!clerkEnabled) return undefined
	const { userId, has } = await auth()
	if (!userId) return null
	const user = await currentUser()
	return {
		userId,
		email: user?.primaryEmailAddress?.emailAddress ?? null,
		hasPaidFeature: has({ feature: PAID_FEATURE }),
	}
}

async function withApproval(request: Request): Promise<Response> {
	return runNodeHandler(handler, request, await clerkApproval())
}

async function withoutApproval(request: Request): Promise<Response> {
	return runNodeHandler(handler, request)
}

export const GET = withApproval
export const POST = withApproval
export const OPTIONS = withoutApproval
export const PUT = withoutApproval
export const PATCH = withoutApproval
export const DELETE = withoutApproval
