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

	it('is false when only the publishable key is set', async () => {
		vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_abc')
		vi.stubEnv('CLERK_SECRET_KEY', undefined)
		expect((await loadConfig()).clerkEnabled).toBe(false)
	})

	it('is true when both keys are set', async () => {
		vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_abc')
		vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_abc')
		expect((await loadConfig()).clerkEnabled).toBe(true)
	})
})

describe('exports', () => {
	it('no longer exports a single paid feature (features are per service)', async () => {
		const config = (await loadConfig()) as Record<string, unknown>
		expect(Object.keys(config)).toEqual(['clerkEnabled'])
	})
})
