/**
 * Clerk's components in the site's colours. The values are the CSS variables
 * from globals.css, so Clerk follows light and dark mode with the page.
 */
export const clerkAppearance = {
	variables: {
		colorPrimary: 'var(--ink)',
		colorPrimaryForeground: 'var(--paper)',
		colorBackground: 'var(--paper)',
		colorForeground: 'var(--ink)',
		colorMutedForeground: 'var(--ink-2)',
		colorMuted: 'var(--paper-2)',
		colorInput: 'var(--paper)',
		colorInputForeground: 'var(--ink)',
		colorNeutral: 'var(--ink)',
		colorDanger: 'var(--danger)',
		colorRing: 'var(--accent-text)',
		borderRadius: '0',
		fontFamily: 'var(--font-sans), ui-sans-serif, system-ui, sans-serif',
	},
	elements: {
		cardBox: {
			border: '2px solid var(--rule)',
			boxShadow: '6px 6px 0 var(--rule)',
		},
	},
}
