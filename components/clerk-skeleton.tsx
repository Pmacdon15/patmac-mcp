/** Holds the space of a Clerk card while it loads. */
export function ClerkCardSkeleton({ wide = false }: { wide?: boolean }) {
	return (
		<div
			aria-hidden="true"
			className={`${wide ? 'h-[40rem] w-full max-w-4xl' : 'h-[28rem] w-full max-w-sm'} animate-pulse rounded-2xl bg-zinc-100 dark:bg-zinc-900`}
		/>
	)
}
