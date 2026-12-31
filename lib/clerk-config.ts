/**
 * Clerk is optional: until NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and
 * CLERK_SECRET_KEY are set, the site builds and serves its pages without
 * sign-in or billing, and the approval page answers 503, so no AI app can
 * connect until Clerk is set up.
 *
 * Subscriber access is locked per service: each service's tools need the
 * Clerk Billing feature named in lib/services.ts (the feature key is the
 * service id: github, vercel, search_console, colab).
 */
export const clerkEnabled =
	Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()) &&
	Boolean(process.env.CLERK_SECRET_KEY?.trim())
// Both keys are required: Clerk's middleware fails every request when the
// publishable key is set without the secret key. Only server code reads this.
