import { ClerkProvider } from '@clerk/nextjs'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { clerkEnabled } from '@/lib/clerk-config'
import './globals.css'

export const metadata: Metadata = {
	title: 'Patmac MCP',
	description:
		'A remote MCP server that lets your AI app make Verified GitHub commits and read Google Search Console.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
	const body = (
		<html lang="en">
			<body className="min-h-screen bg-white text-zinc-900 antialiased dark:bg-zinc-950 dark:text-zinc-100">
				{children}
			</body>
		</html>
	)
	return clerkEnabled ? <ClerkProvider>{body}</ClerkProvider> : body
}
