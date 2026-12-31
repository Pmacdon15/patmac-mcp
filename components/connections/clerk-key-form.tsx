'use client'

import { useActionState } from 'react'
import { buttonPrimary, textLink } from '../ui'
import type { VercelFormState } from './vercel-token-form'

const CLERK_DASHBOARD_URL = 'https://dashboard.clerk.com'

type FormAction = (
	state: VercelFormState,
	formData: FormData,
) => Promise<VercelFormState>

const INITIAL: VercelFormState = { ok: false, message: null }

/** Paste a Clerk Platform API key; the server checks it with Clerk and seals it. */
export function ClerkKeyForm({ action }: { action: FormAction }) {
	const [state, formAction, pending] = useActionState(action, INITIAL)

	return (
		<form action={formAction} className="space-y-4">
			<ol className="list-decimal space-y-1 pl-5 text-sm text-(--ink-2)">
				<li>
					In the{' '}
					<a
						className={textLink}
						href={CLERK_DASHBOARD_URL}
						rel="noopener"
						target="_blank"
					>
						Clerk dashboard
					</a>
					, open your workspace settings and create a Platform API
					key.
				</li>
				<li>
					Paste it here. It's checked with Clerk, then encrypted and
					never shown again.
				</li>
				<li>
					Connect Vercel above too: the Clerk tools write your app
					keys and DNS records with your saved Vercel token.
				</li>
			</ol>
			<label className="block">
				<span className="font-label text-(--ink-2)">
					Clerk Platform API key
				</span>
				<input
					autoComplete="off"
					className="font-code mt-1 block w-full border-2 border-(--rule) bg-(--paper) px-3 py-2.5 text-sm placeholder:text-(--ink-3)"
					name="key"
					placeholder="Paste key"
					required
					spellCheck={false}
					type="password"
				/>
			</label>
			<div className="flex flex-wrap items-center gap-4">
				<button
					className={buttonPrimary}
					disabled={pending}
					type="submit"
				>
					{pending ? 'Checking with Clerk…' : 'Save key'}
				</button>
				<p
					aria-live="polite"
					className={`text-sm ${state.ok ? 'text-(--accent-text)' : 'text-(--danger)'}`}
				>
					{state.message}
				</p>
			</div>
		</form>
	)
}
