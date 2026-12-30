import { routeFor } from '../../../lib/route-adapter'
import handler from '../../../server/mcp'

// Tool calls (GitHub, Vercel, Google) can take a while.
export const maxDuration = 30

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = routeFor(handler)
