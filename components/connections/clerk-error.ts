import { isClerkAPIResponseError } from '@clerk/nextjs/errors'

/** A readable message from a Clerk API error, or a generic one. */
export function clerkErrorMessage(error: unknown): string {
	if (isClerkAPIResponseError(error)) {
		const first = error.errors[0]
		return first?.longMessage || first?.message || error.message
	}
	return 'Something went wrong. Try again.'
}
