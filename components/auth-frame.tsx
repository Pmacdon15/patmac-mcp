import type { ReactNode } from 'react'
import { container } from './ui'

/** Split layout for the sign-in and sign-up pages: a big title beside Clerk's card. */
export function AuthFrame({
	kicker,
	title,
	points,
	children,
}: {
	kicker: string
	title: string
	points: string[]
	children: ReactNode
}) {
	return (
		<section className="perfboard border-b-2 border-(--rule)">
			<div
				className={`${container} grid items-center gap-12 py-12 md:py-20 lg:grid-cols-12`}
			>
				<div className="lg:col-span-6">
					<p className="font-label text-(--ink-3)">{kicker}</p>
					<h1 className="font-display mt-4 text-5xl text-balance sm:text-7xl">
						{title}
					</h1>
					<ul className="mt-8 max-w-md space-y-3">
						{points.map((point) => (
							<li
								className="flex gap-3 text-(--ink-2)"
								key={point}
							>
								<span
									aria-hidden="true"
									className="mt-2 inline-block size-2.5 shrink-0 bg-(--acid) outline-2 outline-(--rule)"
								/>
								{point}
							</li>
						))}
					</ul>
				</div>
				<div className="flex justify-center lg:col-span-6 lg:justify-end">
					{children}
				</div>
			</div>
		</section>
	)
}
