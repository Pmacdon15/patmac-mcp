/*
 * Updates the Sentry issue behind a GitHub issue:
 *   - GitHub issue closed (by a merged fix, by Claude as not a bug, or by
 *     hand): resolve the Sentry issue and note why.
 *   - Still open after Claude ran: note Claude's pull request, or that it
 *     left notes on the issue.
 * Run by .github/workflows/sentry-resolve.yml when an issue closes, and by
 * claude.yml after Claude works on an issue.
 *
 *   bun scripts/sentry-issue-status.ts
 *
 * Reads ISSUE_NUMBER, GITHUB_REPOSITORY, GH_TOKEN, and SENTRY_WRITE_TOKEN
 * (Read & Write on Issue & Event). SENTRY_ORG and SENTRY_PROJECT default to
 * this deployment's. Without SENTRY_WRITE_TOKEN it logs and exits 0.
 */
import {
	addSentryNote,
	createSentryRequest,
	findSentryIssue,
	parseSentryRef,
	resolveSentryIssue,
	statusUpdateFor,
} from '../lib/sentry-api.js'

const token = process.env.SENTRY_WRITE_TOKEN?.trim()
if (!token) {
	console.log('No SENTRY_WRITE_TOKEN secret, so Sentry is not updated.')
	process.exit(0)
}

const issueNumber = Number(process.env.ISSUE_NUMBER)
const repo = process.env.GITHUB_REPOSITORY?.trim() ?? ''
const ghToken = process.env.GH_TOKEN?.trim() ?? ''
const org = process.env.SENTRY_ORG?.trim() || 'pat-mac'

if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !repo) {
	console.error('Set ISSUE_NUMBER and GITHUB_REPOSITORY.')
	process.exit(1)
}

async function ghJson<T>(path: string): Promise<T> {
	const res = await fetch(`https://api.github.com${path}`, {
		headers: {
			Authorization: `Bearer ${ghToken}`,
			Accept: 'application/vnd.github+json',
			'User-Agent': 'patmac-mcp-sentry-status/1.0',
		},
	})
	if (!res.ok) {
		throw new Error(`GitHub API HTTP ${res.status} on ${path}`)
	}
	return (await res.json()) as T
}

const issue = await ghJson<{
	number: number
	title: string
	body?: string | null
	state: string
	state_reason?: string | null
	html_url: string
}>(`/repos/${repo}/issues/${issueNumber}`)

const ref = parseSentryRef(issue.title, issue.body ?? '')
if (!ref) {
	console.log(`Issue #${issueNumber} isn't from Sentry; nothing to update.`)
	process.exit(0)
}

const request = createSentryRequest(token, org)
const sentryIssue = await findSentryIssue(request, org, ref)
if (!sentryIssue) {
	console.log(
		`No Sentry issue in ${org} matches issue #${issueNumber} (${JSON.stringify(ref)}); nothing updated.`,
	)
	process.exit(0)
}
if (sentryIssue.status === 'resolved') {
	console.log(`Sentry ${sentryIssue.shortId} is already resolved.`)
	process.exit(0)
}

const owner = repo.split('/')[0]
const prs = await ghJson<Array<{ html_url: string; merged_at: string | null }>>(
	`/repos/${repo}/pulls?state=all&head=${owner}:claude/issue-${issueNumber}`,
)
const merged = prs.find((p) => p.merged_at)?.html_url
const open = prs[0]?.html_url
const update = statusUpdateFor(issue, merged, open)

if (update.resolve) {
	await resolveSentryIssue(request, org, sentryIssue.id)
}
await addSentryNote(request, org, sentryIssue.id, update.note)
console.log(
	`Sentry ${sentryIssue.shortId}: ${update.resolve ? 'resolved, ' : ''}note added.`,
)
