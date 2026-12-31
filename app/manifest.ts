import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
	return {
		name: 'Patmac MCP',
		short_name: 'Patmac MCP',
		description:
			'A remote MCP server that patches your AI app into your own GitHub, Vercel, Search Console and Colab accounts.',
		start_url: '/',
		display: 'standalone',
		background_color: '#f2eee3',
		theme_color: '#17140f',
		icons: [
			{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
			{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
			{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
			{
				src: '/icon-512.png',
				sizes: '512x512',
				type: 'image/png',
				purpose: 'maskable',
			},
		],
	}
}
