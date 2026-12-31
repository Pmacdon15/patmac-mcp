import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { PageIntro } from '@/components/page-intro'
import {
	ACCOUNT_PATH,
	CONNECTIONS_PATH,
	REPO_URL,
	SITE_NAME,
} from '@/components/site-config'
import { textLink } from '@/components/ui'
import {
	LEGAL_EFFECTIVE_DATE,
	LegalBody,
	type LegalSection,
} from './legal-body'

export const metadata: Metadata = {
	title: 'Privacy policy',
	description:
		'What Patmac MCP collects, why, who it shares it with, how long it keeps it and how to delete it, including how it handles data from Google APIs.',
	alternates: { canonical: '/privacy' },
}

const ISSUES_URL = `${REPO_URL}/issues`
const GOOGLE_POLICY_URL =
	'https://developers.google.com/terms/api-services-user-data-policy'

function External({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a className={`${textLink} wrap-break-word`} href={href} rel="noopener">
			{children}
		</a>
	)
}

const processors = [
	{
		name: 'Clerk',
		role: 'Sign-in, your account, your linked GitHub and Google accounts and their OAuth tokens, and billing (Clerk Billing).',
	},
	{
		name: 'Stripe (through Clerk Billing)',
		role: 'Takes and processes your payments. Your card details go to Stripe, never to this server.',
	},
	{
		name: 'Neon',
		role: 'Postgres database that holds your encrypted Vercel token and, if you save one, your Clerk Platform API key, and their details.',
	},
	{
		name: 'Vercel',
		role: 'Hosts the website and the MCP server, and keeps standard request logs.',
	},
	{
		name: 'Sentry',
		role: 'Error reports and performance traces, set up to leave out tokens and the content of your requests.',
	},
]

