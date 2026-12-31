import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { ClerkSwitch } from '@/components/clerk-flag'
import { CopyUrl } from '@/components/copy-url'
import { Jack } from '@/components/jack'
import { PatchDiagram } from '@/components/patch-diagram'
import { SERVICE_DETAILS } from '@/components/service-details'
import { BASE_SERVICE_IDS, joinNames } from '@/components/service-list'
import {
	CONNECTIONS_PATH,
	MCP_URL,
	REPO_URL,
	VERCEL_TOKENS_URL,
} from '@/components/site-config'
import { buttonPrimary, container, textLink } from '@/components/ui'
import { SERVICE_IDS, SERVICES, type ServiceId } from '@/lib/services'

export const metadata: Metadata = {
	title: {
		absolute: 'Patmac MCP: patch your AI app into your own accounts',
	},
	description:
		'One remote MCP URL for your AI app: Verified GitHub commits, Vercel projects and DNS, read-only Search Console and Google Colab, all acting as you with the least access each needs.',
}

/** Tool names on the ticker tape; Clerk ones show only while its flag is on. */
const tape: { name: string; clerk?: true }[] = [
	{ name: 'commit_signed_files' },
	{ name: 'get_branch_head' },
	{ name: 'vercel_add_env_var' },
	{ name: 'vercel_create_dns_record' },
	{ name: 'vercel_get_deployment_logs' },
	{ name: 'search_console_search_analytics' },
	{ name: 'search_console_inspect_url' },
	{ name: 'colab_create_runtime' },
	{ name: 'colab_execute_code' },
	{ name: 'clerk_sync_keys_to_vercel', clerk: true },
	{ name: 'vercel_env_diff' },
	{ name: 'archive_repository' },
]

const baseNames = joinNames(BASE_SERVICE_IDS.map((id) => SERVICES[id].name))
const allNames = joinNames(SERVICE_IDS.map((id) => SERVICES[id].name))

const steps = [
	{
		n: '01',
		title: 'Subscribe',
		body: 'Pick the plan on the pricing page and sign in. One plan, every service.',
		href: '/pricing' as const,
		cta: 'Pricing',
	},
	{
		n: '02',
		title: 'Connect your accounts',
		body: (
			<>
				On Connections, sign in with GitHub and Google and paste a
				Vercel token
				<ClerkSwitch on=" or a Clerk Platform API key" />. Connect only
				the services you want.
			</>
		),
		href: CONNECTIONS_PATH,
		cta: 'Connections',
	},
	{
		n: '03',
		title: 'Add the URL to your AI app',
		body: 'Add the MCP URL as a custom connector, then approve it on the page that opens. Ask away.',
		href: null,
		cta: null,
	},
]

const security: { title: string; body: ReactNode }[] = [
	{
		title: 'Your own accounts, nobody else’s',
		body: 'Every tool acts as you, through accounts you connect yourself, on things you can already reach. Everyone signs in the same way, and the server never uses one person’s access for another.',
	},
	{
		title: 'The least access that works',
		body: (
			<>
				GitHub asks for the repo scope. Google asks for read-only Search
				Console and the Colab scope, each only when you connect that
				service. Vercel gets a token you create, scoped to one team,
				with an expiry you pick.
				<ClerkSwitch on=" Clerk gets a Platform API key you create." />
			</>
		),
	},
	{
		title: 'Encrypted, and never shown',
		body: (
			<>
				Vercel tokens
				<ClerkSwitch on=" and Clerk Platform API keys" /> are encrypted
				before they’re stored. GitHub and Google tokens stay with Clerk,
				the sign-in provider, and are fetched only for the call that
				needs them. No token is ever displayed, to you after saving or
				to the person who runs the service.
			</>
		),
	},
	{
		title: 'Secrets never pass through the chat',
		body: (
			<>
				Tools that
				<ClerkSwitch on=" copy Clerk keys into Vercel or" /> generate a
				secret do it server-side and answer with names only. No tool
				ever returns a key, token or secret value to your AI app.
			</>
		),
	},
	{
		title: 'Unplug any time',
		body: (
			<>
				Disconnect any account on the Connections page and its tools
				stop at once. You can also revoke access from GitHub, Google
				<ClerkSwitch off=" or Vercel" on=", Vercel or Clerk" />{' '}
				directly.
			</>
		),
	},
	{
		title: 'Checked on every call',
		body: 'Each service is its own feature of your plan, and the server checks it on every tool call, not just at sign-in.',
	},
	{
		title: 'Open source',
		body: 'The code that does all this is public, so you can read exactly what each tool sends.',
	},
]

