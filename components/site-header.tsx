import Link from 'next/link'
import { clerkEnabled } from '@/lib/clerk-config'
import { HeaderAuth } from './header-auth'
import { SITE_NAME } from './site-config'

export function SiteHeader() {
	return (
		<header className="border-b border-zinc-200 dark:border-zinc-800">
			<div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-6">
				<Link
					className="flex items-center gap-2 font-semibold tracking-tight"
					href="/"
				>
					{/* biome-ignore lint/performance/noImgElement: tiny static SVG logo */}
					<img
						alt=""
						className="size-7"
						height={28}
						src="/icon.svg"
						width={28}
					/>
					{SITE_NAME}
				</Link>
				<nav className="flex items-center gap-5">
					<Link
						className="text-sm text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
						href="/pricing"
					>
						Pricing
					</Link>
					{clerkEnabled ? (
						<HeaderAuth />
					) : (
						<span className="text-sm text-zinc-500 dark:text-zinc-500">
							Sign-in opens soon
						</span>
					)}
				</nav>
			</div>
		</header>
	)
}
