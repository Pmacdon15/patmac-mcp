'use client'

import { useState } from 'react'

/** The MCP URL on a strip of tape, with a copy button. */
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
		<div className="flex max-w-full items-stretch border-2 border-(--rule) bg-(--paper)">
			<span className="font-label hidden shrink-0 items-center border-r-2 border-(--rule) bg-(--ink) px-3 text-(--paper) sm:flex">
				MCP URL
			</span>
			<code className="font-code flex min-w-0 items-center truncate px-3 py-2.5 text-sm">
				{url}
			</code>
			<button
				className="font-label ml-auto shrink-0 border-l-2 border-(--rule) bg-(--acid) px-4 text-(--on-acid) hover:bg-(--ink) hover:text-(--paper)"
				onClick={copy}
				type="button"
			>
				<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
			</button>
		</div>
	)
}
