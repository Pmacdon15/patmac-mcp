import Link from 'next/link'
import { textLink } from './ui'

/** Shown in place of Clerk's components until Clerk is configured. */
export function ClerkFallback({ what }: { what: string }) {
	return (
		<div className="perfboard mx-auto w-full max-w-md border-2 border-dashed border-(--rule) p-4 sm:p-8">
			<p className="font-label text-(--ink-3)">Not patched in yet</p>
			<h2 className="font-display mt-3 text-3xl">Sign-in opens soon</h2>
			<p className="mt-3 text-(--ink-2)">
				{what} isn't switched on yet. Check back shortly.
			</p>
			<Link className={`${textLink} mt-6 inline-block`} href="/">
				Back to the home page
			</Link>
		</div>
	)
}
