import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import {
	LEGAL_EFFECTIVE_DATE,
	LegalBody,
	type LegalSection,
} from '@/app/privacy/legal-body'
import { PageIntro } from '@/components/page-intro'
import {
	ACCOUNT_PATH,
	CONNECTIONS_PATH,
	REPO_URL,
	SITE_NAME,
} from '@/components/site-config'
import { textLink } from '@/components/ui'

export const metadata: Metadata = {
	title: 'Terms of service',
	description:
		'The terms for using Patmac MCP: your subscription and billing, acceptable use, responsibility for what your AI app does, and the rest in plain language.',
	alternates: { canonical: '/tos' },
}

const ISSUES_URL = `${REPO_URL}/issues`

function External({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a className={`${textLink} wrap-break-word`} href={href} rel="noopener">
			{children}
		</a>
	)
}

const sections: LegalSection[] = [
	{
		id: 'agreement',
		title: 'Agreeing to these terms',
		body: (
			<>
				<p>
					These terms are an agreement between you and Pat MacDonald,
					an independent developer in Alberta, Canada, who runs{' '}
					{SITE_NAME} at mcp.patmac.ca (“we”, “us”). By creating an
					account, subscribing or using the service, you agree to
					them. If you don’t agree, don’t use the service.
				</p>
				<p>
					Our{' '}
					<Link className={textLink} href="/privacy">
						privacy policy
					</Link>{' '}
					explains how we handle your information.
				</p>
			</>
		),
	},
	{
		id: 'service',
		title: 'The service',
		body: (
			<p>
				{SITE_NAME} is a remote MCP server. Once you subscribe and
				connect your own accounts, your AI app can use tools that work
				in your GitHub, Vercel, Google Search Console and Google Colab
				accounts, as you. The tools can only do what your own accounts
				are allowed to do. We may add, change or remove tools over time.
			</p>
		),
	},
	{
		id: 'accounts',
		title: 'Your account',
		body: (
			<ul className="list-disc space-y-2 pl-5">
				<li>
					You sign in through Clerk. Give accurate information and
					keep your sign-in secure.
				</li>
				<li>
					You must be old enough to form a binding contract where you
					live.
				</li>
				<li>
					One account is for one person. Don’t share it or let others
					use your connections.
				</li>
				<li>
					You are responsible for activity on your account, including
					through AI apps you approve.
				</li>
			</ul>
		),
	},
	{
		id: 'billing',
		title: 'Subscription and billing',
		body: (
			<ul className="list-disc space-y-3 pl-5">
				<li>
					The service is a paid subscription, billed through Clerk
					Billing, with payments processed by Stripe. The price and
					billing period are shown on the{' '}
					<Link className={textLink} href="/pricing">
						pricing
					</Link>{' '}
					page and at checkout, before you pay. Taxes may apply.
				</li>
				<li>
					Your subscription renews automatically at the end of each
					billing period until you cancel.
				</li>
				<li>
					You can cancel any time from the Billing tab on your{' '}
					<Link className={textLink} href={ACCOUNT_PATH}>
						account
					</Link>{' '}
					page. You keep access until the end of the period you
					already paid for, and you won’t be charged again.
				</li>
				<li>
					Payments are not refunded, including for partly used
					periods, except where the law requires a refund.
				</li>
				<li>
					If we change the price, we will tell you before it applies
					to your next renewal, so you can cancel first.
				</li>
				<li>
					If a payment fails, the tools may stop working until it is
					sorted out.
				</li>
			</ul>
		),
	},
	{
		id: 'use',
		title: 'Acceptable use',
		body: (
			<>
				<p>When you use {SITE_NAME}, you agree to:</p>
				<ul className="list-disc space-y-2 pl-5">
					<li>
						connect only your own accounts, and use only
						repositories, projects, sites and notebooks you are
						allowed to use;
					</li>
					<li>
						follow the terms and policies of GitHub, Google and
						Vercel, which still apply when you use them through this
						service;
					</li>
					<li>
						not abuse those services’ APIs, for example by spamming,
						scraping, or getting around rate limits;
					</li>
					<li>
						not use the service for anything illegal, harmful or
						that infringes someone else’s rights;
					</li>
					<li>
						not attack, overload, probe or try to get around the
						security or plan checks of the service itself.
					</li>
				</ul>
			</>
		),
	},
	{
		id: 'responsibility',
		title: 'What your AI app does is on you',
		body: (
			<>
				<p>
					The tools act on your real accounts. Depending on what you
					connect, your AI app can commit to repositories, archive and
					unarchive repositories, add, change or delete Vercel
					environment variables, DNS records, domains and projects,
					redeploy projects, and run code in Colab.
				</p>
				<p>
					You decide which accounts to connect and which AI app to
					approve, and you are responsible for what that AI app does
					with the tools, including mistakes it makes. Review what it
					plans to do, use the least access that works (for example, a
					Vercel token scoped to one team, with an expiry), check what
					a tool will change before it deletes env vars or adds DNS
					records, and disconnect anything you no longer need on the{' '}
					<Link className={textLink} href={CONNECTIONS_PATH}>
						Connections
					</Link>{' '}
					page.
				</p>
			</>
		),
	},
	{
		id: 'your-data',
		title: 'Your content',
		body: (
			<p>
				Your code, repositories, projects and data stay yours. You give
				us only the permission needed to pass them between your AI app
				and the services you connected, so the tools can work.
			</p>
		),
	},
	{
		id: 'availability',
		title: 'Availability, “as is”',
		body: (
			<p>
				We work to keep {SITE_NAME} running, but it is provided “as is”
				and “as available”, without warranties of any kind, to the
				extent the law allows. It depends on GitHub, Google, Vercel,
				Clerk and others, so it may be interrupted, slow or change when
				they do. We don’t promise it will be error-free or always
				available.
			</p>
		),
	},
	{
		id: 'liability',
		title: 'Limitation of liability',
		body: (
			<>
				<p>
					To the extent the law allows, we are not liable for
					indirect, incidental, special or consequential losses, or
					for lost data, profits or revenue, including losses caused
					by actions your AI app takes with the tools.
				</p>
				<p>
					Our total liability for any claim about the service is
					limited to the amount you paid us in the 12 months before
					the claim. Some places don’t allow these limits, so they may
					not all apply to you.
				</p>
			</>
		),
	},
	{
		id: 'termination',
		title: 'Ending the agreement',
		body: (
			<>
				<p>
					You can stop any time: cancel your subscription and delete
					your account from your account page.
				</p>
				<p>
					We may suspend or close an account that breaks these terms
					or puts the service or others at risk. If we stop offering
					the service, we will give reasonable notice and, where the
					law requires, a refund for the unused part of a paid period.
				</p>
			</>
		),
	},
	{
		id: 'open-source',
		title: 'Open source',
		body: (
			<p>
				The code behind {SITE_NAME} is{' '}
				<External href={REPO_URL}>open source</External> under the MIT
				license with a branding condition: the code is free to use, but
				the name, domains and logos are not. That license covers the
				code. These terms cover the hosted service at mcp.patmac.ca.
			</p>
		),
	},
	{
		id: 'changes',
		title: 'Changes to these terms',
		body: (
			<p>
				We may update these terms. We will post the new version here
				with a new effective date, and give notice on the site or by
				email before significant changes take effect. If you keep using
				the service after that, you accept the new terms.
			</p>
		),
	},
	{
		id: 'law',
		title: 'Governing law',
		body: (
			<p>
				These terms are governed by the laws of the Province of Alberta
				and the federal laws of Canada that apply there. Nothing here
				takes away rights you have under consumer protection laws where
				you live.
			</p>
		),
	},
	{
		id: 'contact',
		title: 'Contact',
		body: (
			<p>
				Questions about these terms: open an issue on{' '}
				<External href={ISSUES_URL}>GitHub</External> (leave out
				anything private), or use the contact details on{' '}
				<External href="https://patmac.ca">patmac.ca</External>.
			</p>
		),
	},
]

export default function TermsPage() {
	return (
		<>
			<PageIntro kicker="Legal" title="Terms of service">
				<p>
					The rules for using {SITE_NAME}, in plain language.
					Effective {LEGAL_EFFECTIVE_DATE}.
				</p>
			</PageIntro>
			<LegalBody sections={sections} />
		</>
	)
}
