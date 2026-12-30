import { afterEach, describe, expect, it, vi } from 'vitest'

async function loadConfig() {
	vi.resetModules()
	return import('../lib/clerk-config')
}

afterEach(() => {
	vi.unstubAllEnvs()
})

describe('clerkEnabled', () => {
	it('is false when the publishable key is unset', async () => {
		vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', undefined)
		expect((await loadConfig()).clerkEnabled).toBe(false)
	})

	it('is false when the publishable key is blank', async () => {
		vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', '   ')
		expect((await loadConfig()).clerkEnabled).toBe(false)
	})

	it('is true when the publishable key is set', async () => {
		vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_abc')
		expect((await loadConfig()).clerkEnabled).toBe(true)
	})
})

describe('PAID_FEATURE', () => {
	it('defaults to paid_plan when unset', async () => {
		vi.stubEnv('CLERK_PAID_FEATURE', undefined)
		expect((await loadConfig()).PAID_FEATURE).toBe('paid_plan')
	})

	it('defaults to paid_plan when blank', async () => {
		vi.stubEnv('CLERK_PAID_FEATURE', '  ')
		expect((await loadConfig()).PAID_FEATURE).toBe('paid_plan')
	})

	it('uses CLERK_PAID_FEATURE, trimmed', async () => {
		vi.stubEnv('CLERK_PAID_FEATURE', ' pro_access ')
		expect((await loadConfig()).PAID_FEATURE).toBe('pro_access')
	})
})
