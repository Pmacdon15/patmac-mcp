# Patmac MCP

A small, self-hosted [MCP](https://modelcontextprotocol.io) server that runs on Vercel and lets an AI app (Claude, Gemini, Muse or any client that supports remote MCP servers with OAuth) work with your own accounts:

- **GitHub:** make GitHub-signed (**Verified**) commits, read a branch's latest commit, and archive or unarchive repositories.
- **Vercel:** manage projects, environment variables, domains, DNS records and deployments.
- **Google Search Console:** read search performance, URL inspection and sitemaps for every property your Google account can see.

It is a single-owner server: it acts with **your** tokens, and only someone who knows your passphrase can connect an app to it. Its only runtime dependency is the optional Sentry SDK.

> **Using this code?** It's free for anyone under the [license](LICENSE) (MIT plus a branding condition): rename and rebrand your copy before you deploy it, because the Patmac name, branding and domains are not included. [TRADEMARKS.md](TRADEMARKS.md) lists exactly what to change.

## Contents

- [How it works](#how-it-works)
- [Tools](#tools)
- [Setup](#setup)
    1. [Fork and rename](#1-fork-and-rename)
    2. [Deploy on Vercel](#2-deploy-on-vercel)
    3. [Set the sign-in passphrase](#3-set-the-sign-in-passphrase-mcp_auth_token)
    4. [GitHub token](#4-github-token-github_token)
    5. [Vercel token](#5-vercel-token-vercel_token-optional)
    6. [Google Search Console](#6-google-search-console-optional)
    7. [Sentry](#7-sentry-optional)
    8. [Redeploy](#8-redeploy)
    9. [Connecting a client](#9-connecting-a-client)
- [Setup for AI agents](#setup-for-ai-agents)
- [Environment variable reference](#environment-variable-reference)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License and branding](#license-and-branding)

## How it works

```
AI app ──(OAuth 2.1 + PKCE)──▶ https://<your-domain>/api/mcp ──▶ GitHub / Vercel / Google APIs
                                       │                              (with your tokens)
                         approval page asks for MCP_AUTH_TOKEN
```

1. You add `https://<your-domain>/api/mcp` to your AI app as a custom connector.
2. The app finds the sign-in details automatically (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`), registers itself (dynamic client registration) and opens the server's approval page.
3. You type your passphrase (`MCP_AUTH_TOKEN`) on that page. The server gives the app a signed access token (valid 1 day) and refresh token (valid 1 year).
4. Each tool call uses the tokens stored in the Vercel project's environment variables (`GITHUB_TOKEN`, `VERCEL_TOKEN`, Google credentials). Apps never see those.

Sign-in is stateless: tokens are HMAC-signed with `MCP_AUTH_TOKEN` and nothing is stored, so any number of apps can be connected at the same time. Changing `MCP_AUTH_TOKEN` signs every app out.

## Tools

### GitHub: signed commits

- `commit_signed_files`: creates a GitHub-signed (**Verified**) commit through GraphQL `createCommitOnBranch`. Returns `{ oid, url, signature: { isValid, state, wasSignedByGitHub } }`.
- `get_branch_head`: returns the latest commit SHA and message of a branch.

### GitHub: repository archiving

- `archive_repository`: archives a repository (makes it read-only). Takes `owner`, `repo` and `confirm`, which must be exactly `owner/repo`. Returns `{ repository, url, archived, changed }`; `changed` is `false` when it was already archived.
- `unarchive_repository`: reverses `archive_repository`, with the same arguments and result.

### Google Search Console (read-only)

- `search_console_list_sites`: every property the Google account can see, with its exact `siteUrl`.
- `search_console_search_analytics`: clicks, impressions, CTR and position, by query, page, date, country, device or search appearance, with filters. Defaults to the 28 days ending yesterday.
- `search_console_inspect_url`: index status, coverage, last crawl and canonical for one URL.
- `search_console_list_sitemaps`: submitted sitemaps with their errors and warnings.

### Vercel

- **Projects:** `vercel_list_projects`, `vercel_get_project`, `vercel_create_project`, `vercel_edit_project`
- **Environment variables** (values are never decrypted or echoed): `vercel_list_env_vars`, `vercel_add_env_var`, `vercel_edit_env_var`, `vercel_delete_env_var`
- **Project domains:** `vercel_list_project_domains`, `vercel_add_project_domain`, `vercel_remove_project_domain`, `vercel_verify_project_domain`
- **Domains and DNS:** `vercel_list_domains`, `vercel_list_dns_records`, `vercel_create_dns_record`, `vercel_delete_dns_record`
- **Deployments:** `vercel_list_deployments`, `vercel_get_deployment`, `vercel_trigger_redeploy`, `vercel_get_deployment_logs`

Each group only needs its own credentials. Tools whose credentials aren't set answer with a message naming the missing environment variable, and the others keep working.

## Setup

You need a GitHub account, a free [Vercel](https://vercel.com) account, and, for Search Console, a Google account with access to [Google Cloud](https://console.cloud.google.com).

### 1. Fork and rename

1. Fork or copy this repository into your own GitHub account.
2. Rename and rebrand it as [TRADEMARKS.md](TRADEMARKS.md) describes (name, `package.json`, `SERVER_NAME` in `api/mcp.ts`, the approval page in `api/oauth/authorize.ts`, `.github/workflows/claude.yml`, the Sentry defaults in `scripts/`). This is a condition of using the code.

### 2. Deploy on Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import your repository.
2. Leave **Framework Preset** as **Other**. There is no build command or output directory to set: Vercel deploys the files in `api/` as functions, and `vercel.json` adds the `/.well-known/...` routes.
3. Deploy. It's fine that tools fail until the environment variables below are set.
4. Optional: add your own domain under **Project → Settings → Domains** ([Vercel docs](https://vercel.com/docs/domains)). Otherwise use the `*.vercel.app` address Vercel gives you.

Every variable below goes in **Project → Settings → Environment Variables** ([Vercel docs](https://vercel.com/docs/environment-variables)). Mark secrets as **Sensitive**. Add them to **Production**, plus **Preview** if you want to test preview deployments.

### 3. Set the sign-in passphrase (`MCP_AUTH_TOKEN`)

This is the passphrase you type on the approval page when an app connects, and the key that signs every token. Generate a long random value:

```bash
openssl rand -hex 32
```

Save it as `MCP_AUTH_TOKEN` and keep it somewhere safe (a password manager). Anyone who has it can connect an app to your server.

### 4. GitHub token (`GITHUB_TOKEN`)

Create a **fine-grained personal access token** at [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) ([GitHub docs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)):

1. **Resource owner:** your account (or the organization that owns the repositories).
2. **Repository access:** **All repositories**, or **Only select repositories** for the ones the server may touch.
3. **Repository permissions:**

    | Permission     | Access         | Needed for                                             |
    | -------------- | -------------- | ------------------------------------------------------ |
    | Metadata       | Read-only      | Everything (GitHub adds it automatically)              |
    | Contents       | Read and write | `commit_signed_files`, `get_branch_head`               |
    | Workflows      | Read and write | Only to commit files under `.github/workflows/`        |
    | Administration | Read and write | Only for `archive_repository` / `unarchive_repository` |

4. Pick an expiry, generate the token and save it as `GITHUB_TOKEN`.

When it expires, make a new one and replace the value (then redeploy).

### 5. Vercel token (`VERCEL_TOKEN`, optional)

Only needed for the `vercel_*` tools.

1. Create a token at [vercel.com/account/tokens](https://vercel.com/account/tokens), scoped to the team (or personal account) the server should manage. Save it as `VERCEL_TOKEN`.
2. Optional: set `VERCEL_TEAM_ID` to your team's ID (**Team → Settings → General → Team ID**, it starts with `team_`). Tools use it when a call doesn't name a team.

### 6. Google Search Console (optional)

Only needed for the `search_console_*` tools. The server reads Search Console with one Google refresh token for your own account, so it sees exactly the properties your Google account sees in [Search Console](https://search.google.com/search-console).

**a. Google Cloud project and API**

1. Pick or [create a Google Cloud project](https://console.cloud.google.com/projectcreate).
2. Enable the [Google Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) in it.

**b. OAuth consent screen** ([Google Auth Platform](https://console.cloud.google.com/auth/overview))

1. **Branding:** set an app name (your own, not Patmac), a support email and a developer contact email.
2. **Audience:** choose **External** and press **Publish app** so its status is **In production**. In **Testing**, Google expires refresh tokens after 7 days. An unverified app in production works for your own account; Google shows an "unverified app" warning on the consent screen that you can click past.
3. **Data access:** add the scope `https://www.googleapis.com/auth/webmasters.readonly`.

**c. OAuth client** ([Clients](https://console.cloud.google.com/auth/clients))

1. Create a client of type **Web application**.
2. Under **Authorized redirect URIs**, add `https://developers.google.com/oauthplayground`.
3. Save the **Client ID** as `GOOGLE_CLIENT_ID` and the **Client secret** as `GOOGLE_CLIENT_SECRET`.

**d. Refresh token** ([OAuth 2.0 Playground](https://developers.google.com/oauthplayground))

1. Open the gear menu (top right), tick **Use your own OAuth credentials**, and enter the client ID and secret.
2. In **Step 1**, type `https://www.googleapis.com/auth/webmasters.readonly` in the box under the API list and press **Authorize APIs**.
3. Sign in with the Google account that owns your Search Console properties and allow access.
4. In **Step 2**, press **Exchange authorization code for tokens** and copy the **Refresh token**. Save it as `GOOGLE_REFRESH_TOKEN`.
5. Optional: remove the Playground redirect URI from the client again. The refresh token keeps working.

If a tool later says Google refused the refresh token (revoked, or the app went back to Testing), repeat step d.

### 7. Sentry (optional)

To get errors, traces and logs in [Sentry](https://sentry.io), create a Node.js project there and set `SENTRY_DSN` to its DSN (**Project Settings → Client Keys**). Nothing is sent while it's unset. See [Sentry details](#sentry).

### 8. Redeploy

Vercel only applies environment variable changes to new deployments. Open **Deployments**, choose the latest one, and press **Redeploy** (or push a commit).

### 9. Connecting a client

The connector URL is your domain **followed by `/api/mcp`**:

```
https://<your-domain>/api/mcp
```

> **Common mistake:** entering just `https://<your-domain>`. The bare domain answers "not found", so the app signs in fine but then shows "Couldn't finish connecting" or "Needs reconnecting". The URL must end in `/api/mcp`.

**Claude** (web, desktop or mobile)

1. Open **Settings → Connectors** (shown as **Plugins** or **Connections** in some apps) and choose **Add custom connector**.
2. Give it a name and paste the connector URL.
3. Press **Connect**. Your server's approval page opens: enter `MCP_AUTH_TOKEN` and press **Approve & Connect**.

**Gemini**

1. Open **Connectors → Add custom connector**.
2. Paste the connector URL and approve with `MCP_AUTH_TOKEN`.

**Other apps** (Muse, ChatGPT, MCP Inspector, ...): add a remote MCP server with the connector URL and OAuth sign-in, then approve with `MCP_AUTH_TOKEN`. Command-line clients can also skip OAuth and send `Authorization: Bearer <MCP_AUTH_TOKEN>` directly.

You can connect as many apps as you like at once.

## Setup for AI agents

If you are an AI agent setting this server up for a person, follow these steps in order. The steps marked **(person)** need the person to sign in or click in a web console; ask them to do it and to paste the value into Vercel themselves, or to give it to you only if they want you to set it. Never print, log or commit secret values.

1. **Fork and rename.** Fork the repository into the person's GitHub account, then rename everything [TRADEMARKS.md](TRADEMARKS.md) lists (a license condition). Run the checks:

    ```bash
    bun install
    bun run typecheck && bun run test && bunx biome ci .
    ```

2. **Create the Vercel project** (Framework Preset: Other) with the [Vercel CLI](https://vercel.com/docs/cli):

    ```bash
    npm i -g vercel
    vercel login          # (person) approves in the browser
    vercel link           # create or pick the project
    ```

3. **Passphrase.** Generate it and store it without echoing it:

    ```bash
    openssl rand -hex 32 | vercel env add MCP_AUTH_TOKEN production
    ```

    Tell the person to save the value in their password manager; they type it on the approval page. They can read it back in the Vercel dashboard.

4. **GitHub token (person).** Ask them to create a fine-grained token with the permissions in [step 4](#4-github-token-github_token), then add it:

    ```bash
    vercel env add GITHUB_TOKEN production    # prompts for the value
    ```

5. **Optional groups.** Only if the person wants them:
    - Vercel tools: `vercel env add VERCEL_TOKEN production` (token from [step 5](#5-vercel-token-vercel_token-optional), **person**), and optionally `VERCEL_TEAM_ID`.
    - Search Console: the Google Cloud steps and the OAuth Playground in [step 6](#6-google-search-console-optional) are **person** steps. Then `vercel env add` `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN`.
    - Sentry: `vercel env add SENTRY_DSN production`.

6. **Deploy and check.**

    ```bash
    vercel env ls                 # names only; confirm what's set
    vercel deploy --prod
    curl -s https://<your-domain>/.well-known/oauth-protected-resource
    ```

    The JSON's `resource` should be `https://<your-domain>/api/mcp`. A `POST` to `/api/mcp` without a token should return **401** with a `WWW-Authenticate` header.

7. **Connect (person).** Give the person the connector URL `https://<your-domain>/api/mcp` (with `/api/mcp`) and the steps in [Connecting a client](#9-connecting-a-client). They enter `MCP_AUTH_TOKEN` on the approval page.

## Environment variable reference

Names only: never commit values. [`.env.example`](.env.example) has the same list to copy.

| Variable                    | Required              | Where it comes from                                                                              | Notes                                                                                                                                             |
| --------------------------- | --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_AUTH_TOKEN`            | Yes                   | You generate it: `openssl rand -hex 32`                                                          | Approval passphrase and the key that signs OAuth tokens; also accepted as a raw Bearer token. Changing it signs every app out                     |
| `GITHUB_TOKEN`              | Yes, for GitHub tools | [GitHub fine-grained token](https://github.com/settings/personal-access-tokens/new)              | Metadata read; Contents read and write; Workflows read and write only for `.github/workflows/*`; Administration read and write only for archiving |
| `VERCEL_TOKEN`              | Optional              | [Vercel tokens](https://vercel.com/account/tokens)                                               | Scope it to the team the server manages                                                                                                           |
| `VERCEL_TEAM_ID`            | Optional              | Vercel → Team → Settings → General                                                               | Starts with `team_`; used when a call names no team                                                                                               |
| `GOOGLE_CLIENT_ID`          | Optional              | [Google Cloud → Auth → Clients](https://console.cloud.google.com/auth/clients) (Web application) | The client that issued `GOOGLE_REFRESH_TOKEN`                                                                                                     |
| `GOOGLE_CLIENT_SECRET`      | Optional              | Same OAuth client                                                                                |                                                                                                                                                   |
| `GOOGLE_REFRESH_TOKEN`      | Optional              | [OAuth 2.0 Playground](https://developers.google.com/oauthplayground) with your own client       | Scope `https://www.googleapis.com/auth/webmasters.readonly`; consent screen must be **In production**                                             |
| `SENTRY_DSN`                | Optional              | [Sentry](https://sentry.io) → Project Settings → Client Keys                                     | Nothing is sent when unset                                                                                                                        |
| `SENTRY_ENVIRONMENT`        | Optional              | You choose                                                                                       | Overrides the Sentry environment (defaults to `VERCEL_ENV`)                                                                                       |
| `SENTRY_TRACES_SAMPLE_RATE` | Optional              | You choose                                                                                       | Fraction of requests traced, `0`–`1` (default `1.0`)                                                                                              |

## Troubleshooting

| What you see                                                                 | Cause and fix                                                                                                                                |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| "Couldn't finish connecting" or "Needs reconnecting" right after you approve | The connector URL is missing `/api/mcp`. Remove the connector and add it again with `https://<your-domain>/api/mcp`.                         |
| "Invalid passphrase" on the approval page                                    | Type `MCP_AUTH_TOKEN` exactly. If you changed it, redeploy first.                                                                            |
| Every app was signed out at once                                             | `MCP_AUTH_TOKEN` changed. Reconnect each app.                                                                                                |
| A tool says an environment variable isn't set                                | Add it in Vercel and redeploy ([step 8](#8-redeploy)).                                                                                       |
| `archive_repository` returns HTTP 403                                        | `GITHUB_TOKEN` lacks **Administration: Read and write** on that repository.                                                                  |
| Search Console says Google refused the refresh token                         | Make a new one ([step 6d](#6-google-search-console-optional)). If it happens weekly, the consent screen is still in **Testing**: publish it. |
| Search Console returns 403 for a property                                    | That Google account can't see it. Check `siteUrl` with `search_console_list_sites`.                                                          |

## Development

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

### Sentry

`lib/sentry.ts` initializes `@sentry/node` and every `api/` handler is wrapped with `withSentry`, which:

- records each request as a trace (plus an `mcp.tool` span per MCP tool call),
- reports uncaught exceptions (returning a JSON 500) and failed MCP tool calls, with the tool name as a tag,
- sends a Sentry log for each failed tool call,
- flushes before the function returns so nothing is lost when Vercel freezes it.

Data collection is fully disabled (headers, cookies, query strings, request and response bodies, MCP inputs and outputs, stack-frame local variables), because requests carry bearer tokens, OAuth codes and commit contents.

### Optional: Claude auto-fix and Sentry polling (GitHub Actions)

The auto-fix pipeline turns each new production error in Sentry into a GitHub issue and has Claude fix it. It stays inactive until configured:

1. Install the [Claude GitHub App](https://github.com/apps/claude) on the repository (the workflow exchanges an OIDC token for its token, so Claude's PRs run the other checks).
2. In **GitHub → Settings → Actions → General → Workflow permissions**, tick **Allow GitHub Actions to create and approve pull requests**.
3. Add these repository secrets in **GitHub → Settings → Secrets and variables → Actions**:

| Secret                    | Purpose                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude subscription token (`claude setup-token`) for `.github/workflows/claude.yml`         |
| `SENTRY_READ_TOKEN`       | Read-only Sentry token for polling errors and fetching context                              |
| `SENTRY_WRITE_TOKEN`      | Separate Sentry token (`Issue & Event: Read & Write`) for resolving or commenting on issues |

Optional repository variables: `SENTRY_ORG` and `SENTRY_PROJECT` (set them to your own Sentry organization and project; the defaults are this deployment's), and `SENTRY_API_URL` for a Sentry region other than the US or a self-hosted Sentry (default `https://sentry.io/api/0`). When a Sentry or GitHub API call fails, the workflow puts the error on the run's summary page.

How it runs:

- **`sentry-poll.yml`** runs every hour (with backup slots, since GitHub drops scheduled runs) and 5 minutes after each Production deploy. `scripts/sentry-poll.ts` opens one issue per unresolved production error that has no issue yet, labeled `claude` and `bug` and assigned to the owner, and dispatches `claude.yml` for it. It then resolves any Sentry issue whose GitHub issue is closed. Run it by hand from the Actions tab with **Run workflow**.
- **`claude.yml`** fixes the issue on a `claude/issue-<number>` branch with verified commits and opens a draft pull request that closes it, or comments why there's nothing to fix and closes the issue as not planned. A later job notes the outcome on the Sentry issue. Adding the `claude` label by hand starts it too, but only a label added by the account in `OWNER_LOGIN` counts; if anyone else adds it, the workflow removes it and comments. Commenting `@claude ...` on an issue or PR starts a follow-up run, for the owner, members and collaborators only. Without `CLAUDE_CODE_OAUTH_TOKEN` the workflow skips Claude and passes.
- **`sentry-resolve.yml`** resolves the Sentry issue as soon as its GitHub issue is closed, whether by Claude's merged fix, by Claude as not a bug, or by hand, and leaves a note on it linking the GitHub issue. Sentry reopens it as a regression if the error comes back. The poll's cleanup catches anything it misses.

If a run fails, its summary page shows the API error. `Sentry API HTTP 401 ... Invalid token` means Sentry doesn't recognize the saved token: make a new one and save it again as `SENTRY_READ_TOKEN` (project and event read) or `SENTRY_WRITE_TOKEN` (issue and event read and write). A 403 means the token is valid but lacks one of those permissions.

## License and branding

The code is released under the [LICENSE](LICENSE): the MIT License plus one branding condition. Anyone may use, copy, change and deploy it for free, but the Patmac name, logos, icons and domains (patmac.ca, patmac.org) are not licensed: anyone who deploys or publishes it must rename and rebrand it first, as [TRADEMARKS.md](TRADEMARKS.md) explains.
