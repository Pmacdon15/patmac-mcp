import { auth, currentUser } from '@clerk/nextjs/server'
import { clerkEnabled } from '../../../../lib/clerk-config'
import { runNodeHandler } from '../../../../lib/route-adapter'
import {
	SERVICE_IDS,
	SERVICES,
	type ServiceFeatures,
} from '../../../../lib/services'
import type { ClerkApproval } from '../../../../lib/subscriber'
import handler from '../../../../server/oauth/authorize'

/**
 * Who is signed in to Clerk on the approval page: undefined when Clerk is not
 * configured (the page then says sign-in isn't set up, HTTP 503), null when
 * nobody is signed in. Which services the plan unlocks (one Clerk Billing feature per
 * service) comes from the live Clerk session on every GET and POST, so the
 * form itself is never trusted.
 */
async function clerkApproval(): Promise<ClerkApproval | null | undefined> {
	if (!clerkEnabled) return undefined
	const { userId, has } = await auth()
	if (!userId) return null
	const user = await currentUser()
	const features = Object.fromEntries(
		SERVICE_IDS.map((id) => [id, has({ feature: SERVICES[id].feature })]),
	) as ServiceFeatures
	return {
		userId,
		email: user?.primaryEmailAddress?.emailAddress ?? null,
		features,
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
