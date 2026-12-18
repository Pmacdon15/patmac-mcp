/*
 * Writes the Sentry error behind a GitHub issue to a Markdown file for
 * .github/workflows/claude.yml to read before fixing the issue.
 *
 *   npx tsx scripts/sentry-issue-context.ts <output.md>
 *
 * Reads ISSUE_TITLE, ISSUE_BODY, and SENTRY_READ_TOKEN (read-only Sentry token).
 * Defaults: SENTRY_ORG="pat-mac", SENTRY_PROJECT="patmac-mcp".
 * Without SENTRY_READ_TOKEN it writes a note and exits 0.
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) {
  console.error("Usage: npx tsx scripts/sentry-issue-context.ts <output.md>");
  process.exit(1);
}

const token = process.env.SENTRY_READ_TOKEN?.trim();
const org = process.env.SENTRY_ORG?.trim() || "pat-mac";
const project = process.env.SENTRY_PROJECT?.trim() || "patmac-mcp";
const title = process.env.ISSUE_TITLE ?? "";
const body = process.env.ISSUE_BODY ?? "";

async function fetchSentryJson<T>(path: string): Promise<T | null> {
  const res = await fetch(`https://sentry.io/api/0${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

function extractShortId(text: string): string | null {
  const match = text.match(/\b([A-Z][A-Z0-9_-]*-[A-Z0-9]+)\b/);
  return match ? match[1] : null;
}

interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  culprit?: string;
  permalink: string;
  count?: string;
  status?: string;
}

interface SentryEvent {
  title?: string;
  message?: string;
  tags?: Array<{ key: string; value: string }>;
  entries?: Array<{
    type: string;
    data?: {
      values?: Array<{
        type?: string;
        value?: string;
        stacktrace?: {
          frames?: Array<{ filename?: string; function?: string; lineNo?: number }>;
        };
      }>;
    };
  }>;
}

async function buildMarkdown(): Promise<string> {
  if (!token) {
    return "Sentry is not set up for this workflow (no SENTRY_READ_TOKEN secret), so there is no Sentry data.\n";
  }

  const shortId = extractShortId(`${title}\n${body}`);
  let issue: SentryIssue | null = null;

  if (shortId) {
    const matches = await fetchSentryJson<SentryIssue[]>(
      `/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/issues/?query=${encodeURIComponent(shortId)}&limit=5`
    );
    issue = matches?.find((i) => i.shortId === shortId) ?? matches?.[0] ?? null;
  }

  if (!issue) {
    return `No matching Sentry issue found in ${org}/${project} for this GitHub issue.\n`;
  }

  const latest = await fetchSentryJson<SentryEvent>(
    `/issues/${encodeURIComponent(issue.id)}/events/latest/`
  );

  const lines: string[] = [
    `# Sentry ${issue.shortId}: ${issue.title}`,
    "",
    `- **Link:** ${issue.permalink}`,
    `- **Status:** ${issue.status ?? "unknown"}`,
    `- **Culprit:** \`${issue.culprit ?? "unknown"}\``,
    `- **Count:** ${issue.count ?? "unknown"}`,
  ];

  if (latest?.tags && latest.tags.length > 0) {
    const summaryTags = latest.tags
      .slice(0, 8)
      .map((t) => `${t.key}=${t.value}`)
      .join(", ");
    lines.push(`- **Tags:** ${summaryTags}`);
  }

  const exceptionEntry = latest?.entries?.find((e) => e.type === "exception");
  const exc = exceptionEntry?.data?.values?.[0];
  if (exc) {
    lines.push("", "## Latest Exception", "", `**${exc.type ?? "Error"}:** ${exc.value ?? ""}`);
    const frames = exc.stacktrace?.frames?.slice(-10).reverse() ?? [];
    if (frames.length > 0) {
      lines.push("", "```text");
      for (const f of frames) {
        lines.push(`at ${f.function ?? "<anon>"} (${f.filename ?? "unknown"}:${f.lineNo ?? "?"})`);
      }
      lines.push("```");
    }
  }

  lines.push("");
  return lines.join("\n");
}

const markdown = await buildMarkdown();
writeFileSync(out, markdown, "utf8");
console.log(markdown.split("\n")[0]);
