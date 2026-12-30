/**
 * Clerk is optional: until NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and
 * CLERK_SECRET_KEY are set, the site builds and serves its pages without
 * sign-in or billing, and the MCP server keeps working for the owner through
 * the MCP_AUTH_TOKEN passphrase.
 */
export const clerkEnabled = Boolean(
	process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim(),
)

/**
 * The Clerk Billing feature that unlocks subscriber access. Clerk feature keys
 * are slugs (a feature named "Paid plan" gets the key `paid_plan`), so set
 * CLERK_PAID_FEATURE if yours differs.
 */
export const PAID_FEATURE =
	process.env.CLERK_PAID_FEATURE?.trim() || 'paid_plan'
