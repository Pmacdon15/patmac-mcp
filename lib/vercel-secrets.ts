import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
	type EnvTarget,
	type EnvType,
	sendVercelRequest,
	type VercelCredentials,
} from './vercel'

const ALL_TARGETS = ['production', 'preview', 'development'] as const
const DEFAULT_TARGETS: EnvTarget[] = ['production', 'preview']
const MIN_BYTES = 16
const MAX_BYTES = 128
const DEFAULT_BYTES = 32

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export const SECRET_TOOLS = [
	{
		name: 'vercel_generate_secret',
		description:
			'Generates a strong random secret (e.g. AUTH_SECRET, CRON_SECRET, a webhook signing key) on the server and saves it straight into a Vercel project as an environment variable. The value is NEVER shown: not to you, not to the user, not in errors, and it cannot be read back from Vercel afterwards (production and preview are stored as "sensitive"). Development cannot be "sensitive" on Vercel, so when development is requested it gets an "encrypted" entry holding the same value. Refuses NEXT_PUBLIC_ names, because those are shipped to the browser. If the key already exists for any requested target it writes nothing unless overwrite is true. A redeploy is needed before deployments see the new value.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['projectIdOrName', 'key'],
			properties: {
				projectIdOrName: {
					type: 'string',
					description: 'Vercel project ID or name.',
				},
				key: {
					type: 'string',
					description:
						'Environment variable name: letters, digits and underscores, not starting with a digit, and not starting with NEXT_PUBLIC_.',
				},
				targets: {
					type: 'array',
					items: { type: 'string', enum: [...ALL_TARGETS] },
					description:
						'Environments to set it in (default ["production", "preview"]).',
				},
				bytes: {
					type: 'integer',
					minimum: MIN_BYTES,
					maximum: MAX_BYTES,
					description: `Random bytes of entropy (${MIN_BYTES}-${MAX_BYTES}, default ${DEFAULT_BYTES}).`,
				},
				encoding: {
					type: 'string',
					enum: ['hex', 'base64url'],
					description:
						'How the random bytes are written out (default "hex").',
				},
				overwrite: {
					type: 'boolean',
					description:
						'Replace the value where the key already exists (default false: nothing is written if it exists).',
				},
				teamId: {
					type: 'string',
					description:
						'Optional Vercel team ID (defaults to the team saved with your Vercel token).',
				},
				gitBranch: {
					type: 'string',
					description:
						'Optional Git branch, only when targets is exactly ["preview"].',
				},
				comment: {
					type: 'string',
					description: 'Optional comment saved with the variable.',
				},
			},
		},
	},
] as const

export const SECRET_TOOL_NAMES = new Set<string>(
	SECRET_TOOLS.map((t) => t.name),
)

const trimmedString = z
	.string()
	.transform((s) => s.trim())
	.pipe(z.string().min(1))

const optionalTrimmed = z
	.string()
	.optional()
	.transform((s) => {
		const t = s?.trim()
		return t ? t : undefined
	})

const generateSecretArgs = z.strictObject({
	projectIdOrName: trimmedString,
	key: trimmedString,
	targets: z
		.array(z.enum(ALL_TARGETS))
		.min(1, 'targets must list at least one environment.')
		.optional(),
	bytes: z
		.int(`bytes must be a whole number from ${MIN_BYTES} to ${MAX_BYTES}.`)
		.min(MIN_BYTES, `bytes must be at least ${MIN_BYTES}.`)
		.max(MAX_BYTES, `bytes must be at most ${MAX_BYTES}.`)
		.optional(),
	encoding: z.enum(['hex', 'base64url']).optional(),
	overwrite: z.boolean().optional(),
	teamId: optionalTrimmed,
	gitBranch: optionalTrimmed,
	comment: optionalTrimmed,
})

type SecretEncoding = 'hex' | 'base64url'

interface PlannedEntry {
	type: EnvType
	targets: EnvTarget[]
}

interface ExistingEnv {
	id: string | null
	key: string
	targets: EnvTarget[]
	gitBranch: string | null
	type: string | null
}

function formatZodError(error: z.ZodError): string {
	return error.issues
		.map((issue) => {
			const path = issue.path.join('.')
			return path ? `${path}: ${issue.message}` : issue.message
		})
		.join('; ')
}

