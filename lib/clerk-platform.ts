/*
 * A small typed client for the Clerk Platform API (https://api.clerk.com/v1).
 *
 * Every call runs with the subscriber's own Platform API key. Responses can
 * hold instance secret keys (only when asked for with include_secret_keys,
 * or from creating a production instance); callers must never return them.
 * Errors are redacted before they are thrown: the platform key, every secret
 * key value this module has seen, and anything shaped like sk_live_/sk_test_.
 */

const CLERK_PLATFORM_API_URL = 'https://api.clerk.com/v1'
const USER_AGENT = 'patmac-mcp/1.1.0'
const REQUEST_TIMEOUT_MS = 15_000
const SECRET_KEY_PATTERN = /sk_(?:live|test)_[A-Za-z0-9_-]+/g

export type ClerkEnvironmentType = 'development' | 'production'

export interface ClerkInstance {
	instance_id: string
	environment_type: ClerkEnvironmentType
	publishable_key?: string
	/** Only present when fetched with include_secret_keys. Never return it. */
	secret_key?: string
}

export interface ClerkApplication {
	application_id: string
	name: string
	instances: ClerkInstance[]
}

export interface ClerkCNameTarget {
	host: string
	value: string
	required: boolean
}

export interface ClerkDnsTarget {
	host: string
	value: string
	record_type: 'CNAME' | 'TXT'
	automation_disposition?:
		| 'already_satisfied'
		| 'safe_to_create'
		| 'manual_resolution_required'
	required: boolean
}

export interface ClerkDomain {
	object: 'domain'
	id: string
	name: string
	is_satellite?: boolean
	is_provider_domain?: boolean
	frontend_api_url?: string
	accounts_portal_url?: string
	proxy_url?: string
	cname_targets?: ClerkCNameTarget[]
	dns_targets?: ClerkDnsTarget[]
	application?: { id: string }
	instance?: { id: string; environment_type: ClerkEnvironmentType }
}

export interface ClerkCreatedInstance {
	object: 'instance'
	id: string
	environment_type: 'production'
	active_domain: ClerkDomain
	publishable_key: string
	/** Plain text (no Clerk-Recipient-Public-Key header is sent). Never return it. */
	secret_key?: string
}

export interface ClerkFailureHint {
	code: string
	message: string
}

export interface ClerkCNameStatus {
	actual?: string[]
	clerk_subdomain: string
	from: string
	to: string
	record_type: 'CNAME' | 'TXT'
	verified: boolean
	required: boolean
	failure_hints: ClerkFailureHint[] | null
}

export interface ClerkDomainStatus {
	dns: {
		status: 'not_started' | 'in_progress' | 'complete'
		cnames: Record<string, ClerkCNameStatus | undefined>
	}
	ssl: {
		status?: string
		required?: boolean
		failure_hints?: ClerkFailureHint[] | null
	}
	ssl_hosts?: Record<
		string,
		{
			status: string
			required: boolean
			failure_hints: ClerkFailureHint[] | null
		}
	>
	mail?: { status: string; required: boolean }
	proxy?: { status: string; required: boolean }
	status: 'complete' | 'incomplete'
	domain_id?: string
	last_run_at?: number | null
}

export class ClerkPlatformError extends Error {
	readonly status: number
	constructor(status: number, message: string) {
		super(message)
		this.name = 'ClerkPlatformError'
		this.status = status
	}
}

/** Replaces each known secret and anything shaped like a Clerk secret key. */
export function redactClerkSecrets(text: string, secrets: string[]): string {
	let safe = text
	for (const s of secrets) {
		if (s && s.length >= 4) {
			safe = safe.split(s).join('[REDACTED]')
		}
	}
	return safe.replace(SECRET_KEY_PATTERN, '[REDACTED]')
}

interface RequestOptions {
	method?: 'GET' | 'POST'
	path: string
	query?: Record<string, string | number | boolean | undefined>
	body?: unknown
}

export class ClerkPlatformClient {
	readonly #key: string
	readonly #seenSecrets = new Set<string>()

	constructor(platformKey: string) {
		const key = platformKey?.trim()
		if (!key) {
			throw new Error(
				'No Clerk Platform API key. Save one on the Connections page, then try again.',
			)
		}
		this.#key = key
	}

	/** Every secret this client should scrub from errors and messages. */
	secrets(): string[] {
		return [this.#key, ...this.#seenSecrets]
	}

	redact(text: string): string {
		return redactClerkSecrets(text, this.secrets())
	}

	#remember(secret: string | undefined): void {
		if (secret) this.#seenSecrets.add(secret)
	}

	async #request<T>(options: RequestOptions): Promise<T> {
		const url = new URL(`${CLERK_PLATFORM_API_URL}${options.path}`)
		for (const [k, v] of Object.entries(options.query ?? {})) {
			if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
		}
		const headers: Record<string, string> = {
			Accept: 'application/json',
			Authorization: `Bearer ${this.#key}`,
			'User-Agent': USER_AGENT,
		}
		if (options.body !== undefined) {
			headers['Content-Type'] = 'application/json'
		}

