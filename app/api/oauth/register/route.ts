import { routeFor } from '../../../../lib/route-adapter'
import handler from '../../../../server/oauth/register'

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = routeFor(handler)
