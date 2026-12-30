import Link from 'next/link'
import { REPO_URL, SITE_NAME } from './site-config'

export function SiteFooter() {
	return (
		<footer className="border-t border-zinc-200 dark:border-zinc-800">
			<div className="mx-auto flex max-w-5xl flex-col gap-3 px-6 py-8 text-sm text-zinc-500 sm:flex-row sm:items-center sm:justify-between dark:text-zinc-400">
				<p>
					{SITE_NAME} is open source under the MIT license with a
					branding condition: the code is free to use, the name and
					logo are not.
				</p>
				<nav className="flex shrink-0 gap-5">
					<Link
						className="hover:text-zinc-900 dark:hover:text-white"
						href="/pricing"
					>
						Pricing
					</Link>
					<a
						className="hover:text-zinc-900 dark:hover:text-white"
						href={REPO_URL}
						rel="noopener"
					>
						GitHub
					</a>
				</nav>
			</div>
		</footer>
	)
}
