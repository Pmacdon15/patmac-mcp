# Patmac MCP

A small, self-hosted [MCP](https://modelcontextprotocol.io) server that runs on Vercel and lets an AI app (Claude, Gemini, Muse or any client that supports remote MCP servers with OAuth) work with GitHub, Vercel and Google accounts:

- **GitHub:** make GitHub-signed (**Verified**) commits, read a branch's latest commit, and archive or unarchive repositories.
- **Google Search Console:** read search performance, URL inspection and sitemaps for every property a Google account can see.
- **Vercel** (owner only): manage projects, environment variables, domains, DNS records and deployments.
- **Google Colab** (owner only): create and run Colab runtimes and execute code on them.

It's a Next.js app (Cache Components, Tailwind CSS) with a small website, and there are two ways in:

- **The owner** approves an app with a passphrase (`MCP_AUTH_TOKEN`), and every tool runs with the owner's own tokens from the Vercel environment variables.
- **Paying subscribers** (optional, through [Clerk](https://clerk.com)) sign in on the website, subscribe to a plan that includes the `paid_plan` feature, and connect their **own** GitHub and Google accounts. Their tools run with those accounts only; they never touch the owner's credentials, and the Vercel and Colab tools stay owner-only.

Until Clerk keys are set, Clerk is switched off: the website still works, and the server is a single-owner server exactly as before.

> **Using this code?** It's free for anyone under the [license](LICENSE) (MIT plus a branding condition): rename and rebrand your copy before you deploy it, because the Patmac name, branding and domains are not included. [TRADEMARKS.md](TRADEMARKS.md) lists exactly what to change.

## Contents

- [How it works](#how-it-works)
- [Project layout](#project-layout)
- [Tools](#tools)
- [Setup](#setup)
    1. [Fork and rename](#1-fork-and-rename)
    2. [Deploy on Vercel](#2-deploy-on-vercel)
    3. [Set the sign-in passphrase](#3-set-the-sign-in-passphrase-mcp_auth_token)
    4. [GitHub token](#4-github-token-github_token)
    5. [Vercel token](#5-vercel-token-vercel_token-optional)
    6. [Google Search Console](#6-google-search-console-optional)
    7. [Sentry](#7-sentry-optional)
    8. [Clerk sign-in and billing](#8-clerk-sign-in-and-billing-optional)
    9. [Redeploy](#9-redeploy)
    10. [Connecting a client](#10-connecting-a-client)
- [Setup for AI agents](#setup-for-ai-agents)
- [Environment variable reference](#environment-variable-reference)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License and branding](#license-and-branding)

## How it works

```
                                        ┌─ owner: approves with MCP_AUTH_TOKEN ──▶ owner's tokens (Vercel env vars)
AI app ──(OAuth 2.1 + PKCE)──▶ https://<your-domain>/api/mcp
                                        └─ subscriber: approves signed in with Clerk ──▶ their own GitHub / Google
                                           (plan must include the paid_plan feature)      tokens, read from Clerk

Website (static pages): /  /pricing  /sign-in  /sign-up  /account
```

1. You add `https://<your-domain>/api/mcp` to your AI app as a custom connector.
2. The app finds the sign-in details automatically (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`), registers itself (dynamic client registration) and opens the server's approval page (`/api/oauth/authorize`).
3. On that page:
    - **The owner** types the passphrase (`MCP_AUTH_TOKEN`) and presses **Approve & Connect**.
    - **A subscriber** who is signed in with Clerk and whose plan includes the `paid_plan` feature presses **Approve as &lt;their email&gt;**. Anyone not signed in gets a sign-in link instead.
4. The server gives the app a signed access token (valid 1 day) and refresh token (valid 1 year).
5. Each tool call runs with the right credentials:
    - **Owner:** the tokens stored in the Vercel project's environment variables (`GITHUB_TOKEN`, `VERCEL_TOKEN`, Google and Colab credentials).
    - **Subscriber:** the OAuth tokens Clerk holds for the GitHub and Google accounts they connected, read with the Clerk Backend API (`getUserOauthAccessToken`). The server re-checks that their plan still includes the paid feature (answers cached for up to 5 minutes), so a cancelled plan stops working at the end of its paid period.

    Apps never see any of those tokens.

Sign-in is stateless: tokens are HMAC-signed with `MCP_AUTH_TOKEN` and nothing is stored, so any number of apps can be connected at the same time. Changing `MCP_AUTH_TOKEN` signs every app out, the owner's and every subscriber's.

## Project layout

| Path                  | What's in it                                                                                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/`             | The MCP server (`server/mcp.ts`) and the OAuth endpoints (`server/oauth/*.ts`), written as Node-style `(req, res)` handlers                                                                                                                        |
| `app/api/**/route.ts` | Next.js route handlers that serve those handlers through `lib/route-adapter.ts` (`/api/mcp`, `/api/oauth/*`)                                                                                                                                       |
| `app/`                | The website: home page, `/pricing` (Clerk pricing table), `/sign-in`, `/sign-up` and `/account` (Clerk user profile: connected accounts and billing). Pages are static shells (Cache Components), with the signed-in parts streamed in             |
| `components/`         | Shared page components (header, footer, site URLs in `site-config.ts`)                                                                                                                                                                             |
| `lib/`                | Tool implementations (`github-repos.ts`, `search-console.ts`, `vercel.ts`, `colab.ts`), OAuth helpers (`oauth.ts`), Clerk settings (`clerk-config.ts`), subscriber checks and tokens (`subscriber.ts`), Sentry (`sentry.ts`) and the route adapter |
| `proxy.ts`            | Clerk's middleware (Next.js 16 "proxy"), only active when Clerk is configured. `/api/mcp` takes bearer tokens only and stays out of it                                                                                                             |
| `next.config.ts`      | Cache Components, plus the rewrites for `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`                                                                                                                      |
| `scripts/`            | The Sentry auto-fix scripts run by GitHub Actions                                                                                                                                                                                                  |
| `tests/`              | Vitest unit tests                                                                                                                                                                                                                                  |

## Tools

Which tools a connection gets depends on who approved it:

| Tools                                        | Owner                            | Subscriber                                                       |
| -------------------------------------------- | -------------------------------- | ---------------------------------------------------------------- |
| `commit_signed_files`, `get_branch_head`     | Yes, with `GITHUB_TOKEN`         | Yes, with their own GitHub account connected in Clerk            |
| `archive_repository`, `unarchive_repository` | Yes, with `GITHUB_TOKEN`         | Yes, with their own GitHub account (they need admin on the repo) |
| `search_console_*`                           | Yes, with `GOOGLE_*`             | Yes, with their own Google account connected in Clerk            |
| `vercel_*`                                   | Yes, with `VERCEL_TOKEN`         | No                                                               |
| `colab_*`                                    | Yes, with `COLAB_*` / `GOOGLE_*` | No                                                               |

A subscriber who hasn't connected GitHub or Google yet gets a message telling them to connect it on the `/account` page.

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

### Vercel (owner only)

- **Projects:** `vercel_list_projects`, `vercel_get_project`, `vercel_create_project`, `vercel_edit_project`
- **Environment variables** (values are never decrypted or echoed): `vercel_list_env_vars`, `vercel_add_env_var`, `vercel_edit_env_var`, `vercel_delete_env_var`
- **Project domains:** `vercel_list_project_domains`, `vercel_add_project_domain`, `vercel_remove_project_domain`, `vercel_verify_project_domain`
- **Domains and DNS:** `vercel_list_domains`, `vercel_list_dns_records`, `vercel_create_dns_record`, `vercel_delete_dns_record`
- **Deployments:** `vercel_list_deployments`, `vercel_get_deployment`, `vercel_trigger_redeploy`, `vercel_get_deployment_logs`

### Google Colab (owner only)

Wraps Google's Colab MCP API (`colaboratory.googleapis.com`): `colab_get_subscription`, `colab_list_runtime_specs`, `colab_list_runtimes`, `colab_get_runtime`, `colab_create_runtime`, `colab_delete_runtime`, `colab_list_sessions`, `colab_create_session`, `colab_delete_session`, `colab_execute_code`.

Each group only needs its own credentials. Tools whose credentials aren't set answer with a message naming the missing environment variable (or, for a subscriber, the account to connect), and the others keep working.

## Setup

You need a GitHub account, a free [Vercel](https://vercel.com) account, and, for Search Console, a Google account with access to [Google Cloud](https://console.cloud.google.com). Paid subscriptions also need a [Clerk](https://clerk.com) account and, in production, a [Stripe](https://stripe.com) account.

### 1. Fork and rename

1. Fork or copy this repository into your own GitHub account.
2. Rename and rebrand it as [TRADEMARKS.md](TRADEMARKS.md) describes (name, `package.json`, `SERVER_NAME` in `server/mcp.ts`, the approval page in `server/oauth/authorize.ts`, the site title in `app/layout.tsx`, the URLs in `components/site-config.ts`, the page text and icon in `app/`, `.github/workflows/claude.yml`, the Sentry defaults in `scripts/`). This is a condition of using the code.

### 2. Deploy on Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import your repository.
2. Vercel detects **Next.js**. `vercel.json` already sets the framework, the install command (`bun install --frozen-lockfile`) and the build command (`bun run build`), so there's nothing else to set. `next.config.ts` adds the `/.well-known/...` routes.
3. Deploy. It's fine that tools fail until the environment variables below are set; the website works without any of them.
4. Optional: add your own domain under **Project → Settings → Domains** ([Vercel docs](https://vercel.com/docs/domains)). Otherwise use the `*.vercel.app` address Vercel gives you.

Every variable below goes in **Project → Settings → Environment Variables** ([Vercel docs](https://vercel.com/docs/environment-variables)). Mark secrets as **Sensitive**. Add them to **Production**, plus **Preview** if you want to test preview deployments.

### 3. Set the sign-in passphrase (`MCP_AUTH_TOKEN`)

This is the passphrase you type on the approval page when an app connects, and the key that signs every token. Generate a long random value:

```bash
openssl rand -hex 32
```

Save it as `MCP_AUTH_TOKEN` and keep it somewhere safe (a password manager). Anyone who has it can connect an app to your server as the owner. It also signs subscribers' tokens, so it's required even if only subscribers will connect.

### 4. GitHub token (`GITHUB_TOKEN`)

This is the owner's token, used only for connections approved with the passphrase. Subscribers use their own GitHub account ([step 8c](#8-clerk-sign-in-and-billing-optional)).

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

Only needed for the `vercel_*` tools, which are owner-only.

1. Create a token at [vercel.com/account/tokens](https://vercel.com/account/tokens), scoped to the team (or personal account) the server should manage. Save it as `VERCEL_TOKEN`.
2. Optional: set `VERCEL_TEAM_ID` to your team's ID (**Team → Settings → General → Team ID**, it starts with `team_`). Tools use it when a call doesn't name a team.

### 6. Google Search Console (optional)

Only needed for the owner's `search_console_*` tools. The server reads Search Console with one Google refresh token for your own account, so it sees exactly the properties your Google account sees in [Search Console](https://search.google.com/search-console). Subscribers connect their own Google account instead ([step 8d](#8-clerk-sign-in-and-billing-optional)), but the Google Cloud project and API in step 6a serve both.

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

To get errors, traces and logs in [Sentry](https://sentry.io), create a Node.js (or Next.js) project there and set `SENTRY_DSN` to its DSN (**Project Settings → Client Keys**). Nothing is sent while it's unset. See [Sentry details](#sentry).

### 8. Clerk sign-in and billing (optional)

Skip this step for a single-owner server. With it, people can sign up on your website, pay for a plan through [Clerk Billing](https://clerk.com/docs/billing/overview), connect their own GitHub and Google accounts, and approve their AI app without your passphrase. You set the prices.

**a. Clerk application and keys**

1. Sign in at [dashboard.clerk.com](https://dashboard.clerk.com) and create an application (your own name, not Patmac). Pick the sign-in options you want; email plus GitHub and Google works well, because subscribers connect those accounts anyway.
2. Open **Configure → API keys** and copy the **Publishable key** (`pk_test_...`) and **Secret key** (`sk_test_...`).
3. In Vercel, set:
    - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`: the publishable key. Setting it is what switches Clerk on. It's built into the pages, so it only takes effect after a new build.
    - `CLERK_SECRET_KEY`: the secret key (mark it **Sensitive**).
    - `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in` and `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`, so Clerk uses this site's own pages.
    - Optional: `CLERK_PAID_FEATURE`, only if your feature's key isn't `paid_plan` (next step).

**b. Billing, plans and the `paid_plan` feature**

1. Open **Billing → Settings** and turn on Billing, with plans **for users** (this server checks each user's own subscription, not organizations').
2. Open **Billing → Plans → Plans for Users** and create the plan or plans you want to sell. Price, billing period and any free trial are your choice.
3. In each paid plan, add a **Feature** named `Paid plan` with the key **`paid_plan`** (Clerk feature keys are slugs). This key is what the server checks with `has({ feature: 'paid_plan' })`. Attach it to every plan that should get MCP access, and to no free plan. If you use a different key, set `CLERK_PAID_FEATURE` to it.
4. The `/pricing` page shows your plans with Clerk's pricing table, and `/account` lets subscribers manage their plan and payment method.
5. Development instances charge through Clerk's test gateway (use Stripe test cards). For **production**, open **Billing → Settings → Payment gateway** in the production instance and connect your own [Stripe](https://stripe.com) account. Clerk processes the payments through it.

**c. GitHub connection (custom credentials, `repo` scope)**

Subscribers' GitHub tools run with the token Clerk holds for their connected GitHub account, so Clerk needs your own GitHub OAuth app with the `repo` scope.

1. In Clerk, open **Configure → SSO connections → Add connection → For all users → GitHub**, and turn on **Use custom credentials**. Copy the **Callback URL** (authorized redirect URI) Clerk shows.
2. On GitHub, open [Settings → Developer settings → OAuth Apps → New OAuth App](https://github.com/settings/applications/new). Set the homepage URL to your domain and the **Authorization callback URL** to the one Clerk showed. Register it, then generate a client secret.
3. Paste the **Client ID** and **Client secret** into Clerk.
4. Under **Scopes**, add **`repo`** next to Clerk's defaults, and save.

`repo` is broad: it gives read and write access to every public and private repository the subscriber can reach, which is what signed commits and archiving need. Say so on your pricing or home page so subscribers know what they grant. Archiving also needs the subscriber to be an admin of the repository. GitHub refuses changes under `.github/workflows/` unless the token also has the `workflow` scope; add it only if subscribers should be able to commit workflow files.

**d. Google connection (custom credentials, Search Console scope)**

1. In Clerk, open **Configure → SSO connections → Add connection → For all users → Google**, turn on **Use custom credentials**, and copy the **Authorized redirect URI** Clerk shows.
2. In [Google Cloud](https://console.cloud.google.com), in the project with the [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com) enabled (step 6a), open [Clients](https://console.cloud.google.com/auth/clients) and create an OAuth client of type **Web application**. Under **Authorized redirect URIs**, add the URI Clerk showed. Use a separate client from the owner's Playground client if you like; either works.
3. In the consent screen's **Data access**, add the scope `https://www.googleapis.com/auth/webmasters.readonly`.
4. Paste the **Client ID** and **Client secret** into Clerk. Under **Scopes**, add `https://www.googleapis.com/auth/webmasters.readonly`, and save.

`webmasters.readonly` is a **sensitive scope**. Before the general public can grant it, Google requires your OAuth app to pass [verification](https://support.google.com/cloud/answer/13463073) (branding, privacy policy on your domain, a scope justification and usually a demo video). Until then, only the **test users** you list under **Audience** can grant it, and while the app is in **Testing** Google expires their grants after 7 days, so they have to reconnect Google on `/account` each week.

**e. Production instance and domain**

1. In Clerk, create the **production instance** and set its domain to your own domain (Clerk doesn't allow `*.vercel.app` in production).
2. Add the DNS records Clerk lists (in Vercel: **Domains → your domain → DNS records**) and wait until Clerk shows them as verified.
3. Production keys are separate: set the production `pk_live_...` and `sk_live_...` keys as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` for Vercel's **Production** environment, and keep the test keys for **Preview**.
4. Check that the production instance has Billing on, your plans with the `paid_plan` feature, Stripe connected, and both SSO connections with custom credentials and the scopes above. Add Clerk's production callback URLs to the GitHub OAuth app and the Google client (a GitHub OAuth app takes one callback URL, so use a second OAuth app for development if you need both).

Then redeploy (next step). The **Approve as &lt;email&gt;** button on the approval page appears for signed-in users whose plan includes the feature.

### 9. Redeploy

Vercel only applies environment variable changes to new deployments, and `NEXT_PUBLIC_*` values are built into the pages. Open **Deployments**, choose the latest one, and press **Redeploy** (or push a commit).

### 10. Connecting a client

The connector URL is your domain **followed by `/api/mcp`**:

```
https://<your-domain>/api/mcp
```

> **Common mistake:** entering just `https://<your-domain>`. The bare domain is the website, not the MCP endpoint, so the app signs in fine but then shows "Couldn't finish connecting" or "Needs reconnecting". The URL must end in `/api/mcp`.

**Claude** (web, desktop or mobile)

1. Open **Settings → Connectors** (shown as **Plugins** or **Connections** in some apps) and choose **Add custom connector**.
2. Give it a name and paste the connector URL.
3. Press **Connect**. Your server's approval page opens. The owner enters `MCP_AUTH_TOKEN` and presses **Approve & Connect**; a subscriber signs in (if they aren't already) and presses **Approve as &lt;their email&gt;**.

**Gemini**

1. Open **Connectors → Add custom connector**.
2. Paste the connector URL and approve (passphrase or **Approve as**).

**Other apps** (Muse, ChatGPT, MCP Inspector, ...): add a remote MCP server with the connector URL and OAuth sign-in, then approve the same way. The owner's command-line clients can also skip OAuth and send `Authorization: Bearer <MCP_AUTH_TOKEN>` directly; subscribers always use OAuth.

You can connect as many apps as you like at once. Subscribers can find the connector URL on the home page.

## Setup for AI agents

If you are an AI agent setting this server up for a person, follow these steps in order. The steps marked **(person)** need the person to sign in or click in a web console; ask them to do it and to paste the value into Vercel themselves, or to give it to you only if they want you to set it. Never print, log or commit secret values.

1. **Fork and rename.** Fork the repository into the person's GitHub account, then rename everything [TRADEMARKS.md](TRADEMARKS.md) lists (a license condition). Run the checks:

    ```bash
    bun install
    bun run typecheck && bun run test && bunx biome ci . && bun run build
    ```

2. **Create the Vercel project** (Framework Preset: Next.js, which `vercel.json` sets) with the [Vercel CLI](https://vercel.com/docs/cli):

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
    - Paid subscriptions: the Clerk, Stripe, GitHub OAuth app and Google client steps in [step 8](#8-clerk-sign-in-and-billing-optional) are **person** steps (prices are theirs to choose). Then `vercel env add` `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_SIGN_IN_URL` (`/sign-in`), `NEXT_PUBLIC_CLERK_SIGN_UP_URL` (`/sign-up`) and, only for a feature key other than `paid_plan`, `CLERK_PAID_FEATURE`.

6. **Deploy and check.**

    ```bash
    vercel env ls                 # names only; confirm what's set
    vercel deploy --prod
    curl -s https://<your-domain>/.well-known/oauth-protected-resource
    ```

    The JSON's `resource` should be `https://<your-domain>/api/mcp`. A `POST` to `/api/mcp` without a token should return **401** with a `WWW-Authenticate` header.

7. **Connect (person).** Give the person the connector URL `https://<your-domain>/api/mcp` (with `/api/mcp`) and the steps in [Connecting a client](#10-connecting-a-client). They enter `MCP_AUTH_TOKEN` on the approval page.

## Environment variable reference

Names only: never commit values. [`.env.example`](.env.example) has the same list to copy.

| Variable                                                        | Required                          | Where it comes from                                                                                     | Notes                                                                                                                                                              |
| --------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MCP_AUTH_TOKEN`                                                | Yes                               | You generate it: `openssl rand -hex 32`                                                                 | Owner's approval passphrase and the key that signs every OAuth token (owner and subscribers); also accepted as a raw Bearer token. Changing it signs every app out |
| `GITHUB_TOKEN`                                                  | Yes, for the owner's GitHub tools | [GitHub fine-grained token](https://github.com/settings/personal-access-tokens/new)                     | Metadata read; Contents read and write; Workflows read and write only for `.github/workflows/*`; Administration read and write only for archiving                  |
| `VERCEL_TOKEN`                                                  | Optional                          | [Vercel tokens](https://vercel.com/account/tokens)                                                      | Owner only. Scope it to the team the server manages                                                                                                                |
| `VERCEL_TEAM_ID`                                                | Optional                          | Vercel → Team → Settings → General                                                                      | Starts with `team_`; used when a call names no team                                                                                                                |
| `GOOGLE_CLIENT_ID`                                              | Optional                          | [Google Cloud → Auth → Clients](https://console.cloud.google.com/auth/clients) (Web application)        | The client that issued `GOOGLE_REFRESH_TOKEN` (owner's Search Console)                                                                                             |
| `GOOGLE_CLIENT_SECRET`                                          | Optional                          | Same OAuth client                                                                                       |                                                                                                                                                                    |
| `GOOGLE_REFRESH_TOKEN`                                          | Optional                          | [OAuth 2.0 Playground](https://developers.google.com/oauthplayground) with your own client              | Scope `https://www.googleapis.com/auth/webmasters.readonly`; consent screen must be **In production**                                                              |
| `COLAB_QUOTA_PROJECT`                                           | Optional                          | Google Cloud project with `colaboratory.googleapis.com` enabled                                         | Owner only; enables the `colab_*` tools                                                                                                                            |
| `COLAB_CLIENT_ID`, `COLAB_CLIENT_SECRET`, `COLAB_REFRESH_TOKEN` | Optional                          | A separate OAuth client and refresh token with the `https://www.googleapis.com/auth/colaboratory` scope | Override the `GOOGLE_*` values for Colab                                                                                                                           |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`                             | Optional                          | Clerk → Configure → API keys                                                                            | Switches Clerk on (sign-in, billing, subscribers). Built into the pages: redeploy after changing it                                                                |
| `CLERK_SECRET_KEY`                                              | With the publishable key          | Clerk → Configure → API keys                                                                            | Server-side billing checks and subscribers' connected-account tokens                                                                                               |
| `CLERK_PAID_FEATURE`                                            | Optional                          | Clerk → Billing → the feature's key                                                                     | Feature that unlocks subscriber access (default `paid_plan`)                                                                                                       |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`                                 | Optional                          | You set it to `/sign-in`                                                                                | This site's sign-in page                                                                                                                                           |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL`                                 | Optional                          | You set it to `/sign-up`                                                                                | This site's sign-up page                                                                                                                                           |
| `SENTRY_DSN`                                                    | Optional                          | [Sentry](https://sentry.io) → Project Settings → Client Keys                                            | Nothing is sent when unset                                                                                                                                         |
| `SENTRY_ENVIRONMENT`                                            | Optional                          | You choose                                                                                              | Overrides the Sentry environment (defaults to `VERCEL_ENV`)                                                                                                        |
| `SENTRY_TRACES_SAMPLE_RATE`                                     | Optional                          | You choose                                                                                              | Fraction of requests traced, `0`–`1` (default `1.0`)                                                                                                               |

## Troubleshooting

| What you see                                                                                   | Cause and fix                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Couldn't finish connecting" or "Needs reconnecting" right after you approve                   | The connector URL is missing `/api/mcp`. Remove the connector and add it again with `https://<your-domain>/api/mcp`.                                                                                                                                     |
| "Invalid passphrase" on the approval page                                                      | Type `MCP_AUTH_TOKEN` exactly. If you changed it, redeploy first.                                                                                                                                                                                        |
| Every app was signed out at once                                                               | `MCP_AUTH_TOKEN` changed. Reconnect each app.                                                                                                                                                                                                            |
| A tool says an environment variable isn't set                                                  | Add it in Vercel and redeploy ([step 9](#9-redeploy)).                                                                                                                                                                                                   |
| `archive_repository` returns HTTP 403                                                          | Owner: `GITHUB_TOKEN` lacks **Administration: Read and write** on that repository. Subscriber: they aren't an admin of it, or their GitHub connection lacks the `repo` scope.                                                                            |
| Search Console says Google refused the refresh token                                           | Make a new one ([step 6d](#6-google-search-console-optional)). If it happens weekly, the consent screen is still in **Testing**: publish it.                                                                                                             |
| Search Console returns 403 for a property                                                      | That Google account can't see it. Check `siteUrl` with `search_console_list_sites`.                                                                                                                                                                      |
| No sign-in, pricing or account pages; the approval page only asks for the passphrase           | Clerk is off: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` isn't set for this environment, or it was set after the last build. Set it and redeploy.                                                                                                               |
| A signed-in subscriber gets no **Approve as** button, or their tools stop working              | Their plan doesn't include the feature. Check that the `paid_plan` feature (or `CLERK_PAID_FEATURE`) is attached to their plan in Clerk Billing, in the same instance (development or production) as the keys. Changes can take up to 5 minutes to show. |
| A subscriber's GitHub or Search Console tools say the account isn't connected or lacks a scope | They signed up with email, or connected before you added the scope. They connect (or reconnect) GitHub or Google on `/account`. Check the scopes in Clerk's SSO connection settings ([step 8c–d](#8-clerk-sign-in-and-billing-optional)).                |
| Google shows "Access blocked" or "This app is blocked" to a subscriber                         | `webmasters.readonly` is a sensitive scope and your Google app isn't verified yet: add them as a test user, or finish Google's verification.                                                                                                             |
| A subscriber's Google connection stops working every 7 days                                    | The Google app is in **Testing**. Publish it and get it verified ([step 8d](#8-clerk-sign-in-and-billing-optional)).                                                                                                                                     |
| Checkout fails in production                                                                   | Stripe isn't connected to the production Clerk instance (**Billing → Settings → Payment gateway**).                                                                                                                                                      |

## Development

```bash
bun install
cp .env.example .env.local   # fill in what you need; leave Clerk empty to run without it
bun run dev                  # next dev on http://localhost:3000
bun run build                # next build (what Vercel runs)
bun run typecheck
bun run lint                 # Biome: format, lint, organize imports (applies fixes)
bun run test
bun run test:coverage
```

Every pull request runs these GitHub Actions checks:

| Check              | Workflow        | What it does                                                                                |
| ------------------ | --------------- | ------------------------------------------------------------------------------------------- |
| `Unit tests`       | `tests.yml`     | `bun run test`                                                                              |
| `Coverage`         | `tests.yml`     | `bun run test:coverage`, failing below the thresholds in `vitest.config.ts`                 |
| `Next.js build`    | `build.yml`     | `bun run build` without Clerk keys, the way a fresh fork deploys                            |
| `Type check`       | `typecheck.yml` | `tsc --noEmit`                                                                              |
| `Biome`            | `biome.yml`     | Applies Biome fixes, pushes them back to the PR branch, then fails on anything it can't fix |
| `Dependency audit` | `audit.yml`     | `bun audit`, failing on high or critical advisories (also runs weekly)                      |

### Sentry

`lib/sentry.ts` initializes `@sentry/node` and every handler in `server/` is wrapped with `withSentry`, which:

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
