import type { ReactNode } from 'react'

export function PageIntro({
	title,
	children,
}: {
	title: string
	children?: ReactNode
}) {
	return (
		<div className="mx-auto max-w-2xl text-center">
			<h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
				{title}
			</h1>
			{children ? (
				<div className="mt-4 text-zinc-600 dark:text-zinc-400">
					{children}
				</div>
			) : null}
		</div>
	)
}
