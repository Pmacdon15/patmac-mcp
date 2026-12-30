import { SignUp } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { Suspense } from 'react'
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
		<section className="flex justify-center px-6 py-16">
			<h1 className="sr-only">Sign up</h1>
			{clerkEnabled ? (
				<Suspense fallback={<ClerkCardSkeleton />}>
					<SignUp path="/sign-up" signInUrl="/sign-in" />
				</Suspense>
			) : (
				<ClerkFallback what="Sign-up" />
			)}
		</section>
	)
}
