import { SignUp } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AuthFrame } from '@/components/auth-frame'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkCardSkeleton } from '@/components/clerk-skeleton'
import { clerkEnabled } from '@/lib/clerk-config'

export const metadata: Metadata = {
	title: 'Sign up',
	description: 'Create a Patmac MCP account.',
	robots: { index: false },
}

export function generateStaticParams() {
	return [{ 'sign-up': [] }]
}

export default function SignUpPage() {
	return (
		<AuthFrame
			kicker="Create an account"
			points={[
				'Subscribe to the plan, then connect your own accounts.',
				'Each service asks only for the access it needs.',
				'Disconnect anything, any time.',
			]}
			title="Get a jack in the patch bay."
		>
			{clerkEnabled ? (
				<Suspense fallback={<ClerkCardSkeleton />}>
					<SignUp path="/sign-up" signInUrl="/sign-in" />
				</Suspense>
			) : (
				<ClerkFallback what="Sign-up" />
			)}
		</AuthFrame>
	)
}