const faqs: { q: string; a: ReactNode }[] = [
	{
		q: 'Which AI apps does it work with?',
		a: 'Any app that supports remote MCP servers with OAuth sign-in, such as custom connectors in Claude. You add one URL and approve it once.',
	},
	{
		q: 'Do I need a token from every service?',
		a: (
			<ClerkSwitch
				off="Only from Vercel. GitHub and Google connect with their normal sign-in, asking for just the scopes listed above. For Vercel you paste a token you create yourself; scope it to one team and give it an expiry."
				on="Only from Vercel and Clerk. GitHub and Google connect with their normal sign-in, asking for just the scopes listed above. For Vercel you paste a token you create yourself; scope it to one team and give it an expiry. For Clerk you paste a Platform API key from your workspace settings; its tools also use your Vercel token."
			/>
		),
	},
	{
		q: 'Can it do anything I can’t?',
		a: 'No. It works with your permissions on your accounts. If you can’t push to a repository or see a Search Console property, neither can your AI app.',
	},
	{
		q: 'Why are GitHub commits Verified?',
		a: 'Commits go through GitHub’s own API as you, so GitHub signs them and shows the Verified badge, without you managing signing keys.',
	},
	{
		q: 'What happens if I cancel?',
		a: 'The tools stop working when your plan ends. Your connections stay until you disconnect them on the Connections page, so you can remove them whenever you like.',
	},
	{
		q: 'How do I cancel?',
		a: 'Open Account and use the Billing tab.',
	},
]

function ServiceCard({ id }: { id: ServiceId }) {
	const service = SERVICES[id]
	const details = SERVICE_DETAILS[id]
	return (
		<article className="flex min-w-0 flex-col border-r-2 border-b-2 border-(--rule) p-5 sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
				<span className="flex items-center gap-2">
					<Jack color={details.cable} />
					<span className="font-label text-(--ink-3)">
						Jack {details.jack}
					</span>
				</span>
				<span className="font-label max-w-full border border-(--rule-soft) px-1.5 py-0.5 wrap-anywhere text-(--ink-3)">
					feature: {service.feature}
				</span>
			</div>
			<h3 className="font-display mt-5 text-3xl wrap-break-word">
				{service.name}
			</h3>
			<p className="mt-2 text-(--ink-2)">{service.summary}</p>
			<ul className="mt-5 flex-1 space-y-3">
				{details.tools.map((tool) => (
					<li
						className="border-t border-(--rule-soft) pt-3"
						key={tool.label}
					>
						<p className="text-sm">{tool.label}</p>
						<p className="font-code mt-1 text-[0.7rem] leading-relaxed break-all text-(--ink-3)">
							{tool.names.join(' · ')}
						</p>
					</li>
				))}
			</ul>
			<p className="font-label mt-6 flex items-start gap-2 text-(--ink-2)">
				<span
					aria-hidden="true"
					className="mt-1 inline-block h-0.5 w-6 shrink-0"
					style={{ background: details.cable }}
				/>
				<span className="min-w-0 wrap-break-word">
					{details.connectVia}
				</span>
			</p>
		</article>
	)
}

function TapeItem({ name }: { name: string }) {
	return (
		<span className="flex items-center gap-8">
			{name}
			<span className="text-(--acid)">●</span>
		</span>
	)
}

function SectionHead({
	n,
	title,
	children,
}: {
	n: string
	title: string
	children?: React.ReactNode
}) {
	return (
		<div className="min-w-0 md:col-span-4 lg:col-span-3">
			<p className="font-display text-7xl text-(--accent-text) sm:text-8xl">
				{n}
			</p>
			<h2 className="font-display mt-3 text-3xl text-balance wrap-break-word sm:text-4xl">
				{title}
			</h2>
			{children ? (
				<div className="mt-4 text-(--ink-2)">{children}</div>
			) : null}
		</div>
	)
}

