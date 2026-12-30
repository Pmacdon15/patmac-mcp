import { SignIn } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { ClerkFallback } from '@/components/clerk-fallback'
import { ClerkCardSkeleton } from '@/components/clerk-skeleton'
import { clerkEnabled } from '@/lib/clerk-config'

export const metadata: Metadata = {
	title: 'Sign in',
	description: 'Sign in to Patmac MCP.',
	robots: { index: false },
}

export function generateStaticParams() {
	return [{ 'sign-in': [] }]
}

export default function SignInPage() {
	return (
		<section className="flex justify-center px-6 py-16">
			<h1 className="sr-only">Sign in</h1>
			{clerkEnabled ? (
				<Suspense fallback={<ClerkCardSkeleton />}>
					<SignIn path="/sign-in" signUpUrl="/sign-up" />
				</Suspense>
			) : (
				<ClerkFallback what="Sign-in" />
			)}
		</section>
	)
}
