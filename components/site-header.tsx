import Link from 'next/link'
import { clerkEnabled } from '@/lib/clerk-config'
import { HeaderAuth } from './header-auth'
import { CONNECTIONS_PATH, SITE_NAME } from './site-config'
import { Wordmark } from './wordmark'

const navLink =
	'font-label shrink-0 whitespace-nowrap px-1 py-2 text-(--ink-2) underline-offset-4 hover:text-(--ink) hover:underline'

export function SiteHeader() {
	return (
		<header className="sticky top-0 z-40 border-b-2 border-(--rule) bg-(--paper)/95 backdrop-blur">
			<div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
				<Link
					aria-label={`${SITE_NAME} home`}
					className="shrink-0"
					href="/"
				>
					<Wordmark collapse />
				</Link>
				<nav
					aria-label="Main"
					className="flex min-w-0 items-center gap-3 sm:gap-6"
				>
					<Link className={navLink} href="/pricing">
						Pricing
					</Link>
					<Link className={navLink} href={CONNECTIONS_PATH}>
						<span className="hidden sm:inline">Connections</span>
						<span className="sm:hidden">Connect</span>
					</Link>
					{clerkEnabled ? (
						<HeaderAuth />
					) : (
						<span className="font-label hidden text-(--ink-3) md:inline">
							Sign-in opens soon
						</span>
					)}
				</nav>
			</div>
		</header>
	)
}
