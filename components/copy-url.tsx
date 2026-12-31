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
		<div className="flex w-full max-w-full min-w-0 flex-col border-2 border-(--rule) bg-(--paper) sm:flex-row sm:items-stretch">
			<span className="font-label hidden shrink-0 items-center border-r-2 border-(--rule) bg-(--ink) px-3 text-(--paper) sm:flex">
				MCP URL
			</span>
			{/*
			 * Phones: the URL wraps on its own line with a full-width Copy
			 * button under it, so Copy never depends on how much room the URL
			 * takes. From sm up: one row, the URL ellipsizes (inline-size
			 * containment keeps it from setting the row's width).
			 */}
			<code
				className="font-code block min-w-0 px-3 py-2.5 text-sm break-all sm:flex-1 sm:self-center sm:truncate sm:[contain:inline-size]"
				title={url}
			>
				{url}
			</code>
			<button
				className="font-label w-full shrink-0 border-t-2 border-(--rule) bg-(--acid) px-4 py-2.5 text-(--on-acid) hover:bg-(--ink) hover:text-(--paper) sm:w-auto sm:border-t-0 sm:border-l-2 sm:py-0"
				onClick={copy}
				type="button"
			>
				<span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
			</button>
		</div>
	)
}
