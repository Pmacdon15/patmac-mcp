import { SignIn } from '@clerk/nextjs'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AuthFrame } from '@/components/auth-frame'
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
		<AuthFrame
			kicker="Sign in"
			points={[
				'Manage your plan and connected accounts.',
				'Approve your AI app when it asks to connect.',
			]}
			title="Welcome back to the patch bay."
		>
			{clerkEnabled ? (
				<Suspense fallback={<ClerkCardSkeleton />}>
					<SignIn path="/sign-in" signUpUrl="/sign-up" />
				</Suspense>
			) : (
				<ClerkFallback what="Sign-in" />
			)}
		</AuthFrame>
	)
}
