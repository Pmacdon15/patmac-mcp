import { SERVICES, type ServiceId } from '@/lib/services'
import { SERVICE_DETAILS } from './service-details'
import { joinNames } from './service-list'

const OUT_X = 262
const JACK_X = 452
const PANEL = { x: 168, y: 96, w: 94, h: 228 }
/** The service jacks spread from SERVICE_TOP to SERVICE_BOTTOM. */
const SERVICE_TOP = 44
const SERVICE_BOTTOM = 372
/** The panel's output sockets sit PANEL_STEP apart around PANEL_MID. */
const PANEL_MID = 212
const PANEL_STEP = 40
const SHORT_NAMES: Record<string, string> = {
	github: 'GitHub',
	vercel: 'Vercel',
	search_console: 'Search Console',
	colab: 'Colab',
	clerk: 'Clerk',
}

function Cable({ d, color }: { d: string; color: string }) {
	return (
		<g fill="none" strokeLinecap="round">
			<path d={d} stroke="var(--rule)" strokeWidth="10" />
			<path d={d} stroke={color} strokeWidth="6" />
			<path
				className="cable-signal"
				d={d}
				stroke="var(--paper)"
				strokeOpacity="0.85"
				strokeWidth="2"
			/>
		</g>
	)
}

function Socket({ x, y, label }: { x: number; y: number; label?: string }) {
	return (
		<g>
			<circle
				cx={x}
				cy={y}
				fill="var(--paper)"
				r="13"
				stroke="var(--rule)"
				strokeWidth="3"
			/>
			<circle cx={x} cy={y} fill="var(--rule)" r="5" />
			{label ? (
				<text
					className="font-label"
					fill="var(--ink)"
					textAnchor="end"
					x={x + 14}
					y={y - 22}
				>
					{label}
				</text>
			) : null}
		</g>
	)
}

/**
 * Fig. 1 on the home page: your AI app patched into the MCP panel, and the
 * panel patched out to each service shown, one cable colour each.
 */
export function PatchDiagram({ ids }: { ids: readonly ServiceId[] }) {
	const last = Math.max(ids.length - 1, 1)
	const serviceY = ids.map(
		(_, i) => SERVICE_TOP + ((SERVICE_BOTTOM - SERVICE_TOP) * i) / last,
	)
	const panelY = ids.map(
		(_, i) => PANEL_MID + (i - (ids.length - 1) / 2) * PANEL_STEP,
	)
	const names = joinNames(ids.map((id) => SERVICES[id].name))
	return (
		<svg
			aria-labelledby="patch-title patch-desc"
			className="h-auto w-full max-w-full"
			role="img"
			viewBox="0 0 500 420"
		>
			<title id="patch-title">Signal path</title>
			<desc id="patch-desc">
				{`Your AI app connects to Patmac MCP, which connects to your own ${names} accounts.`}
			</desc>

			<Cable
				color="var(--ink)"
				d={`M48 210 C 96 300, 140 300, ${PANEL.x} 210`}
			/>
			{ids.map((id, i) => {
				const y0 = panelY[i]
				const y1 = serviceY[i]
				const sag = Math.max(y0, y1) + 46
				return (
					<Cable
						color={SERVICE_DETAILS[id].cable}
						d={`M${OUT_X} ${y0} C ${OUT_X + 70} ${sag}, ${JACK_X - 70} ${sag}, ${JACK_X} ${y1}`}
						key={id}
					/>
				)
			})}

			<Socket x={48} y={210} />
			<text className="font-label" fill="var(--ink)" x={22} y={178}>
				Your AI app
			</text>

			<rect
				fill="var(--ink)"
				height={PANEL.h}
				stroke="var(--rule)"
				strokeWidth="3"
				width={PANEL.w}
				x={PANEL.x}
				y={PANEL.y}
			/>
			<text
				className="font-label"
				fill="var(--paper)"
				x={PANEL.x + 12}
				y={PANEL.y + 24}
			>
				Patmac
			</text>
			<text
				className="font-label"
				fill="var(--acid)"
				x={PANEL.x + 12}
				y={PANEL.y + 40}
			>
				MCP
			</text>
			<circle
				cx={PANEL.x}
				cy={210}
				fill="var(--paper)"
				r="9"
				stroke="var(--rule)"
				strokeWidth="3"
			/>
			{panelY.map((y) => (
				<circle
					cx={OUT_X}
					cy={y}
					fill="var(--paper)"
					key={y}
					r="9"
					stroke="var(--rule)"
					strokeWidth="3"
				/>
			))}
			<circle
				cx={PANEL.x + PANEL.w - 16}
				cy={PANEL.y + PANEL.h - 16}
				fill="var(--c-github)"
				r="4"
			/>

			{ids.map((id, i) => (
				<Socket
					key={id}
					label={SHORT_NAMES[id] ?? SERVICES[id].name}
					x={JACK_X}
					y={serviceY[i]}
				/>
			))}
		</svg>
	)
}
