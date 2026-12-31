/** A patch-bay socket, optionally with a coloured plug seated in it. */
export function Jack({
	color,
	plugged = true,
	className = 'size-6',
}: {
	color?: string
	plugged?: boolean
	className?: string
}) {
	return (
		<svg
			aria-hidden="true"
			className={`shrink-0 ${className}`}
			viewBox="0 0 24 24"
		>
			<circle
				cx="12"
				cy="12"
				fill="var(--paper)"
				r="10"
				stroke="var(--rule)"
				strokeWidth="2.5"
			/>
			{plugged ? (
				<circle
					cx="12"
					cy="12"
					fill={color ?? 'var(--ink)'}
					r="5.5"
					stroke="var(--rule)"
					strokeWidth="1.5"
				/>
			) : (
				<circle cx="12" cy="12" fill="var(--rule)" r="3" />
			)}
		</svg>
	)
}
