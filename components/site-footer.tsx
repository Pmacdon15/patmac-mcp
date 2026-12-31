import Link from 'next/link'
import { CONNECTIONS_PATH, MCP_URL, REPO_URL, SITE_NAME } from './site-config'
import { Wordmark } from './wordmark'

const link = 'underline-offset-4 hover:text-(--ink) hover:underline'

export function SiteFooter() {
	return (
		<footer className="border-t-2 border-(--rule) bg-(--paper-2)">
			<div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 py-10 sm:px-6 md:grid-cols-12">
				<div className="md:col-span-5">
					<Wordmark />
					<p className="mt-4 max-w-sm text-sm text-(--ink-2)">
						{SITE_NAME} is open source under the MIT license with a
						branding condition: the code is free to use, the name
						and logo are not.
					</p>
				</div>
				<nav
					aria-label="Footer"
					className="font-label flex flex-col gap-3 text-(--ink-2) md:col-span-3"
				>
					<Link className={link} href="/pricing">
						Pricing
					</Link>
					<Link className={link} href={CONNECTIONS_PATH}>
						Connections
					</Link>
					<Link className={link} href="/privacy">
						Privacy
					</Link>
					<Link className={link} href="/tos">
						Terms
					</Link>
					<a className={link} href={REPO_URL} rel="noopener">
						Source on GitHub
					</a>
				</nav>
				<div className="min-w-0 md:col-span-4">
					<p className="font-label text-(--ink-3)">MCP URL</p>
					<p className="font-code mt-2 text-sm break-all">
						{MCP_URL}
					</p>
				</div>
			</div>
		</footer>
	)
}
