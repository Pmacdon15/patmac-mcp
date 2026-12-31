import { ClerkProvider } from '@clerk/nextjs'
import type { Metadata, Viewport } from 'next'
import { Archivo, Martian_Mono } from 'next/font/google'
import type { ReactNode } from 'react'
import { clerkAppearance } from '@/components/clerk-appearance'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { clerkEnabled } from '@/lib/clerk-config'
import './globals.css'

const sans = Archivo({
	subsets: ['latin'],
	axes: ['wdth'],
	variable: '--font-sans',
	display: 'swap',
})

const mono = Martian_Mono({
	subsets: ['latin'],
	variable: '--font-mono',
	display: 'swap',
})

const description =
	'One remote MCP URL that lets your AI app work in your own GitHub, Vercel, Google Search Console and Google Colab accounts.'

export const metadata: Metadata = {
	metadataBase: new URL('https://mcp.patmac.ca'),
	applicationName: 'Patmac MCP',
	title: {
		default: 'Patmac MCP: patch your AI app into your own accounts',
		template: '%s | Patmac MCP',
	},
	description,
	openGraph: {
		type: 'website',
		siteName: 'Patmac MCP',
		description,
		images: [{ url: '/icon-512.png', width: 512, height: 512 }],
	},
	twitter: { card: 'summary' },
}

export const viewport: Viewport = {
	themeColor: [
		{ media: '(prefers-color-scheme: light)', color: '#f2eee3' },
		{ media: '(prefers-color-scheme: dark)', color: '#13120f' },
	],
}

export default function RootLayout({ children }: { children: ReactNode }) {
	const page = (
		<>
			<a
				className="font-label sr-only bg-(--acid) px-3 py-2 text-(--on-acid) focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
				href="#main"
			>
				Skip to content
			</a>
			<SiteHeader />
			<main className="flex-1" id="main">
				{children}
			</main>
			<SiteFooter />
		</>
	)
	return (
		<html className={`${sans.variable} ${mono.variable}`} lang="en">
			<body className="flex min-h-screen flex-col bg-(--paper) text-(--ink) antialiased">
				{clerkEnabled ? (
					<ClerkProvider appearance={clerkAppearance}>
						{page}
					</ClerkProvider>
				) : (
					page
				)}
			</body>
		</html>
	)
}
