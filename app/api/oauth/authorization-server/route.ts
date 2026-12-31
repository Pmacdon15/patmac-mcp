import { routeFor } from '../../../../lib/route-adapter'
import handler from '../../../../server/oauth/authorization-server'

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = routeFor(handler)