function validateKey(key: string): void {
	if (!ENV_KEY_PATTERN.test(key)) {
		throw new Error(
			`Invalid environment variable name "${key}": use only letters, digits and underscores, and don't start with a digit.`,
		)
	}
	if (key.toUpperCase().startsWith('NEXT_PUBLIC_')) {
		throw new Error(
			`Refusing to store a secret as "${key}": NEXT_PUBLIC_ variables are inlined into the JavaScript sent to every browser, so the secret would be public. Pick a name without the NEXT_PUBLIC_ prefix.`,
		)
	}
}

function toTargets(value: unknown): EnvTarget[] {
	const list = Array.isArray(value) ? value : [value]
	return list.filter((t): t is EnvTarget =>
		(ALL_TARGETS as readonly unknown[]).includes(t),
	)
}

function toExistingEnv(raw: Record<string, unknown>): ExistingEnv {
	// Names, targets and ids only: values are never read.
	return {
		id: typeof raw.id === 'string' ? raw.id : null,
		key: typeof raw.key === 'string' ? raw.key : '',
		targets: toTargets(raw.target),
		gitBranch:
			typeof raw.gitBranch === 'string' && raw.gitBranch.length > 0
				? raw.gitBranch
				: null,
		type: typeof raw.type === 'string' ? raw.type : null,
	}
}

function planEntries(targets: EnvTarget[]): PlannedEntry[] {
	const plan: PlannedEntry[] = []
	const sensitiveTargets = targets.filter((t) => t !== 'development')
	if (sensitiveTargets.length > 0) {
		plan.push({ type: 'sensitive', targets: sensitiveTargets })
	}
	// Vercel doesn't allow 'sensitive' on development, so development gets
	// an 'encrypted' entry with the same value.
	if (targets.includes('development')) {
		plan.push({ type: 'encrypted', targets: ['development'] })
	}
	return plan
}

function generateValue(bytes: number, encoding: SecretEncoding): string {
	return randomBytes(bytes).toString(encoding)
}

function extractCreatedId(data: Record<string, unknown>): string | null {
	const created = Array.isArray(data.created)
		? data.created[0]
		: (data.created ?? data)
	if (created && typeof created === 'object') {
		const id = (created as Record<string, unknown>).id
		if (typeof id === 'string') return id
	}
	return null
}

