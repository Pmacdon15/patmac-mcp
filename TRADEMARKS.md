# Names and branding

The code in this repository is free for anyone to use, copy, change and deploy under the [LICENSE](LICENSE): the MIT License with one added branding condition. The license covers the code only. It does not give you any right to use the names, branding or domains below, and it requires you to rename and rebrand your copy. This file explains what that means in practice.

## What stays with the original project

- The names **Patmac**, **Patmac MCP**, **patmac-mcp** and **Pat Mac**, and any name, logo or icon that looks like them.
- The domains **patmac.ca** and **patmac.org**, and every subdomain of them (for example `mcp.patmac.ca`).
- Any logo, icon, favicon, avatar or picture used for the original deployment or connector.
- The GitHub account **Pmacdon15** and the Sentry organization **pat-mac**, wherever they appear as owners, assignees or defaults.

## What you must do if you use this code

If you deploy this server, publish a fork, list it in a connector directory, or ship it inside something else, you must rename and rebrand it first:

1. Give it your own name. Do not call it Patmac, Patmac MCP or anything confusingly similar, and do not say or suggest that it is the original project or endorsed by its author.
2. Serve it from your own domain, never from patmac.ca, patmac.org or their subdomains.
3. Use your own logo and icons, or none.
4. Replace the original owner's details in the code and docs with your own. At minimum check:
    - `README.md` (title, URLs, examples and links)
    - `package.json` (`name`, `description`)
    - Website:
        - `components/site-config.ts` (`SITE_URL`, `MCP_URL`, `REPO_URL`, `SITE_NAME`)
        - `app/layout.tsx` (`metadataBase`, the site title and description) and `app/manifest.ts` (`name`, `short_name`, `description`, colours)
        - the page text and metadata in `app/page.tsx`, `app/pricing/`, `app/connections/`, `app/account/`, `app/sign-in/` and `app/sign-up/`
        - `components/wordmark.tsx` and `components/patch-diagram.tsx` (the name drawn in the header and diagram), and any other component text that names the product (`grep -ri patmac components`)
    - Icons: change the geometry, colours and `<title>` in `scripts/generate-icons.py`, then run `python3 scripts/generate-icons.py` to rewrite `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.png`, `public/icon-192.png` and `public/icon-512.png`. Don't ship the original files: connector directories show the favicon
    - MCP server: `server/mcp.ts` (`SERVER_NAME`, `SERVER_TITLE` and the "Patmac MCP" wording in subscriber messages), `server/oauth/authorize.ts` (the approval page title, heading and subscriber messages) and `server/oauth/token.ts` (the inactive-subscription message)
    - The `User-Agent` strings in `lib/*.ts`
    - Clerk and Google: the application name, the OAuth consent screen branding, and the GitHub OAuth App name you register (see README.md → Self-hosting)
    - `.github/workflows/claude.yml` (`OWNER_LOGIN` and every `Pmacdon15`, including the `if:` conditions) and `.github/workflows/sentry-poll.yml` (comments naming the owner)
    - `scripts/sentry-*.ts` (the `pat-mac` / `patmac-mcp` defaults and the `User-Agent`)
    - test fixtures under `tests/` that use a `patmac.ca` host
5. Keep the `LICENSE` file, with its copyright line and branding condition.

Saying, in plain words, that your server is "based on patmac-mcp" with a link to the original repository is fine, as long as nothing suggests it is the original or endorsed by its author.

Questions: open an issue on the original repository.
