import { routeFor } from '../../../../lib/route-adapter'
import handler from '../../../../server/oauth/protected-resource'

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = routeFor(handler)
