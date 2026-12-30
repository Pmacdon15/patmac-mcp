import { clerkMiddleware } from '@clerk/nextjs/server'
import {
	type NextFetchEvent,
	type NextRequest,
	NextResponse,
} from 'next/server'
import { clerkEnabled } from './lib/clerk-config'

const clerk = clerkMiddleware()

export default function proxy(request: NextRequest, event: NextFetchEvent) {
	if (!clerkEnabled) return NextResponse.next()
	return clerk(request, event)
}

export const config = {
	matcher: [
		// Skip Next.js internals and static files.
		'/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
		// The OAuth approval page reads the Clerk session. The MCP endpoint
		// itself takes bearer tokens only, so it stays out of Clerk's way.
		'/api/oauth/authorize',
	],
}
