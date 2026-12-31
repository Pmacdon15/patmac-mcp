'use client'

import { useActionState } from 'react'
import { buttonSecondary } from '../ui'
import type { VercelFormState } from './vercel-token-form'

type FormAction = (
	state: VercelFormState,
	formData: FormData,
) => Promise<VercelFormState>

const INITIAL: VercelFormState = { ok: false, message: null }

/** Deletes the stored Clerk Platform API key. */
export function ClerkDisconnect({ action }: { action: FormAction }) {
	const [state, formAction, pending] = useActionState(action, INITIAL)
	return (
		<form action={formAction} className="flex flex-wrap items-center gap-3">
			<button
				className={buttonSecondary}
				disabled={pending}
				type="submit"
			>
				{pending ? 'Deleting…' : 'Disconnect Clerk'}
			</button>
			{state.message ? (
				<p
					aria-live="polite"
					className={`text-sm ${state.ok ? 'text-(--accent-text)' : 'text-(--danger)'}`}
				>
					{state.message}
				</p>
			) : null}
		</form>
	)
}
