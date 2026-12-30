import Link from 'next/link'

/** Shown in place of Clerk's components until Clerk is configured. */
export function ClerkFallback({ what }: { what: string }) {
	return (
		<div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-zinc-50 p-8 text-center dark:border-zinc-800 dark:bg-zinc-900">
			<h2 className="text-lg font-semibold">Sign-in opens soon</h2>
			<p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
				{what} isn't switched on yet. Check back shortly.
			</p>
			<Link
				className="mt-6 inline-block text-sm font-medium text-teal-700 hover:underline dark:text-teal-400"
				href="/"
			>
				Back to the home page
			</Link>
		</div>
	)
}
