# Patmac MCP

One remote MCP URL that lets an AI app work in GitHub, Vercel, Google Search Console and Google Colab, acting as the person who connected it and with only the access each service needs.

- Website: https://mcp.patmac.ca
- MCP URL: **`https://mcp.patmac.ca/api/mcp`** (the `/api/mcp` part matters)

Works with any client that supports remote MCP servers with OAuth: Claude, Gemini, Muse, ChatGPT, MCP Inspector and others.

> **Running your own copy?** The code is free under the [license](LICENSE) (MIT plus a branding condition). Rename and rebrand before you deploy: the Patmac name, icons and domains are not included. [TRADEMARKS.md](TRADEMARKS.md) lists what to change, and [Self-hosting](#self-hosting) walks through the rest.

## Contents

- [Two ways in](#two-ways-in)
- [Services and tools](#services-and-tools)
- [How subscribers connect their accounts](#how-subscribers-connect-their-accounts)
- [Security model](#security-model)
- [Architecture](#architecture)
- [Self-hosting](#self-hosting)
- [Environment variables](#environment-variables)
- [Connecting a client](#connecting-a-client)
- [Development](#development)
- [CI and the Sentry auto-fix pipeline](#ci-and-the-sentry-auto-fix-pipeline)
- [Troubleshooting](#troubleshooting)
- [License and branding](#license-and-branding)

## Two ways in

|                      | Owner                                               | Subscriber                                                                |
| -------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| Who                  | Whoever deployed the server                         | Anyone who signs up on the website and pays                               |
| Approves an app with | The `MCP_AUTH_TOKEN` passphrase                     | Their [Clerk](https://clerk.com) sign-in (**Approve as &lt;email&gt;**)   |
| Tools                | All of them                                         | Only the services their plan includes                                     |
| Runs with            | The owner's credentials in the server's environment | Their own GitHub, Google and Vercel accounts, connected on `/connections` |
| Plan check           | None                                                | Every request, through Clerk Billing                                      |

**Subscriber plans.** Each of the four services sits behind its own Clerk Billing feature, and the feature key is the service id: `github`, `vercel`, `search_console`, `colab`. Today there is one plan and it includes all four. The owner sets prices in Clerk, and `/pricing` shows them with Clerk's pricing table, so no price lives in this repository.

Clerk is optional. Until `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is set, the website still builds and serves its pages, and the server is a single-owner server.

## Services and tools

Every tool needs its service's credentials. A tool whose credentials are missing answers with a message naming what to set (owner) or what to connect (subscriber), and the other tools keep working.

### GitHub (feature `github`)

| Tool                   | What it does                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `commit_signed_files`  | Creates a GitHub-signed (**Verified**) commit with GraphQL `createCommitOnBranch`. Returns `{ oid, url, signature }`. |
| `get_branch_head`      | Latest commit SHA, message and date of a branch.                                                                      |
| `archive_repository`   | Archives a repository. `confirm` must be exactly `owner/repo`. Returns `{ repository, url, archived, changed }`.      |
| `unarchive_repository` | Reverses `archive_repository`, with the same arguments.                                                               |

Owner: `GITHUB_TOKEN`. Subscriber: their GitHub account with the `repo` scope. Archiving also needs admin on the repository. Committing under `.github/workflows/` needs workflow permission, which subscribers are not asked for.

### Vercel (feature `vercel`)

| Group                                                    | Tools                                                                                                                      |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Projects                                                 | `vercel_list_projects`, `vercel_get_project`, `vercel_create_project`, `vercel_edit_project`                               |
| Environment variables (values never decrypted or echoed) | `vercel_list_env_vars`, `vercel_add_env_var`, `vercel_edit_env_var`, `vercel_delete_env_var`                               |
| Project domains                                          | `vercel_list_project_domains`, `vercel_add_project_domain`, `vercel_remove_project_domain`, `vercel_verify_project_domain` |
| Domains and DNS                                          | `vercel_list_domains`, `vercel_list_dns_records`, `vercel_create_dns_record`, `vercel_delete_dns_record`                   |
| Deployments                                              | `vercel_list_deployments`, `vercel_get_deployment`, `vercel_trigger_redeploy`, `vercel_get_deployment_logs`                |

Owner: `VERCEL_TOKEN`, and optionally `VERCEL_TEAM_ID`. Subscriber: the token they saved and the team saved with it. A subscriber's calls never fall back to the owner's team.

### Google Search Console (feature `search_console`, read-only)

| Tool                              | What it does                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_console_list_sites`       | Every property the account can see, with its exact `siteUrl`.                                                                                             |
| `search_console_search_analytics` | Clicks, impressions, CTR and position by query, page, date, country, device or search appearance, with filters. Defaults to the 28 days ending yesterday. |
| `search_console_inspect_url`      | Index status, coverage, last crawl and canonical for one URL.                                                                                             |
| `search_console_list_sitemaps`    | Submitted sitemaps with their errors and warnings.                                                                                                        |

Owner: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`. Subscriber: their Google account with `webmasters.readonly`.

### Google Colab (feature `colab`)

Wraps Google's Colab MCP API (`colaboratory.googleapis.com/mcp`): `colab_get_subscription`, `colab_list_runtime_specs`, `colab_list_runtimes`, `colab_get_runtime`, `colab_create_runtime`, `colab_delete_runtime`, `colab_list_sessions`, `colab_create_session`, `colab_delete_session`, `colab_execute_code`.

Owner: `COLAB_QUOTA_PROJECT` plus the `GOOGLE_*` credentials (or separate `COLAB_*` ones) with the `colaboratory` scope. Subscriber: their Google account with `colaboratory`.

## How subscribers connect their accounts

Everything happens on **`/connections`**, after subscribing on `/pricing`.

| Service        | How it connects                           | Access asked for                                                    | Stored where                     |
| -------------- | ----------------------------------------- | ------------------------------------------------------------------- | -------------------------------- |
| GitHub         | Clerk social connection (GitHub)          | `repo`                                                              | Clerk holds the OAuth token      |
| Search Console | Clerk social connection (Google)          | `https://www.googleapis.com/auth/webmasters.readonly`               | Clerk holds the OAuth token      |
| Colab          | The same Google connection                | `https://www.googleapis.com/auth/colaboratory`                      | Clerk holds the OAuth token      |
| Vercel         | A token the subscriber creates and pastes | Whatever the token allows; the page asks for one team and an expiry | Neon, encrypted with AES-256-GCM |

- **GitHub and Google.** The page asks Clerk for the scope only when the subscriber connects that service (`createExternalAccount` or `reauthorize` with `additionalScopes`). Search Console and Colab share one Google account, and connecting one keeps the other's scope. At call time the server reads the token from Clerk (`getUserOauthAccessToken`) and skips any token without the scope.
- **Vercel.** Vercel has no OAuth flow for this, so the subscriber makes a token at [vercel.com/account/settings/tokens](https://vercel.com/account/settings/tokens), ideally scoped to one team with an expiry, and pastes it with an optional team ID (`team_...`). The server checks it with Vercel (`/v2/user`, the team if given, and the token's own expiry when Vercel reports one), encrypts it and stores it in the `vercel_tokens` table. Only the Vercel username, team and dates are ever shown back. A token past its expiry is not used.
- **Disconnecting.** Each service has a disconnect button. For GitHub and Google it removes the account from Clerk; for Vercel it deletes the stored token. Subscribers can also revoke access on GitHub, Google or Vercel directly.

## Security model

- **Owner credentials stay with the owner.** A subscriber's request never reads `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `GOOGLE_*` or `COLAB_*`. If their own account isn't connected, the tool says so and stops.
- **The plan is checked on every request.** The approval page reads features from the live Clerk session. After that, every MCP request and every refresh-token exchange asks Clerk Billing which features the plan includes, cached per user for 5 minutes (30 seconds when nothing is unlocked). A cancelled plan keeps working until the end of its paid period; then requests get a 403 that points to `/pricing`. Lookups fail closed: no Clerk key, no subscription or a Clerk error means nothing is unlocked.
- **Tools are filtered per service.** `tools/list` returns only the unlocked services' tools, and `tools/call` refuses a locked one.
- **Minimal scopes.** GitHub `repo`; Google `webmasters.readonly` and `colaboratory`; Vercel whatever the pasted token allows. Each scope is asked for only when its service is connected.
- **Stored secrets are encrypted.** Vercel tokens are sealed with AES-256-GCM under `TOKEN_ENCRYPTION_KEY`. GitHub and Google tokens stay in Clerk and are never stored here.
- **Nothing sensitive is logged.** Sentry gets no headers, cookies, query strings, bodies, MCP inputs or outputs, or stack-frame variables.
- **Apps never see account tokens.** They hold only this server's own signed OAuth tokens.

## Architecture

```
 AI app ──OAuth 2.1 + PKCE──▶ /api/oauth/*   register · authorize · token
   │                              │
   │ Bearer token                 └─ approval page: owner passphrase, or
   ▼                                 "Approve as <email>" (Clerk session + features)
 /api/mcp ──▶ server/mcp.ts
   │
   ├─ owner ───────▶ env credentials ──▶ GitHub · Vercel · Search Console · Colab
   │
   └─ subscriber ──▶ Clerk Billing features (cached)
                     ├─ GitHub / Google tokens ◀── Clerk external accounts
                     └─ Vercel token ◀── Neon (AES-256-GCM)

 Website, static shells: /  /pricing  /connections  /account  /sign-in  /sign-up
```

- **Next.js 16 with Cache Components.** Pages are non-async static shells; the signed-in parts (plan badges, connection status) stream into `Suspense` holes. Tailwind CSS 4, React 19, Zod 4, Biome.
- **Route handlers wrap plain handlers.** The MCP and OAuth endpoints in `server/` are Node-style `(req, res)` handlers. `app/api/**/route.ts` serves them through `lib/route-adapter.ts`, so they stay easy to test.
- **OAuth 2.1 authorization server.** Discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` (rewrites in `next.config.ts`), dynamic client registration, authorization code with PKCE (`S256`) and refresh tokens.
- **Stateless tokens.** Codes and tokens are HMAC-signed with `MCP_AUTH_TOKEN`; no session is stored. Access tokens last 1 day, refresh tokens 1 year. Subscriber tokens carry the Clerk user id; owner tokens carry none. Changing `MCP_AUTH_TOKEN` signs out every app.
- **Clerk middleware.** `proxy.ts` (the Next.js 16 name for middleware) runs Clerk only when it is configured. `/api/mcp` takes bearer tokens and stays out of it.

| Path             | Contents                                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`           | Pages, `app/api/**` route handlers, `manifest.ts` and the icons (`icon.svg`, `favicon.ico`, `apple-icon.png`)                                                                                                                                                                                   |
| `components/`    | Header, footer, pricing and connection widgets; site name and URLs in `site-config.ts`                                                                                                                                                                                                          |
| `server/`        | `mcp.ts` (JSON-RPC, tool routing, owner and subscriber paths) and `oauth/*.ts`                                                                                                                                                                                                                  |
| `lib/`           | Tools (`github-repos.ts`, `vercel.ts`, `search-console.ts`, `colab.ts`), `services.ts` (services, features, scopes), `subscriber.ts` (Billing checks, Clerk tokens), `connections.ts`, `vercel-tokens.ts` (encryption and Neon), `clerk-config.ts`, `oauth.ts`, `sentry.ts`, `route-adapter.ts` |
| `db/migrations/` | `001_vercel_tokens.sql`                                                                                                                                                                                                                                                                         |
| `scripts/`       | Sentry auto-fix scripts for GitHub Actions, and `generate-icons.py`                                                                                                                                                                                                                             |
| `public/`        | `icon-192.png`, `icon-512.png`                                                                                                                                                                                                                                                                  |
| `tests/`         | Vitest unit tests                                                                                                                                                                                                                                                                               |

## Self-hosting

You need GitHub and [Vercel](https://vercel.com), and for the optional parts [Google Cloud](https://console.cloud.google.com), [Clerk](https://clerk.com), [Stripe](https://stripe.com) (production billing), [Neon](https://neon.tech) and [Sentry](https://sentry.io).

Add each variable in **Vercel → Project → Settings → Environment Variables** and mark secrets **Sensitive**. Vercel applies changes only to new deployments, and `NEXT_PUBLIC_*` values are built into the pages, so redeploy after changing any of them.

### 1. Fork and rebrand

Fork the repository and rename everything [TRADEMARKS.md](TRADEMARKS.md) lists. This is a condition of the license.

### 2. Deploy on Vercel

Import the repository at [vercel.com/new](https://vercel.com/new). `vercel.json` already sets the framework (`nextjs`), the install command (`bun install --frozen-lockfile`) and the build command (`bun run build`). The first deploy works with no variables: the website loads, and tools explain what is missing. Add your own domain under **Settings → Domains**; Clerk production needs one.

### 3. Owner passphrase

```bash
openssl rand -hex 32
```

Save the value as `MCP_AUTH_TOKEN` and in your password manager. It is the owner's passphrase and the key that signs every token, so it is required even if only subscribers will connect.

### 4. Owner credentials (each optional)

**GitHub.** Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for your account or organization, on all or selected repositories, and save it as `GITHUB_TOKEN`:

| Permission     | Access         | Needed for                                         |
| -------------- | -------------- | -------------------------------------------------- |
| Metadata       | Read-only      | Everything (added automatically)                   |
| Contents       | Read and write | `commit_signed_files`, `get_branch_head`           |
| Workflows      | Read and write | Only to commit under `.github/workflows/`          |
| Administration | Read and write | Only `archive_repository` / `unarchive_repository` |

**Vercel.** Create a token at [vercel.com/account/settings/tokens](https://vercel.com/account/settings/tokens), scoped to the team to manage, and save it as `VERCEL_TOKEN`. Optionally set `VERCEL_TEAM_ID` (`team_...`, from **Team → Settings → General**) as the default team.

**Search Console and Colab.**

1. In a Google Cloud project, enable the [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) and the [Colab API](https://console.cloud.google.com/apis/library/colaboratory.googleapis.com) (`colaboratory.googleapis.com`).
2. In [Google Auth Platform](https://console.cloud.google.com/auth/overview): set **Branding** with your own name, choose **External** under **Audience** and press **Publish app** (in **Testing**, refresh tokens expire after 7 days), and add the scopes below under **Data access**.
3. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Web application** client with the redirect URI `https://developers.google.com/oauthplayground`. Save its ID and secret as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), open the gear menu, tick **Use your own OAuth credentials** and enter the client. In **Step 1**, type the scopes separated by spaces and press **Authorize APIs**:
    - `https://www.googleapis.com/auth/webmasters.readonly` for Search Console
    - `https://www.googleapis.com/auth/colaboratory` for Colab
5. Sign in as the account that owns your properties. In **Step 2**, press **Exchange authorization code for tokens** and save the **Refresh token** as `GOOGLE_REFRESH_TOKEN`. You can remove the Playground redirect URI afterwards.
6. For Colab, set `COLAB_QUOTA_PROJECT` to the project ID. Set `COLAB_CLIENT_ID`, `COLAB_CLIENT_SECRET` and `COLAB_REFRESH_TOKEN` only if Colab should use a different client or token.

Your own account works with an unverified app (Google shows a warning you can click past). If Google later refuses the refresh token, repeat steps 4 and 5.

### 5. Clerk: sign-in and billing

**a. Application and keys.** Create an application at [dashboard.clerk.com](https://dashboard.clerk.com) with your own name. Email plus GitHub and Google sign-in works well. From **Configure → API keys**, set:

- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (switches Clerk on)
- `CLERK_SECRET_KEY`
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in` and `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`

**b. Billing.** In **Billing → Settings**, turn on Billing with plans **for users** (the server checks each user's own subscription, not an organization's). Then create:

1. Four **features** with exactly these keys:

    | Feature key      | Unlocks              |
    | ---------------- | -------------------- |
    | `github`         | GitHub tools         |
    | `vercel`         | Vercel tools         |
    | `search_console` | Search Console tools |
    | `colab`          | Colab tools          |

2. One **plan for users** that includes all four. Price, period and trial are yours to choose. You can split services into separate plans later without changing code.

`/pricing` shows the plans with Clerk's `<PricingTable />`, and the **Billing** tab on `/account` lets subscribers change or cancel. The development instance charges through Clerk's test gateway (Stripe test cards).

**c. GitHub social connection.** In **Configure → SSO connections → GitHub**, turn on **Use custom credentials** (Clerk's shared credentials can't ask for extra scopes) and copy the callback URL. Create a [GitHub OAuth App](https://github.com/settings/applications/new) with your domain as the homepage and that callback URL, generate a client secret, and paste the client ID and secret into Clerk. Leave Clerk's default scopes: `/connections` asks for `repo` when a subscriber connects GitHub. A GitHub OAuth App takes one callback URL, so use one app per Clerk instance.

**d. Google social connection.** In **Configure → SSO connections → Google**, turn on **Use custom credentials** and copy the redirect URI. Then, in a Google Cloud project:

1. Enable the **Search Console API** and the **Colab API**. Subscribers' calls are billed to the project that owns this OAuth client, so both APIs must be on here.
2. Create a **Web application** client with Clerk's redirect URI, and paste its ID and secret into Clerk.
3. Under **Data access**, add `webmasters.readonly` and `colaboratory`.
4. Under **Audience**, publish the app and submit it for [OAuth verification](https://support.google.com/cloud/answer/13463073): branding, a privacy policy on your domain, a reason for each scope and usually a demo video. These scopes are sensitive or restricted, so **until Google approves, only the test users listed under Audience can grant them**, and while the app is in **Testing** their grants expire after 7 days.

**e. Production instance.** Create Clerk's production instance on your own domain (`*.vercel.app` isn't allowed; if another Clerk app already uses your apex domain, use a subdomain such as `mcp.example.com`). Add the CNAME records Clerk lists (typically `clerk`, `accounts`, `clkmail` and two DKIM records) and wait until Clerk shows them verified. Then, in the production instance:

- recreate the four features and the plan, and connect **Stripe** under **Billing → Settings → Payment gateway**;
- set up both SSO connections again (a second GitHub OAuth App, and Clerk's production redirect URI on the Google client);
- put the `pk_live_...` and `sk_live_...` keys in Vercel's **Production** environment, and keep the test keys for **Preview**.

### 6. Neon: Vercel token storage

Only needed for subscribers' Vercel tools.

1. Create a Neon project, or add Neon from the Vercel Marketplace, which sets `DATABASE_URL` for you. Otherwise copy the connection string into `DATABASE_URL`.
2. Run `db/migrations/001_vercel_tokens.sql` in Neon's SQL editor, or skip it: the server creates the table on first use.
3. Generate the encryption key and save it as `TOKEN_ENCRYPTION_KEY` (64 hex characters, or 32 bytes as base64):

    ```bash
    openssl rand -hex 32
    ```

    Changing this key makes every stored token unreadable, and subscribers have to paste theirs again.

Without both variables, the Vercel form answers "Vercel tokens aren't set up on this server."

### 7. Sentry (optional)

Create a Node.js or Next.js project in Sentry and set `SENTRY_DSN`. Every handler is wrapped in `withSentry` (`lib/sentry.ts`): a trace per request, an `mcp.tool` span per tool call, uncaught errors and failed tool calls reported with the tool name, a log per failed call, and a flush before the function returns. Data collection is off, as [Security model](#security-model) describes.

### 8. Redeploy and check

```bash
curl -s https://<your-domain>/.well-known/oauth-protected-resource
```

`resource` should be `https://<your-domain>/api/mcp`, and a `POST` to `/api/mcp` without a token should return 401 with a `WWW-Authenticate` header.

## Environment variables

Never commit values. [`.env.example`](.env.example) has the same list in the same groups.

| Variable                                                        | Group   | Required                           | Notes                                                                                                         |
| --------------------------------------------------------------- | ------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `MCP_AUTH_TOKEN`                                                | Owner   | Yes                                | Owner passphrase and token-signing key (`openssl rand -hex 32`). Also works as a raw bearer token for scripts |
| `GITHUB_TOKEN`                                                  | Owner   | For owner GitHub tools             | Fine-grained token, permissions above                                                                         |
| `VERCEL_TOKEN`                                                  | Owner   | For owner Vercel tools             | Scope it to one team                                                                                          |
| `VERCEL_TEAM_ID`                                                | Owner   | No                                 | Default team, `team_...`                                                                                      |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                      | Owner   | For owner Search Console and Colab | The client that issued the refresh token                                                                      |
| `GOOGLE_REFRESH_TOKEN`                                          | Owner   | For owner Search Console and Colab | `webmasters.readonly`, plus `colaboratory` for Colab                                                          |
| `COLAB_QUOTA_PROJECT`                                           | Owner   | For owner Colab                    | Project with the Colab API on; sent as `x-goog-user-project`                                                  |
| `COLAB_CLIENT_ID`, `COLAB_CLIENT_SECRET`, `COLAB_REFRESH_TOKEN` | Owner   | No                                 | Override the `GOOGLE_*` values for Colab                                                                      |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`                             | Clerk   | For subscribers                    | Switches Clerk on. Built into the pages: redeploy after changing it                                           |
| `CLERK_SECRET_KEY`                                              | Clerk   | With the publishable key           | Billing checks and subscribers' OAuth tokens                                                                  |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`                                 | Clerk   | Recommended                        | `/sign-in`                                                                                                    |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`                                 | Clerk   | Recommended                        | `/sign-up`                                                                                                    |
| `DATABASE_URL`                                                  | Storage | For subscriber Vercel tools        | Neon connection string                                                                                        |
| `TOKEN_ENCRYPTION_KEY`                                          | Storage | For subscriber Vercel tools        | 32 bytes: 64 hex characters or base64                                                                         |
| `SENTRY_DSN`                                                    | Sentry  | No                                 | Nothing is sent when unset                                                                                    |
| `SENTRY_ENVIRONMENT`                                            | Sentry  | No                                 | Defaults to `VERCEL_ENV`                                                                                      |
| `SENTRY_TRACES_SAMPLE_RATE`                                     | Sentry  | No                                 | `0` to `1`, default `1.0`                                                                                     |

Vercel sets `VERCEL_ENV` and `VERCEL_GIT_COMMIT_SHA` itself. The GitHub Actions secrets are in [CI](#ci-and-the-sentry-auto-fix-pipeline).

## Connecting a client

Add the MCP URL as a custom connector:

```
https://<your-domain>/api/mcp
```

The bare domain is the website, not the endpoint: the app signs in but then says "Couldn't finish connecting".

- **Claude:** **Settings → Connectors** (shown as **Plugins** or **Connections** in some apps) → **Add custom connector** → paste the URL → **Connect**.
- **Gemini:** **Connectors → Add custom connector**.
- **Others:** add a remote MCP server with OAuth sign-in.

The approval page opens. The owner types `MCP_AUTH_TOKEN` and presses **Approve & Connect**. A subscriber signs in if needed and presses **Approve as &lt;email&gt;**, which appears once their plan includes at least one service. Any number of apps can be connected at once. Connector lists show the site's favicon (`app/icon.svg`, `app/favicon.ico`), so a rebranded copy shows its own icon.

## Development

```bash
bun install
cp .env.example .env.local   # leave Clerk empty to run without it
bun run dev                  # http://localhost:3000
bun run build                # what Vercel runs
bun run test
bun run test:coverage        # fails below the thresholds in vitest.config.ts
bun run typecheck            # app and scripts
bun run lint                 # Biome: format, lint, organize imports (writes fixes)
```

Icons come from one geometry: `python3 scripts/generate-icons.py` (needs Pillow) writes `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png` and `public/icon-*.png`.

## CI and the Sentry auto-fix pipeline

Every pull request runs:

| Check            | Workflow        | What it does                                                                   |
| ---------------- | --------------- | ------------------------------------------------------------------------------ |
| Unit tests       | `tests.yml`     | `bun run test`                                                                 |
| Coverage         | `tests.yml`     | `bun run test:coverage`                                                        |
| Next.js build    | `build.yml`     | `bun run build` without Clerk keys, like a fresh fork                          |
| Type check       | `typecheck.yml` | `bun run typecheck`                                                            |
| Biome            | `biome.yml`     | Applies Biome fixes, pushes them to the PR branch, then fails on anything left |
| Dependency audit | `audit.yml`     | `bun audit`, failing on high or critical advisories (also weekly)              |

**Auto-fix (optional).** New production errors in Sentry become GitHub issues that Claude fixes. To turn it on, install the [Claude GitHub App](https://github.com/apps/claude), tick **Allow GitHub Actions to create and approve pull requests** under **Settings → Actions → General**, and add these repository secrets:

| Secret                    | Purpose                                                                |
| ------------------------- | ---------------------------------------------------------------------- |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude token (`claude setup-token`) for `claude.yml`                   |
| `SENTRY_READ_TOKEN`       | Read-only Sentry token for polling and context                         |
| `SENTRY_WRITE_TOKEN`      | Sentry token with **Issue & Event: Read & Write** for resolving issues |

Optional repository variables: `SENTRY_ORG` and `SENTRY_PROJECT` (the defaults are this deployment's), and `SENTRY_API_URL` (default `https://sentry.io/api/0`).

- **`sentry-poll.yml`** runs hourly (with backup slots, since GitHub drops scheduled runs) and 5 minutes after each Production deploy. It opens one issue per unresolved production error, labeled `claude` and `bug` and assigned to the owner, starts `claude.yml` on it, and resolves Sentry issues whose GitHub issue is closed.
- **`claude.yml`** fixes the issue on `claude/issue-<number>` with verified commits and opens a draft PR, or explains why there is nothing to fix and closes the issue. Besides the poll, a `claude` label starts it only when the account in `OWNER_LOGIN` adds it; anyone else's label is removed. `@claude` comments start follow-ups for the owner, members and collaborators. Without `CLAUDE_CODE_OAUTH_TOKEN` it skips Claude and passes.
- **`sentry-resolve.yml`** resolves the Sentry issue when its GitHub issue closes, with a note linking the two.

A failed run shows the API error on its summary page. Sentry `401 Invalid token` means the saved token isn't recognized (make a new one); `403` means it lacks a permission.

## Troubleshooting

| What you see                                           | Cause and fix                                                                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Couldn't finish connecting" right after approving     | The connector URL lacks `/api/mcp`. Add it again with the full URL.                                                                                  |
| "Invalid passphrase"                                   | Type `MCP_AUTH_TOKEN` exactly; redeploy if you just changed it.                                                                                      |
| Every app signed out at once                           | `MCP_AUTH_TOKEN` changed. Reconnect each app.                                                                                                        |
| No sign-in, pricing table or connection buttons        | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` isn't set for this environment, or was set after the last build. Set it and redeploy.                            |
| Signed in, but no **Approve as** button                | The plan includes none of the four features. Check the feature keys and the plan in the same Clerk instance (development or production) as the keys. |
| A tool says the plan doesn't include a service         | That service's feature isn't on the plan. Plan changes can take up to 5 minutes to show.                                                             |
| 403 "subscription is not active"                       | The plan ended or includes nothing. Subscribe again on `/pricing`.                                                                                   |
| "Connect GitHub (or Google) on /connections first"     | The account isn't connected, or was connected without the scope. Connect or reconnect it on `/connections`.                                          |
| Google shows "Access blocked"                          | The Google app isn't verified for these scopes yet. Add the person as a test user, or finish verification.                                           |
| A subscriber's Google connection stops every 7 days    | The Google app is in **Testing**. Publish it and get it verified.                                                                                    |
| Colab returns 403 for a subscriber                     | The Colab API isn't enabled in the project that owns Clerk's Google client.                                                                          |
| "Vercel tokens aren't set up on this server"           | `DATABASE_URL` or `TOKEN_ENCRYPTION_KEY` is missing, or the key is the wrong length.                                                                 |
| "The stored Vercel token could not be decrypted"       | `TOKEN_ENCRYPTION_KEY` changed. The subscriber saves the token again.                                                                                |
| "Vercel refused this token"                            | Copied incompletely, expired or revoked. Make a new token.                                                                                           |
| `archive_repository` returns 403                       | Owner: `GITHUB_TOKEN` lacks Administration write. Subscriber: not an admin of that repository.                                                       |
| Owner Search Console: Google refused the refresh token | Make a new one in the Playground. If it happens weekly, publish the consent screen.                                                                  |
| Checkout fails in production                           | Stripe isn't connected to the production Clerk instance.                                                                                             |

## License and branding

[MIT plus a branding condition](LICENSE): anyone may use, change and deploy the code, but the Patmac names, icons and domains (patmac.ca, patmac.org) are not licensed. Rename and rebrand before you deploy or publish a copy, as [TRADEMARKS.md](TRADEMARKS.md) explains.
