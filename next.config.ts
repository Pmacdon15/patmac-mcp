import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
	cacheComponents: true,
	partialPrefetching: true,
	typedRoutes: true,
	// The MCP and OAuth handlers report to Sentry through @sentry/node.
	serverExternalPackages: ['@sentry/node'],
	async rewrites() {
		return [
			{
				source: '/.well-known/oauth-protected-resource',
				destination: '/api/oauth/protected-resource',
			},
			{
				source: '/.well-known/oauth-protected-resource/:path*',
				destination: '/api/oauth/protected-resource',
			},
			{
				source: '/.well-known/oauth-authorization-server',
				destination: '/api/oauth/authorization-server',
			},
		]
	},
}

export default nextConfig