async function generateSecret(
	rawArgs: Record<string, unknown>,
	credentials: VercelCredentials,
) {
	const parsed = generateSecretArgs.safeParse(rawArgs)
	if (!parsed.success) {
		throw new Error(`Invalid arguments: ${formatZodError(parsed.error)}`)
	}
	const args = parsed.data
	validateKey(args.key)

	const targets = [...new Set(args.targets ?? DEFAULT_TARGETS)]
	const bytes = args.bytes ?? DEFAULT_BYTES
	const encoding: SecretEncoding = args.encoding ?? 'hex'
	const overwrite = args.overwrite === true
	const gitBranch = args.gitBranch ?? null

	if (gitBranch && !(targets.length === 1 && targets[0] === 'preview')) {
		throw new Error(
			'gitBranch can only be used when targets is exactly ["preview"].',
		)
	}

	const projectPath = `/v9/projects/${encodeURIComponent(args.projectIdOrName)}/env`
	const listed = await sendVercelRequest<{
		envs?: Array<Record<string, unknown>>
	}>({
		// Intentionally NEVER pass decrypt=true: only names and targets matter.
		path: projectPath,
		teamId: args.teamId,
		credentials,
	})

	const existing = (listed.envs ?? [])
		.map(toExistingEnv)
		.filter(
			(env) =>
				env.key === args.key &&
				env.gitBranch === gitBranch &&
				env.targets.some((t) => targets.includes(t)),
		)

	const existingTargets = ALL_TARGETS.filter((t) =>
		existing.some((env) => env.targets.includes(t)),
	).filter((t) => targets.includes(t))

	if (existingTargets.length > 0 && !overwrite) {
		return {
			key: args.key,
			project: args.projectIdOrName,
			written: false,
			existingTargets,
			valueShown: false,
			message: `${args.key} already exists for ${existingTargets.join(', ')}. Nothing was written. Call again with overwrite: true to replace it with a new random value.`,
		}
	}

	const plan = planEntries(targets)

	if (overwrite) {
		// Upsert replaces an entry in place. An existing entry that also covers
		// environments outside the one it would be replaced by can't be
		// replaced safely, so refuse instead of changing environments that
		// weren't asked for.
		for (const env of existing) {
			const fits = plan.some((entry) =>
				env.targets.every((t) => entry.targets.includes(t)),
			)
			if (!fits) {
				throw new Error(
					`${args.key} has an existing entry${env.id ? ` (${env.id})` : ''} for ${env.targets.join(', ')}, which doesn't line up with the requested ${targets.join(', ')} (production/preview are stored as one sensitive entry, development as a separate encrypted one). Nothing was written. Include all of those environments in targets, or change or delete that entry first with vercel_edit_env_var or vercel_delete_env_var.`,
				)
			}
		}
	}

	const value = generateValue(bytes, encoding)
	const results: Array<{
		id: string | null
		type: EnvType
		targets: EnvTarget[]
		gitBranch: string | null
		action: 'created' | 'updated'
	}> = []

	const postPath = `/v10/projects/${encodeURIComponent(args.projectIdOrName)}/env`
	for (const entry of plan) {
		const body: Record<string, unknown> = {
			key: args.key,
			value,
			type: entry.type,
			target: entry.targets,
		}
		if (gitBranch) body.gitBranch = gitBranch
		if (args.comment) body.comment = args.comment

		const replaces = existing.some((env) =>
			env.targets.some((t) => entry.targets.includes(t)),
		)

		let data: Record<string, unknown>
		try {
			data = await sendVercelRequest<Record<string, unknown>>({
				method: 'POST',
				path: postPath,
				query: overwrite ? { upsert: 'true' } : undefined,
				body,
				teamId: args.teamId,
				redactValues: [value],
				credentials,
			})
		} catch (error) {
			const reason = error instanceof Error ? error.message : 'unknown'
			const done =
				results.length > 0
					? ` Already stored: ${results.map((r) => `${r.type} entry for ${r.targets.join(', ')}`).join('; ')}.`
					: ''
			throw new Error(
				`Failed to store ${args.key} (${entry.type}) for ${entry.targets.join(', ')}: ${reason.split(value).join('[REDACTED]')}${done}`,
			)
		}

		if (Array.isArray(data.failed) && data.failed.length > 0) {
			const detail = JSON.stringify(data.failed)
				.split(value)
				.join('[REDACTED]')
			throw new Error(
				`Vercel refused ${args.key} (${entry.type}) for ${entry.targets.join(', ')}: ${detail}`,
			)
		}

		results.push({
			id: extractCreatedId(data),
			type: entry.type,
			targets: entry.targets,
			gitBranch,
			action: replaces ? 'updated' : 'created',
		})
	}

	return {
		key: args.key,
		project: args.projectIdOrName,
		written: true,
		targets,
		bytes,
		encoding,
		length: value.length,
		entries: results,
		valueShown: false,
		message: describeResult(args.key, bytes, encoding, plan),
	}
}

function describeResult(
	key: string,
	bytes: number,
	encoding: SecretEncoding,
	plan: PlannedEntry[],
): string {
	const hasSensitive = plan.some((e) => e.type === 'sensitive')
	const hasDevelopment = plan.some((e) => e.type === 'encrypted')
	const parts = [
		`Stored a new random ${bytes}-byte ${encoding} value for ${key}. The value was never shown to anyone.`,
	]
	if (hasSensitive) {
		parts.push(
			'The production/preview entry is sensitive, so its value cannot be read back from Vercel.',
		)
	}
	if (hasDevelopment) {
		parts.push(
			hasSensitive
				? 'Development cannot be sensitive on Vercel, so it has an encrypted entry holding the same value.'
				: 'Development cannot be sensitive on Vercel, so it is stored as encrypted.',
		)
	}
	parts.push('Redeploy the project for deployments to pick it up.')
	return parts.join(' ')
}

export async function handleSecretTool(
	toolName: string,
	args: Record<string, unknown>,
	credentials: VercelCredentials,
): Promise<unknown> {
	switch (toolName) {
		case 'vercel_generate_secret':
			return generateSecret(args, credentials)
		default:
			throw new Error(`Unknown secret tool: ${toolName}`)
	}
}
