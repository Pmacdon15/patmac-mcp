'use server'

import { auth } from '@clerk/nextjs/server'
import { refresh } from 'next/cache'
import { clerkEnabled } from '@/lib/clerk-config'
import {
	deleteClerkPlatformKey,
	deleteVercelToken,
	saveClerkPlatformKey,
	saveVercelToken,
} from '@/lib/connections'
import { clerkToolsEnabled } from '@/lib/flags'
import { SERVICES } from '@/lib/services'

export interface VercelFormState {
	ok: boolean
	message: string | null
}

const SIGNED_OUT: VercelFormState = {
	ok: false,
	message: 'Sign in first, then try again.',
}

const CLERK_OFF: VercelFormState = {
	ok: false,
	message: "Clerk tools aren't available yet.",
}

function field(formData: FormData, name: string): string | null {
	const value = formData.get(name)
	if (typeof value !== 'string') return null
	const trimmed = value.trim()
	return trimmed ? trimmed : null
}

/** Checks the pasted Vercel token with Vercel, then stores it encrypted. */
export async function saveVercelTokenAction(
	_previous: VercelFormState,
	formData: FormData,
): Promise<VercelFormState> {
	if (!clerkEnabled) return SIGNED_OUT
	const { userId, has } = await auth()
	if (!userId) return SIGNED_OUT
	if (!has({ feature: SERVICES.vercel.feature })) {
		return {
			ok: false,
			message:
				"Vercel isn't in your plan yet. Subscribe on the pricing page first.",
		}
	}

	const result = await saveVercelToken(userId, {
		token: field(formData, 'token'),
		teamId: field(formData, 'teamId'),
	})
	if (!result.ok) return { ok: false, message: result.error }

	refresh()
	const team = result.teamId ? ` for team ${result.teamId}` : ''
	return {
		ok: true,
		message: `Vercel connected as ${result.label}${team}.`,
	}
}

/** Deletes the stored Vercel token. */
export async function deleteVercelTokenAction(
	_previous: VercelFormState,
	_formData: FormData,
): Promise<VercelFormState> {
	if (!clerkEnabled) return SIGNED_OUT
	const { userId } = await auth()
	if (!userId) return SIGNED_OUT

	const result = await deleteVercelToken(userId)
	if (!result.ok) return { ok: false, message: result.error }

	refresh()
	return { ok: true, message: 'Vercel disconnected. The token is deleted.' }
}

/** Checks the pasted Clerk Platform API key with Clerk, then stores it encrypted. */
export async function saveClerkKeyAction(
	_previous: VercelFormState,
	formData: FormData,
): Promise<VercelFormState> {
	if (!clerkEnabled) return SIGNED_OUT
	if (!(await clerkToolsEnabled())) return CLERK_OFF
	const { userId, has } = await auth()
	if (!userId) return SIGNED_OUT
	if (!has({ feature: SERVICES.clerk.feature })) {
		return {
			ok: false,
			message:
				"Clerk isn't in your plan yet. Subscribe on the pricing page first.",
		}
	}

	const result = await saveClerkPlatformKey(userId, {
		key: field(formData, 'key'),
	})
	if (!result.ok) return { ok: false, message: result.error }

	refresh()
	return { ok: true, message: `Clerk connected: ${result.label}.` }
}

/** Deletes the stored Clerk Platform API key. */
export async function deleteClerkKeyAction(
	_previous: VercelFormState,
	_formData: FormData,
): Promise<VercelFormState> {
	if (!clerkEnabled) return SIGNED_OUT
	if (!(await clerkToolsEnabled())) return CLERK_OFF
	const { userId } = await auth()
	if (!userId) return SIGNED_OUT

	const result = await deleteClerkPlatformKey(userId)
	if (!result.ok) return { ok: false, message: result.error }

	refresh()
	return { ok: true, message: 'Clerk disconnected. The key is deleted.' }
}
