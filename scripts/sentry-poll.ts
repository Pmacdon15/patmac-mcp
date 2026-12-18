/*
 * Opens a GitHub issue for each new unresolved production error in Sentry and
 * dispatches claude.yml, then resolves Sentry issues whose GitHub issues are
 * already closed.
 *
 *   npx tsx scripts/sentry-poll.ts
 *
 * Reads SENTRY_READ_TOKEN (polling), SENTRY_WRITE_TOKEN (cleanup), GH_TOKEN,
 * GITHUB_REPOSITORY, and GITHUB_REF_NAME.
 * Defaults: SENTRY_ORG="pat-mac", SENTRY_PROJECT="patmac-mcp".
 * Each step gracefully skips when its token secret is unset.
 */

const repo = process.env.GITHUB_REPOSITORY?.trim();
const ref = process.env.GITHUB_REF_NAME?.trim();
const ghToken = process.env.GH_TOKEN?.trim() ?? "";
const org = process.env.SENTRY_ORG?.trim() || "pat-mac";
const project = process.env.SENTRY_PROJECT?.trim() || "patmac-mcp";
const assignee = "Pmacdon15";

if (!repo || !ref) {
  console.error("Set GITHUB_REPOSITORY and GITHUB_REF_NAME.");
  process.exit(1);
}

interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  culprit?: string;
  permalink: string;
  level?: string;
  count?: string;
}

interface GitHubIssue {
  number: number;
  title: string;
  body?: string | null;
  state: string;
}

async function ghReq<T>(
  path: string,
  method: "GET" | "POST" = "GET",
  body?: unknown
): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "patmac-mcp-sentry-poll/1.0",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`GitHub API HTTP ${res.status} on ${method} ${path}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

async function sentryReq<T>(
  token: string,
  path: string,
  method: "GET" | "PUT" = "GET",
  body?: unknown
): Promise<T> {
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
  return (await res.json()) as T;
}

const existingIssues = await ghReq<GitHubIssue[]>(
  `/repos/${repo}/issues?state=all&per_page=100`
);

const readToken = process.env.SENTRY_READ_TOKEN?.trim();
if (readToken) {
  const unresolved = await sentryReq<SentryIssue[]>(
    readToken,
    `/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/issues/?query=${encodeURIComponent("is:unresolved environment:production")}&limit=25`
  );

  for (const s of unresolved) {
    const alreadyOpen = existingIssues.some(
      (i) => i.title.includes(s.shortId) || (i.body ?? "").includes(s.shortId)
    );
    if (alreadyOpen) {
      console.log(`Skipping ${s.shortId} (GitHub issue already exists).`);
      continue;
    }

    const created = await ghReq<GitHubIssue>(`/repos/${repo}/issues`, "POST", {
      title: `Sentry ${s.shortId}: ${s.title}`.slice(0, 240),
      body: [
        `# Sentry ${s.shortId}: ${s.title}`,
        "",
        `- **Link:** ${s.permalink}`,
        `- **Level:** ${s.level ?? "error"}`,
        `- **Culprit:** \`${s.culprit ?? "unknown"}\``,
        `- **Count:** ${s.count ?? "unknown"}`,
        "",
        "_Opened automatically by `.github/workflows/sentry-poll.yml`._",
      ].join("\n"),
      labels: ["bug", "claude"],
      assignees: [assignee],
    });

    await ghReq(`/repos/${repo}/actions/workflows/claude.yml/dispatches`, "POST", {
      ref,
      inputs: { issue_number: String(created.number) },
    });
    console.log(`Opened issue #${created.number} for ${s.shortId} and dispatched claude.yml.`);
  }
} else {
  console.log("No SENTRY_READ_TOKEN secret, so Sentry is not checked.");
}

const writeToken = process.env.SENTRY_WRITE_TOKEN?.trim();
if (writeToken) {
  const unresolved = await sentryReq<SentryIssue[]>(
    writeToken,
    `/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/issues/?query=${encodeURIComponent("is:unresolved")}&limit=50`
  );

  for (const s of unresolved) {
    const closedGh = existingIssues.find(
      (i) =>
        i.state === "closed" &&
        (i.title.includes(s.shortId) || (i.body ?? "").includes(s.shortId))
    );
    if (!closedGh) continue;

    await sentryReq(writeToken, `/issues/${s.id}/`, "PUT", { status: "resolved" });
    console.log(`Cleanup: resolved ${s.shortId} (GitHub issue #${closedGh.number} is closed).`);
  }
} else {
  console.log("No SENTRY_WRITE_TOKEN secret, so the cleanup is skipped.");
}
