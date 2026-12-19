# GitHub Signed Commit & Vercel MCP Server

A minimal Vercel serverless MCP server (its only runtime dependency is the optional Sentry SDK) exposing a Streamable HTTP endpoint at `/api/mcp` with stateless OAuth 2.1 authentication (compatible with Gemini custom connectors).

## Exposed MCP Tools

### GitHub (Signed Commits)

- `commit_signed_files` — Creates a GitHub-signed (**Verified**) commit via GraphQL `createCommitOnBranch`. Returns `{ oid, url, signature: { isValid, state, wasSignedByGitHub } }`.
- `get_branch_head` — Returns the current HEAD commit OID and message for a branch.

### GitHub (Repository Archiving)

- `archive_repository` — Archives a repository (makes it read-only). Takes `owner`, `repo` and `confirm`, which must be exactly `owner/repo`. Returns `{ repository, url, archived, changed }`; `changed` is `false` when the repository was already archived.
- `unarchive_repository` — Reverses `archive_repository`, with the same arguments and result.

Both need `GITHUB_TOKEN` to have **Administration: Read and write** on the repository being archived. Without it GitHub returns 403 and the tool says which permission is missing.

### Google Search Console (read-only)

Requires `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` (see [Search Console setup](#search-console-setup)). Other tools keep working when they're unset.

- `search_console_list_sites` — Every property the Google account can see, with its exact `siteUrl`.
- `search_console_search_analytics` — Clicks, impressions, CTR and position, by query, page, date, country, device or search appearance, with filters. Defaults to the 28 days ending yesterday.
- `search_console_inspect_url` — Index status, coverage, last crawl and canonical for one URL.
- `search_console_list_sitemaps` — Submitted sitemaps with their errors and warnings.

### Vercel (Projects, Env Vars, Domains, DNS, Deployments)

Requires `VERCEL_TOKEN` (and optional `VERCEL_TEAM_ID`). GitHub tools continue to work if `VERCEL_TOKEN` is unset.

- **Projects:** `vercel_list_projects`, `vercel_get_project`, `vercel_create_project`, `vercel_edit_project`
- **Env Vars (values are never decrypted or echoed):** `vercel_list_env_vars`, `vercel_add_env_var`, `vercel_edit_env_var`, `vercel_delete_env_var`
- **Project Domains:** `vercel_list_project_domains`, `vercel_add_project_domain`, `vercel_remove_project_domain`, `vercel_verify_project_domain`
- **Domains & DNS:** `vercel_list_domains`, `vercel_list_dns_records`, `vercel_create_dns_record`, `vercel_delete_dns_record`
- **Deployments:** `vercel_list_deployments`, `vercel_get_deployment`, `vercel_trigger_redeploy`, `vercel_get_deployment_logs`

## Environment Variables (Vercel)

| Variable                    | Required               | Purpose                                                                                                                                                                                                                   |
| --------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_TOKEN`              | Yes (for GitHub tools) | Fine-grained PAT (`Metadata: Read`, `Contents: Write`, plus `Workflows: Read and write` if pushing `.github/workflows/*` via MCP, and `Administration: Read and write` for `archive_repository` / `unarchive_repository`) |
| `MCP_AUTH_TOKEN`            | Yes                    | Static Bearer secret & OAuth 2.1 HMAC signing key / approval passphrase                                                                                                                                                   |
| `VERCEL_TOKEN`              | Optional               | Vercel Personal Access Token scoped to your account/team (`pmacdon15`)                                                                                                                                                    |
| `VERCEL_TEAM_ID`            | Optional               | Default Vercel team ID passed when `teamId` is omitted                                                                                                                                                                    |
| `SENTRY_DSN`                | Optional               | Sends errors, traces and logs to Sentry project `pat-mac/patmac-mcp`. Nothing is sent when unset                                                                                                                          |
| `SENTRY_ENVIRONMENT`        | Optional               | Overrides the Sentry environment (defaults to `VERCEL_ENV`)                                                                                                                                                               |
| `SENTRY_TRACES_SAMPLE_RATE` | Optional               | Fraction of requests traced, `0`–`1` (default `1.0`)                                                                                                                                                                      |
| `GOOGLE_CLIENT_ID`          | Optional               | Google OAuth client ID that issued `GOOGLE_REFRESH_TOKEN` (Search Console tools)                                                                                                                                          |
| `GOOGLE_CLIENT_SECRET`      | Optional               | That OAuth client's secret                                                                                                                                                                                                |
| `GOOGLE_REFRESH_TOKEN`      | Optional               | Refresh token for your Google account with the `webmasters.readonly` scope                                                                                                                                                |

### Search Console setup

The server has one owner, so it reads Search Console with one Google refresh token for your own Google account instead of signing each caller in to Google. Callers are still checked by the MCP endpoint's own auth (`MCP_AUTH_TOKEN` / OAuth) first.

1. **Google Cloud**, in the project that holds your OAuth client: enable the **Google Search Console API**, add the scope `https://www.googleapis.com/auth/webmasters.readonly` on the consent screen (Data access), and set the app's publishing status to **In production** (in Testing, Google expires refresh tokens after 7 days).
2. On that **Web application** OAuth client, add `https://developers.google.com/oauthplayground` as an authorized redirect URI.
3. Open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), open the gear menu, tick **Use your own OAuth credentials** and enter the client ID and secret. In step 1 enter the scope `https://www.googleapis.com/auth/webmasters.readonly`, press **Authorize APIs**, sign in with the Google account that owns your Search Console properties and allow access. In step 2 press **Exchange authorization code for tokens** and copy the **refresh token**.
4. In this Vercel project, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` (Production, plus Preview if you test there) and redeploy.
5. Optional: remove the Playground redirect URI again. The refresh token keeps working.

If a tool says Google refused the refresh token, repeat steps 3 and 4.

### Sentry

`lib/sentry.ts` initializes `@sentry/node` and every `api/` handler is wrapped with `withSentry`, which:

- records each request as a trace (plus an `mcp.tool` span per MCP tool call),
- reports uncaught exceptions (returning a JSON 500) and failed MCP tool calls, with the tool name as a tag,
- sends a Sentry log for each failed tool call,
- flushes before the function returns so nothing is lost when Vercel freezes it.

Data collection is fully disabled (headers, cookies, query strings, request/response bodies, MCP inputs/outputs, stack-frame local variables), because requests carry bearer tokens, OAuth codes and commit contents.

## Optional CI, Claude Auto-Fix & Sentry Secrets (GitHub Actions)

The Sentry companion scripts (`scripts/sentry-*.ts`) and workflows (`.github/workflows/{ci,claude,sentry-poll,sentry-resolve}.yml`) gracefully no-op until configured. When integrating later, add these repository secrets in **GitHub → Settings → Secrets and variables → Actions**:

| Secret                    | Purpose                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude subscription token for `.github/workflows/claude.yml`                             |
| `SENTRY_READ_TOKEN`       | Read-only Sentry token for polling errors and fetching context                           |
| `SENTRY_WRITE_TOKEN`      | Isolated Sentry token (`Issue & Event: Read & Write`) for resolving/commenting on issues |

Optional variables: `SENTRY_ORG` (defaults to `pat-mac`), `SENTRY_PROJECT` (defaults to `patmac-mcp`).

### Handing an issue to Claude

Add the `claude` label to an issue, or open a new issue with it, and `.github/workflows/claude.yml` has Claude fix it on a `claude/issue-<number>` branch with verified commits, then open a pull request that closes the issue, assigned to Pmacdon15. Only a label added by Pmacdon15 starts a run: if anyone else adds it, the workflow takes it off again and comments. `scripts/sentry-poll.ts` dispatches the same workflow for the issues it opens. Without the `CLAUDE_CODE_OAUTH_TOKEN` secret the workflow skips Claude and passes.

## Local Development & Testing

```bash
bun install
bun run typecheck
bun run lint            # Biome: format, lint, organize imports (applies fixes)
bun run test
bun run test:coverage
```

Every pull request runs these GitHub Actions checks:

| Check              | Workflow        | What it does                                                                                |
| ------------------ | --------------- | ------------------------------------------------------------------------------------------- |
| `Unit tests`       | `tests.yml`     | `bun run test`                                                                              |
| `Coverage`         | `tests.yml`     | `bun run test:coverage`, failing below the thresholds in `vitest.config.ts`                 |
| `Type check`       | `typecheck.yml` | `tsc --noEmit`                                                                              |
| `Biome`            | `biome.yml`     | Applies Biome fixes, pushes them back to the PR branch, then fails on anything it can't fix |
| `Dependency audit` | `audit.yml`     | `bun audit`, failing on high or critical advisories (also runs weekly)                      |

## Connect in Gemini

1. Open **Gemini → Connectors → Add custom connector**.
2. Enter `https://<your-domain>/api/mcp` and complete the OAuth prompt using `MCP_AUTH_TOKEN` as the approval passphrase.
