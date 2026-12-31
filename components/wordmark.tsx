/**
 * The jack-and-cable mark plus the name. `collapse` hides the name on narrow
 * screens so the header nav fits on a phone.
 */
export function Wordmark({ collapse = false }: { collapse?: boolean }) {
	const text = collapse ? 'hidden sm:inline' : 'inline'
	return (
		<span className="inline-flex items-center gap-2.5">
			{/* biome-ignore lint/performance/noImgElement: tiny static SVG mark */}
			<img
				alt=""
				className="size-8"
				height={32}
				src="/icon.svg"
				width={32}
			/>
			<span className={`font-display text-xl leading-none ${text}`}>
				Patmac
			</span>
			<span
				className={`font-label border-2 border-(--rule) px-1.5 py-0.5 leading-none ${text}`}
			>
				MCP
			</span>
		</span>
	)
}
