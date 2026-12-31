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
		<div className="flex w-full max-w-full min-w-0 items-stretch border-2 border-(--rule) bg-(--paper)">
			<span className="font-label hidden shrink-0 items-center border-r-2 border-(--rule) bg-(--ink) px-3 text-(--paper) sm:flex">
				MCP URL
			</span>
			{/*
			 * A block with inline-size containment: its width never depends on
			 * the URL, so the row can't push its card wider than the screen,
			 * and the URL ellipsizes instead.
			 */}
			<code
				className="font-code block min-w-0 flex-1 self-center truncate px-3 py-2.5 text-sm [contain:inline-size]"
				title={url}
			>
				{url}
			</code>
			<button
				className="font-label shrink-0 border-l-2 border-(--rule) bg-(--acid) px-4 text-(--on-acid) hover:bg-(--ink) hover:text-(--paper)"
				onClick={copy}
				type="button"
			>
				<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
			</button>
		</div>
	)
}
