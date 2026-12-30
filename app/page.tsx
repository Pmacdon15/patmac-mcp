import type { Metadata } from 'next'
import Link from 'next/link'
import { CopyUrl } from '@/components/copy-url'
import { MCP_URL } from '@/components/site-config'

export const metadata: Metadata = {
	title: {
		absolute:
			'Patmac MCP: Verified GitHub commits and Search Console for your AI app',
	},
	description:
		'Connect your GitHub and Google accounts once, add one URL to your AI app, and let it make Verified commits, archive repositories and read Search Console.',
}

const steps = [
	{
		title: 'Subscribe',
		body: 'Pick a plan on the pricing page and sign in.',
	},
	{
		title: 'Connect GitHub and Google',
		body: 'On your account page, connect your own GitHub and Google accounts. The tools act as you, on your repositories and sites.',
	},
	{
		title: 'Add the MCP URL to your AI app',
		body: 'Add the URL below as a custom connector, then approve it on the sign-in page that opens.',
	},
]

const toolGroups = [
	{
		name: 'GitHub',
		tools: [
			{
				name: 'Signed commits',
				body: 'Commit one or more files to a branch. GitHub marks each commit Verified.',
			},
			{
				name: 'Branch head',
				body: 'Read the latest commit on a branch before committing on top of it.',
			},
			{
				name: 'Archive and unarchive',
				body: 'Archive old repositories, or bring one back.',
			},
		],
	},
	{
		name: 'Google Search Console',
		note: 'Read-only',
		tools: [
			{ name: 'Sites', body: 'List the sites you have access to.' },
			{
				name: 'Search analytics',
				body: 'Clicks, impressions, CTR and position by query, page, country or date.',
			},
			{
				name: 'URL inspection',
				body: 'Check whether a page is indexed and why not.',
			},
			{
				name: 'Sitemaps',
				body: 'See submitted sitemaps and their status.',
			},
		],
	},
]

const faqs = [
	{
		q: 'Which AI apps work with it?',
		a: 'Any app that supports remote MCP servers with OAuth sign-in, such as custom connectors in Claude.',
	},
	{
		q: 'What access does it need?',
		a: 'Your GitHub account, to commit to and archive repositories you already have access to, and read-only access to your Google Search Console data. You connect both yourself on your account page and can disconnect them there at any time.',
	},
	{
		q: 'How do I cancel?',
		a: 'Open your account page and use the Billing tab.',
	},
]

export default function HomePage() {
	return (
		<>
			<section className="mx-auto max-w-5xl px-6 pt-20 pb-16">
				<p className="text-sm font-medium text-teal-700 dark:text-teal-400">
					Remote MCP server
				</p>
				<h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
					Let your AI app make Verified GitHub commits and read Search
					Console.
				</h1>
				<p className="mt-5 max-w-2xl text-lg text-zinc-600 dark:text-zinc-400">
					Patmac MCP connects your AI app to your own GitHub and
					Google accounts through one URL.
				</p>
				<div className="mt-8 flex flex-wrap items-center gap-4">
					<Link
						className="rounded-full bg-teal-700 px-5 py-2.5 font-medium text-white hover:bg-teal-600"
						href="/pricing"
					>
						See pricing
					</Link>
					<a
						className="text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
						href="#how-it-works"
					>
						How it works
					</a>
				</div>
			</section>

			<section
				className="border-t border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/40"
				id="how-it-works"
			>
				<div className="mx-auto max-w-5xl px-6 py-16">
					<h2 className="text-2xl font-semibold tracking-tight">
						How it works
					</h2>
					<ol className="mt-8 grid gap-6 md:grid-cols-3">
						{steps.map((step, i) => (
							<li
								className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950"
								key={step.title}
							>
								<span className="flex size-8 items-center justify-center rounded-full bg-teal-700 text-sm font-semibold text-white">
									{i + 1}
								</span>
								<h3 className="mt-4 font-semibold">
									{step.title}
								</h3>
								<p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
									{step.body}
								</p>
							</li>
						))}
					</ol>
					<div className="mt-8">
						<p className="mb-2 text-sm font-medium">MCP URL</p>
						<CopyUrl url={MCP_URL} />
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-5xl px-6 py-16">
				<h2 className="text-2xl font-semibold tracking-tight">Tools</h2>
				<div className="mt-8 grid gap-6 md:grid-cols-2">
					{toolGroups.map((group) => (
						<div
							className="rounded-2xl border border-zinc-200 p-6 dark:border-zinc-800"
							key={group.name}
						>
							<h3 className="flex items-center gap-2 font-semibold">
								{group.name}
								{group.note ? (
									<span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-normal text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
										{group.note}
									</span>
								) : null}
							</h3>
							<ul className="mt-4 space-y-3">
								{group.tools.map((tool) => (
									<li className="text-sm" key={tool.name}>
										<span className="font-medium">
											{tool.name}.
										</span>{' '}
										<span className="text-zinc-600 dark:text-zinc-400">
											{tool.body}
										</span>
									</li>
								))}
							</ul>
						</div>
					))}
				</div>
			</section>

			<section className="border-t border-zinc-200 dark:border-zinc-800">
				<div className="mx-auto max-w-5xl px-6 py-16">
					<h2 className="text-2xl font-semibold tracking-tight">
						Questions
					</h2>
					<dl className="mt-8 divide-y divide-zinc-200 dark:divide-zinc-800">
						{faqs.map((faq) => (
							<div className="py-5" key={faq.q}>
								<dt className="font-medium">{faq.q}</dt>
								<dd className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
									{faq.a}
								</dd>
							</div>
						))}
					</dl>
				</div>
			</section>

			<section className="mx-auto max-w-5xl px-6 pb-20">
				<div className="flex flex-col items-start gap-4 rounded-2xl bg-teal-700 p-8 text-white sm:flex-row sm:items-center sm:justify-between">
					<div>
						<h2 className="text-xl font-semibold">
							Ready to connect your AI app?
						</h2>
						<p className="mt-1 text-sm text-teal-100">
							Pick a plan, connect your accounts, add one URL.
						</p>
					</div>
					<Link
						className="rounded-full bg-white px-5 py-2.5 font-medium text-teal-800 hover:bg-teal-50"
						href="/pricing"
					>
						See pricing
					</Link>
				</div>
			</section>
		</>
	)
}
