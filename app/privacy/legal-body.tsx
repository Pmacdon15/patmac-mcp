import type { ReactNode } from 'react'
import { container } from '@/components/ui'

export interface LegalSection {
	id: string
	title: string
	body: ReactNode
}

/** Effective date for the privacy policy and the terms. */
export const LEGAL_EFFECTIVE_DATE = 'December 31, 2026'

/** A legal page's body: a sticky table of contents and short sections. */
export function LegalBody({ sections }: { sections: LegalSection[] }) {
	return (
		<div
			className={`${container} grid gap-10 py-12 md:grid-cols-12 md:py-16`}
		>
			<nav
				aria-label="On this page"
				className="md:col-span-4 lg:col-span-3"
			>
				<div className="border-2 border-(--rule) md:sticky md:top-6">
					<p className="font-label border-b-2 border-(--rule) bg-(--ink) px-4 py-3 text-(--paper)">
						On this page
					</p>
					<ol className="px-4 py-3 text-sm">
						{sections.map((s) => (
							<li className="py-1" key={s.id}>
								<a
									className="underline-offset-4 hover:underline"
									href={`#${s.id}`}
								>
									{s.title}
								</a>
							</li>
						))}
					</ol>
				</div>
			</nav>
			<article className="max-w-3xl md:col-span-8 lg:col-span-9">
				<p className="font-label text-(--ink-3)">
					Effective {LEGAL_EFFECTIVE_DATE}
				</p>
				{sections.map((s) => (
					<section
						className="mt-10 scroll-mt-6 border-t-2 border-(--rule) pt-6 first-of-type:mt-6"
						id={s.id}
						key={s.id}
					>
						<h2 className="font-display text-3xl">{s.title}</h2>
						<div className="mt-4 space-y-4 text-(--ink-2)">
							{s.body}
						</div>
					</section>
				))}
			</article>
		</div>
	)
}