const sections: LegalSection[] = [
	{
		id: 'summary',
		title: 'The short version',
		body: (
			<>
				<p>
					{SITE_NAME} is a remote MCP server that lets your AI app use
					your own GitHub, Vercel, Google Search Console and Google
					Colab accounts. It keeps only what it needs to do that: your
					account, your plan, and the connections you set up. It uses
					them only to run the tools your AI app calls, for you.
				</p>
				<p>
					It doesn’t sell your data, show ads, or keep the content of
					your tool calls.
				</p>
			</>
		),
	},
	{
		id: 'who',
		title: 'Who runs it',
		body: (
			<p>
				{SITE_NAME} (mcp.patmac.ca) is run by Pat MacDonald, an
				independent developer in Alberta, Canada (patmac.ca). In this
				policy “we” and “us” mean the people who run the service, and
				“you” means anyone who uses it.
			</p>
		),
	},
	{
		id: 'collect',
		title: 'What we collect',
		body: (
			<ul className="list-disc space-y-3 pl-5">
				<li>
					<strong>Your account.</strong> When you sign up, Clerk keeps
					your email address and anything else you add to your
					profile, such as your name and picture, plus the sign-in
					records Clerk needs to keep your account secure.
				</li>
				<li>
					<strong>Your subscription.</strong> Clerk Billing keeps your
					plan and whether it is active. Payments are processed by
					Stripe through Clerk. We never see or store your full card
					number.
				</li>
				<li>
					<strong>Connected GitHub and Google accounts.</strong> When
					you connect one on the Connections page, Clerk keeps the
					linked account (such as its username or email) and its OAuth
					tokens, with only the scopes that service needs: GitHub{' '}
					<code className="font-code text-sm">repo</code>; Google{' '}
					<code className="font-code text-sm break-all">
						webmasters.readonly
					</code>{' '}
					for Search Console and{' '}
					<code className="font-code text-sm break-all">
						colaboratory
					</code>{' '}
					for Colab. The server reads a token from Clerk only when
					your AI app calls a tool that needs it, uses it for that
					call, and doesn’t save it.
				</li>
				<li>
					<strong>Your Vercel token.</strong> If you paste one, it is
					encrypted with AES-256-GCM before it is saved in our Neon
					database, together with the team id you chose, your Vercel
					username, the token’s expiry date and when you saved it. It
					is never shown again, to you or to us.
				</li>
				<li>
					<strong>Your Clerk Platform API key.</strong> If you paste
					one (when the Clerk tools are available), it is encrypted
					the same way before it is saved, with a label for your Clerk
					workspace and when you saved it. The Clerk tools use it to
					read your apps’ keys and copy them straight into your Vercel
					project; those keys are never shown in the chat or stored by
					us.
				</li>
				<li>
					<strong>AI app sign-ins.</strong> When you approve your AI
					app, the server gives it signed access tokens that expire
					after a day, and a refresh token. These are checked by their
					signature rather than kept in a database.
				</li>
				<li>
					<strong>Error reports.</strong> When something goes wrong,
					an error report and a performance trace go to Sentry. They
					are set up to leave out tokens, cookies, request headers and
					bodies, query strings, and the inputs and outputs of tool
					calls.
				</li>
				<li>
					<strong>Hosting logs.</strong> Like any website, Vercel
					keeps standard request logs (such as IP address, page or
					endpoint, time and browser) for a limited time.
				</li>
			</ul>
		),
	},
	{
		id: 'not-collected',
		title: 'What we don’t keep',
		body: (
			<ul className="list-disc space-y-3 pl-5">
				<li>
					The content of your tool calls and their results, such as
					the files you commit, your Search Console data or code you
					run in Colab. It passes through the server to the service
					and back, and isn’t stored.
				</li>
				<li>
					Analytics, ad or tracking cookies. The only cookies are the
					ones Clerk uses to keep you signed in.
				</li>
			</ul>
		),
	},
	{
		id: 'use',
		title: 'How we use it',
		body: (
			<>
				<p>We use your information only to:</p>
				<ul className="list-disc space-y-2 pl-5">
					<li>
						sign you in and check that your plan includes the tool
						being called;
					</li>
					<li>
						run the tools your AI app calls, for you, with the
						accounts you connected;
					</li>
					<li>take payment for your subscription;</li>
					<li>
						find and fix errors, and keep the service secure and
						working.
					</li>
				</ul>
				<p>One person’s connections are never used for anyone else.</p>
			</>
		),
	},
	{
		id: 'sharing',
		title: 'Who we share it with',
		body: (
			<>
				<p>
					We don’t sell your information or share it for advertising.
					It goes only to the service providers that run {SITE_NAME},
					for the jobs listed here:
				</p>
				<dl className="border-t-2 border-(--rule)">
					{processors.map((p) => (
						<div
							className="grid gap-1 border-b border-(--rule-soft) py-3 sm:grid-cols-3 sm:gap-4"
							key={p.name}
						>
							<dt className="font-wide font-bold">{p.name}</dt>
							<dd className="text-(--ink-2) sm:col-span-2">
								{p.role}
							</dd>
						</div>
					))}
				</dl>
				<p>
					When your AI app calls a tool, the request goes to the
					service it acts on (GitHub, Google or Vercel) using your own
					account. What those services do with it is covered by their
					own privacy policies.
				</p>
				<p>
					We may also disclose information if the law requires it.
					These providers may store or process data outside Canada,
					including in the United States.
				</p>
			</>
		),
	},
	{
		id: 'google',
		title: 'Google API Services User Data Policy',
		body: (
			<>
				<p>
					{SITE_NAME}’s use and transfer of information received from
					Google APIs to any other app will adhere to the{' '}
					<External href={GOOGLE_POLICY_URL}>
						Google API Services User Data Policy
					</External>
					, including the Limited Use requirements.
				</p>
				<p>
					{SITE_NAME} asks for Google access only when you connect
					Search Console (read-only,{' '}
					<code className="font-code text-sm break-all">
						https://www.googleapis.com/auth/webmasters.readonly
					</code>
					) or Colab (
					<code className="font-code text-sm break-all">
						https://www.googleapis.com/auth/colaboratory
					</code>
					). For data received through these scopes:
				</p>
				<ul className="list-disc space-y-2 pl-5">
					<li>
						It is used only to provide the user-facing features you
						ask for: the Search Console and Colab tools your AI app
						calls for you.
					</li>
					<li>
						It is sent only to you, through your AI app, and is not
						transferred to anyone else except as needed to provide
						those features, to comply with the law, or for security.
					</li>
					<li>
						It is not used to serve ads, including retargeting,
						personalized or interest-based advertising.
					</li>
					<li>It is not sold.</li>
					<li>
						It is not used to develop, improve or train generalized
						AI or machine-learning models.
					</li>
					<li>
						No person reads it, unless you give your consent for
						specific data, it is needed for security (such as
						looking into abuse), or the law requires it.
					</li>
				</ul>
			</>
		),
	},
	{
		id: 'retention',
		title: 'How long we keep it, and deleting it',
		body: (
			<ul className="list-disc space-y-3 pl-5">
				<li>
					<strong>Vercel token and Clerk Platform API key:</strong>{' '}
					kept until you disconnect them. Disconnecting on the{' '}
					<Link className={textLink} href={CONNECTIONS_PATH}>
						Connections
					</Link>{' '}
					page deletes them from our database straight away.
				</li>
				<li>
					<strong>GitHub and Google:</strong> kept by Clerk until you
					disconnect them on the Connections page or from your{' '}
					<Link className={textLink} href={ACCOUNT_PATH}>
						account
					</Link>
					. You can also revoke access from GitHub or Google directly,
					and the tools stop working at once.
				</li>
				<li>
					<strong>Your account:</strong> kept until you delete it from
					your account page. Deleting it removes your profile and
					linked accounts from Clerk. Billing records may be kept
					longer where the law requires it.
				</li>
				<li>
					<strong>Error reports and hosting logs:</strong> kept for a
					limited time by Sentry and Vercel under their own retention
					settings, then deleted.
				</li>
			</ul>
		),
	},
	{
		id: 'rights',
		title: 'Your choices',
		body: (
			<p>
				You can see and change your account on your account page,
				connect only the services you want, and disconnect any of them
				at any time. To ask what we hold about you, correct it, or have
				it deleted, contact us as described below.
			</p>
		),
	},
	{
		id: 'security',
		title: 'Security',
		body: (
			<p>
				Every tool acts only through accounts you connected, and your
				plan is checked on every call. Vercel tokens and Clerk Platform
				API keys are encrypted before they are stored, GitHub and Google
				tokens stay with Clerk, and no token is ever shown on the site.
				Connections use HTTPS. No system is perfectly secure, but we
				work to protect your information and will tell affected users
				about a breach as the law requires. The code is{' '}
				<External href={REPO_URL}>open source</External>, so you can
				check how it works.
			</p>
		),
	},
	{
		id: 'children',
		title: 'Children',
		body: (
			<p>
				{SITE_NAME} is not meant for children, and we don’t knowingly
				collect information from anyone under 13. If you think a child
				has signed up, contact us and we will delete the account.
			</p>
		),
	},
	{
		id: 'changes',
		title: 'Changes to this policy',
		body: (
			<p>
				If we change this policy, we will update it here and change the
				effective date. If a change is significant, we will give notice
				on the site or by email before it takes effect.
			</p>
		),
	},
	{
		id: 'contact',
		title: 'Contact',
		body: (
			<p>
				Questions or requests about your privacy: open an issue on{' '}
				<External href={ISSUES_URL}>GitHub</External> (leave out
				anything private), or use the contact details on{' '}
				<External href="https://patmac.ca">patmac.ca</External>.
			</p>
		),
	},
]

export default function PrivacyPage() {
	return (
		<>
			<PageIntro kicker="Legal" title="Privacy policy">
				<p>
					What {SITE_NAME} collects, why, and how to remove it.
					Effective {LEGAL_EFFECTIVE_DATE}.
				</p>
			</PageIntro>
			<LegalBody sections={sections} />
		</>
	)
}
