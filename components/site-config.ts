import type { Route } from 'next'

export const SITE_URL = 'https://mcp.patmac.ca'
export const MCP_URL = 'https://mcp.patmac.ca/api/mcp'
export const REPO_URL = 'https://github.com/Pmacdon15/patmac-mcp'
export const SITE_NAME = 'Patmac MCP'
export const VERCEL_TOKENS_URL = 'https://vercel.com/account/settings/tokens'

/*
 * typedRoutes types optional catch-all pages as `/account/${slug}`, which
 * leaves out the bare path even though it is the main page, so these are
 * cast once here.
 */
export const ACCOUNT_PATH = '/account' as Route
export const SIGN_IN_PATH = '/sign-in' as Route
export const SIGN_UP_PATH = '/sign-up' as Route
export const CONNECTIONS_PATH = '/connections' as Route