		let res: Response
		try {
			res = await fetch(url.toString(), {
				body:
					options.body !== undefined
						? JSON.stringify(options.body)
						: undefined,
				headers,
				method: options.method ?? 'GET',
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			})
		} catch (error) {
			const reason =
				error instanceof Error && error.name === 'TimeoutError'
					? `timed out after ${REQUEST_TIMEOUT_MS / 1000}s`
					: error instanceof Error
						? error.message
						: String(error)
			throw new ClerkPlatformError(
				0,
				`Clerk Platform API request failed: ${this.redact(reason)}`,
			)
		}

		const text = await res.text()
		if (!res.ok) {
			let detail = text || res.statusText
			try {
				const parsed = JSON.parse(text) as {
					errors?: Array<{ message?: string; long_message?: string }>
				}
				const messages = (parsed.errors ?? [])
					.map((e) => e.long_message || e.message)
					.filter(Boolean)
				if (messages.length > 0) detail = messages.join('; ')
			} catch {
				// Not JSON: keep the raw text (redacted below).
			}
			let hint = ''
			if (res.status === 401) {
				hint =
					' Your Clerk Platform API key was rejected: check it on the Connections page.'
			} else if (res.status === 403) {
				hint =
					' Your Clerk Platform API key is not allowed to do this (check its scopes).'
			}
			throw new ClerkPlatformError(
				res.status,
				`Clerk Platform API HTTP ${res.status}: ${this.redact(detail)}${hint}`,
			)
		}
		if (!text) return {} as T
		try {
			return JSON.parse(text) as T
		} catch {
			throw new ClerkPlatformError(
				res.status,
				'Clerk Platform API returned a response that is not JSON.',
			)
		}
	}

	async listApplications(): Promise<ClerkApplication[]> {
		const data = await this.#request<
			ClerkApplication[] | { data?: ClerkApplication[] }
		>({
			path: '/platform/applications',
			query: { limit: 500 },
		})
		return Array.isArray(data) ? data : (data.data ?? [])
	}

	async getApplication(
		applicationId: string,
		options: { includeSecretKeys?: boolean } = {},
	): Promise<ClerkApplication> {
		const app = await this.#request<ClerkApplication>({
			path: `/platform/applications/${encodeURIComponent(applicationId)}`,
			query: options.includeSecretKeys
				? { include_secret_keys: true }
				: undefined,
		})
		for (const instance of app.instances ?? []) {
			this.#remember(instance.secret_key)
		}
		if (!options.includeSecretKeys) {
			// Defensive: never hold a secret the caller did not ask for.
			for (const instance of app.instances ?? []) {
				delete instance.secret_key
			}
		}
		return { ...app, instances: app.instances ?? [] }
	}

	async createProductionInstance(
		applicationId: string,
		input: { domain: string; cloneInstanceId?: string },
	): Promise<ClerkCreatedInstance> {
		const body: Record<string, unknown> = {
			domain: input.domain,
			environment_type: 'production',
		}
		if (input.cloneInstanceId)
			body.clone_instance_id = input.cloneInstanceId
		const created = await this.#request<ClerkCreatedInstance>({
			body,
			method: 'POST',
			path: `/platform/applications/${encodeURIComponent(applicationId)}/instances`,
		})
		this.#remember(created.secret_key)
		return created
	}

	/** Domains of the application's production instance. */
	async listApplicationDomains(
		applicationId: string,
	): Promise<ClerkDomain[]> {
		const data = await this.#request<{ data?: ClerkDomain[] }>({
			path: `/platform/applications/${encodeURIComponent(applicationId)}/domains`,
		})
		return data.data ?? []
	}

	/** Every domain in the workspace, development ones included. */
	async listWorkspaceDomains(): Promise<ClerkDomain[]> {
		const all: ClerkDomain[] = []
		let startingAfter: string | undefined
		for (let page = 0; page < 10; page++) {
			const data = await this.#request<{
				data?: ClerkDomain[]
				total_count?: number
			}>({
				path: '/platform/domains',
				query: {
					include_development: 'true',
					limit: 500,
					starting_after: startingAfter,
				},
			})
			const batch = data.data ?? []
			all.push(...batch)
			if (
				batch.length < 500 ||
				(typeof data.total_count === 'number' &&
					all.length >= data.total_count)
			) {
				break
			}
			startingAfter = batch[batch.length - 1]?.id
			if (!startingAfter) break
		}
		return all
	}

	async getDomainStatus(
		applicationId: string,
		domainIdOrName: string,
	): Promise<ClerkDomainStatus> {
		return this.#request<ClerkDomainStatus>({
			path: `/platform/applications/${encodeURIComponent(applicationId)}/domains/${encodeURIComponent(domainIdOrName)}/status`,
		})
	}

	/**
	 * Triggers a DNS check. Clerk answers 409 while a check is running or was
	 * just run: then the current status is read instead.
	 */
	async triggerDnsCheck(
		applicationId: string,
		domainIdOrName: string,
	): Promise<{ status: ClerkDomainStatus; checkTriggered: boolean }> {
		try {
			const status = await this.#request<ClerkDomainStatus>({
				method: 'POST',
				path: `/platform/applications/${encodeURIComponent(applicationId)}/domains/${encodeURIComponent(domainIdOrName)}/dns_check`,
			})
			return { checkTriggered: true, status }
		} catch (error) {
			if (error instanceof ClerkPlatformError && error.status === 409) {
				const status = await this.getDomainStatus(
					applicationId,
					domainIdOrName,
				)
				return { checkTriggered: false, status }
			}
			throw error
		}
	}
}
