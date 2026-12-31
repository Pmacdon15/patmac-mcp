'use client'

import { useActionState } from 'react'
import { VERCEL_TOKENS_URL } from '../site-config'
import { buttonPrimary, textLink } from '../ui'

export interface VercelFormState {
	ok: boolean
	message: string | null
}

type FormAction = (
	state: VercelFormState,
	formData: FormData,
) => Promise<VercelFormState>

const INITIAL: VercelFormState = { ok: false, message: null }

/** Paste a Vercel token (and optional team ID); the server checks and seals it. */
export function VercelTokenForm({ action }: { action: FormAction }) {
	const [state, formAction, pending] = useActionState(action, INITIAL)

	return (
		<form action={formAction} className="space-y-4">
			<ol className="list-decimal space-y-1 pl-5 text-sm text-(--ink-2)">
				<li>
					Create a token at{' '}
					<a
						className={`${textLink} wrap-anywhere`}
						href={VERCEL_TOKENS_URL}
						rel="noopener"
						target="_blank"
					>
						vercel.com/account/settings/tokens
					</a>
					.
				</li>
				<li>Scope it to one team, and set an expiry.</li>
				<li>
					Paste it here. It's checked with Vercel, then encrypted.
				</li>
			</ol>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
				<label className="block min-w-0">
					<span className="font-label text-(--ink-2)">
						Vercel token
					</span>
					<input
						autoComplete="off"
						className="font-code mt-1 block w-full border-2 border-(--rule) bg-(--paper) px-3 py-2.5 text-sm placeholder:text-(--ink-3)"
						name="token"
						placeholder="Paste token"
						required
						spellCheck={false}
						type="password"
					/>
				</label>
				<label className="block min-w-0">
					<span className="font-label text-(--ink-2)">
						Team ID (optional)
					</span>
					<input
						autoComplete="off"
						className="font-code mt-1 block w-full border-2 border-(--rule) bg-(--paper) px-3 py-2.5 text-sm placeholder:text-(--ink-3)"
						name="teamId"
						pattern="team_[A-Za-z0-9]+"
						placeholder="team_…"
						spellCheck={false}
						title="A team ID starts with team_"
						type="text"
					/>
				</label>
			</div>
			<div className="flex flex-wrap items-center gap-4">
				<button
					className={buttonPrimary}
					disabled={pending}
					type="submit"
				>
					{pending ? 'Checking with Vercel…' : 'Save token'}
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
