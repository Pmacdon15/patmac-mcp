/*
 * Updates the Sentry issue behind a GitHub issue after Claude runs or a PR merges:
 * links the PR/comment, resolves when merged, or ignores when closed as not planned.
 *
 *   npx tsx scripts/sentry-issue-status.ts
 *
 * Reads ISSUE_NUMBER, GITHUB_REPOSITORY, GH_TOKEN, optional MERGED_PR_URL, and
 * SENTRY_WRITE_TOKEN (Read & Write on Issue & Event).
 * Defaults: SENTRY_ORG="pat-mac", SENTRY_PROJECT="patmac-mcp".
 * Without SENTRY_WRITE_TOKEN it logs and exits 0.
 */

const token = process.env.SENTRY_WRITE_TOKEN?.trim();
if (!token) {
  console.log("No SENTRY_WRITE_TOKEN secret, so Sentry is not updated.");
  process.exit(0);
}

const issueNumber = Number(process.env.ISSUE_NUMBER);
const repo = process.env.GITHUB_REPOSITORY?.trim() ?? "";
const ghToken = process.env.GH_TOKEN?.trim() ?? "";
const mergedPrUrl = process.env.MERGED_PR_URL?.trim() || undefined;
const org = process.env.SENTRY_ORG?.trim() || "pat-mac";
const project = process.env.SENTRY_PROJECT?.trim() || "patmac-mcp";

if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !repo) {
  console.error("Set ISSUE_NUMBER and GITHUB_REPOSITORY.");
  process.exit(1);
}

async function ghJson<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "patmac-mcp-sentry-status/1.0",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API HTTP ${res.status} on ${path}`);
  }
  return (await res.json()) as T;
}

async function sentryReq(path: string, method: "GET" | "POST" | "PUT", body?: unknown) {
  const res = await fetch(`https://sentry.io/api/0${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`Sentry API HTTP ${res.status} on ${method} ${path}`);
  }
  return res.json();
}

const issue = await ghJson<{
  title: string;
  body?: string | null;
  state: string;
  state_reason?: string | null;
  html_url: string;
}>(`/repos/${repo}/issues/${issueNumber}`);

const shortIdMatch = `${issue.title}\n${issue.body ?? ""}`.match(
  /\b([A-Z][A-Z0-9_-]*-[A-Z0-9]+)\b/
);
if (!shortIdMatch) {
  console.log(`No Sentry short ID found on issue #${issueNumber}; skipping.`);
  process.exit(0);
}

const shortId = shortIdMatch[1];
const matches = (await sentryReq(
  `/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/issues/?query=${encodeURIComponent(shortId)}&limit=5`,
  "GET"
)) as Array<{ id: string; shortId: string }>;

const sentryIssue = matches.find((i) => i.shortId === shortId) ?? matches[0];
if (!sentryIssue) {
  console.log(`No matching Sentry issue found for ${shortId}; skipping.`);
  process.exit(0);
}

if (mergedPrUrl) {
  await sentryReq(`/issues/${sentryIssue.id}/`, "PUT", { status: "resolved" });
  await sentryReq(`/issues/${sentryIssue.id}/comments/`, "POST", {
    text: `Resolved by merged PR: ${mergedPrUrl} (GitHub issue ${issue.html_url})`,
  });
  console.log(`Resolved Sentry ${shortId} from merged PR ${mergedPrUrl}`);
} else if (issue.state === "closed" && issue.state_reason === "not_planned") {
  await sentryReq(`/issues/${sentryIssue.id}/`, "PUT", { status: "ignored" });
  await sentryReq(`/issues/${sentryIssue.id}/comments/`, "POST", {
    text: `Archived after GitHub issue was closed as not planned: ${issue.html_url}`,
  });
  console.log(`Archived Sentry ${shortId} (closed as not planned).`);
} else {
  await sentryReq(`/issues/${sentryIssue.id}/comments/`, "POST", {
    text: `Claude Code processed GitHub issue: ${issue.html_url}`,
  });
  console.log(`Commented on Sentry ${shortId} for issue #${issueNumber}.`);
}
