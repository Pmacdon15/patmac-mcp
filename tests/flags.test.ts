import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
	/** Stands in for the flag function that flag() returns. */
	evaluate: vi.fn<() => Promise<unknown>>(),
	/** What lib/flags passed to flag() when it loaded. */
	declared: [] as Array<Record<string, unknown>>,
}))

vi.mock('flags/next', () => ({
	flag: (config: Record<string, unknown>) => {
		mocks.declared.push(config)
		return mocks.evaluate
	},
}))

vi.mock('@flags-sdk/vercel', () => ({
	vercelAdapter: () => ({ origin: 'vercel-adapter' }),
}))

import { clerkToolsEnabled, clerkToolsFlag } from '../lib/flags'

describe('lib/flags', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	it('declares clerk-tools on the Vercel adapter, off by default', () => {
		expect(clerkToolsFlag).toBe(mocks.evaluate)
		expect(mocks.declared).toHaveLength(1)
		expect(mocks.declared[0]).toMatchObject({
			key: 'clerk-tools',
			defaultValue: false,
			adapter: { origin: 'vercel-adapter' },
		})
	})

	it('is on only when the flag answers true', async () => {
		mocks.evaluate.mockResolvedValue(true)
		await expect(clerkToolsEnabled()).resolves.toBe(true)
		expect(mocks.evaluate).toHaveBeenCalledTimes(1)
	})

	it('is off when the flag answers false', async () => {
		mocks.evaluate.mockResolvedValue(false)
		await expect(clerkToolsEnabled()).resolves.toBe(false)
	})

	it('treats a non-boolean answer as off', async () => {
		for (const value of ['true', 1, {}, null, undefined]) {
			mocks.evaluate.mockResolvedValue(value)
			await expect(clerkToolsEnabled()).resolves.toBe(false)
		}
	})

	it('treats an error as off', async () => {
		mocks.evaluate.mockRejectedValue(new Error('Vercel Flags is down'))
		await expect(clerkToolsEnabled()).resolves.toBe(false)
	})

	it('treats a slow answer as off, and clears its timer otherwise', async () => {
		vi.useFakeTimers()
		mocks.evaluate.mockReturnValue(new Promise(() => {}))
		const pending = clerkToolsEnabled()
		await vi.advanceTimersByTimeAsync(1499)
		let settled: boolean | undefined
		void pending.then((value) => {
			settled = value
		})
		await Promise.resolve()
		expect(settled).toBeUndefined()
		await vi.advanceTimersByTimeAsync(1)
		await expect(pending).resolves.toBe(false)
		expect(vi.getTimerCount()).toBe(0)

		mocks.evaluate.mockResolvedValue(true)
		await expect(clerkToolsEnabled()).resolves.toBe(true)
		expect(vi.getTimerCount()).toBe(0)
	})
})