export default function HomePage() {
	return (
		<>
			<section className="border-b-2 border-(--rule)">
				<div
					className={`${container} grid grid-cols-1 gap-10 py-12 md:py-20 lg:grid-cols-12`}
				>
					<div className="min-w-0 lg:col-span-7">
						<p className="font-label flex flex-wrap items-center gap-2 text-(--ink-2)">
							<span className="bg-(--ink) px-2 py-1 text-(--paper)">
								Remote MCP server
							</span>
							<span>mcp.patmac.ca</span>
						</p>
						<h1 className="font-display mt-6 text-[clamp(2.75rem,6.5vw,6rem)] text-balance wrap-break-word">
							Patch your AI app into your own accounts.
						</h1>
						<p className="mt-8 max-w-xl text-lg text-(--ink-2) sm:text-xl">
							One MCP URL gives your AI app tools for{' '}
							<ClerkSwitch off={baseNames} on={allNames} />. It
							acts only as you, with only the access each service
							needs.
						</p>
						<div className="mt-10 flex flex-wrap items-center gap-6">
							<Link className={buttonPrimary} href="/pricing">
								See the plan <span aria-hidden="true">→</span>
							</Link>
							<a
								className="font-label underline decoration-2 underline-offset-4 hover:decoration-(--acid)"
								href="#how-it-works"
							>
								How it works
							</a>
						</div>
						<div className="mt-10 max-w-xl">
							<CopyUrl url={MCP_URL} />
						</div>
					</div>
					<figure className="perfboard relative min-w-0 border-2 border-(--rule) p-4 sm:p-6 lg:col-span-5 lg:self-center">
						<span className="font-label absolute -top-3 left-4 bg-(--paper) px-2 text-(--ink-3)">
							Fig. 1: Signal path
						</span>
						<ClerkSwitch
							off={<PatchDiagram ids={BASE_SERVICE_IDS} />}
							on={<PatchDiagram ids={SERVICE_IDS} />}
						/>
					</figure>
				</div>
			</section>

			<div
				aria-hidden="true"
				className="w-full max-w-full overflow-hidden border-b-2 border-(--rule) bg-(--ink) py-3 text-(--paper)"
			>
				<p className="font-code flex w-max gap-8 text-xs whitespace-nowrap">
					{tape.map(({ name, clerk }) =>
						clerk ? (
							<ClerkSwitch
								key={name}
								on={<TapeItem name={name} />}
							/>
						) : (
							<TapeItem key={name} name={name} />
						),
					)}
				</p>
			</div>

			<section className="border-b-2 border-(--rule)" id="services">
				<div
					className={`${container} grid grid-cols-1 gap-10 py-16 md:grid-cols-12 md:py-24`}
				>
					<SectionHead n="01" title="The patch panel">
						<p>
							Each service is locked behind its own feature of
							your plan. Today the one plan includes them all.
						</p>
					</SectionHead>
					<div className="grid min-w-0 grid-cols-1 border-t-2 border-l-2 border-(--rule) sm:grid-cols-2 md:col-span-8 lg:col-span-9">
						{BASE_SERVICE_IDS.map((id) => (
							<ServiceCard id={id} key={id} />
						))}
						<ClerkSwitch on={<ServiceCard id="clerk" />} />
					</div>
				</div>
			</section>

			<section
				className="perfboard border-b-2 border-(--rule)"
				id="how-it-works"
			>
				<div
					className={`${container} grid grid-cols-1 gap-10 py-16 md:grid-cols-12 md:py-24`}
				>
					<SectionHead n="02" title="How it works">
						<p>Three steps, about five minutes.</p>
					</SectionHead>
					<ol className="grid min-w-0 grid-cols-1 gap-0 md:col-span-8 lg:col-span-9 lg:grid-cols-3">
						{steps.map((step, i) => (
							<li
								className="relative min-w-0 border-2 border-(--rule) bg-(--paper) p-5 max-lg:-mt-0.5 max-lg:first:mt-0 sm:p-6 lg:-ml-0.5 lg:first:ml-0"
								key={step.n}
							>
								<p className="font-label text-(--ink-3)">
									Step {step.n}
								</p>
								<h3 className="font-display mt-4 text-2xl wrap-break-word">
									{step.title}
								</h3>
								<p className="mt-3 text-(--ink-2)">
									{step.body}
								</p>
								{step.href ? (
									<Link
										className={`${textLink} mt-4 inline-block`}
										href={step.href}
									>
										{step.cta}
									</Link>
								) : (
									<p className="font-code mt-4 text-sm break-all">
										{MCP_URL}
									</p>
								)}
								{i < steps.length - 1 ? (
									<span
										aria-hidden="true"
										className="font-display absolute top-6 -right-4 z-10 hidden size-8 items-center justify-center border-2 border-(--rule) bg-(--acid) text-lg text-(--on-acid) lg:flex"
									>
										→
									</span>
								) : null}
							</li>
						))}
					</ol>
				</div>
			</section>

			<section
				className="border-b-2 border-(--rule) bg-[#17140f] text-[#f2eee3]"
				id="security"
			>
				<div
					className={`${container} grid grid-cols-1 gap-10 py-16 md:grid-cols-12 md:py-24`}
				>
					<div className="min-w-0 md:col-span-4 lg:col-span-3">
						<p className="font-display text-7xl text-(--acid) sm:text-8xl">
							03
						</p>
						<h2 className="font-display mt-3 text-3xl text-balance wrap-break-word sm:text-4xl">
							Your keys stay yours
						</h2>
						<p className="mt-4 opacity-80">
							The security model, in plain words.
						</p>
					</div>
					<dl className="grid min-w-0 grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2 md:col-span-8 lg:col-span-9">
						{security.map((item) => (
							<div
								className="min-w-0 border-t-2 border-[#f2eee3]/30 pt-4"
								key={item.title}
							>
								<dt className="font-wide flex items-center gap-3 text-lg font-bold">
									<span
										aria-hidden="true"
										className="inline-block size-3 shrink-0 bg-(--acid)"
									/>
									<span className="min-w-0 wrap-break-word">
										{item.title}
									</span>
								</dt>
								<dd className="mt-2 wrap-break-word opacity-80">
									{item.body}{' '}
									{item.title === 'Open source' ? (
										<a
											className="underline decoration-(--acid) decoration-2 underline-offset-4"
											href={REPO_URL}
											rel="noopener"
										>
											Read the source
										</a>
									) : null}
									{item.title ===
									'The least access that works' ? (
										<a
											className="underline decoration-(--acid) decoration-2 underline-offset-4"
											href={VERCEL_TOKENS_URL}
											rel="noopener"
										>
											Create a Vercel token
										</a>
									) : null}
								</dd>
							</div>
						))}
					</dl>
				</div>
			</section>

			<section className="border-b-2 border-(--rule)" id="faq">
				<div
					className={`${container} grid grid-cols-1 gap-10 py-16 md:grid-cols-12 md:py-24`}
				>
					<SectionHead n="04" title="Questions" />
					<div className="min-w-0 border-t-2 border-(--rule) md:col-span-8 lg:col-span-9">
						{faqs.map((faq) => (
							<details
								className="group border-b-2 border-(--rule)"
								key={faq.q}
							>
								<summary className="font-wide flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-lg font-bold [&::-webkit-details-marker]:hidden">
									<span className="min-w-0 wrap-break-word">
										{faq.q}
									</span>
									<span
										aria-hidden="true"
										className="font-code flex size-8 shrink-0 items-center justify-center border-2 border-(--rule) transition-transform group-open:rotate-45 group-open:bg-(--acid) group-open:text-(--on-acid)"
									>
										+
									</span>
								</summary>
								<p className="max-w-2xl pb-6 wrap-break-word text-(--ink-2)">
									{faq.a}
								</p>
							</details>
						))}
					</div>
				</div>
			</section>

			<section className="bg-(--acid) text-(--on-acid)">
				<div
					className={`${container} flex flex-col items-start justify-between gap-8 py-16 md:flex-row md:items-end md:py-20`}
				>
					<div className="max-w-full min-w-0">
						<p className="font-label">Ready when you are</p>
						<p className="font-display mt-4 text-[clamp(3rem,10vw,8rem)] wrap-break-word">
							Plug in.
						</p>
					</div>
					<Link
						className="font-label inline-flex max-w-full items-center gap-2 border-2 border-(--on-acid) bg-(--on-acid) px-6 py-4 text-(--acid) shadow-[4px_4px_0_var(--paper)] hover:bg-transparent hover:text-(--on-acid)"
						href="/pricing"
					>
						See the plan <span aria-hidden="true">→</span>
					</Link>
				</div>
			</section>
		</>
	)
}
