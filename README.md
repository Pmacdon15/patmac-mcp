# Patmac MCP

One remote MCP URL that lets an AI app work in GitHub, Vercel, Google Search Console, Google Colab and Clerk, acting as the person who connected it and with only the access each service needs.

- Website: https://mcp.patmac.ca
- MCP URL: **`https://mcp.patmac.ca/api/mcp`** (the `/api/mcp` part matters)

Works with any client that supports remote MCP servers with OAuth: Claude, Gemini, Muse, ChatGPT, MCP Inspector and others.

> **Running your own copy?** The code is free under the [license](LICENSE) (MIT plus a branding condition). Rename and rebrand before you deploy: the Patmac name, icons and domains are not included. [TRADEMARKS.md](TRADEMARKS.md) lists what to change, and [Self-hosting](#self-hosting) walks through the rest.

## Contents

- [How it works](#how-it-works)
- [Services and tools](#services-and-tools)
- [Connecting your accounts](#connecting-your-accounts)
- [Security model](#security-model)
- [Architecture](#architecture)
- [Self-hosting](#self-hosting)
- [Migrating from the passphrase version](#migrating-from-the-passphrase-version)
- [Environment variables](#environment-variables)
- [Connecting a client](#connecting-a-client)
- [Development](#development)
- [CI and the Sentry auto-fix pipeline](#ci-and-the-sentry-auto-fix-pipeline)
- [Troubleshooting](#troubleshooting)
- [License and branding](#license-and-branding)

## How it works

There is one way in, and it is the same for everyone, including whoever deployed the server:

1. **Sign up** on the website. Sign-in is [Clerk](https://clerk.com).
2. **Get the plan** on `/pricing`. Each service is its own Clerk Billing feature, and the feature key is the service id: `github`, `vercel`, `search_console`, `colab`, `clerk`. Today there is one plan and it includes all five. Prices are set in Clerk and `/pricing` shows them with Clerk's pricing table, so no price lives in this repository.
3. **Connect your own accounts** on `/connections`: GitHub and Google through Clerk, a Vercel token you paste, and, when the Clerk tools are on, a Clerk Platform API key you paste.
4. **Add the MCP URL** to your AI app and press **Approve as &lt;email&gt;** on the page that opens.

Every tool call runs with the caller's own connected account. The server keeps no GitHub, Google, Vercel or Clerk Platform credentials of its own, and nothing in its environment grants access to a service.

Clerk switches on only when both `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` are set. Until then the website still builds and serves its pages, but the approval page says sign-in isn't set up yet and no app can connect.

## Services and tools

Each service's tools need its feature on your plan and its account connected on `/connections`. A tool whose account isn't connected answers with a message saying what to connect, and the other tools keep working.

### GitHub (feature `github`)

| Tool                   | What it does                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `commit_signed_files`  | Creates a GitHub-signed (**Verified**) commit with GraphQL `createCommitOnBranch`. Returns `{ oid, url, signature }`. |
| `get_branch_head`      | Latest commit SHA, message and date of a branch.                                                                      |
| `archive_repository`   | Archives a repository. `confirm` must be exactly `owner/repo`. Returns `{ repository, url, archived, changed }`.      |
| `unarchive_repository` | Reverses `archive_repository`, with the same arguments.                                                               |

Uses your GitHub account with the `repo` scope. Archiving also needs admin on the repository. Committing under `.github/workflows/` needs GitHub's `workflow` scope, which isn't asked for.

### Vercel (feature `vercel`)

| Group                                                    | Tools                                                                                                                      |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Projects                                                 | `vercel_list_projects`, `vercel_get_project`, `vercel_create_project`, `vercel_edit_project`                               |
| Environment variables (values never decrypted or echoed) | `vercel_list_env_vars`, `vercel_add_env_var`, `vercel_edit_env_var`, `vercel_delete_env_var`                               |
| Project domains                                          | `vercel_list_project_domains`, `vercel_add_project_domain`, `vercel_remove_project_domain`, `vercel_verify_project_domain` |
| Domains and DNS                                          | `vercel_list_domains`, `vercel_list_dns_records`, `vercel_create_dns_record`, `vercel_delete_dns_record`                   |
| Deployments                                              | `vercel_list_deployments`, `vercel_get_deployment`, `vercel_trigger_redeploy`, `vercel_get_deployment_logs`                |
| Code vs env vars                                         | `vercel_env_diff`, `vercel_env_delete_unused`                                                                              |
| Secrets                                                  | `vercel_generate_secret`                                                                                                   |

Uses the token you saved on `/connections` and the team saved with it.

- **`vercel_env_diff`** compares the environment variable names a GitHub repository's code reads with the names set on a Vercel project, and lists the ones **missing** from Vercel and the ones **unused** by the code. It reads the repository through your connected GitHub account, so it also needs the `github` feature and GitHub connected. It compares names only; no value is read.
- **`vercel_env_delete_unused`** deletes unused variables, but only the keys you confirm after reviewing the diff.
- **`vercel_generate_secret`** makes a random secret on the server (for `AUTH_SECRET`, `CRON_SECRET`, a webhook signing key and the like) and saves it straight into the project as a **Sensitive** variable. The value is never shown, to the AI app or to you, and can't be read back from Vercel. It refuses `NEXT_PUBLIC_` names and won't overwrite an existing key unless asked.

**What the env diff can't see.** It searches the code's text for references such as `process.env.NAME` and `process.env['NAME']`, so treat "unused" as "not found in the code", not as proof:

- names built at run time (`process.env[name]`) aren't found;
- variables a library or the platform reads by itself (for example `CLERK_SECRET_KEY` read inside Clerk's SDK, `DATABASE_URL` read by an ORM config, or Vercel's own `VERCEL_*` system variables) can show as unused;
- code in other repositories, build scripts, CI workflows or files the search skips can use a variable this repository doesn't mention;
- very large repositories may be searched only in part.

Check the unused list before deleting anything, and redeploy after a change, since Vercel applies env changes only to new deployments.

### Clerk (feature `clerk`)

Sets up your own Clerk applications' keys and production instances without a key ever passing through the chat.

> **Off by default.** The whole Clerk service is behind the `clerk-tools` [feature flag](#feature-flags), which ships off for everyone because Clerk's Platform API keys aren't generally available yet. While it is off, these four tools are neither listed nor callable, the `clerk` Billing feature is ignored, and the Clerk key form and the Clerk tools' mentions on the website are hidden. The Vercel tools, `vercel_env_diff`, `vercel_env_delete_unused` and `vercel_generate_secret` included, don't depend on it.

| Tool                            | What it does                                                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clerk_list_applications`       | Your Clerk applications and their development and production instances. Secret keys are never returned.                                                                                                                          |
| `clerk_sync_keys_to_vercel`     | Copies an application's publishable and secret keys into a Vercel project's environment variables, server-side: development keys go to Preview and Development, live keys to Production. Answers with the variable names it set. |
| `clerk_setup_production`        | Creates the application's production instance on your domain, adds Clerk's DNS records to that domain when Vercel manages its DNS, copies the live keys into the Vercel project and starts Clerk's domain verification.          |
| `clerk_check_production_domain` | Checks the production domain's DNS and SSL verification again and says what is still pending.                                                                                                                                    |

Uses the Clerk Platform API key you saved on `/connections`, and the Vercel token saved there too, since the keys and DNS records go into your Vercel account. Clerk's Platform API is in beta, so your workspace may need access to it first.

### Google Search Console (feature `search_console`, read-only)

| Tool                              | What it does                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_console_list_sites`       | Every property the account can see, with its exact `siteUrl`.                                                                                             |
| `search_console_search_analytics` | Clicks, impressions, CTR and position by query, page, date, country, device or search appearance, with filters. Defaults to the 28 days ending yesterday. |
| `search_console_inspect_url`      | Index status, coverage, last crawl and canonical for one URL.                                                                                             |
| `search_console_list_sitemaps`    | Submitted sitemaps with their errors and warnings.                                                                                                        |

Uses your Google account with `webmasters.readonly`.

### Google Colab (feature `colab`)

Wraps Google's Colab MCP API (`colaboratory.googleapis.com/mcp`): `colab_get_subscription`, `colab_list_runtime_specs`, `colab_list_runtimes`, `colab_get_runtime`, `colab_create_runtime`, `colab_delete_runtime`, `colab_list_sessions`, `colab_create_session`, `colab_delete_session`, `colab_execute_code`.

Uses your Google account with `colaboratory`.

## Connecting your accounts

Everything happens on **`/connections`**, once your plan includes the service.

| Service        | How it connects                         | Access asked for                                                    | Stored where                     |
| -------------- | --------------------------------------- | ------------------------------------------------------------------- | -------------------------------- |
| GitHub         | Clerk social connection (GitHub)        | `repo`                                                              | Clerk holds the OAuth token      |
| Search Console | Clerk social connection (Google)        | `https://www.googleapis.com/auth/webmasters.readonly`               | Clerk holds the OAuth token      |
| Colab          | The same Google connection              | `https://www.googleapis.com/auth/colaboratory`                      | Clerk holds the OAuth token      |
| Vercel         | A token you create and paste            | Whatever the token allows; the page asks for one team and an expiry | Neon, encrypted with AES-256-GCM |
| Clerk          | A Platform API key you create and paste | Whatever the key allows in your Clerk workspace                     | Neon, encrypted with AES-256-GCM |

- **GitHub and Google.** The page asks Clerk for a scope only when you connect that service (`createExternalAccount` or `reauthorize` with `additionalScopes`). Search Console and Colab share one Google account, and connecting one keeps the other's scope. At call time the server reads the token from Clerk (`getUserOauthAccessToken`) and skips any token without the scope.
- **Vercel.** Vercel has no OAuth flow for this, so you make a token at [vercel.com/account/settings/tokens](https://vercel.com/account/settings/tokens), ideally scoped to one team with an expiry, and paste it with an optional team ID (`team_...`). The server checks it with Vercel (`/v2/user`, the team if given, and the token's own expiry when Vercel reports one), encrypts it and stores it in the `vercel_tokens` table. Only the Vercel username, team and dates are ever shown back. A token past its expiry is not used.
- **Clerk.** In the [Clerk dashboard](https://dashboard.clerk.com), open your workspace settings and create a Platform API key, then paste it. The server checks it with Clerk (`GET /v1/platform/me`), encrypts it with the same key and format as Vercel tokens and stores it in the `clerk_platform_keys` table. Only the workspace ID it acts for and the save date are shown back. The Clerk tools also use your saved Vercel token.
- **Disconnecting.** Each service has a disconnect button. For GitHub and Google it removes the account from Clerk; for Vercel and Clerk it deletes the stored token or key. You can also revoke access on GitHub, Google, Vercel or Clerk directly.

## Security model

- **No shared credentials.** The server reads no GitHub, Google, Vercel or Clerk Platform credentials from its environment. (Its own `CLERK_SECRET_KEY` runs sign-in and billing for this site only; the Clerk tools never use it.) Every call uses the caller's own connected account; if it isn't connected, the tool says so and stops. One person's access is never used for another.
- **One way in.** Every app is approved by a signed-in Clerk user on the approval page. There is no passphrase and no raw bearer token. `MCP_AUTH_TOKEN` only signs the OAuth codes and tokens the server issues; nobody types it and it unlocks nothing by itself.
- **The plan is checked on every request.** The approval page reads features from the live Clerk session. After that, every MCP request and every refresh-token exchange asks Clerk Billing which features the plan includes, cached per user for 5 minutes (30 seconds when nothing is unlocked). A cancelled plan keeps working until the end of its paid period; then requests get a 403 that points to `/pricing`. Lookups fail closed: no Clerk key, no subscription or a Clerk error means nothing is unlocked.
- **Tools are filtered per service.** `tools/list` returns only the unlocked services' tools, and `tools/call` refuses a locked one.
- **Minimal scopes.** GitHub `repo`; Google `webmasters.readonly` and `colaboratory`; Vercel and Clerk whatever the pasted token or key allows. Each scope is asked for only when its service is connected.
- **Stored secrets are encrypted.** Vercel tokens and Clerk Platform API keys are sealed with AES-256-GCM under `TOKEN_ENCRYPTION_KEY`. GitHub and Google tokens stay in Clerk and are never stored here.
- **No tool returns a secret.** Secret values move only between services, on the server: `clerk_sync_keys_to_vercel` and `clerk_setup_production` read Clerk secret keys and write them into Vercel, and `vercel_generate_secret` writes a value it made. Their results name the variables, never the values, and errors are redacted. The environment variable tools never decrypt values, and `vercel_env_diff` compares names only.
- **Nothing sensitive is logged.** Sentry gets no headers, cookies, query strings, bodies, MCP inputs or outputs, or stack-frame variables.
- **Apps never see account tokens.** They hold only this server's own signed OAuth tokens.

## Architecture

```
 AI app ──OAuth 2.1 + PKCE──▶ /api/oauth/*   register · authorize · token
   │                              │
   │ Bearer token                 └─ approval page: "Approve as <email>"
   ▼                                 (Clerk session + plan features)
 /api/mcp ──▶ server/mcp.ts
   │
   └─ Clerk user ──▶ Clerk Billing features (cached)
                     ├─ GitHub / Google tokens ◀── Clerk external accounts
                     └─ Vercel token, Clerk Platform key ◀── Neon (AES-256-GCM)
                                │
                                ▼
                     GitHub · Vercel · Search Console · Colab · Clerk

 Website, static shells: /  /pricing  /connections  /account  /sign-in  /sign-up
```

- **Next.js 16 with Cache Components.** Pages are non-async static shells; the signed-in parts (plan badges, connection status) stream into `Suspense` holes. Tailwind CSS 4, React 19, Zod 4, Biome.
- **Route handlers wrap plain handlers.** The MCP and OAuth endpoints in `server/` are Node-style `(req, res)` handlers. `app/api/**/route.ts` serves them through `lib/route-adapter.ts`, so they stay easy to test.
- **OAuth 2.1 authorization server.** Discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` (rewrites in `next.config.ts`), dynamic client registration, authorization code with PKCE (`S256`) and refresh tokens.
- **Stateless tokens.** Codes and tokens are HMAC-signed with `MCP_AUTH_TOKEN`; no session is stored. Access tokens last 1 day, refresh tokens 1 year, and every token carries the Clerk user id it was approved for. Changing `MCP_AUTH_TOKEN` signs out every app.
- **Clerk middleware.** `proxy.ts` (the Next.js 16 name for middleware) runs Clerk only when it is configured. `/api/mcp` takes bearer tokens and stays out of it.

| Path             | Contents                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`           | Pages, `app/api/**` route handlers, `manifest.ts` and the icons (`icon.svg`, `favicon.ico`, `apple-icon.png`)                                                                                                                                                                                                                                                                                                             |
| `components/`    | Header, footer, pricing and connection widgets; site name and URLs in `site-config.ts`                                                                                                                                                                                                                                                                                                                                    |
| `server/`        | `mcp.ts` (JSON-RPC, per-user plan checks, tool routing) and `oauth/*.ts`                                                                                                                                                                                                                                                                                                                                                  |
| `lib/`           | Tools (`github-repos.ts`, `vercel.ts`, `vercel-secrets.ts`, `search-console.ts`, `colab.ts`, `clerk-platform.ts`), `services.ts` (services, features, scopes), `subscriber.ts` (Billing checks, Clerk tokens), `connections.ts`, `vercel-tokens.ts` (encryption and Neon), `clerk-platform-keys.ts` (Clerk Platform API keys), `clerk-config.ts`, `flags.ts` (feature flags), `oauth.ts`, `sentry.ts`, `route-adapter.ts` |
| `db/migrations/` | `001_vercel_tokens.sql`, `002_clerk_platform_keys.sql`                                                                                                                                                                                                                                                                                                                                                                    |
| `scripts/`       | Sentry auto-fix scripts for GitHub Actions, and `generate-icons.py`                                                                                                                                                                                                                                                                                                                                                       |
| `public/`        | `icon-192.png`, `icon-512.png`                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests/`         | Vitest unit tests                                                                                                                                                                                                                                                                                                                                                                                                         |

## Self-hosting

You need GitHub, [Vercel](https://vercel.com), [Clerk](https://clerk.com), [Neon](https://neon.tech) and [Google Cloud](https://console.cloud.google.com), plus [Stripe](https://stripe.com) for production billing and, optionally, [Sentry](https://sentry.io). Running your own copy doesn't make you a special user: you sign up and connect your accounts like everyone else (step 8).

Add each variable in **Vercel → Project → Settings → Environment Variables** and mark secrets **Sensitive**. Vercel applies changes only to new deployments, and `NEXT_PUBLIC_*` values are built into the pages, so redeploy after changing any of them.

### 1. Fork and rebrand

Fork the repository and rename everything [TRADEMARKS.md](TRADEMARKS.md) lists. This is a condition of the license.

### 2. Deploy on Vercel

Import the repository at [vercel.com/new](https://vercel.com/new). `vercel.json` already sets the framework (`nextjs`), the install command (`bun install --frozen-lockfile`) and the build command (`bun run build`). The first deploy works with no variables: the website loads, and the approval page says sign-in isn't set up yet. Add your own domain under **Settings → Domains**; Clerk production needs one.

### 3. Signing secret

```bash
openssl rand -hex 32
```

Save the value as `MCP_AUTH_TOKEN`. It signs every OAuth code and token the server issues. It is not a password: nobody types it, and it grants no access by itself. Changing it signs out every app.

### 4. Clerk: sign-in, billing and account connections

**a. Application and keys.** Create an application at [dashboard.clerk.com](https://dashboard.clerk.com) with your own name. Email plus GitHub and Google sign-in works well. From **Configure → API keys**, set:

- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` (Clerk switches on only when both are set)
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in` and `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`

**b. Billing.** In **Billing → Settings**, turn on Billing with plans **for users** (the server checks each user's own subscription, not an organization's). Then create:

1. Five **features** with exactly these keys:

    | Feature key      | Unlocks              |
    | ---------------- | -------------------- |
    | `github`         | GitHub tools         |
    | `vercel`         | Vercel tools         |
    | `search_console` | Search Console tools |
    | `colab`          | Colab tools          |
    | `clerk`          | Clerk tools          |

2. One **plan for users** that includes all five. Price, period and trial are yours to choose. You can split services into separate plans later without changing code.

The `clerk` feature does nothing while the `clerk-tools` [feature flag](#feature-flags) is off. Adding it now means the plan is ready when you turn the flag on.

`/pricing` shows the plans with Clerk's `<PricingTable />`, and the **Billing** tab on `/account` lets users change or cancel. The development instance charges through Clerk's test gateway (Stripe test cards).

**c. GitHub social connection.** In **Configure → SSO connections → GitHub**, turn on **Use custom credentials** (Clerk's shared credentials can't ask for extra scopes) and copy the callback URL. Create a [GitHub OAuth App](https://github.com/settings/applications/new) with your domain as the homepage and that callback URL, generate a client secret, and paste the client ID and secret into Clerk. Leave Clerk's default scopes: `/connections` asks for `repo` when someone connects GitHub. A GitHub OAuth App takes one callback URL, so use one app per Clerk instance.

**d. Google social connection.** In **Configure → SSO connections → Google**, turn on **Use custom credentials** and copy the redirect URI. Then, in a Google Cloud project:

1. Enable the [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) and the [Colab API](https://console.cloud.google.com/apis/library/colaboratory.googleapis.com) (`colaboratory.googleapis.com`). Every user's calls are billed to the project that owns this OAuth client, so both APIs must be on here.
2. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), set **Branding** with your own name.
3. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Web application** client with Clerk's redirect URI, and paste its ID and secret into Clerk.
4. Under **Data access**, add `https://www.googleapis.com/auth/webmasters.readonly` and `https://www.googleapis.com/auth/colaboratory`.
5. Under **Audience**, choose **External**, publish the app and submit it for [OAuth verification](https://support.google.com/cloud/answer/13463073): branding, a privacy policy on your domain, a reason for each scope and usually a demo video. These scopes are sensitive or restricted, so **until Google approves, only the test users listed under Audience can grant them** (add yourself), and while the app is in **Testing** their grants expire after 7 days.

**e. Production instance.** Create Clerk's production instance on your own domain (`*.vercel.app` isn't allowed; if another Clerk app already uses your apex domain, use a subdomain such as `mcp.example.com`). Add the CNAME records Clerk lists (typically `clerk`, `accounts`, `clkmail` and two DKIM records) and wait until Clerk shows them verified. Then, in the production instance:

- recreate the five features and the plan, and connect **Stripe** under **Billing → Settings → Payment gateway**;
- set up both SSO connections again (a second GitHub OAuth App, and Clerk's production redirect URI on the Google client);
- put the `pk_live_...` and `sk_live_...` keys in Vercel's **Production** environment, and keep the test keys for **Preview**.

### 5. Neon: Vercel token and Clerk key storage

Needed for the Vercel and Clerk tools.

1. Create a Neon project, or add Neon from the Vercel Marketplace, which sets `DATABASE_URL` for you. Otherwise copy the connection string into `DATABASE_URL`.
2. Run `db/migrations/001_vercel_tokens.sql` and `db/migrations/002_clerk_platform_keys.sql` in Neon's SQL editor, or skip them: the server creates each table on first use. An existing copy upgrading to the Clerk tools only needs `002`.
3. Generate the encryption key and save it as `TOKEN_ENCRYPTION_KEY` (64 hex characters, or 32 bytes as base64):

    ```bash
    openssl rand -hex 32
    ```

    Changing this key makes every stored token and key unreadable, and everyone has to paste theirs again.

Without both variables, the Vercel form answers "Vercel tokens aren't set up on this server." and the Clerk form "Clerk Platform API keys aren't set up on this server."

### 6. Sentry (optional)

Create a Node.js or Next.js project in Sentry and set `SENTRY_DSN`. Every handler is wrapped in `withSentry` (`lib/sentry.ts`): a trace per request, an `mcp.tool` span per tool call, uncaught errors and failed tool calls reported with the tool name, a log per failed call, and a flush before the function returns. Data collection is off, as [Security model](#security-model) describes.

### 7. Redeploy and check

```bash
curl -s https://<your-domain>/.well-known/oauth-protected-resource
```

`resource` should be `https://<your-domain>/api/mcp`, and a `POST` to `/api/mcp` without a token should return 401 with a `WWW-Authenticate` header.

### 8. Sign up and connect, like everyone else

1. Sign up on `/sign-up` with your own account.
2. Give your account the features: subscribe to your plan on `/pricing` (a Stripe test card works in the development instance), or give your user the plan from the Clerk dashboard if your Billing setup allows it.
3. Connect GitHub, Google, Vercel and Clerk on `/connections`.
4. Add the MCP URL to your AI app, as [Connecting a client](#connecting-a-client) describes, and press **Approve as &lt;email&gt;**.

### Feature flags

Flags come from [Vercel Flags](https://vercel.com/docs/flags/vercel-flags) through the [Flags SDK](https://flags-sdk.dev) (`flags` with the `@flags-sdk/vercel` adapter), defined in `lib/flags.ts`. Every flag defaults to off: a flag that doesn't exist yet, a missing OIDC token, a Vercel Flags error or an answer slower than 1.5 seconds all count as off, so nothing turns on by accident.

| Flag          | When it is on                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `clerk-tools` | The four Clerk tools, the `clerk` Billing feature, the Clerk key form on `/connections` and the Clerk tools' mentions on the website |

**Credentials.** Deployments on Vercel authenticate with the project's OIDC token, which Vercel provides by itself (`VERCEL_OIDC_TOKEN`), so there is nothing to set and no `FLAGS` SDK key is needed. For local runs, link the folder to the Vercel project and pull its Development variables, which include a short-lived OIDC token:

```bash
vercel link
vercel env pull .env.development.local   # loaded by `bun run dev`; leaves .env.local alone
```

Without that token every flag is off. The pulled token expires after about 12 hours; pull again when the flags stop answering.

**Creating `clerk-tools`.** In the Vercel dashboard, open the project → **Flags** → create a flag named `clerk-tools`, type **Boolean**, off for **Development**, **Preview** and **Production**. The `vercel flags` CLI can do the same (`vercel flags --help` lists its commands). Creating it is optional, since a missing flag counts as off, but with it in place turning the service on is one switch.

**Turning it on later.** Once Clerk's Platform API keys are available, switch `clerk-tools` on in the project's **Flags** page, for one environment first (Preview, say) if you want to try it there. The server reads flags at run time, so no redeploy is needed; an AI app sees the Clerk tools the next time it lists tools (reconnect it if it doesn't refresh). Subscribers also need the `clerk` feature on their plan and a Clerk Platform API key saved on `/connections`. Switching the flag off again hides everything once more; saved keys stay stored until their owners disconnect them.

## Migrating from the passphrase version

Earlier versions had an owner path: the owner approved apps by typing `MCP_AUTH_TOKEN`, could send it as a raw bearer token, and every tool ran on credentials kept in the server's environment. That path is gone.

- **Existing connections stop working.** Apps approved with the passphrase, and scripts that sent `MCP_AUTH_TOKEN` as a bearer token, are refused. Sign up, get the plan and connect your accounts on `/connections` ([step 8](#8-sign-up-and-connect-like-everyone-else)), then reconnect the connector in each AI app (remove it and add the URL again if it doesn't ask) and approve it through Clerk.
- **Keep `MCP_AUTH_TOKEN`.** It is still required, now only as the signing secret. You may replace it with a fresh `openssl rand -hex 32` value; that signs out every app.
- **Delete the old variables.** The server no longer reads `GITHUB_TOKEN`, `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `COLAB_CLIENT_ID`, `COLAB_CLIENT_SECRET`, `COLAB_REFRESH_TOKEN` or `COLAB_QUOTA_PROJECT`. Remove them from Vercel, then revoke the tokens themselves on GitHub, Vercel and Google, since nothing uses them any more. The OAuth Playground redirect URI on the old Google client can go too.

## Environment variables

Never commit values. [`.env.example`](.env.example) has the same list in the same groups.

| Variable                            | Group   | Required                       | Notes                                                                                      |
| ----------------------------------- | ------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| `MCP_AUTH_TOKEN`                    | Signing | Yes                            | Signs OAuth codes and tokens (`openssl rand -hex 32`). Changing it signs out every app     |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk   | Yes                            | Clerk is on only when this and `CLERK_SECRET_KEY` are both set. Redeploy after changing it |
| `CLERK_SECRET_KEY`                  | Clerk   | Yes                            | Billing checks and users' GitHub and Google tokens                                         |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`     | Clerk   | Recommended                    | `/sign-in`                                                                                 |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`     | Clerk   | Recommended                    | `/sign-up`                                                                                 |
| `DATABASE_URL`                      | Storage | For the Vercel and Clerk tools | Neon connection string                                                                     |
| `TOKEN_ENCRYPTION_KEY`              | Storage | For the Vercel and Clerk tools | 32 bytes: 64 hex characters or base64                                                      |
| `SENTRY_DSN`                        | Sentry  | No                             | Nothing is sent when unset                                                                 |
| `SENTRY_ENVIRONMENT`                | Sentry  | No                             | Defaults to `VERCEL_ENV`                                                                   |
| `SENTRY_TRACES_SAMPLE_RATE`         | Sentry  | No                             | `0` to `1`, default `1.0`                                                                  |

Vercel sets `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA` and `VERCEL_OIDC_TOKEN` itself; the OIDC token is what the [feature flags](#feature-flags) authenticate with, so there is nothing to set for them (locally, `vercel env pull` writes it). The GitHub Actions secrets are in [CI](#ci-and-the-sentry-auto-fix-pipeline). No service credential (GitHub, Vercel, Google or Clerk Platform token) belongs in the environment: each user connects their own.

## Connecting a client

Add the MCP URL as a custom connector:

```
https://<your-domain>/api/mcp
```

The bare domain is the website, not the endpoint: the app signs in but then says "Couldn't finish connecting".

- **Claude:** **Settings → Connectors** (shown as **Plugins** or **Connections** in some apps) → **Add custom connector** → paste the URL → **Connect**.
- **Gemini:** **Connectors → Add custom connector**.
- **Others:** add a remote MCP server with OAuth sign-in.

The approval page opens:

- **Signed out:** a link to sign in.
- **Signed in, plan includes no service:** a link to `/pricing`.
- **Signed in with at least one service:** **Approve as &lt;email&gt;**. Press it and the app is connected.
- **Clerk not configured:** a note that sign-in isn't set up yet.

Any number of apps can be connected at once. Connector lists show the site's favicon (`app/icon.svg`, `app/favicon.ico`), so a rebranded copy shows its own icon.

## Development

```bash
bun install
cp .env.example .env.local   # approving an app needs the Clerk keys
vercel link && vercel env pull .env.development.local   # optional: OIDC token for feature flags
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

- **`sentry-poll.yml`** runs hourly (with backup slots, since GitHub drops scheduled runs) and 5 minutes after each Production deploy. It opens one issue per unresolved production error, labeled `claude` and `bug` and assigned to the repository owner, starts `claude.yml` on it, and resolves Sentry issues whose GitHub issue is closed.
- **`claude.yml`** fixes the issue on `claude/issue-<number>` with verified commits and opens a draft PR, or explains why there is nothing to fix and closes the issue. Besides the poll, a `claude` label starts it only when the account in `OWNER_LOGIN` adds it; anyone else's label is removed. `@claude` comments start follow-ups for the repository owner, members and collaborators. Without `CLAUDE_CODE_OAUTH_TOKEN` it skips Claude and passes.
- **`sentry-resolve.yml`** resolves the Sentry issue when its GitHub issue closes, with a note linking the two.

A failed run shows the API error on its summary page. Sentry `401 Invalid token` means the saved token isn't recognized (make a new one); `403` means it lacks a permission.

## Troubleshooting

| What you see                                               | Cause and fix                                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Couldn't finish connecting" right after approving         | The connector URL lacks `/api/mcp`. Add it again with the full URL.                                                                                  |
| The approval page says sign-in isn't set up yet            | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` or `CLERK_SECRET_KEY` isn't set for this environment, or was set after the last build. Set both and redeploy.    |
| A connector that used the passphrase stopped working       | The passphrase path was removed. See [Migrating from the passphrase version](#migrating-from-the-passphrase-version) and reconnect through Clerk.    |
| Every app signed out at once                               | `MCP_AUTH_TOKEN` changed. Reconnect each app.                                                                                                        |
| No sign-in, pricing table or connection buttons            | Clerk isn't configured for this environment. Set both Clerk keys and redeploy.                                                                       |
| Signed in, but the approval page points to `/pricing`      | The plan includes none of the five features. Check the feature keys and the plan in the same Clerk instance (development or production) as the keys. |
| A tool says the plan doesn't include a service             | That service's feature isn't on the plan. Plan changes can take up to 5 minutes to show.                                                             |
| 403 "subscription is not active"                           | The plan ended or includes nothing. Subscribe again on `/pricing`.                                                                                   |
| "Connect GitHub (or Google) on /connections first"         | The account isn't connected, or was connected without the scope. Connect or reconnect it on `/connections`.                                          |
| Google shows "Access blocked"                              | The Google app isn't verified for these scopes yet. Add the person as a test user, or finish verification.                                           |
| A Google connection stops every 7 days                     | The Google app is in **Testing**. Publish it and get it verified.                                                                                    |
| Colab returns 403                                          | The Colab API isn't enabled in the project that owns Clerk's Google client.                                                                          |
| "Vercel tokens aren't set up on this server"               | `DATABASE_URL` or `TOKEN_ENCRYPTION_KEY` is missing, or the key is the wrong length.                                                                 |
| "The stored Vercel token could not be decrypted"           | `TOKEN_ENCRYPTION_KEY` changed. Save the token again on `/connections`.                                                                              |
| "Vercel refused this token"                                | Copied incompletely, expired or revoked. Make a new token.                                                                                           |
| "Clerk Platform API keys aren't set up on this server"     | `DATABASE_URL` or `TOKEN_ENCRYPTION_KEY` is missing, or the key is the wrong length.                                                                 |
| "Clerk refused this key"                                   | Copied incompletely or revoked, or your workspace doesn't have Platform API access yet. Make a new key in your Clerk workspace settings.             |
| "The stored Clerk Platform API key could not be decrypted" | `TOKEN_ENCRYPTION_KEY` changed. Save the key again on `/connections`.                                                                                |
| No Clerk tools, Clerk key form or Clerk feature effect     | The `clerk-tools` [feature flag](#feature-flags) is off (the default), missing, or unreadable (locally: no OIDC token, so run `vercel env pull`).    |
| `archive_repository` returns 403                           | Your GitHub account isn't an admin of that repository.                                                                                               |
| Checkout fails in production                               | Stripe isn't connected to the production Clerk instance.                                                                                             |

## License and branding

[MIT plus a branding condition](LICENSE): anyone may use, change and deploy the code, but the Patmac names, icons and domains (patmac.ca, patmac.org) are not licensed. Rename and rebrand before you deploy or publish a copy, as [TRADEMARKS.md](TRADEMARKS.md) explains.
