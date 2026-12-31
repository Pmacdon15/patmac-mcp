/**
 * Clerk is optional: until NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and
 * CLERK_SECRET_KEY are set, the site builds and serves its pages without
 * sign-in or billing, and the MCP server keeps working for the owner through
 * the MCP_AUTH_TOKEN passphrase.
 *
 * Subscriber access is locked per service: each service's tools need the
 * Clerk Billing feature named in lib/services.ts (the feature key is the
 * service id: github, vercel, search_console, colab).
 */
export const clerkEnabled = Boolean(
	process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim(),
)
