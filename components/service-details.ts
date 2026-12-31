import type { ServiceId } from '@/lib/services'

/** Display details for each service: its cable colour and what it can do. */
export interface ServiceDetails {
	/** Two-digit jack number shown on the patch panel. */
	jack: string
	/** CSS variable holding the service's cable colour. */
	cable: string
	/** How the subscriber connects it, in plain words. */
	connectVia: string
	/** Groups of tools, each with the MCP tool names it covers. */
	tools: { label: string; names: string[] }[]
}

export const SERVICE_DETAILS: Record<ServiceId, ServiceDetails> = {
	github: {
		jack: '01',
		cable: 'var(--c-github)',
		connectVia: 'Sign in with GitHub, scope: repo',
		tools: [
			{
				label: 'Commit files to a branch, marked Verified by GitHub',
				names: ['commit_signed_files'],
			},
			{
				label: 'Read the latest commit on a branch',
				names: ['get_branch_head'],
			},
			{
				label: 'Archive or unarchive a repository',
				names: ['archive_repository', 'unarchive_repository'],
			},
		],
	},
	vercel: {
		jack: '02',
		cable: 'var(--c-vercel)',
		connectVia: 'A Vercel token you paste, scoped to one team',
		tools: [
			{
				label: 'List, read, create and edit projects',
				names: [
					'vercel_list_projects',
					'vercel_get_project',
					'vercel_create_project',
					'vercel_edit_project',
				],
			},
			{
				label: 'Environment variables',
				names: [
					'vercel_list_env_vars',
					'vercel_add_env_var',
					'vercel_edit_env_var',
					'vercel_delete_env_var',
				],
			},
			{
				label: 'Domains and DNS records',
				names: [
					'vercel_list_domains',
					'vercel_add_project_domain',
					'vercel_verify_project_domain',
					'vercel_create_dns_record',
				],
			},
			{
				label: 'Deployments, build logs and redeploys',
				names: [
					'vercel_list_deployments',
					'vercel_get_deployment_logs',
					'vercel_trigger_redeploy',
				],
			},
			{
				label: 'Compare code with env vars, clean up unused',
				names: ['vercel_env_diff', 'vercel_env_delete_unused'],
			},
			{
				label: 'Generate a secret straight into Vercel',
				names: ['vercel_generate_secret'],
			},
		],
	},
	search_console: {
		jack: '03',
		cable: 'var(--c-search_console)',
		connectVia: 'Sign in with Google, read-only Search Console scope',
		tools: [
			{
				label: 'List the sites you can see',
				names: ['search_console_list_sites'],
			},
			{
				label: 'Clicks, impressions, CTR and position',
				names: ['search_console_search_analytics'],
			},
			{
				label: 'Check whether a page is indexed, and why not',
				names: ['search_console_inspect_url'],
			},
			{
				label: 'Submitted sitemaps and their status',
				names: ['search_console_list_sitemaps'],
			},
		],
	},
	colab: {
		jack: '04',
		cable: 'var(--c-colab)',
		connectVia: 'Sign in with Google, Colab scope',
		tools: [
			{
				label: 'Your Colab plan and the runtimes it offers',
				names: ['colab_get_subscription', 'colab_list_runtime_specs'],
			},
			{
				label: 'Start, check and stop runtimes',
				names: [
					'colab_create_runtime',
					'colab_get_runtime',
					'colab_delete_runtime',
				],
			},
			{
				label: 'Open and close sessions',
				names: ['colab_create_session', 'colab_delete_session'],
			},
			{
				label: 'Run code and read the output',
				names: ['colab_execute_code'],
			},
		],
	},
	clerk: {
		jack: '05',
		cable: 'var(--c-clerk)',
		connectVia:
			'A Clerk Platform API key you paste, plus your Vercel token',
		tools: [
			{
				label: 'List your Clerk applications and instances',
				names: ['clerk_list_applications'],
			},
			{
				label: 'Copy an app’s keys into a Vercel project, unseen',
				names: ['clerk_sync_keys_to_vercel'],
			},
			{
				label: 'Set up production on your domain, DNS and keys included',
				names: ['clerk_setup_production'],
			},
			{
				label: 'Re-check DNS and SSL for the production domain',
				names: ['clerk_check_production_domain'],
			},
		],
	},
}
