'use client'

import { useState } from 'react'

/** The MCP URL with a copy button. */
export function CopyUrl({ url }: { url: string }) {
	const [copied, setCopied] = useState(false)

	async function copy() {
		try {
			await navigator.clipboard.writeText(url)
			setCopied(true)
			setTimeout(() => setCopied(false), 2000)
		} catch {
			setCopied(false)
		}
	}

	return (
		<div className="flex max-w-full items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 py-1.5 pr-1.5 pl-4 dark:border-zinc-800 dark:bg-zinc-900">
			<code className="min-w-0 truncate font-mono text-sm">{url}</code>
			<button
				className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
				onClick={copy}
				type="button"
			>
				<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
			</button>
		</div>
	)
}
