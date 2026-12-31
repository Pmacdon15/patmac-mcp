import type { ReactNode } from 'react'
import { container } from './ui'

/** The masthead of an inner page: a kicker, a big title and an optional deck. */
export function PageIntro({
	kicker,
	title,
	children,
}: {
	kicker: string
	title: string
	children?: ReactNode
}) {
	return (
		<header className="perfboard border-b-2 border-(--rule)">
			<div
				className={`${container} grid gap-6 py-12 md:grid-cols-12 md:py-16`}
			>
				<p className="font-label text-(--ink-3) md:col-span-3 md:pt-3">
					{kicker}
				</p>
				<div className="md:col-span-9">
					<h1 className="font-display text-5xl text-balance sm:text-7xl">
						{title}
					</h1>
					{children ? (
						<div className="mt-6 max-w-2xl text-lg text-(--ink-2)">
							{children}
						</div>
					) : null}
				</div>
			</div>
		</header>
	)
}
