# GitHub Signed Commit MCP Server (Vercel)

A minimal, zero-runtime-dependency Vercel serverless project that exposes a Streamable HTTP MCP endpoint at `/api/mcp` for creating **Verified** GitHub-signed commits via GitHub's GraphQL `createCommitOnBranch` mutation.

## Project Structure

- `api/mcp.ts` — Vercel serverless function implementing JSON-RPC 2.0 over HTTP (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) with constant-time Bearer token authentication (`crypto.timingSafeEqual`).
- `package.json` — Minimal scripts and TypeScript dev dependencies only.
- `tsconfig.json` — Strict TypeScript configuration.
- `vercel.json` — Serverless function duration configuration.
- `.env.example` — Required environment variable template.

## Exposed MCP Tools

1. `commit_signed_files`
   - Inputs: `{ owner, repo, branch, message, additions?: [{ path, content }], deletions?: [{ path }], expectedHeadOid?: string }`
   - Automatically fetches `repository.ref.target.oid` for `refs/heads/<branch>` if `expectedHeadOid` is omitted.
   - Base64-encodes UTF-8 file content safely.
   - Calls `createCommitOnBranch` without custom `author`, `committer`, or `signature` fields so GitHub automatically signs the commit as **Verified**.
   - Returns `{ oid, url, verification: { isValid, reason, state } }`.
2. `get_branch_head`
   - Inputs: `{ owner, repo, branch }`
   - Returns `{ owner, repo, branch, oid, message, committedDate, url }`.

## 1. Create a GitHub Fine-Grained PAT

Go to **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**:

1. Select the repository (or repositories) this MCP server should access.
2. Under **Repository permissions**, grant exactly:
   - **Metadata**: Read-only
   - **Contents**: Read and write
3. Copy the generated token (`github_pat_...`).

## 2. Generate an MCP Auth Token

Generate a strong shared secret for the `Authorization: Bearer <MCP_AUTH_TOKEN>` header:

```bash
openssl rand -hex 32
```

## 3. Deploy to Vercel

### Option A: Vercel CLI

```bash
npm install
npm run typecheck
npx vercel login
npx vercel env add GITHUB_TOKEN production
npx vercel env add MCP_AUTH_TOKEN production
npx vercel --prod
```

### Option B: Vercel Dashboard

1. Push this folder to a Git repository and import it in Vercel.
2. In **Project → Settings → Environment Variables**, add:
   - `GITHUB_TOKEN` — your GitHub fine-grained PAT
   - `MCP_AUTH_TOKEN` — your generated random bearer token
3. Deploy the project.

Your MCP endpoint URL will be:

```text
https://<your-app>.vercel.app/api/mcp
```

## 4. Connect in Gemini

1. Open **Gemini → Connectors → Add custom connector**.
2. Enter your endpoint URL:
   `https://<your-app>.vercel.app/api/mcp`
3. Configure Bearer authentication with the same `MCP_AUTH_TOKEN` value you set in Vercel (header `Authorization: Bearer <MCP_AUTH_TOKEN>`).
4. Save the connector and verify that `commit_signed_files` and `get_branch_head` appear in the tool list.

## 5. Quick Smoke Test

```bash
curl -sS -X POST "https://<your-app>.vercel.app/api/mcp" \
  -H "Authorization: Bearer $MCP_AUTH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
