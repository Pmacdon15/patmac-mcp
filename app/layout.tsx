import { ClerkProvider } from '@clerk/nextjs'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { clerkEnabled } from '@/lib/clerk-config'
import './globals.css'

export const metadata: Metadata = {
	metadataBase: new URL('https://mcp.patmac.ca'),
	title: {
		default:
			'Patmac MCP: Verified GitHub commits and Search Console for your AI app',
		template: '%s | Patmac MCP',
	},
	description:
		'A remote MCP server that lets your AI app make Verified GitHub commits, archive repositories and read Google Search Console.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
	const page = (
		<>
			<SiteHeader />
			<main className="flex-1">{children}</main>
			<SiteFooter />
		</>
	)
	return (
		<html lang="en">
			<body className="flex min-h-screen flex-col bg-white text-zinc-900 antialiased dark:bg-zinc-950 dark:text-zinc-100">
				{clerkEnabled ? <ClerkProvider>{page}</ClerkProvider> : page}
			</body>
		</html>
	)
}
